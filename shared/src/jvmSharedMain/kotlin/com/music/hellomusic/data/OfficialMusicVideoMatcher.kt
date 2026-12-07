package com.music.hellomusic.data

import com.music.hellomusic.data.model.Song
import com.music.hellomusic.data.sources.TrackMatcher
import java.text.Normalizer
import java.util.Locale
import kotlin.math.abs

/**
 * Strict official music video verification and scoring engine for Android / JVM.
 *
 * Accuracy is prioritized over availability: random related videos, fan edits,
 * lyric videos, covers, remixes, live clips, promos/teasers, movie scenes,
 * jukeboxes, Topic audio tracks, wrong-artist songs with identical titles, and
 * conflicting dubbed languages (e.g. Telugu vs Hindi/Tamil) are strictly rejected.
 */
object OfficialMusicVideoMatcher {

    enum class SourceTier(val bonus: Int) {
        OFFICIAL_COUNTERPART(46),
        OFFICIAL_LABEL_OR_STUDIO(40),
        OFFICIAL_ARTIST(34),
        OFFICIAL_DISTRIBUTOR(30),
    }

    data class VideoCandidate(
        val videoId: String,
        val title: String,
        val channel: String,
        val durationSec: Int? = null,
        val isOfficialCounterpart: Boolean = false,
        val song: Song? = null,
    )

    data class VerifiedVideo(
        val videoId: String,
        val title: String,
        val channel: String,
        val tier: SourceTier,
        val confidence: Int,
        val durationSec: Int? = null,
        val song: Song? = null,
    )

    const val MIN_CONFIDENCE = 70

    private val OFFICIAL_LABELS_AND_STUDIOS = listOf(
        // Pan-India & Hindi
        "t series", "tseries", "sony music", "sony music india", "sony music south",
        "zee music", "zee music company", "saregama", "tips official", "tips music",
        "yrf", "yash raj films", "dharma productions", "red chillies entertainment",
        "eros now", "times music", "panorama music", "junglee music", "viacom18",
        "jio studios", "maddock films", "bhansali productions", "t series bhakti",
        // Telugu (Tollywood)
        "aditya music", "lahari music", "mango music", "madhura audio", "shreyas music",
        "silly monks music", "dvv entertainment", "geetha arts", "mythri movie makers",
        "sithara entertainments", "vyjayanthi", "uv creations", "sri venkateswara creations",
        "annapurna studios", "haarika hassine", "arka media", "konidela production",
        "saregama telugu", "t series telugu", "sony music telugu",
        // Tamil (Kollywood)
        "sun tv", "sun music", "sun pictures", "think music", "think music india",
        "lyca productions", "red giant movies", "divo music", "wunderbar films",
        "seven screen studio", "raaj kamal films", "ags entertainment",
        "saregama tamil", "t series tamil",
        // Malayalam (Mollywood)
        "muzik247", "muzik 247", "satyam videos", "aashirvad cinemas", "wayfarer films",
        "anwar rasheed entertainments", "prithviraj productions", "weekend blockbusters",
        "saregama malayalam", "t series malayalam", "manorama music", "millennium audios",
        // Kannada (Sandalwood)
        "anand audio", "mrt music", "hombale films", "prk audio", "paramvah studios",
        "d beats", "a2 music", "saregama kannada", "t series kannada",
        // Punjabi
        "speed records", "white hill music", "desi melodies", "famous studios",
        "humble music", "jass records", "lokdhun punjabi", "t series apna punjab",
        "saregama punjabi", "geet mp3", "brown town music", "dm desi melodies",
        // Bengali
        "svf music", "svf", "windows production", "eskay movies", "saregama bengali",
        "surinder films", "zee bangla", "asha audio",
        // Marathi
        "everest marathi", "video palace", "fountain music", "sagarika music",
        "zee music marathi", "rajshri marathi", "saregama marathi", "ultra marathi",
        // International labels & distributors
        "vevo", "atlantic records", "republic records", "interscope", "columbia records",
        "warner records", "universal music", "rca records", "capitol records",
        "def jam", "island records", "parlophone", "polydor", "epic records",
        "bmg", "empire", "hybe labels", "smtown", "jyp entertainment", "yg entertainment",
        "fueled by ramen", "spinnin records", "monstercat", "ultra music", "armada music",
        "sony music entertainment", "warner music", "virgin music", "believe music",
    )

    private val OFFICIAL_DISTRIBUTORS = listOf(
        "vevo", "believe", "onerpm", "the orchard", "ingrooves", "awal", "empire distribution",
        "kobalt", "sony music", "universal music", "warner music", "cd baby",
    )

    private val UNOFFICIAL_CHANNEL_MARKERS = Regex(
        "\\b(?:fan\\s*club|fan\\s*page|fan\\s*made|edits?|lyrics?|lyric\\s*video|karaoke|covers?|reaction|status|whatsapp|lofi|lo-?fi|slowed|reverb|8d|3d|nightcore|dj\\s*remix|mashup|parody|spoof|tribute|unofficial|shorts|clips?|scenes?|ringtones?|bgm\\s*world)\\b",
        RegexOption.IGNORE_CASE,
    )

    private val ALWAYS_REJECT_TITLE_PATTERNS = listOf(
        Regex("\\blyric(?:s|al)?\\b", RegexOption.IGNORE_CASE),
        Regex("\\bwith\\s+lyrics\\b", RegexOption.IGNORE_CASE),
        Regex("\\bkaraoke\\b", RegexOption.IGNORE_CASE),
        Regex("\\binstrumental\\b", RegexOption.IGNORE_CASE),
        Regex("\\bcover\\b", RegexOption.IGNORE_CASE),
        Regex("\\breact(?:ion|s|ing)?\\b", RegexOption.IGNORE_CASE),
        Regex("\\bmashup\\b", RegexOption.IGNORE_CASE),
        Regex("\\bmedley\\b", RegexOption.IGNORE_CASE),
        Regex("\\blo[\\s-]?fi\\b", RegexOption.IGNORE_CASE),
        Regex("\\bslowed\\b", RegexOption.IGNORE_CASE),
        Regex("\\breverb\\b", RegexOption.IGNORE_CASE),
        Regex("\\b(?:8d|3d)\\s*audio\\b", RegexOption.IGNORE_CASE),
        Regex("\\bnightcore\\b", RegexOption.IGNORE_CASE),
        Regex("\\bwhatsapp\\s*status\\b", RegexOption.IGNORE_CASE),
        Regex("\\bstatus\\s*video\\b", RegexOption.IGNORE_CASE),
        Regex("#?shorts\\b", RegexOption.IGNORE_CASE),
        Regex("\\bfan[\\s-]?(?:made|edit|video)\\b", RegexOption.IGNORE_CASE),
        Regex("\\bamv\\b", RegexOption.IGNORE_CASE),
        Regex("\\btutorial\\b", RegexOption.IGNORE_CASE),
        Regex("\\b(?:piano|guitar|violin|flute)\\s*(?:version|cover|tutorial|lesson)\\b", RegexOption.IGNORE_CASE),
        Regex("\\bdance\\s*(?:cover|choreography|performance|practice|reel)\\b", RegexOption.IGNORE_CASE),
        Regex("\\bmaking\\s+of\\b|\\bmaking\\b", RegexOption.IGNORE_CASE),
        Regex("\\bbehind\\s+the\\s+scenes\\b|\\bbts\\b", RegexOption.IGNORE_CASE),
        Regex("\\binterview\\b", RegexOption.IGNORE_CASE),
        Regex("\\btrailer\\b", RegexOption.IGNORE_CASE),
        Regex("\\bteaser\\b", RegexOption.IGNORE_CASE),
        Regex("\\bpromo\\b", RegexOption.IGNORE_CASE),
        Regex("\\bglimpse\\b", RegexOption.IGNORE_CASE),
        Regex("\\bsneak\\s*peek\\b", RegexOption.IGNORE_CASE),
        Regex("\\bmovie\\s*scene\\b|\\bcomedy\\s*scene\\b|\\bfight\\s*scene\\b|\\bclimax\\s*scene\\b", RegexOption.IGNORE_CASE),
        Regex("\\bfull\\s*movie\\b", RegexOption.IGNORE_CASE),
        Regex("\\bofficial\\s*audio\\b", RegexOption.IGNORE_CASE),
        Regex("\\baudio\\s*(?:only|song|jukebox|launch|event)\\b", RegexOption.IGNORE_CASE),
        Regex("\\bjukebox\\b", RegexOption.IGNORE_CASE),
        Regex("\\bfull\\s*album\\b|\\ball\\s+songs\\b|\\bback\\s+to\\s+back\\b", RegexOption.IGNORE_CASE),
        Regex("\\bnon[\\s-]?stop\\b", RegexOption.IGNORE_CASE),
        Regex("\\bchipmunk\\b", RegexOption.IGNORE_CASE),
        Regex("\\bbass\\s*boosted\\b", RegexOption.IGNORE_CASE),
        Regex("\\bsped\\s*up\\b|\\bspeed\\s*up\\b", RegexOption.IGNORE_CASE),
        Regex("\\b1\\s*hour\\b|\\b10\\s*hours?\\b", RegexOption.IGNORE_CASE),
        Regex("\\bparody\\b|\\bspoof\\b|\\bmeme\\b", RegexOption.IGNORE_CASE),
        Regex("\\btribute\\b", RegexOption.IGNORE_CASE),
        Regex("\\b(?:female|male|sad)\\s+version\\b", RegexOption.IGNORE_CASE),
        Regex("\\breprise\\b", RegexOption.IGNORE_CASE),
    )

    private val CONDITIONAL_EDITION_RULES = listOf(
        Regex("\\bremix\\b", RegexOption.IGNORE_CASE) to Regex("\\bremix\\b", RegexOption.IGNORE_CASE),
        Regex("\\blive\\b|\\bconcert\\b|\\bstage\\s*performance\\b", RegexOption.IGNORE_CASE) to
            Regex("\\blive\\b|\\bconcert\\b|\\bunplugged\\b", RegexOption.IGNORE_CASE),
        Regex("\\bunplugged\\b|\\bacoustic\\b", RegexOption.IGNORE_CASE) to
            Regex("\\bunplugged\\b|\\bacoustic\\b", RegexOption.IGNORE_CASE),
    )

    private val OFFICIAL_VIDEO_SIGNALS = listOf(
        Regex("\\bofficial\\s+music\\s+video\\b", RegexOption.IGNORE_CASE),
        Regex("\\bofficial\\s+video\\b", RegexOption.IGNORE_CASE),
        Regex("\\bfull\\s+video\\s+song\\b", RegexOption.IGNORE_CASE),
        Regex("\\bvideo\\s+song\\b", RegexOption.IGNORE_CASE),
        Regex("\\bofficial\\s+mv\\b", RegexOption.IGNORE_CASE),
        Regex("\\(\\s*official\\s+video\\s*\\)", RegexOption.IGNORE_CASE),
        Regex("\\[\\s*official\\s+video\\s*\\]", RegexOption.IGNORE_CASE),
    )

    private val LANGUAGE_WORDS = listOf(
        "telugu", "hindi", "tamil", "malayalam", "kannada", "punjabi", "bengali", "marathi", "english",
    )

    private val SCRIPT_LANGUAGES = listOf(
        "telugu" to Regex("[\\u0C00-\\u0C7F]"),
        "hindi" to Regex("[\\u0900-\\u097F]"),
        "tamil" to Regex("[\\u0B80-\\u0BFF]"),
        "malayalam" to Regex("[\\u0D00-\\u0D7F]"),
        "kannada" to Regex("[\\u0C80-\\u0CFF]"),
        "bengali" to Regex("[\\u0980-\\u09FF]"),
        "punjabi" to Regex("[\\u0A00-\\u0A7F]"),
    )

    private val BRACKET_CREDITS_REGEX = Regex(
        "\\s*[(\\[](?:from|feat\\.?|ft\\.?|featuring|with|prod\\.?|official|original|lyrics?|audio|music\\s+video|video|visuali[sz]er|telugu|hindi|tamil|malayalam|kannada|punjabi|bengali|marathi|english|original\\s+motion\\s+picture\\s+soundtrack|motion\\s+picture\\s+soundtrack|soundtrack|ost|deluxe(?:\\s+edition)?|expanded(?:\\s+edition)?|single|ep)\\b[^)\\]]*[)\\]]",
        RegexOption.IGNORE_CASE,
    )

    private val TRAILING_SUFFIX_REGEX = Regex(
        "\\s+-\\s*(?:single|ep|telugu|hindi|tamil|malayalam|kannada|punjabi|bengali|marathi)\\b.*$",
        RegexOption.IGNORE_CASE,
    )

    private val ARTIST_SPLIT = Regex("\\s*(?:,|&|×|/|\\bfeat\\.?\\b|\\bft\\.?\\b|\\bfeaturing\\b|\\bwith\\b|\\band\\b)\\s*", RegexOption.IGNORE_CASE)

    private val STOP_WORDS = setOf(
        "the", "a", "an", "of", "from", "in", "on", "to", "and", "feat", "ft", "song", "video", "official", "full", "hd", "4k",
    )

    internal fun normalizeForMatch(text: String): String {
        val decomposed = Normalizer.normalize(text, Normalizer.Form.NFD)
        val strippedDiacritics = decomposed.replace(Regex("[\\u0300-\\u036F]+"), "")
        return strippedDiacritics
            .lowercase(Locale.ROOT)
            .replace(Regex("[^\\p{L}\\p{M}\\p{N}\\s]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    internal fun cleanCoreTitle(text: String): String =
        text.replace(BRACKET_CREDITS_REGEX, "")
            .replace(TRAILING_SUFFIX_REGEX, "")
            .replace(Regex("\\s+"), " ")
            .trim()

    internal fun splitArtistNames(artist: String): List<String> =
        artist.split(ARTIST_SPLIT)
            .map(::normalizeForMatch)
            .filter { it.length >= 2 }
            .distinct()

    internal fun detectLanguageTag(text: String, ignoreTitleWords: String = ""): String? {
        val lower = text.lowercase(Locale.ROOT)
        val ignored = ignoreTitleWords.lowercase(Locale.ROOT)
        for (lang in LANGUAGE_WORDS) {
            if (ignored.isNotBlank() && Regex("\\b$lang\\b", RegexOption.IGNORE_CASE).containsMatchIn(ignored)) {
                continue
            }
            if (lang == "english") {
                if (Regex("(?:[(\\[|/-]\\s*english\\b|\\benglish\\s+(?:version|dub|song|video|sub)\\b)", RegexOption.IGNORE_CASE)
                        .containsMatchIn(lower)
                ) {
                    return "english"
                }
                continue
            }
            if (Regex("\\b$lang\\b", RegexOption.IGNORE_CASE).containsMatchIn(lower)) {
                return lang
            }
        }
        for ((lang, rx) in SCRIPT_LANGUAGES) {
            if (rx.containsMatchIn(text)) return lang
        }
        return null
    }

    /** Whole-word match across normalized space-separated tokens so "king" never matches "making". */
    internal fun containsWholeTerm(haystack: String, needle: String): Boolean {
        if (haystack.isBlank() || needle.isBlank()) return false
        val escaped = Regex.escape(needle)
        return Regex("(?:^| )$escaped(?: |$)").containsMatchIn(haystack)
    }

    private fun significantTokens(text: String): List<String> {
        val norm = normalizeForMatch(cleanCoreTitle(text))
        if (norm.isBlank()) return emptyList()
        val all = norm.split(' ').filter { it.isNotBlank() }
        val filtered = all.filterNot { it in STOP_WORDS }
        return filtered.ifEmpty { all }
    }

    /**
     * Classifies the candidate's channel strictly. Returns null for empty,
     * unofficial, fan, lyrics, status, or unverified random channels.
     */
    internal fun classifyOfficialChannel(channel: String, queryArtist: String): SourceTier? {
        val trimmed = channel.trim()
        if (trimmed.isEmpty()) return null
        if (trimmed.endsWith(" - Topic", ignoreCase = true)) return null
        if (UNOFFICIAL_CHANNEL_MARKERS.containsMatchIn(trimmed)) return null

        val normChannel = normalizeForMatch(trimmed)
        if (normChannel.length < 2) return null

        if (trimmed.lowercase(Locale.ROOT).endsWith("vevo")) {
            return SourceTier.OFFICIAL_LABEL_OR_STUDIO
        }
        if (OFFICIAL_LABELS_AND_STUDIOS.any { label ->
                normChannel == label || containsWholeTerm(normChannel, label)
            }
        ) {
            return SourceTier.OFFICIAL_LABEL_OR_STUDIO
        }

        // Exact artist channel match ONLY (never empty string or fan club)
        val wantedArtists = splitArtistNames(queryArtist)
        val channelCore = normChannel.removeSuffix(" official").removeSuffix(" music").removeSuffix(" vevo").trim()
        if (wantedArtists.any { a ->
                a.length >= 2 && (normChannel == a || channelCore == a || normChannel == "${a}vevo")
            }
        ) {
            return SourceTier.OFFICIAL_ARTIST
        }

        if (OFFICIAL_DISTRIBUTORS.any { d -> normChannel == d || containsWholeTerm(normChannel, d) }) {
            return SourceTier.OFFICIAL_DISTRIBUTOR
        }

        return null
    }

    private fun hasDisqualifyingMarker(candidateTitle: String, candidateChannel: String, queryTitle: String): Boolean {
        for (rx in ALWAYS_REJECT_TITLE_PATTERNS) {
            if (rx.containsMatchIn(candidateTitle) && !rx.containsMatchIn(queryTitle)) return true
        }
        if (UNOFFICIAL_CHANNEL_MARKERS.containsMatchIn(candidateChannel)) return true
        val combined = "$candidateTitle $candidateChannel"
        for ((pattern, allowedIfQueryMatches) in CONDITIONAL_EDITION_RULES) {
            if (pattern.containsMatchIn(combined) && !allowedIfQueryMatches.containsMatchIn(queryTitle)) return true
        }
        return false
    }

    /**
     * Strictly scores and verifies whether [candidate] is the exact official music
     * video for [song]. Returns null whenever any verification gate fails.
     */
    fun scoreCandidate(
        candidate: VideoCandidate,
        song: Song,
        expectedLanguage: String? = null,
    ): VerifiedVideo? {
        if (candidate.videoId.isBlank() || candidate.title.isBlank()) return null
        if (candidate.videoId == song.videoId) return null

        // 1. Disqualify Topic audio tracks, lyric videos, covers, fan edits, promos, teasers, remixes, live clips
        if (candidate.channel.trim().endsWith(" - Topic", ignoreCase = true)) return null
        if (hasDisqualifyingMarker(candidate.title, candidate.channel, song.title)) return null

        // 2. Language conflict guard (Pan-India dubbed versions: Telugu vs Hindi vs Tamil vs Malayalam etc.)
        val cleanSongTitle = cleanCoreTitle(song.title)
        val wantLang = expectedLanguage?.lowercase(Locale.ROOT)
            ?: detectLanguageTag("${song.title} ${song.albumName.orEmpty()}", cleanSongTitle)
        val candLang = detectLanguageTag("${candidate.title} ${candidate.channel}", cleanSongTitle)
        if (wantLang != null && candLang != null && wantLang != candLang) return null

        // 3. Official channel / rights-holder authenticity gate (mandatory!)
        val channelTier = classifyOfficialChannel(candidate.channel, song.artist)
        val effectiveTier = when {
            candidate.isOfficialCounterpart && !UNOFFICIAL_CHANNEL_MARKERS.containsMatchIn(candidate.channel) ->
                SourceTier.OFFICIAL_COUNTERPART
            channelTier != null -> channelTier
            else -> return null
        }

        // 4. Original audio duration check (reject <60s teasers/promos and oversized movie scenes/compilations)
        val songSec = TrackMatcher.secondsOf(song.durationText)
        val candSec = candidate.durationSec
        if (candSec != null && candSec > 0) {
            if (candSec < 60) return null
            if (songSec != null && songSec > 60) {
                if (candSec < (songSec * 0.65).toInt()) return null
                if (candSec > maxOf((songSec * 1.65).toInt(), songSec + 135)) return null
            }
        }

        // 5. Whole-word exact title verification
        val wantCore = normalizeForMatch(cleanSongTitle)
        val candNorm = normalizeForMatch(candidate.title)
        val wantTokens = significantTokens(song.title)
        if (wantCore.isBlank() || candNorm.isBlank() || wantTokens.isEmpty()) return null

        val exactPhrase = containsWholeTerm(candNorm, wantCore)
        val matchedTokens = wantTokens.count { containsWholeTerm(candNorm, it) }
        val coverage = matchedTokens.toDouble() / wantTokens.size.toDouble()

        // 6. Artist / Movie-Album identity gate (never match on title alone!)
        val candCombined = normalizeForMatch("${candidate.title} ${candidate.channel}")
        val wantedArtists = splitArtistNames(song.artist)
        val artistMatched = wantedArtists.any { a -> containsWholeTerm(candCombined, a) }

        val cleanAlbum = song.albumName?.let { normalizeForMatch(cleanCoreTitle(it)) }.orEmpty()
        val albumPrimary = song.albumName
            ?.let { cleanCoreTitle(it).split(Regex("\\s*(?::|–|—|\\s-\\s)\\s*")).firstOrNull() }
            ?.let(::normalizeForMatch)
            .orEmpty()
        val albumMatched = (cleanAlbum.length >= 3 && cleanAlbum != wantCore && containsWholeTerm(candCombined, cleanAlbum)) ||
            (albumPrimary.length >= 4 && albumPrimary != wantCore && albumPrimary != cleanAlbum && containsWholeTerm(candCombined, albumPrimary))

        if (!exactPhrase && coverage < 0.85 && !(candidate.isOfficialCounterpart && artistMatched)) return null
        if (!candidate.isOfficialCounterpart && !artistMatched && !albumMatched) return null

        // 7. Composite verified confidence score
        var score = if (exactPhrase) 34 else (coverage * 24).toInt()
        if (artistMatched) score += 20
        if (albumMatched) score += 16
        score += effectiveTier.bonus

        if (OFFICIAL_VIDEO_SIGNALS.any { it.containsMatchIn(candidate.title) }) {
            score += 14
        }

        if (songSec != null && candSec != null && songSec > 0 && candSec > 0) {
            val diff = abs(candSec - songSec)
            score += when {
                diff <= 30 -> 12
                diff <= 80 -> 6
                else -> -6
            }
        }

        if (wantLang != null && candLang != null && wantLang == candLang) {
            score += 8
        }

        if (score < MIN_CONFIDENCE) return null

        return VerifiedVideo(
            videoId = candidate.videoId,
            title = candidate.title,
            channel = candidate.channel,
            tier = effectiveTier,
            confidence = score.coerceAtMost(100),
            durationSec = candSec,
            song = candidate.song,
        )
    }

    /** Selects the highest-confidence strictly verified official music video, or null if none qualifies. */
    fun selectBest(
        candidates: Collection<VideoCandidate>,
        song: Song,
        expectedLanguage: String? = null,
    ): VerifiedVideo? = candidates
        .mapNotNull { scoreCandidate(it, song, expectedLanguage) }
        .maxByOrNull { it.confidence }

    /** Builds focused official music video search queries using exact song title, artist, album/movie, and language. */
    fun buildOfficialVideoQueries(song: Song, language: String? = null): List<String> {
        val title = cleanCoreTitle(song.title)
        if (title.isBlank()) return emptyList()
        val primaryArtist = song.artist.split(ARTIST_SPLIT).firstOrNull()?.trim().orEmpty()
        val albumPrimary = song.albumName
            ?.let { cleanCoreTitle(it).split(Regex("\\s*(?::|–|—|\\s-\\s)\\s*")).firstOrNull()?.trim() }
            ?.takeIf { it.isNotBlank() && normalizeForMatch(it) != normalizeForMatch(title) }
            .orEmpty()
        val lang = language?.trim()?.takeIf { it.isNotBlank() }
            ?: detectLanguageTag("${song.title} ${song.albumName.orEmpty()}", title).orEmpty()

        return buildList {
            listOf(title, primaryArtist, albumPrimary, lang, "official music video")
                .filter { it.isNotBlank() }
                .joinToString(" ")
                .takeIf { it.isNotBlank() }
                ?.let(::add)
            listOf(title, primaryArtist, albumPrimary, "official video song")
                .filter { it.isNotBlank() }
                .joinToString(" ")
                .takeIf { it.isNotBlank() }
                ?.let(::add)
        }.distinct()
    }
}
