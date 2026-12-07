package com.music.hellomusic.data

import com.music.hellomusic.data.OfficialMusicVideoMatcher.SourceTier
import com.music.hellomusic.data.OfficialMusicVideoMatcher.VideoCandidate
import com.music.hellomusic.data.model.Song
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class OfficialMusicVideoMatcherTest {

    private fun song(
        id: String,
        title: String,
        artist: String,
        album: String? = null,
        duration: String = "3:34",
    ) = Song(
        videoId = id,
        title = title,
        artist = artist,
        thumbnailUrl = null,
        durationText = duration,
        albumName = album,
        isVideo = false,
    )

    @Test
    fun selectsVerifiedOfficialVideosAcrossAllNineIndustries() {
        data class Case(
            val industry: String,
            val song: Song,
            val language: String?,
            val candidates: List<VideoCandidate>,
            val expectedId: String,
            val expectedTier: SourceTier,
        )

        val cases = listOf(
            // 1. Telugu
            Case(
                industry = "Telugu",
                song = song("atv-naatu", "Naatu Naatu", "Rahul Sipligunj, Kaala Bhairava", "RRR (Original Motion Picture Soundtrack)", "3:34"),
                language = "telugu",
                candidates = listOf(
                    VideoCandidate("bad-lyric", "Naatu Naatu Lyrical Video (Telugu) | RRR", "Lahari Music | T-Series", 215),
                    VideoCandidate("bad-hindi", "Naatu Naatu Full Video Song (Hindi) | RRR", "T-Series", 216),
                    VideoCandidate("bad-fan", "Naatu Naatu Official Video | RRR", "Random Fan Channel", 216),
                    VideoCandidate("OsU0CGZoV8E", "Naatu Naatu Full Video Song (Telugu) | RRR | NTR, Ram Charan", "Lahari Music | T-Series", 217),
                ),
                expectedId = "OsU0CGZoV8E",
                expectedTier = SourceTier.OFFICIAL_LABEL_OR_STUDIO,
            ),
            // 2. Hindi
            Case(
                industry = "Hindi",
                song = song("atv-kesariya", "Kesariya", "Pritam, Arijit Singh", "Brahmāstra", "4:28"),
                language = "hindi",
                candidates = listOf(
                    VideoCandidate("bad-telugu", "Kesariya Full Video Song (Telugu) | Brahmāstra", "Sony Music South", 268),
                    VideoCandidate("bad-cover", "Kesariya Unplugged Cover | Arijit Singh", "Arijit Singh Fan Club", 250),
                    VideoCandidate("BddP6PYo2gs", "Kesariya - Brahmāstra | Pritam | Arijit Singh | Official Video", "Sony Music India", 270),
                ),
                expectedId = "BddP6PYo2gs",
                expectedTier = SourceTier.OFFICIAL_LABEL_OR_STUDIO,
            ),
            // 3. Tamil
            Case(
                industry = "Tamil",
                song = song("atv-hukum", "Hukum - Thalaivar Alappara", "Anirudh Ravichander, Super Subu", "Jailer", "3:27"),
                language = "tamil",
                candidates = listOf(
                    VideoCandidate("bad-teaser", "JAILER - Hukum Teaser | Superstar Rajinikanth", "Sun TV", 45),
                    VideoCandidate("bad-lyric", "JAILER - Hukum Lyric Video | Anirudh", "Sun TV", 208),
                    VideoCandidate("1F3hm6MfR1k", "JAILER - Hukum Thalaivar Alappara Video Song | Anirudh Ravichander", "Sun TV", 212),
                ),
                expectedId = "1F3hm6MfR1k",
                expectedTier = SourceTier.OFFICIAL_LABEL_OR_STUDIO,
            ),
            // 4. Malayalam
            Case(
                industry = "Malayalam",
                song = song("atv-illuminati", "Illuminati", "Sushin Shyam, Dabzee", "Aavesham", "3:32"),
                language = "malayalam",
                candidates = listOf(
                    VideoCandidate("bad-shorts", "Illuminati #Shorts | Aavesham", "Think Music India", 35),
                    VideoCandidate("tOM-nWPcR4U", "Illuminati Video Song | Aavesham | Sushin Shyam | Dabzee", "Think Music India", 221),
                ),
                expectedId = "tOM-nWPcR4U",
                expectedTier = SourceTier.OFFICIAL_LABEL_OR_STUDIO,
            ),
            // 5. Kannada
            Case(
                industry = "Kannada",
                song = song("atv-toofan", "Toofan", "Ravi Basrur, Sandesh Datta Naik", "K.G.F: Chapter 2", "3:35"),
                language = "kannada",
                candidates = listOf(
                    VideoCandidate("bad-hindi", "Toofan Video Song (Hindi) | KGF Chapter 2", "T-Series", 215),
                    VideoCandidate("kan-mv-toofan", "Toofan Full Video Song (Kannada) | K.G.F: Chapter 2 | Ravi Basrur", "Lahari Music", 218),
                ),
                expectedId = "kan-mv-toofan",
                expectedTier = SourceTier.OFFICIAL_LABEL_OR_STUDIO,
            ),
            // 6. Punjabi
            Case(
                industry = "Punjabi",
                song = song("atv-lover", "Lover", "Diljit Dosanjh", "MoonChild Era", "3:10"),
                language = "punjabi",
                candidates = listOf(
                    VideoCandidate("bad-slowed", "Lover (Slowed + Reverb) | Diljit Dosanjh", "Punjabi Lofi", 210),
                    VideoCandidate("pan-mv-lover", "Diljit Dosanjh - Lover (Official Music Video)", "Diljit Dosanjh", 196),
                ),
                expectedId = "pan-mv-lover",
                expectedTier = SourceTier.OFFICIAL_ARTIST,
            ),
            // 7. Bengali
            Case(
                industry = "Bengali",
                song = song("atv-bojh", "Bojhena Shey Bojhena", "Arijit Singh, Indraadip Dasgupta", "Bojhena Shey Bojhena", "4:15"),
                language = "bengali",
                candidates = listOf(
                    VideoCandidate("bad-karaoke", "Bojhena Shey Bojhena Karaoke", "Bangla Karaoke", 255),
                    VideoCandidate("ben-mv-bojh", "Bojhena Shey Bojhena | Full Video Song | Arijit Singh", "SVF Music", 260),
                ),
                expectedId = "ben-mv-bojh",
                expectedTier = SourceTier.OFFICIAL_LABEL_OR_STUDIO,
            ),
            // 8. Marathi
            Case(
                industry = "Marathi",
                song = song("atv-zingaat", "Zingaat", "Ajay-Atul", "Sairat", "3:46"),
                language = "marathi",
                candidates = listOf(
                    VideoCandidate("bad-hindi-zing", "Zingaat Hindi Full Video | Dhadak", "Zee Music Company", 226),
                    VideoCandidate("mar-mv-zingaat", "Zingaat Full Video Song (Marathi) | Sairat | Ajay-Atul", "Zee Music Marathi", 230),
                ),
                expectedId = "mar-mv-zingaat",
                expectedTier = SourceTier.OFFICIAL_LABEL_OR_STUDIO,
            ),
            // 9. International (English)
            Case(
                industry = "International",
                song = song("atv-blinding", "Blinding Lights", "The Weeknd", "After Hours", "3:20"),
                language = "english",
                candidates = listOf(
                    VideoCandidate("bad-topic", "Blinding Lights", "The Weeknd - Topic", 200),
                    VideoCandidate("bad-live", "The Weeknd - Blinding Lights (Live at Super Bowl)", "NFL", 210),
                    VideoCandidate("4NRXx6U8ABQ", "The Weeknd - Blinding Lights (Official Video)", "TheWeekndVEVO", 263),
                ),
                expectedId = "4NRXx6U8ABQ",
                expectedTier = SourceTier.OFFICIAL_LABEL_OR_STUDIO,
            ),
        )

        for (c in cases) {
            val picked = OfficialMusicVideoMatcher.selectBest(c.candidates, c.song, c.language)
            assertNotNull(picked, "Expected verified official video for ${c.industry}: ${c.song.title}")
            assertEquals(c.expectedId, picked.videoId, "Wrong video picked for ${c.industry}: ${c.song.title}")
            assertEquals(c.expectedTier, picked.tier, "Wrong tier for ${c.industry}: ${c.song.title}")
        }
    }

    @Test
    fun rejectsUnverifiedRandomChannelsEmptyChannelsFanClubsAndPartialWordCollisions() {
        val track = song("atv-fear", "Fear Song", "Anirudh Ravichander", "Devara", "3:15")
        val badCandidates = listOf(
            // Empty channel must NEVER match as official artist!
            VideoCandidate("bad-empty", "Fear Song Official Video | Devara | Anirudh Ravichander", "", 195),
            // Unofficial uploader writing "(Official Video)" must be rejected!
            VideoCandidate("bad-random", "Fear Song (Official Video) | Devara | Anirudh Ravichander", "Movie Clips 4K", 195),
            // Fan club channel must be rejected!
            VideoCandidate("bad-fan", "Fear Song | Devara | Anirudh Ravichander", "Anirudh Ravichander Fan Club", 195),
            // Partial word "fearless" must NOT match "fear"!
            VideoCandidate("bad-partial", "Devara Fearless Glimpse | Anirudh Ravichander", "T-Series Telugu", 195),
            // Promo must be rejected!
            VideoCandidate("bad-promo", "Fear Song Video Promo | Devara | Anirudh Ravichander", "T-Series Telugu", 75),
        )
        assertNull(OfficialMusicVideoMatcher.selectBest(badCandidates, track, "telugu"))
    }

    @Test
    fun preventsDuplicateTitleCrossArtistMismatch() {
        val adele = song("atv-adele", "Hello", "Adele", "25", "4:55")
        val lionel = song("atv-lionel", "Hello", "Lionel Richie", "Can't Slow Down", "4:11")
        val adeleVideo = VideoCandidate("YQHsXMglC9A", "Adele - Hello (Official Music Video)", "AdeleVEVO", 367)
        val lionelVideo = VideoCandidate("mHONNcZbwDY", "Lionel Richie - Hello (Official Music Video)", "LionelRichieVEVO", 325)

        assertEquals("YQHsXMglC9A", OfficialMusicVideoMatcher.selectBest(listOf(lionelVideo, adeleVideo), adele)?.videoId)
        assertEquals("mHONNcZbwDY", OfficialMusicVideoMatcher.selectBest(listOf(adeleVideo, lionelVideo), lionel)?.videoId)
        assertNull(OfficialMusicVideoMatcher.selectBest(listOf(lionelVideo), adele))
    }

    @Test
    fun handlesLanguageWordInTitleAndRemixEditionSafely() {
        val englishVinglish = song("atv-ev", "English Vinglish", "Sunidhi Chauhan", "English Vinglish", "3:52")
        val evVideo = VideoCandidate("ev-mv", "English Vinglish Full Video Song | Sunidhi Chauhan", "Eros Now", 235)
        assertNotNull(OfficialMusicVideoMatcher.scoreCandidate(evVideo, englishVinglish, "hindi"))

        val original = song("atv-lev", "Levitating", "Dua Lipa", "Future Nostalgia", "3:23")
        val remix = song("atv-lev-r", "Levitating (Remix)", "Dua Lipa", "Future Nostalgia", "3:32")
        val remixVideo = VideoCandidate("lev-mv", "Dua Lipa - Levitating (Official Remix Music Video)", "Dua Lipa", 215)
        assertNull(OfficialMusicVideoMatcher.scoreCandidate(remixVideo, original))
        assertNotNull(OfficialMusicVideoMatcher.scoreCandidate(remixVideo, remix))
    }
}
