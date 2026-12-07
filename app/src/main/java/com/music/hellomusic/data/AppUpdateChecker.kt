package com.music.hellomusic.data

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.content.FileProvider
import androidx.core.content.edit
import com.music.hellomusic.BuildConfig
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import okhttp3.Request
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext
import kotlin.random.Random

/**
 * Hello Music's update channel. The admin publishes a release on the backend
 * (backend/releases_http.go, page at /admin); this hears about it and offers it.
 *
 * Three ways in, so an update is never missed:
 *  - a check when the app starts;
 *  - a Server-Sent Events stream while the app runs, which delivers a release
 *    the moment it is published (and the current one on every reconnect, so a
 *    phone that was offline catches up as soon as it is back);
 *  - a poll every [POLL_INTERVAL_MS], for when the stream cannot be held open.
 *
 * Two flows come out: [available], the newest release this build can update
 * to (the top bar's icon), and [prompt], the one to pop up now, which leaves
 * out a release the user dismissed or snoozed ("Remind Me Later") unless it
 * is mandatory.
 *
 * The update itself stays in the app: the APK is downloaded into the cache,
 * checked against the published size and SHA-256, and handed to the system
 * installer. Installing over the app keeps its data, so settings, library and
 * the saved queue survive.
 */
object AppUpdateChecker {

    private const val TAG = "HelloUpdates"

    data class UpdateInfo(
        val version: String,
        /** Where to send the user when the in-app download cannot be used. */
        val releaseUrl: String,
        val apkUrl: String?,
        val apkSha256: String? = null,
        val apkSize: Long? = null,
        /** Markdown "what's new", built from [description] and [features]. */
        val notes: String?,
        val title: String = "",
        val description: String? = null,
        val features: List<String> = emptyList(),
        /** This build is older than a mandatory release: it must update to carry on. */
        val mandatory: Boolean = false,
        val versionCode: Int? = null,
    )

    private const val CACHE_SUBDIR = "updates"
    private const val POLL_INTERVAL_MS = 30 * 60 * 1000L
    private const val PROMPT_TICK_MS = 60 * 1000L
    private const val STREAM_RETRY_MIN_MS = 5_000L
    private const val STREAM_RETRY_MAX_MS = 5 * 60 * 1000L
    private val REMIND_LATER_MS = TimeUnit.HOURS.toMillis(BuildConfig.UPDATE_REMIND_HOURS.toLong())

    private const val PREFS = "update_prompts"
    private const val KEY_DISMISSED = "dismissed_version"
    private const val KEY_SNOOZED = "snoozed_version"
    private const val KEY_SNOOZED_UNTIL = "snoozed_until"

    private val json = Json { ignoreUnknownKeys = true }

    /** Whether this build has an update channel at all (the TV build and unconfigured builds do not). */
    val enabled: Boolean
        get() = BuildConfig.UPDATE_SERVER_URL.isNotBlank() && BuildConfig.UPDATE_PLATFORM.isNotBlank()

    private val _available = MutableStateFlow<UpdateInfo?>(null)
    val available = _available.asStateFlow()

    private val _prompt = MutableStateFlow<UpdateInfo?>(null)
    val prompt = _prompt.asStateFlow()

    /** Where this update's APK download currently stands, for the dialog's progress row. */
    sealed interface DownloadState {
        data object Idle : DownloadState
        data class Downloading(val fraction: Float) : DownloadState
        data class Ready(val file: File) : DownloadState
        data class Failed(val message: String) : DownloadState
    }

    private val _download = MutableStateFlow<DownloadState>(DownloadState.Idle)
    val download = _download.asStateFlow()

    /** Set from the UI thread when the user cancels; polled between network reads. */
    @Volatile
    private var downloadCancelled = false

    @Volatile
    private var prefs: SharedPreferences? = null
    private var liveJob: Job? = null

    private fun statusUrl(path: String) =
        "${BuildConfig.UPDATE_SERVER_URL}/api/releases/$path?platform=${Uri.encode(BuildConfig.UPDATE_PLATFORM)}"

    /**
     * Starts the channel: a check now, then the live stream and the poll, for
     * as long as [scope] lives. Calling it again while it runs does nothing.
     */
    @Synchronized
    fun start(context: Context, scope: CoroutineScope) {
        prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!enabled || liveJob?.isActive == true) return
        liveJob = scope.launch(Dispatchers.IO) {
            launch { pollLoop() }
            launch { promptTicker() }
            streamLoop()
        }
    }

    /** One poll of the release API. */
    suspend fun check() = withContext(Dispatchers.IO) {
        if (!enabled) return@withContext
        runCatching {
            val request = Request.Builder().url(statusUrl("latest")).header("Cache-Control", "no-store").build()
            Http.client.newCall(request).execute().use { response ->
                if (response.isSuccessful) response.body?.string()?.let(::applyStatus)
            }
        }.onFailure { Log.d(TAG, "update check failed: ${it.message}") }
    }

    private suspend fun pollLoop() {
        while (coroutineContext.isActive) {
            check()
            delay(POLL_INTERVAL_MS)
        }
    }

    /** Re-evaluates the prompt each minute, so a snooze that runs out brings the popup back on time. */
    private suspend fun promptTicker() {
        while (coroutineContext.isActive) {
            delay(PROMPT_TICK_MS)
            recomputePrompt()
        }
    }

    /**
     * Holds the event stream open, reconnecting with backoff (5 s doubling to
     * 5 min, with jitter so a server restart is not met by every phone at once).
     */
    private suspend fun streamLoop() {
        var backoff = STREAM_RETRY_MIN_MS
        while (coroutineContext.isActive) {
            val heardAnything = runCatching { streamOnce() }
                .onFailure { if (it !is kotlinx.coroutines.CancellationException) Log.d(TAG, "update stream dropped: ${it.message}") }
                .getOrDefault(false)
            coroutineContext.ensureActive()
            backoff = if (heardAnything) STREAM_RETRY_MIN_MS else (backoff * 2).coerceAtMost(STREAM_RETRY_MAX_MS)
            delay(backoff + Random.nextLong(backoff / 4 + 1))
        }
    }

    /** Reads one SSE connection until it ends. Returns whether any status arrived on it. */
    private suspend fun streamOnce(): Boolean {
        // The server pings every 25 s, so a minute of silence means the connection is dead.
        val client = Http.client.newBuilder().readTimeout(60, TimeUnit.SECONDS).build()
        val request = Request.Builder()
            .url(statusUrl("events"))
            .header("Accept", "text/event-stream")
            .header("Cache-Control", "no-store")
            .build()
        val call = client.newCall(request)
        val job = coroutineContext[Job]
        val cancelHandle = job?.invokeOnCompletion { call.cancel() }
        var heard = false
        try {
            call.execute().use { response ->
                if (!response.isSuccessful) return false
                val source = response.body?.source() ?: return false
                var event = "message"
                val data = StringBuilder()
                while (coroutineContext.isActive) {
                    val line = source.readUtf8Line() ?: break
                    when {
                        line.isEmpty() -> {
                            if (event == "status" && data.isNotEmpty()) {
                                applyStatus(data.toString())
                                heard = true
                            }
                            event = "message"
                            data.setLength(0)
                        }
                        line.startsWith(":") -> Unit // keep-alive comment
                        line.startsWith("event:") -> event = line.removePrefix("event:").trim()
                        line.startsWith("data:") -> {
                            if (data.isNotEmpty()) data.append('\n')
                            data.append(line.removePrefix("data:").removePrefix(" "))
                        }
                    }
                }
            }
        } finally {
            cancelHandle?.dispose()
        }
        return heard
    }

    /** Takes a status from the server (`{"latest":{…},"requiredVersion":"…"}`) and updates both flows. */
    internal fun applyStatus(body: String) {
        val status = runCatching { json.parseToJsonElement(body) as? JsonObject }.getOrNull() ?: return
        val info = parseStatus(status, BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE)
        _available.value = info
        recomputePrompt()
    }

    /** The update a status offers to a build at [currentVersion]/[currentCode], or null when it is up to date. */
    internal fun parseStatus(status: JsonObject, currentVersion: String, currentCode: Int): UpdateInfo? {
        val latest = status["latest"] as? JsonObject ?: return null
        fun str(key: String) = latest[key]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
        val version = str("version") ?: return null
        val versionCode = latest["versionCode"]?.jsonPrimitive?.intOrNull?.takeIf { it > 0 }
        // The version name says "newer"; the code must agree, or Android would refuse the install.
        if (!isNewer(version, currentVersion)) return null
        if (versionCode != null && versionCode <= currentCode) return null

        val required = status["requiredVersion"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
        val mandatory = (required != null && isNewer(required, currentVersion)) ||
            latest["mandatory"]?.jsonPrimitive?.booleanOrNull == true
        val features = (latest["features"] as? kotlinx.serialization.json.JsonArray)
            ?.mapNotNull { it.jsonPrimitive.contentOrNull?.trim()?.takeIf(String::isNotEmpty) }
            .orEmpty()
        val description = str("description")
        val apkUrl = str("downloadUrl")
        val notes = buildString {
            description?.let { append(it).append("\n\n") }
            features.forEach { append("- ").append(it).append('\n') }
        }.trim().ifEmpty { null }
        return UpdateInfo(
            version = version,
            releaseUrl = apkUrl ?: BuildConfig.UPDATE_SERVER_URL,
            apkUrl = apkUrl,
            apkSha256 = str("sha256")?.lowercase()?.takeIf { it.length == 64 },
            apkSize = latest["size"]?.jsonPrimitive?.longOrNull?.takeIf { it > 0 },
            notes = notes,
            title = str("title").orEmpty(),
            description = description,
            features = features,
            mandatory = mandatory,
            versionCode = versionCode,
        )
    }

    private fun recomputePrompt() {
        val info = _available.value
        _prompt.value = info?.takeIf { shouldPrompt(it, prefs, System.currentTimeMillis()) }
    }

    internal fun shouldPrompt(info: UpdateInfo, prefs: SharedPreferences?, now: Long): Boolean {
        if (info.mandatory) return true
        if (prefs == null) return true
        if (prefs.getString(KEY_DISMISSED, null) == info.version) return false
        val snoozedUntil = prefs.getLong(KEY_SNOOZED_UNTIL, 0L)
        return !(prefs.getString(KEY_SNOOZED, null) == info.version && now < snoozedUntil)
    }

    /** "Remind Me Later": hide this release's popup for [REMIND_LATER_MS]. */
    fun remindLater(info: UpdateInfo) {
        if (info.mandatory) return
        prefs?.edit {
            putString(KEY_SNOOZED, info.version)
            putLong(KEY_SNOOZED_UNTIL, System.currentTimeMillis() + REMIND_LATER_MS)
        }
        recomputePrompt()
    }

    /** Close: never pop this release up again (a newer one still will; the top-bar icon stays). */
    fun dismiss(info: UpdateInfo) {
        if (info.mandatory) return
        prefs?.edit { putString(KEY_DISMISSED, info.version) }
        recomputePrompt()
    }

    /**
     * Wipes any APK left over from a previous run. Called once at cold start
     * so a downloaded update is only ever "Install Now" for the session that
     * downloaded it — the next launch starts clean rather than trying to work
     * out whether a leftover file is still good.
     */
    suspend fun clearCache(context: Context) = withContext(Dispatchers.IO) {
        File(context.cacheDir, CACHE_SUBDIR).listFiles()?.forEach { it.delete() }
    }

    /**
     * Streams the current update's APK into the app cache, reporting progress
     * through [download]. A finished file survives a cancelled dialog: until
     * the state is reset, "Install Now" comes straight back without a second
     * download.
     */
    suspend fun downloadApk(context: Context): Unit = withContext(Dispatchers.IO) {
        val info = _available.value ?: return@withContext
        val url = info.apkUrl ?: return@withContext
        downloadCancelled = false
        _download.value = DownloadState.Downloading(0f)

        runCatching {
            val dir = File(context.cacheDir, CACHE_SUBDIR).apply { mkdirs() }
            // Drop anything left over from an earlier attempt.
            dir.listFiles()?.forEach { it.delete() }
            val target = File(dir, "hello-music-${info.version}.apk")

            val request = Request.Builder().url(url).build()
            val digest = MessageDigest.getInstance("SHA-256")
            var readTotal = 0L
            Http.client.newCall(request).execute().use { response ->
                check(response.isSuccessful) { "Download failed: HTTP ${response.code}" }
                val body = response.body ?: error("Empty download body")
                val total = body.contentLength().takeIf { it > 0 } ?: info.apkSize

                body.byteStream().use { input ->
                    target.outputStream().use { output ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            if (downloadCancelled) {
                                target.delete()
                                _download.value = DownloadState.Idle
                                return@withContext
                            }
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            digest.update(buffer, 0, read)
                            readTotal += read
                            total?.let {
                                _download.value =
                                    DownloadState.Downloading((readTotal.toFloat() / it).coerceIn(0f, 1f))
                            }
                        }
                    }
                }
            }
            val actual = digest.digest().joinToString("") { "%02x".format(java.util.Locale.ROOT, it) }
            val expectedSize = info.apkSize
            val failure = when {
                expectedSize != null && readTotal != expectedSize -> "Downloaded APK size does not match the release"
                info.apkSha256 != null && !info.apkSha256.equals(actual, ignoreCase = true) ->
                    "Downloaded APK failed its SHA-256 check"
                else -> null
            }
            if (failure != null) {
                // Never leave a file that failed verification where a later
                // install could pick it up.
                target.delete()
                error(failure)
            }
            _download.value = DownloadState.Ready(target)
        }.onFailure { error ->
            _download.value = if (downloadCancelled) {
                DownloadState.Idle
            } else {
                DownloadState.Failed(error.message ?: "Download failed")
            }
        }
    }

    /** Stops an in-flight download; the next read loop sees this and bails. */
    fun cancelDownload() {
        downloadCancelled = true
    }

    /** Back to square one after a failure, so the dialog offers Download again. */
    fun resetDownload() {
        _download.value = DownloadState.Idle
    }

    /**
     * Hands a downloaded APK to the system installer.
     *
     * Sideloaded apps need the user's blessing per app ("install unknown apps");
     * without it the installer intent silently does nothing on most ROMs, so
     * the user is sent to that one switch first and taps Install again after.
     * Some TV builds have no such settings screen; there the installer is
     * launched anyway and shows its own "not allowed" prompt with a way in.
     */
    fun installApk(context: Context, file: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !context.packageManager.canRequestPackageInstalls()
        ) {
            val opened = runCatching {
                context.startActivity(
                    Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES)
                        .setData(Uri.parse("package:${context.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }.isSuccess
            if (opened) return
        }
        // Digest and size are checked before this point; also refuse an APK
        // that is a different package, which would otherwise hand the user a
        // silent failed install after a 100 MB download.
        //
        // Reported through the download state, never thrown: both the phone
        // and TV dialogs call this straight from a click handler, so an
        // exception here would crash the app (e.g. a dev build offered the
        // release package).
        val archive = runCatching { context.packageManager.getPackageArchiveInfo(file.absolutePath, 0) }.getOrNull()
        if (!isExpectedPackage(archive?.packageName, context.packageName)) {
            file.delete()
            _download.value = DownloadState.Failed("Downloaded APK is not ${context.packageName}")
            return
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        context.startActivity(
            Intent(Intent.ACTION_INSTALL_PACKAGE)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true)
                .putExtra(Intent.EXTRA_RETURN_RESULT, true)
                .addFlags(
                    Intent.FLAG_GRANT_READ_URI_PERMISSION or
                        Intent.FLAG_ACTIVITY_NEW_TASK,
                ),
        )
    }

    /** Whether a downloaded APK's package is the one installed; an unreadable archive is not. */
    internal fun isExpectedPackage(archivePackage: String?, ownPackage: String): Boolean =
        archivePackage != null && archivePackage == ownPackage

    /** A version split into its numeric dotted parts and whether it carries a "-suffix" (e.g. "-beta2"). */
    private data class ParsedVersion(val parts: List<Int>, val isPreRelease: Boolean)

    private fun parseVersion(raw: String): ParsedVersion {
        val clean = raw.trim().removePrefix("v")
        val dash = clean.indexOf('-')
        val base = if (dash >= 0) clean.substring(0, dash) else clean
        return ParsedVersion(base.split(".").map { it.toIntOrNull() ?: 0 }, dash >= 0)
    }

    /**
     * Numeric, dot-separated comparison — "1.10" outranks "1.9" — with one
     * extra rule: a "-betaN" build is treated as older than a plain release of
     * the same numbers, since the beta by definition predates it.
     */
    internal fun isNewer(latest: String, current: String): Boolean {
        val l = parseVersion(latest)
        val c = parseVersion(current)
        for (i in 0 until maxOf(l.parts.size, c.parts.size)) {
            val a = l.parts.getOrElse(i) { 0 }
            val b = c.parts.getOrElse(i) { 0 }
            if (a != b) return a > b
        }
        return c.isPreRelease && !l.isPreRelease
    }
}
