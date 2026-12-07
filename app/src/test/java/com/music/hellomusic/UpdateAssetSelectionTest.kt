package com.music.hellomusic

import com.music.hellomusic.data.AppUpdateChecker
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The update channel's decisions: what a server status offers this build, and when to pop it up. */
class UpdateAssetSelectionTest {

    private fun status(json: String) = Json.parseToJsonElement(json).jsonObject

    private val release101 = """
        {"platform":"android","requiredVersion":"",
         "latest":{"id":"android-1.0.1","platform":"android","version":"1.0.1","title":"Premium Music Experience",
           "description":"Big one.","features":["High-resolution artwork"," ","Better lyrics"],"mandatory":false,
           "downloadUrl":"https://example.com/hm.apk","sha256":"${"A".repeat(64)}","size":1234,"versionCode":45,"published":true}}
    """.trimIndent()

    @Test
    fun `a newer release is offered with its features`() {
        val info = AppUpdateChecker.parseStatus(status(release101), currentVersion = "1.0.0", currentCode = 44)!!
        assertEquals("1.0.1", info.version)
        assertEquals("Premium Music Experience", info.title)
        assertEquals(listOf("High-resolution artwork", "Better lyrics"), info.features)
        assertEquals("a".repeat(64), info.apkSha256)
        assertEquals(1234L, info.apkSize)
        assertFalse(info.mandatory)
        assertTrue(info.notes!!.contains("- Better lyrics"))
    }

    @Test
    fun `the same or an older release is not an update`() {
        assertNull(AppUpdateChecker.parseStatus(status(release101), "1.0.1", 45))
        assertNull(AppUpdateChecker.parseStatus(status(release101), "1.2.0", 50))
        // Newer name but a version code that is not higher: Android would refuse it.
        assertNull(AppUpdateChecker.parseStatus(status(release101), "1.0.0", 45))
        assertNull(AppUpdateChecker.parseStatus(status("""{"latest":null}"""), "1.0.0", 44))
    }

    @Test
    fun `an older mandatory release forces the update even when the latest is optional`() {
        val json = release101.replace("\"requiredVersion\":\"\"", "\"requiredVersion\":\"1.0.1\"")
        assertTrue(AppUpdateChecker.parseStatus(status(json), "1.0.0", 44)!!.mandatory)
        // A build already at the required version is not forced.
        val newer = json.replace("\"version\":\"1.0.1\"", "\"version\":\"1.1.0\"").replace("\"versionCode\":45", "\"versionCode\":46")
        assertFalse(AppUpdateChecker.parseStatus(status(newer), "1.0.1", 45)!!.mandatory)
    }

    @Test
    fun `dismissed and snoozed releases do not pop up, mandatory ones always do`() {
        val info = AppUpdateChecker.parseStatus(status(release101), "1.0.0", 44)!!
        assertTrue(AppUpdateChecker.shouldPrompt(info, FakePrefs(), now = 1000))
        assertFalse(AppUpdateChecker.shouldPrompt(info, FakePrefs("dismissed_version" to "1.0.1"), now = 1000))
        val snoozed = FakePrefs("snoozed_version" to "1.0.1", "snoozed_until" to 5000L)
        assertFalse(AppUpdateChecker.shouldPrompt(info, snoozed, now = 4999))
        assertTrue("the reminder comes back when the interval is over", AppUpdateChecker.shouldPrompt(info, snoozed, now = 5000))
        // Dismissing 1.0.1 does not hide 1.0.2.
        assertTrue(AppUpdateChecker.shouldPrompt(info.copy(version = "1.0.2"), FakePrefs("dismissed_version" to "1.0.1"), 1000))
        assertTrue(AppUpdateChecker.shouldPrompt(info.copy(mandatory = true), FakePrefs("dismissed_version" to "1.0.1"), 1000))
    }

    @Test
    fun `version comparison`() {
        assertTrue(AppUpdateChecker.isNewer("1.0.10", "1.0.9"))
        assertTrue(AppUpdateChecker.isNewer("v2.0.0", "1.10.2"))
        assertTrue(AppUpdateChecker.isNewer("1.0.0", "1.0.0-beta1"))
        assertFalse(AppUpdateChecker.isNewer("1.0.0", "1.0.0"))
    }

    @Test
    fun `a different or unreadable package is refused, never thrown`() {
        assertEquals(true, AppUpdateChecker.isExpectedPackage("com.hello.music", "com.hello.music"))
        assertEquals(false, AppUpdateChecker.isExpectedPackage("com.music.hellomusic", "com.hello.music"))
        assertEquals(false, AppUpdateChecker.isExpectedPackage(null, "com.hello.music"))
    }

    /** Just enough SharedPreferences for the prompt rules. */
    private class FakePrefs(vararg values: Pair<String, Any>) : android.content.SharedPreferences {
        private val map = values.toMap()
        override fun getString(key: String?, defValue: String?) = map[key] as? String ?: defValue
        override fun getLong(key: String?, defValue: Long) = map[key] as? Long ?: defValue
        override fun getAll(): MutableMap<String, *> = map.toMutableMap()
        override fun getStringSet(key: String?, defValues: MutableSet<String>?) = defValues
        override fun getInt(key: String?, defValue: Int) = defValue
        override fun getFloat(key: String?, defValue: Float) = defValue
        override fun getBoolean(key: String?, defValue: Boolean) = defValue
        override fun contains(key: String?) = map.containsKey(key)
        override fun edit(): android.content.SharedPreferences.Editor = throw UnsupportedOperationException()
        override fun registerOnSharedPreferenceChangeListener(l: android.content.SharedPreferences.OnSharedPreferenceChangeListener?) = Unit
        override fun unregisterOnSharedPreferenceChangeListener(l: android.content.SharedPreferences.OnSharedPreferenceChangeListener?) = Unit
    }
}
