package com.music.hellomusic.data

import com.music.hellomusic.data.model.HomeShelf
import com.music.hellomusic.data.model.MoodGenre
import com.music.hellomusic.data.model.MoodGenreSection
import com.music.hellomusic.data.model.ShelfItem
import com.music.hellomusic.data.model.Song
import com.music.hellomusic.playback.QueueBuilder
import kotlin.test.Test
import kotlin.test.assertEquals

class SuggestionFilterTest {

    private fun song(id: String, title: String, artist: String, album: String? = null) = Song(
        videoId = id,
        title = title,
        artist = artist,
        thumbnailUrl = null,
        albumName = album,
    )

    @Test
    fun `removes Christian and gospel songs while keeping secular songs`() {
        val songs = listOf(
            song("ok-1", "Naatu Naatu", "Rahul Sipligunj", "RRR"),
            song("bad-1", "Yesayya Naa Pranama", "Hosanna Ministries"),
            song("bad-2", "Oceans", "Hillsong UNITED"),
            song("bad-3", "Telugu Christian Worship Song", "Calvary Temple"),
            song("bad-4", "యేసయ్య నీ ప్రేమ", "Telugu Gospel Choir"),
            song("bad-5", "Yeshu Masih Tere Bina", "Sheldon Bangera"),
            song("ok-2", "Take Me to Church", "Hozier"),
            song("ok-3", "Adiós Amor", "Christian Nodal"),
            song("ok-4", "Beautiful", "Christina Aguilera"),
            song("ok-5", "Chaleya", "Arijit Singh", "Jawan"),
        )

        val kept = SuggestionFilter.filterSongs(songs)
        assertEquals(listOf("ok-1", "ok-2", "ok-3", "ok-4", "ok-5"), kept.map { it.videoId })
    }

    @Test
    fun `filters Christian shelves, categories, search suggestions, and AutoPlay queue`() {
        val shelves = listOf(
            HomeShelf(
                title = "Christian & Gospel",
                items = listOf(ShelfItem("Amazing Grace", "Gospel Choir", null, "c1", null)),
            ),
            HomeShelf(
                title = "Quick picks",
                items = listOf(
                    ShelfItem("Butta Bomma", "Armaan Malik", null, "t1", null),
                    ShelfItem("Yesu Prabhu Song", "Hosanna Ministries", null, "t2", null),
                    ShelfItem("Samajavaragamana", "Sid Sriram", null, "t3", null),
                ),
            ),
        )
        val keptShelves = SuggestionFilter.filterShelves(shelves)
        assertEquals(1, keptShelves.size)
        assertEquals(listOf("t1", "t3"), keptShelves.first().items.map { it.videoId })

        val sections = listOf(
            MoodGenreSection(
                title = "Genres",
                items = listOf(
                    MoodGenre("Pop", "b1", null),
                    MoodGenre("Christian & Gospel", "b2", null),
                    MoodGenre("Telugu", "b3", null),
                ),
            ),
        )
        assertEquals(
            listOf("Pop", "Telugu"),
            SuggestionFilter.filterMoodAndGenres(sections).first().items.map { it.title },
        )

        assertEquals(
            listOf("telugu hit songs", "telugu melody songs"),
            SuggestionFilter.filterSearchSuggestionQueries(
                "telugu",
                listOf("telugu hit songs", "telugu christian songs", "telugu melody songs"),
            ),
        )

        val extended = QueueBuilder.extend(
            existing = listOf(song("seed", "Kesariya", "Arijit Singh")),
            candidates = listOf(
                song("r1", "Yeshu Tere Naam", "Amit Kamble"),
                song("r2", "Apna Bana Le", "Arijit Singh"),
                song("r3", "Goodness of God", "Bethel Music"),
            ),
            limit = 10,
        )
        assertEquals(listOf("r2"), extended.map { it.videoId })
    }
}
