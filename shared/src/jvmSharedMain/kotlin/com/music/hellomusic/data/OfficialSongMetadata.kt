package com.music.hellomusic.data

import com.music.hellomusic.data.model.Song
import com.music.hellomusic.data.sources.TrackMatcher
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs

const val OFFICIAL_RELEASE_DATE_UNAVAILABLE = "Release date not officially confirmed."
const val OFFICIAL_CREDIT_UNAVAILABLE = "Official credit unavailable."

enum class MetadataSourceKind(val priority: Int) {
    YOUTUBE_DDEX(1),
    YOUTUBE_MUSIC_CREDITS(2),
    OFFICIAL_LABEL_CREDITS(3),
    APPLE_MUSIC(4),
    MUSICBRAINZ(5),
}

enum class MetadataCompleteness { COMPLETE, PARTIAL }

data class MetadataSourceRef(
    val kind: MetadataSourceKind,
    val name: String,
    val referenceId: String,
    val url: String? = null,
    val verifiedAt: Long = System.currentTimeMillis(),
)

/**
 * Complete, officially verified song metadata model (all 15 required categories).
 * Any field not backed by an authoritative source stays null/empty — never fabricated.
 */
data class OfficialSongMetadata(
    val trackId: String,
    val title: String,
    /** Strict ISO `YYYY-MM-DD` official original release date, or null if not officially confirmed. */
    val releaseDate: String? = null,
    val releaseYear: Int? = null,
    val singers: List<String> = emptyList(),
    val composers: List<String> = emptyList(),
    val lyricists: List<String> = emptyList(),
    val musicDirectors: List<String> = emptyList(),
    val albumOrMovie: String? = null,
    val language: String? = null,
    val recordLabel: String? = null,
    val productionHouse: String? = null,
    val featuringArtists: List<String> = emptyList(),
    val genre: String? = null,
    val durationSec: Int? = null,
    val musicProducers: List<String> = emptyList(),
    val arrangersProgrammers: List<String> = emptyList(),
    val isrc: String? = null,
    val releaseVersion: String = "Original",
    val views: String? = null,
    val likes: String? = null,
    val comments: String? = null,
    val sources: List<MetadataSourceRef> = emptyList(),
    val verifiedAt: Long = System.currentTimeMillis(),
    val completeness: MetadataCompleteness = MetadataCompleteness.PARTIAL,
    val failed: Boolean = false,
) {
    val formattedReleaseDate: String? get() = OfficialMetadataParser.formatReleaseDate(releaseDate)
    val formattedDuration: String? get() = OfficialMetadataParser.formatDuration(durationSec)
}

internal data class PartialOfficialMetadata(
    val title: String? = null,
    val releaseDate: String? = null,
    val releaseYear: Int? = null,
    val singers: List<String> = emptyList(),
    val composers: List<String> = emptyList(),
    val lyricists: List<String> = emptyList(),
    val musicDirectors: List<String> = emptyList(),
    val albumOrMovie: String? = null,
    val language: String? = null,
    val recordLabel: String? = null,
    val productionHouse: String? = null,
    val featuringArtists: List<String> = emptyList(),
    val genre: String? = null,
    val durationSec: Int? = null,
    val musicProducers: List<String> = emptyList(),
    val arrangersProgrammers: List<String> = emptyList(),
    val isrc: String? = null,
    val source: MetadataSourceRef,
)

/**
 * Pure, deterministic parser, validator, matcher, and merger for official song
 * metadata across YouTube DDEX, YTM credits, Official Label descriptions,
 * Apple Music / iTunes, and MusicBrainz.
 */
object OfficialMetadataParser {

    private val DISPLAY_DATE_FMT = DateTimeFormatter.ofPattern("dd MMMM yyyy", Locale.ENGLISH)

    private val LANGUAGE_MAP = mapOf(
        "tel" to "Telugu", "te" to "Telugu", "telugu" to "Telugu", "tollywood" to "Telugu",
        "hin" to "Hindi", "hi" to "Hindi", "hindi" to "Hindi", "bollywood" to "Hindi",
        "tam" to "Tamil", "ta" to "Tamil", "tamil" to "Tamil", "kollywood" to "Tamil",
        "mal" to "Malayalam", "ml" to "Malayalam", "malayalam" to "Malayalam", "mollywood" to "Malayalam",
        "kan" to "Kannada", "kn" to "Kannada", "kannada" to "Kannada", "sandalwood" to "Kannada",
        "pan" to "Punjabi", "pa" to "Punjabi", "punjabi" to "Punjabi",
        "ben" to "Bengali", "bn" to "Bengali", "bengali" to "Bengali", "bangla" to "Bengali",
        "mar" to "Marathi", "mr" to "Marathi", "marathi" to "Marathi",
        "guj" to "Gujarati", "gu" to "Gujarati", "gujarati" to "Gujarati",
        "ori" to "Odia", "odia" to "Odia",
        "asm" to "Assamese", "assamese" to "Assamese",
        "urd" to "Urdu", "ur" to "Urdu", "urdu" to "Urdu",
        "eng" to "English", "en" to "English", "english" to "English",
        "kor" to "Korean", "ko" to "Korean", "korean" to "Korean", "k-pop" to "Korean",
        "jpn" to "Japanese", "ja" to "Japanese", "japanese" to "Japanese", "j-pop" to "Japanese",
        "spa" to "Spanish", "es" to "Spanish", "spanish" to "Spanish",
        "fra" to "French", "fre" to "French", "fr" to "French", "french" to "French",
        "por" to "Portuguese", "pt" to "Portuguese", "portuguese" to "Portuguese",
        "ara" to "Arabic", "ar" to "Arabic", "arabic" to "Arabic",
    )

    private val SCRIPT_LANGS = listOf(
        "Telugu" to Regex("[\\u0C00-\\u0C7F]"),
        "Hindi" to Regex("[\\u0900-\\u097F]"),
        "Tamil" to Regex("[\\u0B80-\\u0BFF]"),
        "Malayalam" to Regex("[\\u0D00-\\u0D7F]"),
        "Kannada" to Regex("[\\u0C80-\\u0CFF]"),
        "Punjabi" to Regex("[\\u0A00-\\u0A7F]"),
        "Bengali" to Regex("[\\u0980-\\u09FF]"),
        "Gujarati" to Regex("[\\u0A80-\\u0AFF]"),
        "Korean" to Regex("[\\uAC00-\\uD7AF]"),
        "Japanese" to Regex("[\\u3040-\\u30FF]"),
    )

    private val PRODUCTION_COMPANY_HINT = Regex(
        "\\b(?:productions?|pictures|films|studios?|entertainments?|creations?|cinemas?|movies|banner|media\\s*works|blockbusters)\\b",
        RegexOption.IGNORE_CASE,
    )

    private val KNOWN_PRODUCTION_HOUSES = listOf(
        "dharma productions", "yash raj films", "hombale films", "mythri movie makers",
        "lyca productions", "sun pictures", "red giant movies", "dvv entertainment",
        "geetha arts", "sithara entertainments", "vyjayanthi", "aashirvad cinemas",
        "wayfarer films", "red chillies entertainment", "haarika", "uv creations",
        "sri venkateswara creations", "annapurna studios", "anwar rasheed entertainments",
        "weekend blockbusters", "paramvah studios", "xb film creators", "svf entertainment",
        "maddock films", "bhansali productions", "excel entertainment", "zee studios",
    )

    private val GENERIC_GENRES = setOf("music", "worldwide", "indian", "india")

    private val COMPILATION_MARKERS = listOf(
        "greatest hits", "best of", "top 10", "top 20", "top 50", "jukebox",
        "non-stop", "nonstop", "compilation", "playlist", "essentials", "super hits",
    )

    private val VERSION_CHECKS = listOf(
        "Remix" to Regex("\\bremix\\b", RegexOption.IGNORE_CASE),
        "Live" to Regex("\\blive\\b|\\bconcert\\b", RegexOption.IGNORE_CASE),
        "Unplugged" to Regex("\\bunplugged\\b", RegexOption.IGNORE_CASE),
        "Acoustic" to Regex("\\bacoustic\\b", RegexOption.IGNORE_CASE),
        "Reprise" to Regex("\\breprise\\b", RegexOption.IGNORE_CASE),
        "Instrumental" to Regex("\\binstrumental\\b|\\bkaraoke\\b", RegexOption.IGNORE_CASE),
        "Cover" to Regex("\\bcover\\b", RegexOption.IGNORE_CASE),
        "Slowed & Reverb" to Regex("\\bslowed\\b|\\breverb\\b|\\blo[\\s-]?fi\\b", RegexOption.IGNORE_CASE),
    )

    /** Strictly parses a complete calendar date (`YYYY-MM-DD` or ISO timestamp) — never fabricates day/month. */
    fun parseStrictIsoDate(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val match = Regex("^(\\d{4}-\\d{2}-\\d{2})(?:T.*)?$").matchEntire(raw.trim()) ?: return null
        val parsed = runCatching { LocalDate.parse(match.groupValues[1]) }.getOrNull() ?: return null
        val maxYear = LocalDate.now().year + 1
        if (parsed.year < 1900 || parsed.year > maxYear) return null
        return parsed.toString()
    }

    fun parseReleaseYear(raw: String?): Int? {
        if (raw.isNullOrBlank()) return null
        val match = Regex("\\b(19\\d{2}|20\\d{2})\\b").find(raw) ?: return null
        val year = match.groupValues[1].toIntOrNull() ?: return null
        val maxYear = LocalDate.now().year + 1
        return year.takeIf { it in 1900..maxYear }
    }

    /** Formats verified ISO `YYYY-MM-DD` strictly as `DD Month YYYY` (e.g., `10 November 2021`). */
    fun formatReleaseDate(isoDate: String?): String? {
        val valid = parseStrictIsoDate(isoDate) ?: return null
        return runCatching { LocalDate.parse(valid).format(DISPLAY_DATE_FMT) }.getOrNull()
    }

    fun formatDuration(durationSec: Int?): String? {
        if (durationSec == null || durationSec <= 0) return null
        val hours = durationSec / 3600
        val minutes = (durationSec % 3600) / 60
        val seconds = durationSec % 60
        return if (hours > 0) {
            "%d:%02d:%02d".format(Locale.US, hours, minutes, seconds)
        } else {
            "%d:%02d".format(Locale.US, minutes, seconds)
        }
    }

    fun normalizeLanguage(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val trimmed = raw.trim()
        val lower = trimmed.lowercase(Locale.ROOT)
        LANGUAGE_MAP[lower]?.let { return it }
        for ((k, v) in LANGUAGE_MAP) {
            if (k.length >= 4 && Regex("\\b$k\\b", RegexOption.IGNORE_CASE).containsMatchIn(lower)) return v
        }
        for ((lang, rx) in SCRIPT_LANGS) {
            if (rx.containsMatchIn(trimmed)) return lang
        }
        return null
    }

    fun detectReleaseVersion(title: String): String? =
        VERSION_CHECKS.firstOrNull { (_, rx) -> rx.containsMatchIn(title) }?.first

    fun extractFeaturingArtists(title: String, artistLine: String = ""): List<String> {
        val out = mutableListOf<String>()
        val patterns = listOf(
            Regex("[(\\[](?:feat\\.?|ft\\.?|featuring)\\s+([^)\\]]+)[)\\]]", RegexOption.IGNORE_CASE),
            Regex("\\b(?:feat\\.?|ft\\.?|featuring)\\s+([^()\\[\\]|–—-]+)$", RegexOption.IGNORE_CASE),
        )
        for (src in listOf(title, artistLine)) {
            for (rx in patterns) {
                rx.findAll(src).forEach { m ->
                    out += splitCreditNames(m.groupValues[1])
                }
            }
        }
        return dedupeNames(out)
    }

    fun splitCreditNames(raw: String): List<String> {
        val cleaned = raw
            .replace(Regex("\\s*\\((?:vocals?|singers?|composer|music|lyrics?|lyricist|arranger|programmer|producer|feat\\.?|ft\\.?)\\)\\s*", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\s+"), " ")
            .trim()
        if (cleaned.isBlank()) return emptyList()
        val parts = cleaned.split(Regex("\\s*(?:,|;|•|/|\\band\\b|\\b&\\b|\\bfeat\\.?\\b|\\bft\\.?\\b|\\bfeaturing\\b)\\s*", RegexOption.IGNORE_CASE))
        return dedupeNames(
            parts.map { it.trim().trim { ch -> ch in "-–—:|• " } }
                .filter { it.length >= 2 && !it.matches(Regex("^(?:n/a|none|unknown|various|na|-|—)$", RegexOption.IGNORE_CASE)) },
        )
    }

    fun dedupeNames(names: Collection<String>): List<String> {
        val map = LinkedHashMap<String, String>()
        for (raw in names) {
            val trimmed = raw.replace(Regex("\\s+"), " ").trim()
            if (trimmed.isBlank()) continue
            val key = OfficialMusicVideoMatcher.normalizeForMatch(trimmed)
            if (key.isBlank()) continue
            val existing = map[key]
            if (existing == null || richness(trimmed) > richness(existing)) {
                map[key] = trimmed
            }
        }
        return map.values.toList()
    }

    private fun richness(name: String): Double {
        var s = 0.0
        if (name.any(Char::isUpperCase) && name.any(Char::isLowerCase)) s += 4.0
        if (name.any { it.code > 127 }) s += 2.0
        if ('.' in name) s += 1.0
        s += (name.length / 20.0).coerceAtMost(3.0)
        return s
    }

    private fun cleanLabelName(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val cleaned = raw
            .replace(Regex("^[℗©(P)(C)\\s\\d,-]+", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\s*\\(under\\s+exclusive\\s+license[^)]*\\)", RegexOption.IGNORE_CASE), "")
            .replace(Regex(",\\s*a\\s+division\\s+of\\b.*$", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\s+"), " ")
            .trim()
        return cleaned.takeIf { it.length >= 2 }
    }

    private fun looksLikeProductionHouse(value: String): Boolean {
        val norm = OfficialMusicVideoMatcher.normalizeForMatch(value)
        return KNOWN_PRODUCTION_HOUSES.any { norm.contains(it) } || PRODUCTION_COMPANY_HINT.containsMatchIn(value)
    }

    fun isCompilationTitle(title: String?): Boolean {
        if (title.isNullOrBlank()) return false
        val lower = title.lowercase(Locale.ROOT)
        return COMPILATION_MARKERS.any { it in lower }
    }

    /**
     * Parses YouTube official auto-generated DDEX distribution blocks ("Provided to YouTube by ...")
     * OR verified official label / production house descriptions. Rejects unofficial/fan channels
     * and NEVER reads YouTube upload dates.
     */
    internal fun parseOfficialDescription(
        description: String?,
        channel: String?,
        videoId: String,
        trackTitle: String = "",
    ): PartialOfficialMetadata? {
        if (description.isNullOrBlank()) return null
        val isDdex = Regex("^Provided to YouTube by\\s+.+", setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE))
            .containsMatchIn(description) &&
            Regex("Auto-generated by YouTube\\.?", RegexOption.IGNORE_CASE).containsMatchIn(description)
        val channelName = channel?.trim().orEmpty()
        val isOfficialChannel = OfficialMusicVideoMatcher.classifyOfficialChannel(channelName, "") != null

        if (!isDdex && !isOfficialChannel) return null

        val lines = description.lineSequence().map { it.trim() }.toList()
        val singers = mutableListOf<String>()
        val composers = mutableListOf<String>()
        val lyricists = mutableListOf<String>()
        val musicDirectors = mutableListOf<String>()
        val musicProducers = mutableListOf<String>()
        val arrangers = mutableListOf<String>()
        val featuring = mutableListOf<String>()

        var title: String? = null
        var releaseDate: String? = null
        var releaseYear: Int? = null
        var albumOrMovie: String? = null
        var language: String? = null
        var recordLabel: String? = null
        var productionHouse: String? = null

        if (isDdex) {
            Regex("^Provided to YouTube by\\s+(.+)$", setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE))
                .find(description)?.groupValues?.get(1)?.let { recordLabel = cleanLabelName(it) }

            val nonEmpty = lines.filter { it.isNotBlank() }
            val idx = nonEmpty.indexOfFirst { it.startsWith("Provided to YouTube by ", ignoreCase = true) }
            if (idx >= 0) {
                val songLine = nonEmpty.getOrNull(idx + 1)
                if (songLine != null && '·' in songLine) {
                    val t = songLine.substringBefore('·').trim()
                    if (t.isNotBlank()) {
                        title = t
                        featuring += extractFeaturingArtists(t)
                    }
                }
                val albumLine = nonEmpty.getOrNull(idx + 2)
                if (albumLine != null &&
                    !albumLine.startsWith("℗") &&
                    !albumLine.startsWith("©") &&
                    !albumLine.startsWith("Released on:", ignoreCase = true) &&
                    !albumLine.startsWith("Auto-generated", ignoreCase = true) &&
                    ':' !in albumLine
                ) {
                    albumOrMovie = albumLine
                }
            }

            Regex("^℗\\s*(\\d{4})?\\s*(.+)$", RegexOption.MULTILINE).find(description)?.let { m ->
                releaseYear = parseReleaseYear(m.groupValues[1]) ?: releaseYear
                cleanLabelName(m.groupValues[2])?.let { recordLabel = it }
            }

            Regex("^Released on:\\s*(.+)$", setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE))
                .find(description)?.groupValues?.get(1)?.let { raw ->
                    releaseDate = parseStrictIsoDate(raw)
                    releaseYear = parseReleaseYear(raw) ?: releaseYear
                }
        }

        val ignoreLine = Regex(
            "^(?:video\\s+director|directed\\s+by|director|starring|cast|dop|cinematography|editor|choreography|choreographer|art\\s+director|costume|vfx|subscribe|follow|stream|listen|download|http|www\\.|#)",
            RegexOption.IGNORE_CASE,
        )

        val rules: List<Pair<String, Regex>> = listOf(
            "arranger" to Regex("^(?:music\\s+)?(?:arranger|arranged\\s*(?:&|and)\\s*programmed\\s*by|arranged\\s*by|programmer|music\\s+programmer|programmed\\s*by|rhythm\\s+programmer|additional\\s+programming|orchestration)\\s*[:\\-–—]\\s*(.+)$", RegexOption.IGNORE_CASE),
            "musicDirector" to Regex("^(?:music\\s+director|music\\s+direction)\\s*[:\\-–—]\\s*(.+)$", RegexOption.IGNORE_CASE),
            "musicProducer" to Regex("^(?:music\\s+producer|record\\s+producer|co-?producer|additional\\s+producer|vocal\\s+producer)\\s*[:\\-–—]\\s*(.+)$", RegexOption.IGNORE_CASE),
            "recordLabel" to Regex("^(?:music\\s+label|record\\s+label|label|audio\\s+on|music\\s+on|music\\s+partner)\\s*[:\\-–—]\\s*(.+)$", RegexOption.IGNORE_CASE),
            "productionHouse" to Regex("^(?:production\\s+house|production\\s+company|banner|produced\\s+under|studio|presented\\s+by)\\s*[:\\-–—]\\s*(.+)$", RegexOption.IGNORE_CASE),
            "producerGeneric" to Regex("^(?:producer|produced\\s+by)\\s*[:\\-–—]\\s*(.+)$", RegexOption.IGNORE_CASE),
            "composer" to Regex("^(?:music\\s+composer|composer|composed\\s*by|music\\s*by|music)\\s*[:\\-–—]\\s*(.+)$", RegexOption.IGNORE_CASE),
            "lyricist" to Regex("^(?:lyricist|lyrics\\s*by|lyrics|songwriter|words\\s*by)\\s*[:\\-–—]\\s*(.+)$", RegexOption.IGNORE_CASE),
            "singer" to Regex("^(?:singers?|vocalists?|lead\\s+vocals?|vocals?\\s*by|vocals?|playback\\s+singers?|sung\\s*by)\\s*[:\\-–—]\\s*(.+)$", RegexOption.IGNORE_CASE),
            "featuring" to Regex("^(?:featuring|featured\\s+artists?|feat\\.?)\\s*[:\\-–—]\\s*(.+)$", RegexOption.IGNORE_CASE),
            "albumOrMovie" to Regex("^(?:movie\\s+name|album\\s+name|movie|film|album)\\s*[:\\-–—]\\s*(.+)$", RegexOption.IGNORE_CASE),
            "language" to Regex("^(?:language|song\\s+language)\\s*[:\\-–—]\\s*(.+)$", RegexOption.IGNORE_CASE),
            "songTitle" to Regex("^(?:song\\s+name|song\\s+title|song|track)\\s*[:\\-–—]\\s*(.+)$", RegexOption.IGNORE_CASE),
        )

        for (line in lines) {
            if (line.isBlank() || line.length > 260 || ignoreLine.containsMatchIn(line)) continue
            for ((role, rx) in rules) {
                val m = rx.matchEntire(line) ?: continue
                val value = m.groupValues[1].trim()
                if (value.isBlank() || value.startsWith("http", ignoreCase = true)) break
                when (role) {
                    "singer" -> singers += splitCreditNames(value)
                    "composer" -> composers += splitCreditNames(value)
                    "musicDirector" -> musicDirectors += splitCreditNames(value)
                    "lyricist" -> lyricists += splitCreditNames(value)
                    "musicProducer" -> musicProducers += splitCreditNames(value)
                    "producerGeneric" -> if (looksLikeProductionHouse(value)) {
                        if (productionHouse == null) productionHouse = value
                    } else if (isDdex) {
                        musicProducers += splitCreditNames(value)
                    }
                    "arranger" -> arrangers += splitCreditNames(value)
                    "featuring" -> featuring += splitCreditNames(value)
                    "recordLabel" -> if (recordLabel == null) recordLabel = cleanLabelName(value)
                    "productionHouse" -> if (productionHouse == null) productionHouse = value
                    "albumOrMovie" -> if (albumOrMovie == null) albumOrMovie = value
                    "language" -> if (language == null) language = normalizeLanguage(value)
                    "songTitle" -> if (title == null) title = value
                }
                break
            }
        }

        if (productionHouse == null && isOfficialChannel && looksLikeProductionHouse(channelName)) {
            productionHouse = channelName
        }
        if (trackTitle.isNotBlank()) featuring += extractFeaturingArtists(trackTitle)

        val hasData = title != null || releaseDate != null || singers.isNotEmpty() || composers.isNotEmpty() ||
            lyricists.isNotEmpty() || musicDirectors.isNotEmpty() || musicProducers.isNotEmpty() ||
            arrangers.isNotEmpty() || albumOrMovie != null || language != null ||
            recordLabel != null || productionHouse != null
        if (!hasData) return null

        return PartialOfficialMetadata(
            title = title,
            releaseDate = if (isDdex) releaseDate else null,
            releaseYear = releaseYear,
            singers = dedupeNames(singers),
            composers = dedupeNames(composers),
            lyricists = dedupeNames(lyricists),
            musicDirectors = dedupeNames(musicDirectors),
            albumOrMovie = albumOrMovie,
            language = language,
            recordLabel = recordLabel,
            productionHouse = productionHouse,
            featuringArtists = dedupeNames(featuring),
            musicProducers = dedupeNames(musicProducers),
            arrangersProgrammers = dedupeNames(arrangers),
            source = MetadataSourceRef(
                kind = if (isDdex) MetadataSourceKind.YOUTUBE_DDEX else MetadataSourceKind.OFFICIAL_LABEL_CREDITS,
                name = if (isDdex) {
                    "Official Distribution Metadata (${recordLabel ?: "YouTube Music"})"
                } else {
                    "Official Channel Credits ($channelName)"
                },
                referenceId = videoId,
                url = "https://www.youtube.com/watch?v=$videoId",
            ),
        )
    }

    /** Maps YouTube Music's `MPTC*` official song-credits rows into strictly separated credit categories. */
    internal fun parseYtmCredits(credits: List<SongCredit>, videoId: String): PartialOfficialMetadata? {
        if (credits.isEmpty()) return null
        val singers = mutableListOf<String>()
        val composers = mutableListOf<String>()
        val lyricists = mutableListOf<String>()
        val musicDirectors = mutableListOf<String>()
        val producers = mutableListOf<String>()
        val arrangers = mutableListOf<String>()
        var recordLabel: String? = null

        for (credit in credits) {
            val role = credit.role.trim().lowercase(Locale.ROOT)
            val names = credit.names.flatMap(::splitCreditNames)
            if (names.isEmpty()) continue
            when {
                "lyric" in role -> lyricists += names
                "music director" in role -> musicDirectors += names
                "composer" in role || "composed by" in role -> composers += names
                "arrang" in role || "program" in role -> arrangers += names
                "produc" in role -> producers += names
                "vocal" in role || "singer" in role || "performed by" in role -> singers += names
                "written by" in role || "songwriter" in role -> {
                    // Preserve songwriter attribution without confusing with music director
                    if (lyricists.isEmpty()) lyricists += names
                }
                "provided by" in role || "label" in role || "source" in role -> {
                    if (recordLabel == null) recordLabel = cleanLabelName(credit.text)
                }
            }
        }

        if (singers.isEmpty() && composers.isEmpty() && lyricists.isEmpty() &&
            musicDirectors.isEmpty() && producers.isEmpty() && arrangers.isEmpty() && recordLabel == null
        ) return null

        return PartialOfficialMetadata(
            singers = dedupeNames(singers),
            composers = dedupeNames(composers),
            lyricists = dedupeNames(lyricists),
            musicDirectors = dedupeNames(musicDirectors),
            musicProducers = dedupeNames(producers),
            arrangersProgrammers = dedupeNames(arrangers),
            recordLabel = recordLabel,
            source = MetadataSourceRef(
                kind = MetadataSourceKind.YOUTUBE_MUSIC_CREDITS,
                name = "YouTube Music Official Song Credits",
                referenceId = "MPTC$videoId",
            ),
        )
    }

    /** Strict multi-factor track match preventing cross-song, wrong-artist, dubbed-language, or remix collisions. */
    fun matchesCandidate(
        song: Song,
        candidateTitle: String,
        candidateArtists: List<String>,
        candidateAlbum: String? = null,
        candidateLanguage: String? = null,
        candidateDurationSec: Int? = null,
        candidateIsrc: String? = null,
        queryIsrc: String? = null,
        expectedLanguage: String? = null,
    ): Int? {
        if (!queryIsrc.isNullOrBlank() && !candidateIsrc.isNullOrBlank()) {
            val q = queryIsrc.filter(Char::isLetterOrDigit).uppercase(Locale.ROOT)
            val c = candidateIsrc.filter(Char::isLetterOrDigit).uppercase(Locale.ROOT)
            if (q.isNotEmpty() && q == c) return 100
        }
        if (isCompilationTitle(candidateAlbum)) return null

        // Release version guard
        if (detectReleaseVersion(song.title) != detectReleaseVersion(candidateTitle)) return null

        // Language conflict guard
        val cleanTitle = OfficialMusicVideoMatcher.cleanCoreTitle(song.title)
        val wantLang = normalizeLanguage(expectedLanguage)
            ?: OfficialMusicVideoMatcher.detectLanguageTag("${song.title} ${song.albumName.orEmpty()}", cleanTitle)?.let(::normalizeLanguage)
        val candLang = normalizeLanguage(candidateLanguage)
            ?: OfficialMusicVideoMatcher.detectLanguageTag("$candidateTitle ${candidateAlbum.orEmpty()}", cleanTitle)?.let(::normalizeLanguage)
        if (wantLang != null && candLang != null && wantLang != candLang) return null

        // Title match
        val wantNorm = OfficialMusicVideoMatcher.normalizeForMatch(cleanTitle)
        val candNorm = OfficialMusicVideoMatcher.normalizeForMatch(OfficialMusicVideoMatcher.cleanCoreTitle(candidateTitle))
        if (wantNorm.isBlank() || candNorm.isBlank()) return null
        val exactTitle = wantNorm == candNorm
        val wantTokens = wantNorm.split(' ').filter { it.isNotBlank() }
        val candTokens = candNorm.split(' ').filter { it.isNotBlank() }
        val overlap = wantTokens.count { it in candTokens }.toDouble() / wantTokens.size.coerceAtLeast(1)
        val reverseOverlap = candTokens.count { it in wantTokens }.toDouble() / candTokens.size.coerceAtLeast(1)
        if (!exactTitle && (overlap < 0.88 || reverseOverlap < 0.72)) return null

        // Artist match (mandatory!)
        val wantArtists = OfficialMusicVideoMatcher.splitArtistNames(song.artist)
        val candArtists = candidateArtists.flatMap { OfficialMusicVideoMatcher.splitArtistNames(it) }
        val artistMatches = wantArtists.count { w ->
            candArtists.any { c ->
                c == w || (w.length >= 4 && OfficialMusicVideoMatcher.containsWholeTerm(c, w)) ||
                    (c.length >= 4 && OfficialMusicVideoMatcher.containsWholeTerm(w, c))
            }
        }
        if (wantArtists.isNotEmpty() && artistMatches == 0) return null

        // Distinct album/movie agreement check
        val qAlbum = song.albumName?.let { OfficialMusicVideoMatcher.normalizeForMatch(OfficialMusicVideoMatcher.cleanCoreTitle(it)) }.orEmpty()
        val qAlbumPrim = song.albumName?.let {
            OfficialMusicVideoMatcher.normalizeForMatch(
                OfficialMusicVideoMatcher.cleanCoreTitle(it).split(Regex("\\s*(?::|–|—|\\s-\\s)\\s*")).firstOrNull().orEmpty(),
            )
        }.orEmpty()
        val cAlbum = candidateAlbum?.let { OfficialMusicVideoMatcher.normalizeForMatch(OfficialMusicVideoMatcher.cleanCoreTitle(it)) }.orEmpty()
        val cAlbumPrim = candidateAlbum?.let {
            OfficialMusicVideoMatcher.normalizeForMatch(
                OfficialMusicVideoMatcher.cleanCoreTitle(it).split(Regex("\\s*(?::|–|—|\\s-\\s)\\s*")).firstOrNull().orEmpty(),
            )
        }.orEmpty()

        val qHasAlbum = qAlbum.length >= 3 && qAlbum != wantNorm
        val cHasAlbum = cAlbum.length >= 3 && cAlbum != candNorm
        var albumBonus = 0
        if (qHasAlbum && cHasAlbum) {
            val albumMatched = qAlbum == cAlbum ||
                (qAlbumPrim.length >= 3 && cAlbumPrim.length >= 3 && qAlbumPrim == cAlbumPrim) ||
                (qAlbumPrim.length >= 4 && OfficialMusicVideoMatcher.containsWholeTerm(cAlbum, qAlbumPrim)) ||
                (cAlbumPrim.length >= 4 && OfficialMusicVideoMatcher.containsWholeTerm(qAlbum, cAlbumPrim))
            if (!albumMatched) return null
            albumBonus = 18
        }

        // Duration sanity check
        val songSec = TrackMatcher.secondsOf(song.durationText)
        if (songSec != null && candidateDurationSec != null && songSec > 30 && candidateDurationSec > 30) {
            if (abs(songSec - candidateDurationSec) > 45) return null
        }

        val score = (if (exactTitle) 45 else 32) + (artistMatches * 18).coerceAtMost(30) + albumBonus +
            (if (wantLang != null && wantLang == candLang) 8 else 0)
        return score.takeIf { it >= 60 }?.coerceAtMost(100)
    }

    /** Parses a verified MusicBrainz recording JSON detail object with artist/work relationships. */
    internal fun parseMusicBrainzRecording(detail: JsonObject): PartialOfficialMetadata? {
        val recId = detail.str("id") ?: return null
        val title = detail.str("title") ?: return null

        val singers = mutableListOf<String>()
        val composers = mutableListOf<String>()
        val lyricists = mutableListOf<String>()
        val musicDirectors = mutableListOf<String>()
        val producers = mutableListOf<String>()
        val arrangers = mutableListOf<String>()
        val featuring = mutableListOf<String>()
        var language: String? = null

        var nextFeatured = false
        for (raw in detail.arr("artist-credit")) {
            val obj = raw as? JsonObject ?: continue
            val name = obj.str("name") ?: obj.obj("artist").str("name")
            val join = obj.str("joinphrase").orEmpty()
            if (!name.isNullOrBlank() && nextFeatured) featuring += name
            nextFeatured = Regex("\\b(?:feat\\.?|ft\\.?|featuring)\\b", RegexOption.IGNORE_CASE).containsMatchIn(join)
        }

        for (raw in detail.arr("relations")) {
            val rel = raw as? JsonObject ?: continue
            val type = rel.str("type")?.lowercase(Locale.ROOT).orEmpty()
            val artist = rel.obj("artist").str("name")
            if (!artist.isNullOrBlank()) {
                when (type) {
                    "vocal", "lead vocals", "vocals" -> singers += artist
                    "producer", "co-producer", "executive producer" -> producers += artist
                    "arranger", "instrument arranger", "vocal arranger", "programming", "orchestrator" -> arrangers += artist
                    "conductor", "music director" -> musicDirectors += artist
                }
            }
            val work = rel["work"] as? JsonObject ?: continue
            if (language == null) {
                val rawLang = work.str("language")
                    ?: work.arr("languages").firstNotNullOfOrNull { (it as? JsonPrimitive)?.contentOrNull }
                language = normalizeLanguage(rawLang)
            }
            for (wRaw in work.arr("relations")) {
                val wRel = wRaw as? JsonObject ?: continue
                val wType = wRel.str("type")?.lowercase(Locale.ROOT).orEmpty()
                val wArtist = wRel.obj("artist").str("name") ?: continue
                when (wType) {
                    "composer" -> composers += wArtist
                    "lyricist" -> lyricists += wArtist
                    "writer" -> {
                        if (composers.isEmpty()) composers += wArtist
                        if (lyricists.isEmpty()) lyricists += wArtist
                    }
                    "arranger" -> arrangers += wArtist
                }
            }
        }

        val dates = mutableListOf<String>()
        parseStrictIsoDate(detail.str("first-release-date"))?.let(dates::add)
        var year = parseReleaseYear(detail.str("first-release-date"))
        var albumOrMovie: String? = null
        var recordLabel: String? = null

        for (rawRel in detail.arr("releases")) {
            val rel = rawRel as? JsonObject ?: continue
            val status = rel.str("status")
            if (!status.isNullOrBlank() && !status.equals("Official", ignoreCase = true)) continue
            val relTitle = rel.str("title").orEmpty()
            val secTypes = rel.obj("release-group").arr("secondary-types")
                .mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.lowercase(Locale.ROOT) }
            if ("compilation" in secTypes || isCompilationTitle(relTitle)) continue

            parseStrictIsoDate(rel.str("date"))?.let(dates::add)
            parseReleaseYear(rel.str("date"))?.let { y -> if (year == null || y < year) year = y }

            if (albumOrMovie == null && relTitle.isNotBlank() &&
                OfficialMusicVideoMatcher.normalizeForMatch(relTitle) != OfficialMusicVideoMatcher.normalizeForMatch(title)
            ) {
                albumOrMovie = relTitle
            }

            if (recordLabel == null) {
                for (liRaw in rel.arr("label-info")) {
                    val lName = (liRaw as? JsonObject)?.obj("label")?.str("name")
                    if (!lName.isNullOrBlank() && !lName.equals("[no label]", ignoreCase = true)) {
                        recordLabel = lName
                        break
                    }
                }
            }
        }

        val earliestDate = dates.minOrNull()
        val isrc = detail.arr("isrcs").firstNotNullOfOrNull { (it as? JsonPrimitive)?.contentOrNull }
        val genre = detail.arr("genres")
            .mapNotNull { (it as? JsonObject)?.str("name") }
            .firstOrNull { it.lowercase(Locale.ROOT) !in GENERIC_GENRES }
        val lengthMs = (detail["length"] as? JsonPrimitive)?.longOrNull
        val durationSec = lengthMs?.takeIf { it > 0 }?.let { (it / 1000L).toInt() }

        return PartialOfficialMetadata(
            title = title,
            releaseDate = earliestDate,
            releaseYear = year,
            singers = dedupeNames(singers),
            composers = dedupeNames(composers),
            lyricists = dedupeNames(lyricists),
            musicDirectors = dedupeNames(musicDirectors),
            albumOrMovie = albumOrMovie,
            language = language,
            recordLabel = recordLabel,
            featuringArtists = dedupeNames(featuring),
            genre = genre,
            durationSec = durationSec,
            musicProducers = dedupeNames(producers),
            arrangersProgrammers = dedupeNames(arrangers),
            isrc = isrc,
            source = MetadataSourceRef(
                kind = MetadataSourceKind.MUSICBRAINZ,
                name = "MusicBrainz Official Recording & Work Credits",
                referenceId = recId,
                url = "https://musicbrainz.org/recording/$recId",
            ),
        )
    }

    /** Merges verified partials with strict role separation and earliest verified official release date. */
    internal fun merge(
        song: Song,
        partials: List<PartialOfficialMetadata>,
        views: String? = null,
        likes: String? = null,
        comments: String? = null,
        fallbackAlbum: String? = null,
        fallbackYear: Int? = null,
        failed: Boolean = false,
    ): OfficialSongMetadata {
        val sorted = partials.sortedBy { it.source.kind.priority }

        val title = sorted.firstOrNull { it.source.kind == MetadataSourceKind.YOUTUBE_DDEX && !it.title.isNullOrBlank() }?.title
            ?: sorted.firstOrNull { it.source.kind == MetadataSourceKind.APPLE_MUSIC && !it.title.isNullOrBlank() }?.title
            ?: sorted.firstOrNull { it.source.kind == MetadataSourceKind.MUSICBRAINZ && !it.title.isNullOrBlank() }?.title
            ?: song.title.trim()

        // Earliest verified official song release date (strict YYYY-MM-DD; never YouTube upload date!)
        val releaseDate = sorted
            .filter { it.source.kind != MetadataSourceKind.OFFICIAL_LABEL_CREDITS }
            .mapNotNull { parseStrictIsoDate(it.releaseDate) }
            .minOrNull()

        val releaseYear = parseReleaseYear(releaseDate)
            ?: sorted.mapNotNull { it.releaseYear ?: parseReleaseYear(it.releaseDate) }.minOrNull()
            ?: fallbackYear

        val composers = dedupeNames(sorted.flatMap { it.composers })
        val lyricists = dedupeNames(sorted.flatMap { it.lyricists })
        val musicDirectors = dedupeNames(sorted.flatMap { it.musicDirectors })
        val producers = dedupeNames(sorted.flatMap { it.musicProducers })
        val arrangers = dedupeNames(sorted.flatMap { it.arrangersProgrammers })
        val featuring = dedupeNames(sorted.flatMap { it.featuringArtists } + extractFeaturingArtists(song.title, song.artist))

        // Singers: strictly prefer explicit role-labeled vocalists; if falling back to Apple performers,
        // strip pure composers/music directors when other vocalists exist so roles are never confused.
        val explicitSingers = dedupeNames(
            sorted.filter { it.source.kind != MetadataSourceKind.APPLE_MUSIC }.flatMap { it.singers },
        )
        val singers = if (explicitSingers.isNotEmpty()) {
            explicitSingers
        } else {
            val appleSingers = dedupeNames(
                sorted.filter { it.source.kind == MetadataSourceKind.APPLE_MUSIC }.flatMap { it.singers },
            )
            val nonSingerKeys = (composers + musicDirectors + lyricists)
                .mapTo(HashSet()) { OfficialMusicVideoMatcher.normalizeForMatch(it) }
            val filtered = appleSingers.filter { OfficialMusicVideoMatcher.normalizeForMatch(it) !in nonSingerKeys }
            filtered.ifEmpty { appleSingers }
        }

        val albumOrMovie = sorted.firstNotNullOfOrNull { it.albumOrMovie?.takeIf(String::isNotBlank) }
            ?: fallbackAlbum?.takeIf(String::isNotBlank)
            ?: song.albumName?.takeIf(String::isNotBlank)

        val language = sorted.firstOrNull { it.source.kind == MetadataSourceKind.MUSICBRAINZ }?.language
            ?: sorted.firstOrNull { it.source.kind == MetadataSourceKind.YOUTUBE_DDEX }?.language
            ?: sorted.firstOrNull { it.source.kind == MetadataSourceKind.OFFICIAL_LABEL_CREDITS }?.language
            ?: sorted.firstOrNull { it.source.kind == MetadataSourceKind.APPLE_MUSIC }?.language
            ?: OfficialMusicVideoMatcher.detectLanguageTag(
                "${song.title} ${albumOrMovie.orEmpty()}",
                OfficialMusicVideoMatcher.cleanCoreTitle(song.title),
            )?.let(::normalizeLanguage)

        val recordLabel = sorted.firstOrNull { it.source.kind == MetadataSourceKind.YOUTUBE_DDEX }?.recordLabel
            ?: sorted.firstOrNull { it.source.kind == MetadataSourceKind.YOUTUBE_MUSIC_CREDITS }?.recordLabel
            ?: sorted.firstOrNull { it.source.kind == MetadataSourceKind.OFFICIAL_LABEL_CREDITS }?.recordLabel
            ?: sorted.firstOrNull { it.source.kind == MetadataSourceKind.APPLE_MUSIC }?.recordLabel
            ?: sorted.firstOrNull { it.source.kind == MetadataSourceKind.MUSICBRAINZ }?.recordLabel

        val productionHouse = sorted.firstNotNullOfOrNull { it.productionHouse?.takeIf(String::isNotBlank) }

        val genre = sorted.firstOrNull { it.source.kind == MetadataSourceKind.APPLE_MUSIC }?.genre
            ?: sorted.firstNotNullOfOrNull { it.genre?.takeIf(String::isNotBlank) }

        val durationSec = sorted.firstOrNull { it.source.kind == MetadataSourceKind.APPLE_MUSIC }?.durationSec
            ?: sorted.firstNotNullOfOrNull { it.durationSec?.takeIf { d -> d > 0 } }
            ?: TrackMatcher.secondsOf(song.durationText)

        val isrc = sorted.firstNotNullOfOrNull { it.isrc?.takeIf(String::isNotBlank) }
        val releaseVersion = detectReleaseVersion(song.title) ?: "Original"
        val sources = sorted.map { it.source }

        val completeness = if (
            releaseDate != null &&
            singers.isNotEmpty() &&
            (composers.isNotEmpty() || lyricists.isNotEmpty()) &&
            recordLabel != null
        ) {
            MetadataCompleteness.COMPLETE
        } else {
            MetadataCompleteness.PARTIAL
        }

        return OfficialSongMetadata(
            trackId = song.videoId,
            title = title,
            releaseDate = releaseDate,
            releaseYear = releaseYear,
            singers = singers,
            composers = composers,
            lyricists = lyricists,
            musicDirectors = musicDirectors,
            albumOrMovie = albumOrMovie,
            language = language,
            recordLabel = recordLabel,
            productionHouse = productionHouse,
            featuringArtists = featuring,
            genre = genre,
            durationSec = durationSec,
            musicProducers = producers,
            arrangersProgrammers = arrangers,
            isrc = isrc,
            releaseVersion = releaseVersion,
            views = views,
            likes = likes,
            comments = comments,
            sources = sources,
            completeness = completeness,
            failed = failed && sources.isEmpty(),
        )
    }

    fun canonicalCacheKey(song: Song, isrc: String? = null): String {
        if (!isrc.isNullOrBlank()) return "isrc:${isrc.filter(Char::isLetterOrDigit).uppercase(Locale.ROOT)}"
        val title = OfficialMusicVideoMatcher.normalizeForMatch(OfficialMusicVideoMatcher.cleanCoreTitle(song.title))
        val artist = OfficialMusicVideoMatcher.splitArtistNames(song.artist).firstOrNull().orEmpty()
        val album = song.albumName?.let { OfficialMusicVideoMatcher.normalizeForMatch(OfficialMusicVideoMatcher.cleanCoreTitle(it)) }.orEmpty()
        val version = (detectReleaseVersion(song.title) ?: "original").lowercase(Locale.ROOT)
        return "song:$title|$artist|$album|$version"
    }

    private fun JsonObject.obj(key: String): JsonObject = this[key] as? JsonObject ?: JsonObject(emptyMap())
    private fun JsonObject.arr(key: String): List<JsonElement> = (this[key] as? JsonArray)?.toList().orEmpty()
    private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull?.takeIf(String::isNotBlank)
}
