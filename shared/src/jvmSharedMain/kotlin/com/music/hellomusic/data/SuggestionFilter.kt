package com.music.hellomusic.data

import com.music.hellomusic.data.model.HomeShelf
import com.music.hellomusic.data.model.KeyedMix
import com.music.hellomusic.data.model.MoodGenreSection
import com.music.hellomusic.data.model.SearchResult
import com.music.hellomusic.data.model.ShelfItem
import com.music.hellomusic.data.model.Song

/**
 * Excludes Christianity / Gospel / Worship tracks, playlists, categories, and shelves
 * from direct app suggestions (Home, Explore, Quick Picks, Moods & Genres, Mixed For You,
 * AutoPlay/Radio, and unprompted search suggestions) while avoiding false positives on
 * secular music (e.g. "Take Me to Church", "Christian Nodal", "Christina Aguilera").
 */
object SuggestionFilter {

    private val CHRISTIAN_TEXT_PATTERNS: List<Regex> = listOf(
        // Explicit Christianity / Gospel / Worship terms
        Regex("""\bchristianity\b""", RegexOption.IGNORE_CASE),
        Regex(
            """\bchristian\s+(?:song|songs|music|worship|praise|gospel|devotional|hymn|hymns|hits|mix|playlist|album|choir|band|rock|pop|rap|contemporary|melody|melodies|telugu|hindi|tamil|malayalam|kannada|punjabi|bengali|marathi|english)\b""",
            RegexOption.IGNORE_CASE,
        ),
        Regex(
            """\b(?:telugu|hindi|tamil|malayalam|kannada|punjabi|bengali|marathi|english|new|latest|best|top|superhit|hit|contemporary|modern|indian)\s+christian\b""",
            RegexOption.IGNORE_CASE,
        ),
        Regex("""\bgospel\b""", RegexOption.IGNORE_CASE),
        Regex("""\bworship\b""", RegexOption.IGNORE_CASE),
        Regex("""\bpraise\s*(?:&|and)\s*worship\b""", RegexOption.IGNORE_CASE),
        Regex("""\bpraise\s+the\s+lord\b""", RegexOption.IGNORE_CASE),
        Regex("""\bjesus\b""", RegexOption.IGNORE_CASE),
        Regex("""\bchrist\b""", RegexOption.IGNORE_CASE),
        Regex("""\bmessiah\b""", RegexOption.IGNORE_CASE),
        Regex("""\bhosanna\b""", RegexOption.IGNORE_CASE),
        Regex("""\bhallelujah\b""", RegexOption.IGNORE_CASE),
        Regex("""\balleluia\b""", RegexOption.IGNORE_CASE),
        Regex("""\bhalleluiah\b""", RegexOption.IGNORE_CASE),
        Regex("""\byahweh\b""", RegexOption.IGNORE_CASE),
        Regex("""\bjehovah\b""", RegexOption.IGNORE_CASE),
        Regex("""\bholy\s+spirit\b""", RegexOption.IGNORE_CASE),
        Regex("""\bcalvary\b""", RegexOption.IGNORE_CASE),
        Regex("""\bgolgotha\b""", RegexOption.IGNORE_CASE),
        Regex("""\bhymn(?:s)?\b""", RegexOption.IGNORE_CASE),
        Regex("""\bpsalm(?:s)?\b""", RegexOption.IGNORE_CASE),
        Regex("""\bbible\s+(?:song|songs|verse|verses|story|stories)\b""", RegexOption.IGNORE_CASE),
        Regex("""\bsunday\s+(?:worship|school|service|church)\b""", RegexOption.IGNORE_CASE),
        Regex("""\bchurch\s+(?:song|songs|worship|music|choir|hymn|hymns|praise)\b""", RegexOption.IGNORE_CASE),
        Regex("""\bministr(?:y|ies)\b""", RegexOption.IGNORE_CASE),
        Regex("""\bccm\b""", RegexOption.IGNORE_CASE),

        // Indian regional Christian song & ministry markers
        Regex("""\byesayya(?:a)?\b""", RegexOption.IGNORE_CASE),
        Regex("""\byesaiah\b""", RegexOption.IGNORE_CASE),
        Regex("""\byesu\b""", RegexOption.IGNORE_CASE),
        Regex("""\byeshu\b""", RegexOption.IGNORE_CASE),
        Regex("""\byeshua\b""", RegexOption.IGNORE_CASE),
        Regex("""\byesappa\b""", RegexOption.IGNORE_CASE),
        Regex("""\byesuve\b""", RegexOption.IGNORE_CASE),
        Regex("""\byesuvin\b""", RegexOption.IGNORE_CASE),
        Regex("""\biyesu\b""", RegexOption.IGNORE_CASE),
        Regex("""\beesho\b""", RegexOption.IGNORE_CASE),
        Regex("""\bkristhu\b""", RegexOption.IGNORE_CASE),
        Regex("""\bkristu\b""", RegexOption.IGNORE_CASE),
        Regex("""\bkreesthu\b""", RegexOption.IGNORE_CASE),
        Regex("""\bmasihi\b""", RegexOption.IGNORE_CASE),
        Regex("""\bmasih\s+(?:geet|song|songs|bhajan)\b""", RegexOption.IGNORE_CASE),
        Regex("""\bprabhu\s+yeshu\b""", RegexOption.IGNORE_CASE),
        Regex("""\bkhuda\s+yeshu\b""", RegexOption.IGNORE_CASE),
        Regex("""\bsiluva(?:lo)?\b""", RegexOption.IGNORE_CASE),
        Regex("""\bparishuddhatma\b""", RegexOption.IGNORE_CASE),
        Regex("""\bstotra\s+geethalu\b""", RegexOption.IGNORE_CASE),
        Regex("""\bstuthi\s+aradhana\b""", RegexOption.IGNORE_CASE),
        Regex("""\bcalvary\s+temple\b""", RegexOption.IGNORE_CASE),
        Regex("""\bhosanna\s+ministries\b""", RegexOption.IGNORE_CASE),

        // Well-known Christian / Gospel / Worship artists & collectives
        Regex("""\bhillsong\b""", RegexOption.IGNORE_CASE),
        Regex("""\belevation\s+worship\b""", RegexOption.IGNORE_CASE),
        Regex("""\bbethel\s+music\b""", RegexOption.IGNORE_CASE),
        Regex("""\bmaverick\s+city\b""", RegexOption.IGNORE_CASE),
        Regex("""\bcasting\s+crowns\b""", RegexOption.IGNORE_CASE),
        Regex("""\bchris\s+tomlin\b""", RegexOption.IGNORE_CASE),
        Regex("""\blauren\s+daigle\b""", RegexOption.IGNORE_CASE),
        Regex("""\bphil\s+wickham\b""", RegexOption.IGNORE_CASE),
        Regex("""\bbrandon\s+lake\b""", RegexOption.IGNORE_CASE),
        Regex("""\bplanetshakers\b""", RegexOption.IGNORE_CASE),
        Regex("""\bjesus\s+culture\b""", RegexOption.IGNORE_CASE),
        Regex("""\bkari\s+jobe\b""", RegexOption.IGNORE_CASE),
        Regex("""\bmatt\s+redman\b""", RegexOption.IGNORE_CASE),
        Regex("""\bdon\s+moen\b""", RegexOption.IGNORE_CASE),
        Regex("""\bsinach\b""", RegexOption.IGNORE_CASE),
        Regex("""\bkirk\s+franklin\b""", RegexOption.IGNORE_CASE),
        Regex("""\bcece\s+winans\b""", RegexOption.IGNORE_CASE),
        Regex("""\btasha\s+cobbs\b""", RegexOption.IGNORE_CASE),
        Regex("""\bmercyme\b""", RegexOption.IGNORE_CASE),
        Regex("""\btobymac\b""", RegexOption.IGNORE_CASE),
        Regex("""\bjeremy\s+camp\b""", RegexOption.IGNORE_CASE),
        Regex("""\bcory\s+asbury\b""", RegexOption.IGNORE_CASE),
        Regex("""\bnathaniel\s+bassey\b""", RegexOption.IGNORE_CASE),
        Regex("""\bdunsin\s+oyekan\b""", RegexOption.IGNORE_CASE),
        Regex("""\bmaranatha\s+music\b""", RegexOption.IGNORE_CASE),
        Regex("""\bintegrity\s+music\b""", RegexOption.IGNORE_CASE),
        Regex("""\bsheldon\s+bangera\b""", RegexOption.IGNORE_CASE),
        Regex("""\bamit\s+kamble\b""", RegexOption.IGNORE_CASE),
        Regex("""\bjohn\s+jebaraj\b""", RegexOption.IGNORE_CASE),
        Regex("""\bfr\.?\s*berchmans\b""", RegexOption.IGNORE_CASE),
        Regex("""\bgersson\s+edinbaro\b""", RegexOption.IGNORE_CASE),
        Regex("""\braj\s+prakash\s+paul\b""", RegexOption.IGNORE_CASE),
        Regex("""\bjoshua\s+shaik\b""", RegexOption.IGNORE_CASE),
        Regex("""\bdr\.?\s*p\.?\s*satish\s+kumar\b""", RegexOption.IGNORE_CASE),
        Regex("""\bankur\s+narula\b""", RegexOption.IGNORE_CASE),

        // Native Indic scripts (Telugu, Tamil, Malayalam, Hindi/Marathi, Kannada, Bengali, Punjabi)
        Regex("""యేసయ్య|యేసు|క్రీస్తు|క్రైస్తవ|హోసన్నా|పరిశుద్ధాత్మ|సిలువ|స్తుతి\s*ఆరాధన"""),
        Regex("""இயேசு|கிறிஸ்து|கிறிஸ்தவ|ஓசன்னா"""),
        Regex("""യേശു|ഈശോ|ക്രിസ്തു|ക്രിസ്തീയ"""),
        Regex("""यीशु|येशु|येशू|मसीह|मसीही|ईसाई|ख्रिस्त"""),
        Regex("""ಯೇಸು|ಕ್ರಿಸ್ತ|ಕ್ರೈಸ್ತ"""),
        Regex("""যীশু|খ্রীষ্ট|খ্রিস্ট|খ্রিস্টান"""),
        Regex("""ਯਿਸੂ|ਮਸੀਹ|ਈਸਾਈ"""),
    )

    private val CHRISTIAN_CATEGORY_PATTERN = Regex("""\bchristian(?:ity)?\b""", RegexOption.IGNORE_CASE)

    fun isExcludedChristianText(text: String?): Boolean {
        if (text.isNullOrBlank()) return false
        return CHRISTIAN_TEXT_PATTERNS.any { it.containsMatchIn(text) }
    }

    fun isExcludedChristianCategory(title: String?): Boolean {
        if (title.isNullOrBlank()) return false
        return CHRISTIAN_CATEGORY_PATTERN.containsMatchIn(title) || isExcludedChristianText(title)
    }

    fun isExcludedChristianSong(song: Song): Boolean {
        if (isExcludedChristianText(song.title)) return true
        if (isExcludedChristianText(song.artist)) return true
        if (isExcludedChristianText(song.albumName)) return true
        return song.artists.any { isExcludedChristianText(it.name) }
    }

    fun isExcludedChristianShelfItem(item: ShelfItem): Boolean =
        isExcludedChristianText(item.title) || isExcludedChristianText(item.subtitle)

    fun isExcludedChristianSearchResult(result: SearchResult): Boolean = when (result) {
        is SearchResult.TopTrack -> isExcludedChristianSong(result.song)
        is SearchResult.Track -> isExcludedChristianSong(result.song)
        is SearchResult.Browse -> isExcludedChristianCategory(result.item.title) ||
            isExcludedChristianText(result.item.subtitle)
    }

    fun filterSongs(songs: List<Song>): List<Song> =
        songs.filterNot(::isExcludedChristianSong)

    fun filterShelfItems(items: List<ShelfItem>): List<ShelfItem> =
        items.filterNot(::isExcludedChristianShelfItem)

    fun filterKeyedMixes(mixes: List<KeyedMix>): List<KeyedMix> =
        mixes.filterNot { isExcludedChristianCategory(it.englishTitle) || isExcludedChristianShelfItem(it.item) }

    fun filterShelves(shelves: List<HomeShelf>): List<HomeShelf> = shelves.mapNotNull { shelf ->
        if (isExcludedChristianCategory(shelf.title) || isExcludedChristianCategory(shelf.subtitle)) {
            return@mapNotNull null
        }
        val kept = shelf.items.filterNot(::isExcludedChristianShelfItem)
        if (kept.isEmpty()) null else shelf.copy(items = kept)
    }

    fun filterMoodAndGenres(sections: List<MoodGenreSection>): List<MoodGenreSection> = sections.mapNotNull { section ->
        if (isExcludedChristianCategory(section.title)) return@mapNotNull null
        val kept = section.items.filterNot { isExcludedChristianCategory(it.title) }
        if (kept.isEmpty()) null else section.copy(items = kept)
    }

    fun filterSearchSuggestionQueries(input: String, queries: List<String>): List<String> =
        if (isExcludedChristianCategory(input)) queries else queries.filterNot(::isExcludedChristianCategory)

    fun filterSearchTypeaheadResults(input: String, rows: List<SearchResult>): List<SearchResult> =
        if (isExcludedChristianCategory(input)) rows else rows.filterNot(::isExcludedChristianSearchResult)
}
