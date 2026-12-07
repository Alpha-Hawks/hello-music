package com.music.hellomusic.data

import com.music.hellomusic.data.innertube.Innertube
import com.music.hellomusic.data.innertube.InnertubeParser
import com.music.hellomusic.data.model.Song
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.client.statement.bodyAsText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import org.jsoup.Jsoup
import java.time.LocalDate
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

data class SongCredit(val role: String, val names: List<String>) {
    val text: String get() = names.joinToString(", ")
}

data class SongInfo(
    val album: String? = null,
    val releaseYear: String? = null,
    val releaseDate: String? = null,
    val views: String? = null,
    val likes: String? = null,
    val comments: String? = null,
    val credits: List<SongCredit> = emptyList(),
    val failed: Boolean = false,
)

/**
 * YouTube-style short form of a raw count: 950 → "950", 1234 → "1.2K",
 * 100000 → "100K", 2345678 → "2.3M". Truncated rather than rounded, as YouTube
 * does, so 999999 never shows as "1000K". Text that isn't a plain number is
 * returned unchanged.
 */
fun compactCount(raw: String): String {
    val n = raw.toLongOrNull()?.takeIf { it >= 0 } ?: return raw
    val (unit, suffix) = when {
        n >= 1_000_000_000 -> 1_000_000_000L to "B"
        n >= 1_000_000 -> 1_000_000L to "M"
        n >= 1_000 -> 1_000L to "K"
        else -> return n.toString()
    }
    val whole = n / unit
    if (whole >= 10) return "$whole$suffix"
    val tenth = n % unit * 10 / unit
    val separator = java.text.DecimalFormatSymbols.getInstance().decimalSeparator
    return if (tenth == 0L) "$whole$suffix" else "$whole$separator$tenth$suffix"
}

/** Loaded only when requested. Counts belong to this exact upload, never a search match. */
object SongInfoRepository {
    private val client = HttpClient(OkHttp) {
        engine { preconfigured = Http.client }
        install(HttpTimeout) { requestTimeoutMillis = 15_000 }
    }

    private const val COMPLETE_TTL_MS = 30L * 24 * 60 * 60 * 1000
    private const val PARTIAL_TTL_MS = 12L * 60 * 60 * 1000
    private const val MB_USER_AGENT = "HelloMusicAndroid/1.0 ( https://github.com/dinesh-netha/hello-music )"

    private data class CachedOfficial(val metadata: OfficialSongMetadata, val at: Long)

    private val officialByTrack = ConcurrentHashMap<String, CachedOfficial>()
    private val officialByCanonical = ConcurrentHashMap<String, CachedOfficial>()
    private val mbRateMutex = Mutex()
    @Volatile
    private var lastMbRequestAt = 0L

    private val json = Json { ignoreUnknownKeys = true }

    private fun isFresh(entry: CachedOfficial): Boolean {
        val ttl = if (entry.metadata.completeness == MetadataCompleteness.COMPLETE) COMPLETE_TTL_MS else PARTIAL_TTL_MS
        return System.currentTimeMillis() - entry.at <= ttl
    }

    fun peekOfficial(song: Song): OfficialSongMetadata? {
        officialByTrack[song.videoId]?.takeIf(::isFresh)?.let { return it.metadata }
        val canonKey = OfficialMetadataParser.canonicalCacheKey(song)
        officialByCanonical[canonKey]?.takeIf(::isFresh)?.let {
            return it.metadata.copy(trackId = song.videoId)
        }
        return null
    }

    fun invalidateOfficial(videoId: String) {
        val removed = officialByTrack.remove(videoId)?.metadata
        if (removed != null) {
            officialByCanonical.entries.removeIf { (_, v) ->
                v.metadata.trackId == videoId || (!removed.isrc.isNullOrBlank() && v.metadata.isrc == removed.isrc)
            }
        }
    }

    /**
     * Loads complete, officially verified 15-field song metadata from authoritative sources
     * (YouTube DDEX / YTM MPTC Credits / Verified Label Credits / Apple Music Catalog / MusicBrainz).
     * Never fabricates missing credits or uses YouTube upload dates as release dates.
     */
    suspend fun loadOfficial(song: Song, forceRefresh: Boolean = false): OfficialSongMetadata = withContext(Dispatchers.IO) {
        if (!forceRefresh) {
            peekOfficial(song)?.let { return@withContext it }
        } else {
            invalidateOfficial(song.videoId)
        }

        val hasYouTubeId = song.localUri == null && Regex("[A-Za-z0-9_-]{11}").matches(song.videoId)
        val partials = mutableListOf<PartialOfficialMetadata>()

        val watchDeferred = async {
            if (!hasYouTubeId) return@async null
            attempt {
                val response = client.get("https://www.youtube.com/watch") {
                    header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
                    header("Cookie", "SOCS=CAI")
                    parameter("v", song.videoId)
                    parameter("hl", "en")
                }
                check(response.status.value == 200)
                SongInfoParser.parseDetailed(response.bodyAsText(), song.videoId)
            }.getOrNull()
        }

        val ytmCreditsDeferred = async {
            if (!hasYouTubeId) return@async emptyList()
            attempt { fetchCredits(song.videoId) }.getOrDefault(emptyList())
        }

        var album = song.albumName
        var releaseYear: Int? = null
        val releaseLinkResult = if (hasYouTubeId) {
            attempt {
                val linked = if (song.albumId == null) {
                    YtMusicRepository.trackLinks(song.videoId).getOrThrow()
                } else {
                    song
                }
                album = album ?: linked.albumName
                linked.albumId?.let { id ->
                    val header = InnertubeParser.parseBrowseHeader(Innertube.browse(id))
                    album = album ?: header?.title
                    val y = header?.subtitle?.split('•')?.map { it.trim() }
                        ?.firstOrNull { it.matches(Regex("(?:19|20)[0-9]{2}")) }
                    releaseYear = y?.toIntOrNull()
                }
            }
        } else {
            Result.success(Unit)
        }

        val enrichedSong = song.copy(albumName = album ?: song.albumName)
        val appleDeferred = async { attempt { fetchAppleCatalogMetadata(enrichedSong) }.getOrNull() }
        val mbDeferred = async { attempt { fetchMusicBrainzMetadata(enrichedSong) }.getOrNull() }

        val watch = watchDeferred.await()
        val ytmCredits = ytmCreditsDeferred.await()
        val apple = appleDeferred.await()
        val mb = mbDeferred.await()

        watch?.let { parsed ->
            OfficialMetadataParser.parseOfficialDescription(
                description = parsed.description,
                channel = parsed.author,
                videoId = song.videoId,
                trackTitle = parsed.title ?: song.title,
            )?.let(partials::add)
        }
        OfficialMetadataParser.parseYtmCredits(ytmCredits, song.videoId)?.let(partials::add)
        if (apple != null) partials += apple
        if (mb != null) partials += mb

        val merged = OfficialMetadataParser.merge(
            song = enrichedSong,
            partials = partials,
            views = watch?.info?.views,
            likes = watch?.info?.likes,
            comments = watch?.info?.comments,
            fallbackAlbum = album,
            fallbackYear = releaseYear,
            failed = watch == null && ytmCredits.isEmpty() && apple == null && mb == null && releaseLinkResult.isFailure,
        )

        if (!merged.failed || merged.sources.isNotEmpty()) {
            val cached = CachedOfficial(merged, System.currentTimeMillis())
            officialByTrack[song.videoId] = cached
            officialByCanonical[OfficialMetadataParser.canonicalCacheKey(enrichedSong, merged.isrc)] = cached
            officialByCanonical[OfficialMetadataParser.canonicalCacheKey(song)] = cached
        }

        merged
    }

    private suspend fun fetchAppleCatalogMetadata(song: Song): PartialOfficialMetadata? {
        val cleanTitle = OfficialMusicVideoMatcher.cleanCoreTitle(song.title)
        val primaryArtist = OfficialMusicVideoMatcher.splitArtistNames(song.artist).firstOrNull().orEmpty()
        if (cleanTitle.isBlank()) return null

        val term = listOf(cleanTitle, primaryArtist).filter { it.isNotBlank() }.joinToString(" ")
        val deviceCountry = Locale.getDefault().country.lowercase(Locale.ROOT).takeIf { it.length == 2 } ?: "us"
        val storefronts = listOf("in", deviceCountry, "us").distinct()

        for (country in storefronts) {
            val response = client.get("https://itunes.apple.com/search") {
                parameter("term", term)
                parameter("entity", "song")
                parameter("media", "music")
                parameter("limit", "25")
                parameter("country", country)
            }
            if (response.status.value != 200) continue
            val root = runCatching { json.parseToJsonElement(response.bodyAsText()) as? JsonObject }.getOrNull() ?: continue
            val results = (root["results"] as? JsonArray)?.mapNotNull { it as? JsonObject }.orEmpty()

            var best: Pair<JsonObject, Int>? = null
            for (item in results) {
                val trackName = (item["trackName"] as? JsonPrimitive)?.contentOrNull ?: continue
                val artistName = (item["artistName"] as? JsonPrimitive)?.contentOrNull.orEmpty()
                val collectionName = (item["collectionName"] as? JsonPrimitive)?.contentOrNull
                val genreRaw = (item["primaryGenreName"] as? JsonPrimitive)?.contentOrNull
                val durationSec = (item["trackTimeMillis"] as? JsonPrimitive)?.longOrNull
                    ?.takeIf { it > 0 }?.let { (it / 1000L).toInt() }
                val langFromGenre = genreRaw?.let(OfficialMetadataParser::normalizeLanguage)?.takeUnless { it == "English" }

                val score = OfficialMetadataParser.matchesCandidate(
                    song = song,
                    candidateTitle = trackName,
                    candidateArtists = listOf(artistName),
                    candidateAlbum = collectionName,
                    candidateLanguage = langFromGenre,
                    candidateDurationSec = durationSec,
                )
                if (score != null && (best == null || score > best.second)) {
                    best = item to score
                }
            }

            if (best != null) {
                val item = best.first
                val trackName = (item["trackName"] as? JsonPrimitive)?.contentOrNull.orEmpty()
                val artistName = (item["artistName"] as? JsonPrimitive)?.contentOrNull.orEmpty()
                val collectionName = (item["collectionName"] as? JsonPrimitive)?.contentOrNull
                val genreRaw = (item["primaryGenreName"] as? JsonPrimitive)?.contentOrNull
                val rawRelease = (item["releaseDate"] as? JsonPrimitive)?.contentOrNull
                val durationSec = (item["trackTimeMillis"] as? JsonPrimitive)?.longOrNull
                    ?.takeIf { it > 0 }?.let { (it / 1000L).toInt() }
                val featuring = OfficialMetadataParser.extractFeaturingArtists(trackName, artistName)
                val featKeys = featuring.mapTo(HashSet()) { OfficialMusicVideoMatcher.normalizeForMatch(it) }
                val singers = OfficialMetadataParser.splitCreditNames(artistName)
                    .filter { OfficialMusicVideoMatcher.normalizeForMatch(it) !in featKeys }
                val genre = genreRaw?.takeUnless { it.equals("Music", ignoreCase = true) }
                val language = genreRaw?.let(OfficialMetadataParser::normalizeLanguage)?.takeUnless { it == "English" }

                return PartialOfficialMetadata(
                    title = trackName.takeIf(String::isNotBlank),
                    releaseDate = OfficialMetadataParser.parseStrictIsoDate(rawRelease),
                    releaseYear = OfficialMetadataParser.parseReleaseYear(rawRelease),
                    singers = singers,
                    albumOrMovie = collectionName?.takeIf(String::isNotBlank),
                    language = language,
                    featuringArtists = featuring,
                    genre = genre,
                    durationSec = durationSec,
                    source = MetadataSourceRef(
                        kind = MetadataSourceKind.APPLE_MUSIC,
                        name = "Apple Music / iTunes Catalog (${country.uppercase(Locale.ROOT)})",
                        referenceId = (item["trackId"] as? JsonPrimitive)?.contentOrNull ?: trackName,
                        url = (item["trackViewUrl"] as? JsonPrimitive)?.contentOrNull,
                    ),
                )
            }
        }
        return null
    }

    private suspend fun mbGet(url: String, params: Map<String, String>): JsonObject? = mbRateMutex.withLock {
        val elapsed = System.currentTimeMillis() - lastMbRequestAt
        if (elapsed in 0..1099L) delay(1100L - elapsed)
        lastMbRequestAt = System.currentTimeMillis()
        val response = client.get(url) {
            header("User-Agent", MB_USER_AGENT)
            header("Accept", "application/json")
            params.forEach { (k, v) -> parameter(k, v) }
        }
        if (response.status.value != 200) return@withLock null
        runCatching { json.parseToJsonElement(response.bodyAsText()) as? JsonObject }.getOrNull()
    }

    private suspend fun fetchMusicBrainzMetadata(song: Song): PartialOfficialMetadata? {
        val cleanTitle = OfficialMusicVideoMatcher.cleanCoreTitle(song.title)
        val primaryArtist = song.artist.split(Regex("\\s*(?:,|&|\\bfeat\\.?\\b|\\bft\\.?\\b)\\s*", RegexOption.IGNORE_CASE))
            .firstOrNull()?.trim().orEmpty()
        if (cleanTitle.isBlank() || primaryArtist.isBlank()) return null

        val quotedTitle = "\"${cleanTitle.replace("\"", " ").replace("\\", " ")}\""
        val quotedArtist = "\"${primaryArtist.replace("\"", " ").replace("\\", " ")}\""
        val searchRoot = mbGet(
            "https://musicbrainz.org/ws/2/recording/",
            mapOf("query" to "recording:$quotedTitle AND artist:$quotedArtist", "fmt" to "json", "limit" to "8"),
        ) ?: return null

        val recordings = (searchRoot["recordings"] as? JsonArray)?.mapNotNull { it as? JsonObject }.orEmpty()
        var bestId: Pair<String, Int>? = null
        for (rec in recordings) {
            val mbScore = (rec["score"] as? JsonPrimitive)?.intOrNull ?: 0
            if (mbScore < 85) continue
            val id = (rec["id"] as? JsonPrimitive)?.contentOrNull ?: continue
            val title = (rec["title"] as? JsonPrimitive)?.contentOrNull ?: continue
            val artists = (rec["artist-credit"] as? JsonArray)?.mapNotNull { c ->
                val o = c as? JsonObject ?: return@mapNotNull null
                (o["name"] as? JsonPrimitive)?.contentOrNull
                    ?: ((o["artist"] as? JsonObject)?.get("name") as? JsonPrimitive)?.contentOrNull
            }.orEmpty()
            val releases = (rec["releases"] as? JsonArray)?.mapNotNull { it as? JsonObject }.orEmpty()
            val album = releases.firstOrNull { r ->
                val status = (r["status"] as? JsonPrimitive)?.contentOrNull
                (status.isNullOrBlank() || status.equals("Official", ignoreCase = true)) &&
                    !OfficialMetadataParser.isCompilationTitle((r["title"] as? JsonPrimitive)?.contentOrNull)
            }?.let { (it["title"] as? JsonPrimitive)?.contentOrNull }
            val durationSec = (rec["length"] as? JsonPrimitive)?.longOrNull
                ?.takeIf { it > 0 }?.let { (it / 1000L).toInt() }

            val matchedScore = OfficialMetadataParser.matchesCandidate(
                song = song,
                candidateTitle = title,
                candidateArtists = artists,
                candidateAlbum = album,
                candidateDurationSec = durationSec,
            )
            if (matchedScore != null && (bestId == null || matchedScore > bestId.second)) {
                bestId = id to matchedScore
            }
        }

        val recordingId = bestId?.first ?: return null
        val detail = mbGet(
            "https://musicbrainz.org/ws/2/recording/$recordingId",
            mapOf(
                "inc" to "artist-credits+releases+release-groups+isrcs+artist-rels+work-rels+work-level-rels+genres+labels",
                "fmt" to "json",
            ),
        ) ?: return null

        return OfficialMetadataParser.parseMusicBrainzRecording(detail)
    }

    suspend fun load(song: Song): SongInfo = withContext(Dispatchers.IO) {
        if (song.localUri != null || !Regex("[A-Za-z0-9_-]{11}").matches(song.videoId)) {
            return@withContext SongInfo(album = song.albumName)
        }
        val statistics = async {
            attempt {
                val response = client.get("https://www.youtube.com/watch") {
                    header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
                    // Without a consent answer an EU request is redirected to
                    // consent.youtube.com, whose page has no player response.
                    // SOCS=CAI is "reject all": it answers the question and
                    // opts into nothing.
                    header("Cookie", "SOCS=CAI")
                    parameter("v", song.videoId)
                    parameter("hl", Innertube.currentLanguage)
                }
                check(response.status.value == 200)
                SongInfoParser.parse(response.bodyAsText(), song.videoId)
            }
        }
        val credits = async { attempt { fetchCredits(song.videoId) }.getOrDefault(emptyList()) }
        var album = song.albumName
        var year: String? = null
        val release = attempt {
            val linked = if (song.albumId == null) {
                YtMusicRepository.trackLinks(song.videoId).getOrThrow()
            } else song
            album = album ?: linked.albumName
            linked.albumId?.let { id ->
                val header = InnertubeParser.parseBrowseHeader(Innertube.browse(id))
                album = album ?: header?.title
                year = header?.subtitle?.split('•')?.map { it.trim() }
                    ?.firstOrNull { it.matches(Regex("(?:19|20)[0-9]{2}")) }
            }
        }
        val stat = statistics.await().getOrNull()
        val ytmCredits = credits.await()
        (stat ?: SongInfo(failed = true)).copy(
            album = album,
            releaseYear = year,
            credits = ytmCredits.ifEmpty { stat?.credits.orEmpty() },
        ).let { it.copy(failed = it.failed || release.isFailure) }
    }

    private suspend fun fetchCredits(videoId: String): List<SongCredit> {
        // Direct credits browse: reliable for catalog tracks on YouTube Music.
        val direct = runCatching { parseCreditsPage(Innertube.browse("MPTC$videoId")) }.getOrDefault(emptyList())
        if (direct.isNotEmpty()) return direct
        val next = Innertube.next(videoId)
        val endpoint = findCreditsEndpoint(next, videoId) ?: return emptyList()
        val browseId = (endpoint["browseId"] as? JsonPrimitive)?.contentOrNull ?: return emptyList()
        val params = (endpoint["params"] as? JsonPrimitive)?.contentOrNull
        val page = Innertube.browse(browseId, params)
        return parseCreditsPage(page)
    }

    /**
     * Finds the credits browse endpoint in a `next` response. Prefers an endpoint
     * whose page type marks it as track credits, falling back to any menu
     * navigation whose text suggests credits.
     */
    internal fun findCreditsEndpoint(root: JsonElement, videoId: String): JsonObject? {
        fun JsonObject.pageType(): String =
            this["browseEndpointContextSupportedConfigs"]
                ?.let { it as? JsonObject }?.get("browseEndpointContextMusicConfig")
                ?.let { it as? JsonObject }?.get("pageType")
                ?.let { it as? JsonPrimitive }?.contentOrNull.orEmpty()

        fun isCreditsBrowse(browse: JsonObject): Boolean {
            val id = (browse["browseId"] as? JsonPrimitive)?.contentOrNull.orEmpty()
            return "CREDIT" in browse.pageType() || id.startsWith("MPTC")
        }

        val rows = objectsNamed(root, "playlistPanelVideoRenderer")
            .filter { (it["videoId"] as? JsonPrimitive)?.contentOrNull == videoId }
            .toList()
            .ifEmpty { objectsNamed(root, "playlistPanelVideoRenderer").toList() }
        val menuScopes = (rows + listOfNotNull(root as? JsonObject))
        for (scope in menuScopes) {
            val items = objectsNamed(scope, "menuNavigationItemRenderer").toList()
            val endpoint = items.firstNotNullOfOrNull { nav ->
                val browse = (nav["navigationEndpoint"] as? JsonObject)?.get("browseEndpoint") as? JsonObject
                    ?: return@firstNotNullOfOrNull null
                if (isCreditsBrowse(browse)) browse else null
            } ?: items.firstNotNullOfOrNull { nav ->
                val browse = (nav["navigationEndpoint"] as? JsonObject)?.get("browseEndpoint") as? JsonObject
                    ?: return@firstNotNullOfOrNull null
                if (nav.runsText().contains("credit", ignoreCase = true)) browse else null
            }
            if (endpoint != null) return endpoint
        }
        return objectsNamed(root, "browseEndpoint").firstOrNull(::isCreditsBrowse)
    }

    internal fun parseCreditsPage(root: JsonElement): List<SongCredit> {
        val credits = mutableListOf<SongCredit>()
        // dismissableDialogContentSectionRenderer: the song credits browse page (MPTC*)
        for (section in objectsNamed(root, "dismissableDialogContentSectionRenderer")) {
            val role = section["title"]?.runsText()?.trim().orEmpty()
            val names = splitNames(listOf(section["subtitle"]?.runsText().orEmpty()))
            if (role.isNotBlank() && names.isNotEmpty()) credits += SongCredit(role, names)
        }
        if (credits.isNotEmpty()) return credits.distinctBy { it.role.lowercase() to it.text.lowercase() }
        // musicResponsiveListItemRenderer rows: flex column 0 = role, 1+ = names
        for (item in objectsNamed(root, "musicResponsiveListItemRenderer")) {
            val flex = ((item["flexColumns"] as? JsonArray) ?: JsonArray(emptyList())).toList()
            val role = flex.getOrNull(0)?.rendererText()?.trim().orEmpty()
            val names = if (flex.size > 1) {
                flex.drop(1).flatMap { splitNames(listOf(it.rendererText())) }
            } else {
                splitNames(listOf(item["subtitle"]?.runsText().orEmpty()))
            }
            if (role.isNotBlank() && names.isNotEmpty()) credits += SongCredit(role, names)
        }
        if (credits.isNotEmpty()) return credits.distinctBy { it.role.lowercase() to it.text.lowercase() }
        // Fallback: shelf-based layouts
        for (shelf in objectsNamed(root, "musicShelfRenderer") + objectsNamed(root, "musicCarouselShelfRenderer")) {
            val header = shelf["header"] as? JsonObject
            val role = header?.runsText()?.trim().orEmpty()
            val contents = ((shelf["contents"] as? JsonArray) ?: JsonArray(emptyList())).toList()
            val names = contents.flatMap { c ->
                splitNames(listOf((c as? JsonObject)?.runsText().orEmpty()))
            }
            if (role.isNotBlank() && names.isNotEmpty()) credits += SongCredit(role, names)
        }
        return credits.distinctBy { it.role.lowercase() to it.text.lowercase() }
    }

    private fun JsonElement.rendererText(): String =
        objectsNamed(this, "text").firstNotNullOfOrNull { it.runsText().takeIf(String::isNotBlank) }
            ?: runsText()

    private fun JsonElement.runsText(): String = when (this) {
        is JsonPrimitive -> contentOrNull.orEmpty()
        is JsonArray -> joinToString("") { it.runsText() }
        is JsonObject -> (this["simpleText"] as? JsonPrimitive)?.contentOrNull
            ?: (this["runs"] as? JsonArray)?.joinToString("") { run ->
                ((run as? JsonObject)?.get("text") as? JsonPrimitive)?.contentOrNull.orEmpty()
            }
            ?: this["text"]?.runsText()
            ?: ""
    }

    private fun splitNames(strings: List<String>): List<String> {
        val joined = strings.joinToString("")
        if (joined.isBlank()) return emptyList()
        return joined.split(Regex("\\r?\\n+|\\s*[•·]\\s*|\\s*,\\s+(?=[\\p{Lu}\"'])"))
            .map { it.trim().trimEnd(',', '•', '·') }
            .filter { it.isNotBlank() }
            .ifEmpty { listOf(joined.trim()) }
    }

    private fun objectsNamed(root: JsonElement, name: String): Sequence<JsonObject> = sequence {
        when (root) {
            is JsonObject -> for ((key, value) in root) {
                if (key == name && value is JsonObject) yield(value)
                yieldAll(objectsNamed(value, name))
            }
            is JsonArray -> for (value in root) yieldAll(objectsNamed(value, name))
            else -> Unit
        }
    }

    private suspend fun <T> attempt(block: suspend () -> T): Result<T> = try {
        Result.success(block())
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        Result.failure(e)
    }
}

internal object SongInfoParser {
    internal data class ParsedWatchDetails(
        val info: SongInfo,
        val title: String?,
        val author: String?,
        val description: String?,
    )

    fun parse(html: String, videoId: String): SongInfo = parseDetailed(html, videoId).info

    fun parseDetailed(html: String, videoId: String): ParsedWatchDetails {
        val scripts = Jsoup.parse(html).select("script").map { it.data() }
        val player = scripts.firstNotNullOfOrNull { extract(it, "ytInitialPlayerResponse") }
            ?: error("Missing player metadata")
        val details = player.obj("videoDetails")
        check(details.str("videoId") == videoId) { "Metadata belongs to another track" }
        val data = scripts.firstNotNullOfOrNull { extract(it, "ytInitialData") }
        // Only the current video's primary renderer: recommendations also carry counts.
        val primary = data?.find("videoPrimaryInfoRenderer")?.firstOrNull()
        val oldLike = primary?.find("toggleButtonRenderer")?.firstOrNull {
            it.obj("defaultIcon").str("iconType") == "LIKE"
        }?.get("defaultText")?.text()
        val newLike = primary?.find("likeButtonViewModel")?.firstOrNull()
            ?.find("buttonViewModel")?.firstOrNull()?.str("title")
        val comments = data?.find("commentsHeaderRenderer")?.firstNotNullOfOrNull {
            it["countText"]?.text()?.withCount()
        }
            ?: data?.find("commentsEntryPointHeaderRenderer")?.firstOrNull()
                ?.get("commentCount")?.text()?.withCount()
            ?: data?.find("engagementPanelSectionListRenderer")?.firstOrNull {
                it.str("targetId") == "engagement-panel-comments-section" ||
                    it.str("panelIdentifier") == "engagement-panel-comments-section"
            }?.find("engagementPanelTitleHeaderRenderer")?.firstOrNull()
                ?.get("contextualInfo")?.text()?.withCount()
        val description = details.str("shortDescription")
        val info = SongInfo(
            releaseDate = releaseDate(description),
            views = details.str("viewCount")?.takeIf { it.toLongOrNull()?.let { n -> n >= 0 } == true },
            likes = (newLike ?: oldLike)?.withCount(),
            comments = comments,
            credits = parseMusicSectionCredits(data),
            failed = data == null,
        )
        return ParsedWatchDetails(
            info = info,
            title = details.str("title"),
            author = details.str("author"),
            description = description,
        )
    }

    private fun parseMusicSectionCredits(data: JsonObject?): List<SongCredit> {
        if (data == null) return emptyList()
        val sections = data.find("videoDescriptionMusicSectionRenderer")
        if (sections.isEmpty()) return emptyList()
        val credits = mutableListOf<SongCredit>()
        for (section in sections) {
            val rows = section.find("infoRowRenderer") + section.find("metadataRowRenderer") + section.find("premiumMetadataRowRenderer")
            for (row in rows) {
                val role = row["title"]?.text() ?: continue
                val values = listOfNotNull(
                    row["defaultMetadata"]?.text(),
                    row["expandedMetadata"]?.text(),
                    row["contents"]?.text(),
                    row["content"]?.text(),
                ).joinToString("").replace('\n', ' ').trim()
                val names = values.split(Regex("\\s*[•·]\\s*|\\s*,\\s*(?=[A-Z])"))
                    .map { it.trim() }
                    .filter { it.isNotBlank() }
                    .ifEmpty { listOf(values).filter { it.isNotBlank() } }
                if (role.isNotBlank() && names.isNotEmpty()) credits += SongCredit(role, names)
            }
            if (credits.isEmpty()) {
                for (lockup in section.find("carouselLockupRenderer")) {
                    for (row in lockup.find("infoRowRenderer")) {
                        val role = row["title"]?.text() ?: continue
                        val values = listOfNotNull(row["defaultMetadata"]?.text(), row["expandedMetadata"]?.text())
                            .joinToString("").trim()
                        if (role.isNotBlank() && values.isNotBlank()) credits += SongCredit(role, listOf(values))
                    }
                }
            }
        }
        return credits.distinctBy { it.role.lowercase() to it.text.lowercase() }
    }

    /** Catalogue uploads explicitly state this in their description. Upload/publish dates
     * describe the video and must never substitute for a recording's release date. */
    private fun releaseDate(description: String?): String? {
        val date = description?.lineSequence()?.firstNotNullOfOrNull { line ->
            Regex("Released on:\\s*(\\d{4}-\\d{2}-\\d{2})", RegexOption.IGNORE_CASE)
                .matchEntire(line.trim())?.groupValues?.get(1)
        } ?: return null
        return runCatching { LocalDate.parse(date).toString() }.getOrNull()
    }

    /** Balanced JSON extraction tolerates braces inside titles and trailing script statements. */
    private fun extract(script: String, name: String): JsonObject? {
        val assignment = Regex("(?:var\\s+)?${name}\\s*=\\s*").find(script) ?: return null
        val start = assignment.range.last + 1
        if (script.getOrNull(start) != '{') return null
        var depth = 0
        var quoted = false
        var escaped = false
        for (i in start until script.length) {
            val c = script[i]
            if (quoted) {
                if (escaped) escaped = false
                else if (c == '\\') escaped = true
                else if (c == '"') quoted = false
            } else when (c) {
                '"' -> quoted = true
                '{' -> depth++
                '}' -> if (--depth == 0) return runCatching {
                    Json.parseToJsonElement(script.substring(start, i + 1)) as? JsonObject
                }.getOrNull()
            }
        }
        return null
    }

    private fun JsonObject.obj(key: String) = this[key] as? JsonObject ?: JsonObject(emptyMap())
    private fun JsonObject.str(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull
    private fun String.withCount(): String? = takeIf { it.any(Char::isDigit) }
    private fun JsonElement.text(): String? = (this as? JsonObject)?.let {
        it.str("simpleText") ?: (it["runs"] as? JsonArray)?.joinToString("") { run ->
            (run as? JsonObject)?.str("text").orEmpty()
        }
    }?.takeIf { it.isNotBlank() }
    private fun JsonElement.find(key: String): List<JsonObject> = when (this) {
        is JsonObject -> listOfNotNull(this[key] as? JsonObject) + values.flatMap { it.find(key) }
        is JsonArray -> flatMap { it.find(key) }
        else -> emptyList()
    }
}
