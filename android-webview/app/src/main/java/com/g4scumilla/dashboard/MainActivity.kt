package com.g4scumilla.dashboard

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.app.KeyguardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.ContactsContract
import android.provider.MediaStore
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.animation.PathInterpolator
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean
import java.util.function.Consumer

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var startupOverlay: LinearLayout
    private lateinit var offlineOverlay: LinearLayout
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCaptureUri: Uri? = null
    private var pendingFileParams: WebChromeClient.FileChooserParams? = null
    private var pendingContactSlot: String? = null
    private var pendingGeoOrigin: String? = null
    private var pendingGeoCallback: GeolocationPermissions.Callback? = null
    private var pendingWebPermissionRequest: PermissionRequest? = null
    private var pendingNativeLocationRequest: Boolean = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private var activeLocationCleanup: (() -> Unit)? = null
    private val isDownloadingApkUpdate = AtomicBoolean(false)
    private var pendingInstallApkUrl: String? = null
    private var pendingNotificationTapPayload: JSONObject? = null
    private var pageReadyForNotificationDispatch: Boolean = false
    private var mainFrameLoadFailed: Boolean = false
    private var lastPortalAttemptUrl: String? = null
    private var startupDismissed: Boolean = false
    private var startupLaunchTimeMs: Long = 0L
    private lateinit var offlineSubtitleView: TextView
    private lateinit var offlineRetryButton: Button
    private lateinit var biometricLockOverlay: LinearLayout
    private lateinit var biometricLockStatusView: TextView
    private lateinit var biometricUnlockButton: Button
    private lateinit var biometricSetupOverlay: LinearLayout
    private lateinit var biometricSetupTitleView: TextView
    private lateinit var biometricSetupSubtitleView: TextView
    private lateinit var biometricSetupPrimaryBtn: Button
    private lateinit var biometricSetupSkipBtn: Button
    private lateinit var biometricSetupSkip7Btn: Button
    private lateinit var biometricSetupSkip30Btn: Button
    private lateinit var biometricSetupSkipMinusBtn: Button
    private lateinit var biometricSetupSkipPlusBtn: Button
    private lateinit var biometricSetupSkipDaysValueView: TextView
    private var selectedSetupSkipDays: Int = DEFAULT_SETUP_SKIP_DAYS
    private var isSessionUnlocked: Boolean = false
    private var manualLockActive: Boolean = false
    private var promptedSetupThisSession: Boolean = false
    private var isBiometricPromptShowing: Boolean = false
    private var suppressNextBackgroundLock: Boolean = false
    private var lastBackgroundedAtMs: Long = 0L
    private var awaitingFingerprintEnrollReturn: Boolean = false

    private val portalBaseUri: Uri by lazy { Uri.parse(BuildConfig.PORTAL_URL) }

    companion object {
        private const val BIOMETRIC_PREFS_NAME = "g4s_biometric_prefs"
        private const val KEY_BIOMETRIC_ENABLED = "biometric_enabled"
        private const val KEY_BIOMETRIC_SETUP_ANSWERED = "biometric_setup_answered"
        private const val KEY_BIOMETRIC_SETUP_LAST_PROMPT_AT_MS = "biometric_setup_last_prompt_at_ms"
        private const val KEY_BIOMETRIC_SETUP_SKIP_DAYS = "biometric_setup_skip_days"
        private const val KEY_BIOMETRIC_LOCK_TIMEOUT_MS = "biometric_lock_timeout_ms"
        private const val KEY_BIOMETRIC_ALLOW_CREDENTIAL = "biometric_allow_credential"
        private const val KEY_LAST_BIOMETRIC_AUTH_MS = "last_biometric_auth_ms"
        private const val ONE_DAY_MS = 24L * 60L * 60L * 1000L
        private const val MIN_SETUP_SKIP_DAYS = 7
        private const val MAX_SETUP_SKIP_DAYS = 30
        private const val DEFAULT_SETUP_SKIP_DAYS = 7
        private const val LOCK_TIMEOUT_EVERY_OPEN_MS = 0L
        private const val LOCK_TIMEOUT_NEVER_MS = -1L
        private const val DEFAULT_LOCK_RECHECK_TIMEOUT_MS = 86_400_000L // 24 hours
        private val ALLOWED_LOCK_TIMEOUTS_MS = setOf(
            LOCK_TIMEOUT_NEVER_MS,
            LOCK_TIMEOUT_EVERY_OPEN_MS,
            21_600_000L,
            43_200_000L,
            86_400_000L,
            172_800_000L
        )
    }

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) {
                Thread {
                    runCatching { NotificationPollJobService.pollLatestNotification(applicationContext) }
                }.start()
            }
        }

    private val unknownSourcesPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
            val url = pendingInstallApkUrl
            pendingInstallApkUrl = null
            if (url.isNullOrBlank()) return@registerForActivityResult
            val allowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                packageManager.canRequestPackageInstalls()
            } else {
                true
            }
            if (allowed) {
                startInAppApkUpdate(url)
            } else {
                dispatchUpdateStatusToJs("error", "Install permission not granted.")
                Toast.makeText(
                    this,
                    "Please allow installing updates for this app, or download via browser.",
                    Toast.LENGTH_LONG
                ).show()
            }
        }

    private val locationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            val granted = results[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
                results[Manifest.permission.ACCESS_COARSE_LOCATION] == true

            val origin = pendingGeoOrigin
            val cb = pendingGeoCallback
            pendingGeoOrigin = null
            pendingGeoCallback = null
            if (cb != null) {
                if (granted && !origin.isNullOrBlank()) {
                    GeolocationPermissions.getInstance().allow(origin)
                }
                cb.invoke(origin, granted, granted)
            }

            if (pendingNativeLocationRequest) {
                pendingNativeLocationRequest = false
                if (granted) {
                    captureNativeLocation()
                } else {
                    val canAskAgain = shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION) ||
                        shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_COARSE_LOCATION)
                    dispatchLocationResultToJs(
                        JSONObject().apply {
                            put("ok", false)
                            put("denied", true)
                            put("canAskAgain", canAskAgain)
                        }
                    )
                }
            }
        }

    private val cameraPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val webReq = pendingWebPermissionRequest
            pendingWebPermissionRequest = null
            if (webReq != null) {
                if (granted) {
                    val videoRes = webReq.resources.filter { it == PermissionRequest.RESOURCE_VIDEO_CAPTURE }
                    if (videoRes.isNotEmpty()) {
                        webReq.grant(videoRes.toTypedArray())
                    } else {
                        webReq.deny()
                    }
                } else {
                    webReq.deny()
                }
                return@registerForActivityResult
            }

            val params = pendingFileParams
            pendingFileParams = null
            if (granted) {
                launchFileChooser(params, allowCamera = true)
            } else {
                launchFileChooser(params, allowCamera = false)
            }
        }

    private val contactsPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val slot = pendingContactSlot ?: "p1"
            if (granted) {
                launchNativeContactPicker()
            } else {
                pendingContactSlot = null
                val canAskAgain = shouldShowRequestPermissionRationale(Manifest.permission.READ_CONTACTS)
                val payload = JSONObject().apply {
                    put("error", "permission_denied")
                    put("canAskAgain", canAskAgain)
                }
                dispatchContactResultToJs(slot, payload)
            }
        }

    private val contactPickerLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val slot = pendingContactSlot ?: "p1"
            pendingContactSlot = null
            if (result.resultCode != Activity.RESULT_OK || result.data?.data == null) {
                val payload = JSONObject().apply {
                    put("cancelled", true)
                }
                dispatchContactResultToJs(slot, payload)
                return@registerForActivityResult
            }
            val contactUri = result.data!!.data!!
            val payload = readContactFromUri(contactUri)
            dispatchContactResultToJs(slot, payload)
        }

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = filePathCallback
            filePathCallback = null
            if (callback == null) return@registerForActivityResult

            if (result.resultCode != Activity.RESULT_OK) {
                callback.onReceiveValue(null)
                pendingCaptureUri = null
                return@registerForActivityResult
            }

            val data = result.data
            val uris = mutableListOf<Uri>()

            val clipData = data?.clipData
            if (clipData != null && clipData.itemCount > 0) {
                for (i in 0 until clipData.itemCount) {
                    clipData.getItemAt(i)?.uri?.let { uris.add(it) }
                }
            } else if (data?.data != null) {
                data.data?.let { uris.add(it) }
            } else {
                pendingCaptureUri?.let { uris.add(it) }
            }

            pendingCaptureUri = null
            callback.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        cleanupUpdateArtifactsIfInstalled()
        AppNotificationHelper.ensureNotificationChannel(this)
        NotificationPollJobService.schedule(this)
        captureNotificationTapIntent(intent)

        startupLaunchTimeMs = SystemClock.elapsedRealtime()
        isSessionUnlocked = !isBiometricEnabled()

        val root = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#E9F7F3"))
        }

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        startupOverlay = createStartupOverlay()
        offlineOverlay = createOfflineOverlay()
        offlineOverlay.visibility = View.GONE
        biometricLockOverlay = createBiometricLockOverlay()
        biometricLockOverlay.visibility = if (isBiometricEnabled()) View.VISIBLE else View.GONE
        biometricSetupOverlay = createBiometricSetupOverlay()
        biometricSetupOverlay.visibility = View.GONE

        root.addView(webView)
        root.addView(offlineOverlay)
        root.addView(biometricLockOverlay)
        root.addView(biometricSetupOverlay)
        root.addView(startupOverlay)
        setContentView(root)

        configureWebView()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (::biometricLockOverlay.isInitialized && biometricLockOverlay.visibility == View.VISIBLE) {
                    finish()
                    return
                }
                if (::biometricSetupOverlay.isInitialized && biometricSetupOverlay.visibility == View.VISIBLE) {
                    moveTaskToBack(true)
                    return
                }
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        if (savedInstanceState != null) {
            startupDismissed = true
            startupOverlay.visibility = View.GONE
            webView.restoreState(savedInstanceState)
            if (!isNetworkAvailable() && (webView.url.isNullOrBlank() || webView.url == "about:blank" || webView.url?.startsWith("chrome-error://") == true)) {
                showOfflineState()
            }
            mainHandler.post { evaluateBiometricGateOnReady() }
        } else if (!isNetworkAvailable()) {
            startupDismissed = true
            startupOverlay.visibility = View.GONE
            showOfflineState(BuildConfig.PORTAL_URL)
            if (isBiometricEnabled() && !isSessionUnlocked) {
                mainHandler.post { evaluateBiometricGateOnReady() }
            }
        } else {
            webView.alpha = 0f
            webView.loadUrl(BuildConfig.PORTAL_URL)
            mainHandler.postDelayed({ dismissStartupOverlaySmoothly() }, 6000L)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        captureNotificationTapIntent(intent)
        if (pageReadyForNotificationDispatch) {
            flushPendingNotificationTapToJs()
        }
    }

    override fun onResume() {
        super.onResume()
        cleanupUpdateArtifactsIfInstalled()
        NotificationPollJobService.schedule(this)

        if (awaitingFingerprintEnrollReturn) {
            handleBiometricEnrollReturn()
        }

        val isFromBackground = lastBackgroundedAtMs > 0L && !suppressNextBackgroundLock
        if (isBiometricEnabled()) {
            if (!suppressNextBackgroundLock) {
                isSessionUnlocked = shouldUnlockWithoutPrompt(isFromBackground)
            }
            if (!isSessionUnlocked && startupDismissed) {
                showBiometricLockOverlay(autoPrompt = true)
            }
        }
        suppressNextBackgroundLock = false
        lastBackgroundedAtMs = 0L
        dispatchBiometricStatusToJs()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onPause() {
        super.onPause()
        runCatching { CookieManager.getInstance().flush() }
    }

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations) {
            lastBackgroundedAtMs = SystemClock.elapsedRealtime()
        }
        runCatching { CookieManager.getInstance().flush() }
    }

    override fun onDestroy() {
        pendingWebPermissionRequest?.deny()
        pendingWebPermissionRequest = null
        activeLocationCleanup?.invoke()
        activeLocationCleanup = null
        runCatching { CookieManager.getInstance().flush() }
        super.onDestroy()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            setGeolocationEnabled(true)
            allowFileAccess = true
            allowContentAccess = true
            useWideViewPort = true
            loadWithOverviewMode = true
            builtInZoomControls = false
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString = "$userAgentString G4SCumillaApp/${BuildConfig.VERSION_NAME} (Build/${BuildConfig.VERSION_CODE})"
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: ""

                if (scheme == "tel" || scheme == "mailto" || scheme == "sms" || scheme == "whatsapp") {
                    openExternalUri(uri)
                    return true
                }

                val targetHost = uri.host?.lowercase()
                val portalHost = portalBaseUri.host?.lowercase()
                if (targetHost != null && portalHost != null && targetHost == portalHost) {
                    return false
                }

                if (scheme == "http" || scheme == "https") {
                    openExternalUri(uri)
                    return true
                }
                return false
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                val cleanUrl = url.orEmpty()
                if (cleanUrl.isNotBlank() && cleanUrl != "about:blank" && !cleanUrl.startsWith("chrome-error://")) {
                    mainFrameLoadFailed = false
                    lastPortalAttemptUrl = cleanUrl
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                val cleanUrl = url.orEmpty()
                val isNonPortalPage = cleanUrl.isBlank() ||
                    cleanUrl == "about:blank" ||
                    cleanUrl.startsWith("chrome-error://") ||
                    cleanUrl.startsWith("data:")
                if (mainFrameLoadFailed || isNonPortalPage) {
                    return
                }
                hideOfflineState()
                dismissStartupOverlaySmoothly()
                val printHookJs = """
                    (function() {
                      if (window.AndroidAppBridge && typeof window.AndroidAppBridge.printPage === 'function' && !window.__g4sPrintHooked) {
                        window.__g4sPrintHooked = true;
                        window.print = function() {
                          window.AndroidAppBridge.printPage(document.title || 'G4S_ID_Card_Form');
                        };
                      }
                    })();
                """.trimIndent()
                view?.evaluateJavascript(printHookJs, null)
                pageReadyForNotificationDispatch = true
                flushPendingNotificationTapToJs()
                dispatchBiometricStatusToJs()
                evaluateBiometricGateOnReady()
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    val failedUrl = request.url?.toString()
                    showOfflineState(failedUrl)
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback

                val hasCameraPerm = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.CAMERA
                ) == PackageManager.PERMISSION_GRANTED

                val acceptTypes = fileChooserParams?.acceptTypes
                    ?.map { it.trim().lowercase() }
                    ?.filter { it.isNotEmpty() }
                    ?: emptyList()
                val wantsPdf = acceptTypes.any { it.contains("pdf") }
                val wantsImage = acceptTypes.any { it.contains("image") }
                val wantsCamera = fileChooserParams?.isCaptureEnabled == true ||
                    (wantsImage && !wantsPdf) ||
                    (acceptTypes.isEmpty() && !wantsPdf)

                if (wantsCamera && !hasCameraPerm) {
                    pendingFileParams = fileChooserParams
                    cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                } else {
                    launchFileChooser(fileChooserParams, allowCamera = wantsCamera && hasCameraPerm)
                }
                return true
            }

            override fun onGeolocationPermissionsShowPrompt(
                origin: String?,
                callback: GeolocationPermissions.Callback?
            ) {
                if (callback == null) return
                val hasFine = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.ACCESS_FINE_LOCATION
                ) == PackageManager.PERMISSION_GRANTED
                val hasCoarse = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.ACCESS_COARSE_LOCATION
                ) == PackageManager.PERMISSION_GRANTED

                if (hasFine || hasCoarse) {
                    if (!origin.isNullOrBlank()) {
                        GeolocationPermissions.getInstance().allow(origin)
                    }
                    callback.invoke(origin, true, true)
                } else {
                    pendingGeoCallback?.invoke(pendingGeoOrigin, false, false)
                    pendingGeoOrigin = origin
                    pendingGeoCallback = callback
                    locationPermissionLauncher.launch(
                        arrayOf(
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                        )
                    )
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val wantsVideo = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                if (!wantsVideo) {
                    request.deny()
                    return
                }
                runOnUiThread {
                    val hasCameraPerm = ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.CAMERA
                    ) == PackageManager.PERMISSION_GRANTED
                    if (hasCameraPerm) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                    } else {
                        pendingWebPermissionRequest?.deny()
                        pendingWebPermissionRequest = request
                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    }
                }
            }

            override fun onPermissionRequestCanceled(request: PermissionRequest?) {
                if (request != null && pendingWebPermissionRequest === request) {
                    pendingWebPermissionRequest = null
                }
            }
        }

        webView.addJavascriptInterface(BlobDownloadBridge(), "AndroidBlobBridge")
        webView.addJavascriptInterface(AppInfoBridge(), "AndroidAppBridge")

        webView.setDownloadListener(DownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            if (url.isNullOrBlank()) return@DownloadListener
            if (url.startsWith("blob:") || url.startsWith("data:")) {
                val guessedName = URLUtil.guessFileName(url, contentDisposition, mimeType ?: "application/pdf")
                val safeName = (if ((mimeType ?: "").contains("pdf", true) && !guessedName.endsWith(".pdf", true)) {
                    "G4S-ID-Cards.pdf"
                } else {
                    guessedName
                }).replace("'", "")
                val safeMime = (mimeType ?: "application/pdf").replace("'", "")
                val safeUrl = url.replace("'", "\\'")
                val js = """
                    (function() {
                      fetch('$safeUrl').then(function(r) { return r.blob(); }).then(function(blob) {
                        var reader = new FileReader();
                        reader.onloadend = function() {
                          if (window.AndroidBlobBridge && reader.result) {
                            window.AndroidBlobBridge.saveBase64File(reader.result, '$safeName', '$safeMime');
                          }
                        };
                        reader.readAsDataURL(blob);
                      }).catch(function() {});
                    })();
                """.trimIndent()
                webView.evaluateJavascript(js, null)
                return@DownloadListener
            }
            if (url.startsWith("http://") || url.startsWith("https://")) {
                val lowerUrl = url.lowercase()
                val lowerMime = (mimeType ?: "").lowercase()
                if (lowerUrl.endsWith(".apk") || lowerMime.contains("android.package-archive")) {
                    startInAppApkUpdate(url)
                    return@DownloadListener
                }
                try {
                    val fileName = URLUtil.guessFileName(url, contentDisposition, mimeType)
                    val request = DownloadManager.Request(Uri.parse(url)).apply {
                        setMimeType(mimeType)
                        addRequestHeader("User-Agent", userAgent)
                        setTitle(fileName)
                        setDescription("Downloading from G4S Cumilla Dashboard")
                        setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                        setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
                    }
                    val dm = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
                    dm.enqueue(request)
                    Toast.makeText(this, "Downloading $fileName...", Toast.LENGTH_SHORT).show()
                } catch (_: Exception) {
                    openExternalUri(Uri.parse(url))
                }
            } else {
                openExternalUri(Uri.parse(url))
            }
        })
    }

    private inner class BlobDownloadBridge {
        @android.webkit.JavascriptInterface
        fun saveBase64File(dataUrl: String, fileName: String, mimeType: String) {
            Thread {
                try {
                    val base64Part = dataUrl.substringAfter(",", dataUrl)
                    val bytes = android.util.Base64.decode(base64Part, android.util.Base64.DEFAULT)
                    val outDir = File(cacheDir, "camera").apply { mkdirs() }
                    val cleanName = fileName.ifBlank { "document.pdf" }.replace(Regex("[^a-zA-Z0-9._-]"), "_")
                    val outFile = File(outDir, cleanName)
                    outFile.writeBytes(bytes)

                    val uri = FileProvider.getUriForFile(
                        this@MainActivity,
                        "${packageName}.fileprovider",
                        outFile
                    )
                    val resolvedMime = mimeType.ifBlank { "application/pdf" }
                    runOnUiThread {
                        try {
                            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                                type = resolvedMime
                                putExtra(Intent.EXTRA_STREAM, uri)
                                putExtra(Intent.EXTRA_SUBJECT, cleanName)
                                putExtra(Intent.EXTRA_TITLE, cleanName)
                                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            }
                            suppressNextBackgroundLock = true
                            startActivity(Intent.createChooser(shareIntent, "Share $cleanName"))
                        } catch (_: Exception) {
                            suppressNextBackgroundLock = false
                            Toast.makeText(this@MainActivity, "Could not prepare file to share.", Toast.LENGTH_SHORT).show()
                        }
                    }
                } catch (_: Exception) {
                    runOnUiThread {
                        suppressNextBackgroundLock = false
                        Toast.makeText(this@MainActivity, "Could not prepare file to share.", Toast.LENGTH_SHORT).show()
                    }
                }
            }.start()
        }

        @android.webkit.JavascriptInterface
        fun downloadBase64File(dataUrl: String, fileName: String, mimeType: String) {
            Thread {
                try {
                    val base64Part = dataUrl.substringAfter(",", dataUrl)
                    val bytes = android.util.Base64.decode(base64Part, android.util.Base64.DEFAULT)
                    val cleanName = fileName.ifBlank { "document.pdf" }.replace(Regex("[^a-zA-Z0-9._-]"), "_")
                    val resolvedMime = mimeType.ifBlank { "application/pdf" }

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        val values = ContentValues().apply {
                            put(MediaStore.Downloads.DISPLAY_NAME, cleanName)
                            put(MediaStore.Downloads.MIME_TYPE, resolvedMime)
                            put(MediaStore.Downloads.IS_PENDING, 1)
                        }
                        val resolver = contentResolver
                        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        if (uri != null) {
                            resolver.openOutputStream(uri)?.use { it.write(bytes) }
                            values.clear()
                            values.put(MediaStore.Downloads.IS_PENDING, 0)
                            resolver.update(uri, values, null, null)
                            runOnUiThread {
                                Toast.makeText(
                                    this@MainActivity,
                                    "Saved $cleanName to Downloads.",
                                    Toast.LENGTH_SHORT
                                ).show()
                            }
                            return@Thread
                        }
                    } else {
                        val dlDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                        dlDir.mkdirs()
                        var target = File(dlDir, cleanName)
                        if (target.exists()) {
                            val dotIdx = cleanName.lastIndexOf('.')
                            val base = if (dotIdx > 0) cleanName.substring(0, dotIdx) else cleanName
                            val ext = if (dotIdx > 0) cleanName.substring(dotIdx) else ""
                            target = File(dlDir, "${base}_${System.currentTimeMillis()}${ext}")
                        }
                        target.writeBytes(bytes)
                        val savedName = target.name
                        runOnUiThread {
                            Toast.makeText(
                                this@MainActivity,
                                "Saved $savedName to Downloads.",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                        return@Thread
                    }
                } catch (_: Exception) {
                    // Fall back to Share/Save chooser if direct Downloads write isn't permitted
                }
                saveBase64File(dataUrl, fileName, mimeType)
            }.start()
        }

        @android.webkit.JavascriptInterface
        fun shareText(title: String?, text: String?) {
            val cleanText = text?.trim().orEmpty()
            if (cleanText.isEmpty()) return
            val cleanTitle = title?.trim().takeIf { !it.isNullOrEmpty() } ?: "G4S Cumilla BRIMP"
            runOnUiThread {
                try {
                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_SUBJECT, cleanTitle)
                        putExtra(Intent.EXTRA_TEXT, cleanText)
                    }
                    suppressNextBackgroundLock = true
                    startActivity(Intent.createChooser(shareIntent, cleanTitle))
                } catch (_: Exception) {
                    suppressNextBackgroundLock = false
                    Toast.makeText(this@MainActivity, "Could not open Share dialog.", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    private inner class AppInfoBridge {
        @android.webkit.JavascriptInterface
        fun getAppInfoJson(): String {
            val safeVersionName = BuildConfig.VERSION_NAME.replace("\"", "")
            val safePkg = packageName.replace("\"", "")
            return """{"isApp":true,"packageName":"$safePkg","versionName":"$safeVersionName","versionCode":${BuildConfig.VERSION_CODE}}"""
        }

        @android.webkit.JavascriptInterface
        fun openExternalUrl(url: String?) {
            val trimmed = url?.trim().orEmpty()
            if (!trimmed.startsWith("https://") && !trimmed.startsWith("http://")) return
            runOnUiThread {
                openExternalUri(Uri.parse(trimmed))
            }
        }

        @android.webkit.JavascriptInterface
        fun installApkUpdate(url: String?) {
            val trimmed = url?.trim().orEmpty()
            if (!trimmed.startsWith("https://") && !trimmed.startsWith("http://")) return
            runOnUiThread {
                startInAppApkUpdate(trimmed)
            }
        }

        @android.webkit.JavascriptInterface
        fun printPage(jobName: String?) {
            val safeName = jobName?.trim().takeIf { !it.isNullOrEmpty() } ?: "G4S_ID_Card_Form"
            runOnUiThread {
                try {
                    val printManager = getSystemService(Context.PRINT_SERVICE) as? PrintManager
                    if (printManager == null) {
                        Toast.makeText(
                            this@MainActivity,
                            "Printing is not available on this device.",
                            Toast.LENGTH_SHORT
                        ).show()
                        return@runOnUiThread
                    }
                    val adapter = webView.createPrintDocumentAdapter(safeName)
                    val attrs = PrintAttributes.Builder()
                        .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                        .build()
                    suppressNextBackgroundLock = true
                    printManager.print(safeName, adapter, attrs)
                } catch (_: Exception) {
                    Toast.makeText(
                        this@MainActivity,
                        "Could not open print dialog.",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }

        @android.webkit.JavascriptInterface
        fun pickContact(slot: String?) {
            val cleanSlot = if (slot == "p2") "p2" else "p1"
            runOnUiThread {
                pendingContactSlot = cleanSlot
                val hasContactsPerm = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.READ_CONTACTS
                ) == PackageManager.PERMISSION_GRANTED
                if (hasContactsPerm) {
                    launchNativeContactPicker()
                } else {
                    contactsPermissionLauncher.launch(Manifest.permission.READ_CONTACTS)
                }
            }
        }

        @android.webkit.JavascriptInterface
        fun getCurrentLocation() {
            runOnUiThread {
                val hasFine = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.ACCESS_FINE_LOCATION
                ) == PackageManager.PERMISSION_GRANTED
                val hasCoarse = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.ACCESS_COARSE_LOCATION
                ) == PackageManager.PERMISSION_GRANTED

                if (hasFine || hasCoarse) {
                    captureNativeLocation()
                } else {
                    pendingNativeLocationRequest = true
                    locationPermissionLauncher.launch(
                        arrayOf(
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                        )
                    )
                }
            }
        }

        @android.webkit.JavascriptInterface
        fun openAppSettings() {
            runOnUiThread {
                try {
                    val intent = Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", packageName, null)
                    ).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(intent)
                } catch (_: Exception) {
                    Toast.makeText(
                        this@MainActivity,
                        "Could not open app settings.",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }

        @android.webkit.JavascriptInterface
        fun openLocationSettings() {
            runOnUiThread {
                try {
                    startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
                } catch (_: Exception) {
                    openAppSettings()
                }
            }
        }

        @android.webkit.JavascriptInterface
        fun saveAuthSession(key: String?, valueJson: String?) {
            val cleanKey = key?.trim().orEmpty()
            val cleanVal = valueJson.orEmpty()
            if (cleanKey.isEmpty() || cleanVal.isEmpty()) return
            runCatching {
                getSharedPreferences("g4s_persistent_auth", Context.MODE_PRIVATE)
                    .edit()
                    .putString(cleanKey, cleanVal)
                    .commit()
                CookieManager.getInstance().flush()
            }
            NotificationPollJobService.schedule(applicationContext)
        }

        @android.webkit.JavascriptInterface
        fun loadAuthSession(key: String?): String {
            val cleanKey = key?.trim().orEmpty()
            if (cleanKey.isEmpty()) return ""
            return runCatching {
                getSharedPreferences("g4s_persistent_auth", Context.MODE_PRIVATE)
                    .getString(cleanKey, "") ?: ""
            }.getOrDefault("")
        }

        @android.webkit.JavascriptInterface
        fun clearAuthSession(key: String?) {
            val cleanKey = key?.trim().orEmpty()
            if (cleanKey.isEmpty()) return
            runCatching {
                getSharedPreferences("g4s_persistent_auth", Context.MODE_PRIVATE)
                    .edit()
                    .remove(cleanKey)
                    .commit()
                CookieManager.getInstance().flush()
            }
        }

        @android.webkit.JavascriptInterface
        fun requestNotificationPermission() {
            runOnUiThread {
                requestPostNotificationsIfNeeded()
            }
        }

        @android.webkit.JavascriptInterface
        fun markNotificationSeen(createdAtMs: Double) {
            val ms = createdAtMs.toLong()
            if (ms > 0L) {
                AppNotificationHelper.markSeen(applicationContext, ms)
            }
        }

        @android.webkit.JavascriptInterface
        fun markNotificationSeenWithId(createdAtMs: Double, id: String?) {
            val ms = createdAtMs.toLong()
            val cleanId = id?.trim().orEmpty()
            if (ms > 0L || cleanId.isNotEmpty()) {
                AppNotificationHelper.markSeen(applicationContext, ms, cleanId)
            }
        }

        @android.webkit.JavascriptInterface
        fun showAppNotification(
            id: String?,
            title: String?,
            message: String?,
            category: String?,
            actionType: String?,
            actionTarget: String?,
            createdAtMs: Double
        ) {
            val cleanId = id?.trim().orEmpty()
            val cleanTitle = title?.trim().orEmpty()
            val cleanMsg = message?.trim().orEmpty()
            val cleanCat = category?.trim().orEmpty().ifEmpty { "general" }
            val cleanAction = actionType?.trim().orEmpty().ifEmpty { "none" }
            val cleanTarget = actionTarget?.trim().orEmpty()
            val ms = createdAtMs.toLong()
            AppNotificationHelper.showNotification(
                context = applicationContext,
                id = cleanId,
                title = cleanTitle,
                message = cleanMsg,
                category = cleanCat,
                actionType = cleanAction,
                actionTarget = cleanTarget,
                createdAtMs = ms,
                forceShow = false
            )
        }

        @android.webkit.JavascriptInterface
        fun getBiometricStatusJson(): String {
            return buildBiometricStatusJson().toString()
        }

        @android.webkit.JavascriptInterface
        fun enableBiometricLock() {
            runOnUiThread {
                when (getBiometricCapability()) {
                    BiometricManager.BIOMETRIC_SUCCESS -> promptEnableBiometricLock()
                    BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> openDeviceBiometricEnrollSettings()
                    else -> Toast.makeText(
                        this@MainActivity,
                        "Fingerprint sensor is not available on this phone.",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }

        @android.webkit.JavascriptInterface
        fun disableBiometricLock() {
            runOnUiThread {
                if (!isBiometricEnabled()) {
                    dispatchBiometricStatusToJs()
                    return@runOnUiThread
                }
                promptDisableBiometricLock()
            }
        }

        @android.webkit.JavascriptInterface
        fun promptBiometricSetupIfNeeded() {
            runOnUiThread {
                if (shouldPromptBiometricSetup()) {
                    showBiometricSetupOverlay()
                }
            }
        }

        @android.webkit.JavascriptInterface
        fun openBiometricEnrollSettings() {
            runOnUiThread {
                openDeviceBiometricEnrollSettings(preferManageScreen = false)
            }
        }

        @android.webkit.JavascriptInterface
        fun openDeviceSecuritySettings() {
            runOnUiThread {
                openDeviceBiometricEnrollSettings(preferManageScreen = true)
            }
        }

        @android.webkit.JavascriptInterface
        fun setBiometricLockTimeoutMs(timeoutMs: Long) {
            runOnUiThread {
                val safeTimeout = if (timeoutMs in ALLOWED_LOCK_TIMEOUTS_MS) timeoutMs else DEFAULT_LOCK_RECHECK_TIMEOUT_MS
                setBiometricLockTimeoutMsPref(safeTimeout)
                dispatchBiometricStatusToJs()
            }
        }

        @android.webkit.JavascriptInterface
        fun setBiometricAllowCredential(allowed: Boolean) {
            runOnUiThread {
                setBiometricAllowCredentialPref(allowed)
                dispatchBiometricStatusToJs()
            }
        }

        @android.webkit.JavascriptInterface
        fun lockAppNow() {
            runOnUiThread {
                if (!isBiometricEnabled() || getBiometricCapability() != BiometricManager.BIOMETRIC_SUCCESS) {
                    Toast.makeText(
                        this@MainActivity,
                        "Enable Fingerprint Lock first.",
                        Toast.LENGTH_SHORT
                    ).show()
                    dispatchBiometricStatusToJs()
                    return@runOnUiThread
                }
                manualLockActive = true
                setLastBiometricAuthAtMs(0L)
                isSessionUnlocked = false
                showBiometricLockOverlay(autoPrompt = true)
            }
        }
    }

    private fun requestPostNotificationsIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private fun captureNotificationTapIntent(targetIntent: Intent?) {
        val payload = AppNotificationHelper.extractPayloadFromIntent(targetIntent) ?: return
        pendingNotificationTapPayload = payload
        AppNotificationHelper.clearIntentNotificationExtras(targetIntent)
    }

    private fun flushPendingNotificationTapToJs() {
        val payload = pendingNotificationTapPayload ?: return
        pendingNotificationTapPayload = null
        val json = payload.toString()
        val js = "if (typeof window.__onAndroidNotificationTapped === 'function') { window.__onAndroidNotificationTapped($json); }"
        webView.postDelayed({
            webView.evaluateJavascript(js, null)
        }, 450L)
    }

    @SuppressLint("MissingPermission")
    private fun captureNativeLocation() {
        activeLocationCleanup?.invoke()
        activeLocationCleanup = null

        val hasFine = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED

        if (!hasFine && !hasCoarse) {
            dispatchLocationResultToJs(
                JSONObject().apply {
                    put("ok", false)
                    put("denied", true)
                    put("canAskAgain", true)
                }
            )
            return
        }

        val locationManager = getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        if (locationManager == null) {
            dispatchLocationResultToJs(
                JSONObject().apply {
                    put("ok", false)
                    put("unavailable", true)
                }
            )
            return
        }

        val locationEnabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            locationManager.isLocationEnabled
        } else {
            runCatching { locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER) }.getOrDefault(false) ||
                runCatching { locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER) }.getOrDefault(false)
        }

        if (!locationEnabled) {
            dispatchLocationResultToJs(
                JSONObject().apply {
                    put("ok", false)
                    put("providerDisabled", true)
                }
            )
            return
        }

        val nowMs = System.currentTimeMillis()
        val bestCached = getBestLastKnownLocation(locationManager)
        if (bestCached != null && (nowMs - bestCached.time) <= 25_000L && bestCached.accuracy <= 150f) {
            dispatchLocationSuccess(bestCached)
            return
        }

        val gpsEnabled = runCatching { locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER) }.getOrDefault(false)
        val netEnabled = runCatching { locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER) }.getOrDefault(false)
        val providers = mutableListOf<String>()
        if (gpsEnabled) providers.add(LocationManager.GPS_PROVIDER)
        if (netEnabled) providers.add(LocationManager.NETWORK_PROVIDER)

        if (providers.isEmpty()) {
            if (bestCached != null) {
                dispatchLocationSuccess(bestCached)
            } else {
                dispatchLocationResultToJs(
                    JSONObject().apply {
                        put("ok", false)
                        put("providerDisabled", true)
                    }
                )
            }
            return
        }

        val settled = AtomicBoolean(false)
        val cancellationSignals = mutableListOf<CancellationSignal>()
        val listeners = mutableListOf<LocationListener>()
        var timeoutRunnable: Runnable? = null

        val cleanup = {
            timeoutRunnable?.let { mainHandler.removeCallbacks(it) }
            timeoutRunnable = null
            cancellationSignals.forEach { signal ->
                runCatching { signal.cancel() }
            }
            cancellationSignals.clear()
            listeners.forEach { listener ->
                runCatching { locationManager.removeUpdates(listener) }
            }
            listeners.clear()
            activeLocationCleanup = null
        }
        activeLocationCleanup = cleanup

        val finishWithLocation = { location: Location ->
            if (settled.compareAndSet(false, true)) {
                cleanup()
                dispatchLocationSuccess(location)
            }
        }

        val finishWithFallback = {
            if (settled.compareAndSet(false, true)) {
                cleanup()
                val recentCached = bestCached?.takeIf { (System.currentTimeMillis() - it.time) <= 15 * 60_000L }
                if (recentCached != null) {
                    dispatchLocationSuccess(recentCached)
                } else {
                    dispatchLocationResultToJs(
                        JSONObject().apply {
                            put("ok", false)
                            put("unavailable", true)
                        }
                    )
                }
            }
        }

        timeoutRunnable = Runnable { finishWithFallback() }.also {
            mainHandler.postDelayed(it, 9000L)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            var remainingCallbacks = providers.size
            providers.forEach { provider ->
                val signal = CancellationSignal()
                cancellationSignals.add(signal)
                try {
                    locationManager.getCurrentLocation(
                        provider,
                        signal,
                        ContextCompat.getMainExecutor(this),
                        Consumer { location ->
                            if (location != null) {
                                finishWithLocation(location)
                            } else {
                                remainingCallbacks -= 1
                                if (remainingCallbacks <= 0) {
                                    finishWithFallback()
                                }
                            }
                        }
                    )
                } catch (_: Exception) {
                    remainingCallbacks -= 1
                    if (remainingCallbacks <= 0) {
                        finishWithFallback()
                    }
                }
            }
        } else {
            providers.forEach { provider ->
                val listener = object : LocationListener {
                    override fun onLocationChanged(location: Location) {
                        finishWithLocation(location)
                    }

                    @Deprecated("Deprecated in Android API 29")
                    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}

                    override fun onProviderEnabled(provider: String) {}

                    override fun onProviderDisabled(provider: String) {}
                }
                try {
                    locationManager.requestLocationUpdates(
                        provider,
                        0L,
                        0f,
                        listener,
                        Looper.getMainLooper()
                    )
                    listeners.add(listener)
                } catch (_: Exception) {
                    // Ignore failing individual provider
                }
            }
            if (listeners.isEmpty()) {
                finishWithFallback()
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun getBestLastKnownLocation(locationManager: LocationManager): Location? {
        val candidates = listOf(
            LocationManager.GPS_PROVIDER,
            LocationManager.NETWORK_PROVIDER,
            LocationManager.PASSIVE_PROVIDER
        ).mapNotNull { provider ->
            runCatching { locationManager.getLastKnownLocation(provider) }.getOrNull()
        }
        return candidates.maxWithOrNull(Comparator { a, b ->
            val timeDiff = a.time - b.time
            if (kotlin.math.abs(timeDiff) > 60_000L) {
                timeDiff.compareTo(0L)
            } else {
                b.accuracy.compareTo(a.accuracy)
            }
        })
    }

    private fun dispatchLocationSuccess(location: Location) {
        val payload = JSONObject().apply {
            put("ok", true)
            put("lat", location.latitude)
            put("lng", location.longitude)
            put("accuracy", location.accuracy.toInt())
        }
        dispatchLocationResultToJs(payload)
    }

    private fun dispatchLocationResultToJs(payload: JSONObject) {
        val json = payload.toString()
        val js = "if (typeof window.__onAndroidLocationResult === 'function') { window.__onAndroidLocationResult($json); }"
        webView.post {
            webView.evaluateJavascript(js, null)
        }
    }

    private fun launchNativeContactPicker() {
        val slot = pendingContactSlot ?: "p1"
        val phoneIntent = Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI)
        try {
            suppressNextBackgroundLock = true
            contactPickerLauncher.launch(phoneIntent)
            return
        } catch (_: Exception) {
            // Fall back to generic contacts picker URI
        }
        val contactIntent = Intent(Intent.ACTION_PICK, ContactsContract.Contacts.CONTENT_URI)
        try {
            suppressNextBackgroundLock = true
            contactPickerLauncher.launch(contactIntent)
        } catch (_: Exception) {
            pendingContactSlot = null
            val payload = JSONObject().apply {
                put("error", "unavailable")
            }
            dispatchContactResultToJs(slot, payload)
        }
    }

    private fun readContactFromUri(uri: Uri): JSONObject {
        var displayName = ""
        val numbers = mutableListOf<String>()
        try {
            contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(ContactsContract.Contacts.DISPLAY_NAME)
                    if (nameIdx >= 0) {
                        displayName = cursor.getString(nameIdx)?.trim().orEmpty()
                    }
                    val phoneIdx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER)
                    if (phoneIdx >= 0) {
                        val num = cursor.getString(phoneIdx)?.trim().orEmpty()
                        if (num.isNotEmpty()) numbers.add(num)
                    }
                    val contactIdIdx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.CONTACT_ID)
                    val idIdx = cursor.getColumnIndex(ContactsContract.Contacts._ID)
                    val contactId = when {
                        contactIdIdx >= 0 -> cursor.getString(contactIdIdx)
                        phoneIdx < 0 && idIdx >= 0 -> cursor.getString(idIdx)
                        else -> null
                    }
                    if (!contactId.isNullOrBlank()) {
                        contentResolver.query(
                            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                            arrayOf(
                                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                                ContactsContract.CommonDataKinds.Phone.NUMBER
                            ),
                            "${ContactsContract.CommonDataKinds.Phone.CONTACT_ID} = ?",
                            arrayOf(contactId),
                            null
                        )?.use { phoneCursor ->
                            val pNameIdx = phoneCursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
                            val pNumIdx = phoneCursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER)
                            while (phoneCursor.moveToNext()) {
                                if (displayName.isEmpty() && pNameIdx >= 0) {
                                    displayName = phoneCursor.getString(pNameIdx)?.trim().orEmpty()
                                }
                                if (pNumIdx >= 0) {
                                    val num = phoneCursor.getString(pNumIdx)?.trim().orEmpty()
                                    if (num.isNotEmpty() && !numbers.contains(num)) {
                                        numbers.add(num)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        } catch (_: SecurityException) {
            return JSONObject().apply {
                put("error", "permission_denied")
                put("canAskAgain", shouldShowRequestPermissionRationale(Manifest.permission.READ_CONTACTS))
            }
        } catch (_: Exception) {
            return JSONObject().apply {
                put("error", "read_failed")
            }
        }

        val numArr = JSONArray()
        numbers.forEach { numArr.put(it) }
        return JSONObject().apply {
            put("name", displayName)
            put("numbers", numArr)
        }
    }

    private fun dispatchContactResultToJs(slot: String, payload: JSONObject) {
        val safeSlot = if (slot == "p2") "p2" else "p1"
        val json = payload.toString()
        val js = "if (typeof window.__onAndroidContactPicked === 'function') { window.__onAndroidContactPicked('$safeSlot', $json); }"
        webView.post {
            webView.evaluateJavascript(js, null)
        }
    }

    private fun launchFileChooser(params: WebChromeClient.FileChooserParams?, allowCamera: Boolean) {
        val acceptTypes = params?.acceptTypes
            ?.map { it.trim().lowercase() }
            ?.filter { it.isNotEmpty() }
            ?: emptyList()
        val wantsPdf = acceptTypes.any { it.contains("pdf") }
        val wantsImage = acceptTypes.any { it.contains("image") }
        val allowMultiple = params?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE

        // Direct Documents/Files picker for PDFs (never show Camera or Gallery)
        if (wantsPdf && !wantsImage) {
            val docIntent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "application/pdf"
                putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("application/pdf"))
                if (allowMultiple) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            }
            val fallbackIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "application/pdf"
                if (allowMultiple) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            }
            try {
                suppressNextBackgroundLock = true
                if (docIntent.resolveActivity(packageManager) != null) {
                    fileChooserLauncher.launch(docIntent)
                } else {
                    fileChooserLauncher.launch(Intent.createChooser(fallbackIntent, "Select PDF Document"))
                }
            } catch (_: Exception) {
                try {
                    suppressNextBackgroundLock = true
                    fileChooserLauncher.launch(Intent.createChooser(fallbackIntent, "Select PDF Document"))
                } catch (_: Exception) {
                    filePathCallback?.onReceiveValue(null)
                    filePathCallback = null
                }
            }
            return
        }

        // Direct Documents picker for other non-image files (JSON, CSV, Excel, etc.)
        if (acceptTypes.isNotEmpty() && !wantsImage) {
            val docIntent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = if (acceptTypes.size == 1 && acceptTypes[0].contains("/")) acceptTypes[0] else "*/*"
                if (allowMultiple) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            }
            try {
                suppressNextBackgroundLock = true
                fileChooserLauncher.launch(docIntent)
            } catch (_: Exception) {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = null
            }
            return
        }

        val captureIntent = if (allowCamera) createCameraIntent() else null

        if (params?.isCaptureEnabled == true && captureIntent != null) {
            try {
                fileChooserLauncher.launch(captureIntent)
                return
            } catch (_: Exception) {
                // Fall back to standard chooser below
            }
        }

        val galleryIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
            if (allowMultiple) {
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            }
        }

        val chooser = Intent(Intent.ACTION_CHOOSER).apply {
            putExtra(Intent.EXTRA_INTENT, galleryIntent)
            putExtra(Intent.EXTRA_TITLE, "Select or Capture NID Image")
            if (captureIntent != null) {
                putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(captureIntent))
            }
        }

        try {
            suppressNextBackgroundLock = true
            fileChooserLauncher.launch(chooser)
        } catch (_: Exception) {
            filePathCallback?.onReceiveValue(null)
            filePathCallback = null
            pendingCaptureUri = null
        }
    }

    private fun createCameraIntent(): Intent? {
        return try {
            val cacheDir = File(cacheDir, "camera").apply { mkdirs() }
            val photoFile = File.createTempFile("nid_", ".jpg", cacheDir)
            val uri = FileProvider.getUriForFile(
                this,
                "${packageName}.fileprovider",
                photoFile
            )
            pendingCaptureUri = uri
            Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                putExtra(MediaStore.EXTRA_OUTPUT, uri)
                addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
        } catch (_: Exception) {
            pendingCaptureUri = null
            null
        }
    }

    private fun cleanupUpdateArtifactsIfInstalled() {
        val prefs = getSharedPreferences(ApkUpdateCleaner.PREFS_NAME, Context.MODE_PRIVATE)
        val downloadedForVer = prefs.getInt(ApkUpdateCleaner.KEY_DOWNLOADED_FOR_VERSION_CODE, -1)
        val downloadedAtMs = prefs.getLong(ApkUpdateCleaner.KEY_DOWNLOADED_AT_MS, 0L)
        val isUpgradeComplete = downloadedForVer > 0 && BuildConfig.VERSION_CODE > downloadedForVer
        val isExpired = downloadedAtMs > 0L && (System.currentTimeMillis() - downloadedAtMs) > 24L * 60L * 60L * 1000L
        if (isUpgradeComplete || isExpired) {
            ApkUpdateCleaner.cleanupDownloadedApks(applicationContext)
        }
    }

    private fun dispatchUpdateStatusToJs(status: String, message: String) {
        val payload = JSONObject().apply {
            put("status", status)
            put("message", message)
        }.toString()
        val js = "if (typeof window.__onAndroidUpdateStatus === 'function') { window.__onAndroidUpdateStatus($payload); }"
        webView.post {
            webView.evaluateJavascript(js, null)
        }
    }

    private fun startInAppApkUpdate(url: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            pendingInstallApkUrl = url
            Toast.makeText(
                this,
                "Please allow \"Install unknown apps\" for G4S Cumilla to update.",
                Toast.LENGTH_LONG
            ).show()
            try {
                val permIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:$packageName")
                )
                unknownSourcesPermissionLauncher.launch(permIntent)
            } catch (_: Exception) {
                pendingInstallApkUrl = null
                openExternalUri(Uri.parse(url))
            }
            return
        }

        if (!isDownloadingApkUpdate.compareAndSet(false, true)) {
            Toast.makeText(this, "App update download is already in progress...", Toast.LENGTH_SHORT).show()
            return
        }

        dispatchUpdateStatusToJs("downloading", "Downloading update package...")
        Toast.makeText(this, "Downloading app update...", Toast.LENGTH_SHORT).show()

        Thread {
            var partFile: File? = null
            var apkFile: File? = null
            try {
                val updatesDir = ApkUpdateCleaner.getUpdatesDir(applicationContext)
                updatesDir.listFiles()?.forEach { old -> runCatching { old.deleteRecursively() } }

                partFile = File(updatesDir, "g4s-update.apk.part")
                apkFile = File(updatesDir, "g4s-update.apk")

                var currentUrl = url
                var conn: HttpURLConnection? = null
                var hops = 0
                while (hops < 6) {
                    conn?.disconnect()
                    val nextConn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                        instanceFollowRedirects = false
                        connectTimeout = 15_000
                        readTimeout = 60_000
                        setRequestProperty("User-Agent", "G4SCumillaApp/${BuildConfig.VERSION_NAME}")
                    }
                    val code = nextConn.responseCode
                    if (code in 300..399) {
                        val location = nextConn.getHeaderField("Location")
                        nextConn.disconnect()
                        if (location.isNullOrBlank()) {
                            throw IllegalStateException("Empty redirect during APK download")
                        }
                        currentUrl = URL(URL(currentUrl), location).toString()
                        hops += 1
                        continue
                    }
                    conn = nextConn
                    break
                }

                val activeConn = conn ?: throw IllegalStateException("Too many redirects")
                try {
                    if (activeConn.responseCode !in 200..299) {
                        throw IllegalStateException("HTTP ${activeConn.responseCode}")
                    }
                    activeConn.inputStream.use { input ->
                        FileOutputStream(partFile).use { output ->
                            val buffer = ByteArray(16 * 1024)
                            while (true) {
                                val read = input.read(buffer)
                                if (read <= 0) break
                                output.write(buffer, 0, read)
                            }
                            output.flush()
                        }
                    }
                } finally {
                    activeConn.disconnect()
                }

                if (!partFile.exists() || partFile.length() < 100_000L) {
                    throw IllegalStateException("Downloaded APK file invalid")
                }
                if (apkFile.exists()) apkFile.delete()
                if (!partFile.renameTo(apkFile)) {
                    partFile.copyTo(apkFile, overwrite = true)
                    partFile.delete()
                }

                getSharedPreferences(ApkUpdateCleaner.PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(ApkUpdateCleaner.KEY_PENDING_APK_PATH, apkFile.absolutePath)
                    .putInt(ApkUpdateCleaner.KEY_DOWNLOADED_FOR_VERSION_CODE, BuildConfig.VERSION_CODE)
                    .putLong(ApkUpdateCleaner.KEY_DOWNLOADED_AT_MS, System.currentTimeMillis())
                    .commit()

                val finalApk = apkFile
                runOnUiThread {
                    isDownloadingApkUpdate.set(false)
                    dispatchUpdateStatusToJs("installing", "Opening installer...")
                    try {
                        val apkUri = FileProvider.getUriForFile(
                            this,
                            "${packageName}.fileprovider",
                            finalApk
                        )
                        val installIntent = Intent(Intent.ACTION_VIEW).apply {
                            setDataAndType(apkUri, "application/vnd.android.package-archive")
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(installIntent)
                    } catch (_: Exception) {
                        ApkUpdateCleaner.cleanupDownloadedApks(applicationContext)
                        dispatchUpdateStatusToJs("error", "Could not start installer. Opening browser...")
                        openExternalUri(Uri.parse(url))
                    }
                }
            } catch (_: Exception) {
                runCatching { partFile?.delete() }
                runCatching { apkFile?.delete() }
                runOnUiThread {
                    isDownloadingApkUpdate.set(false)
                    dispatchUpdateStatusToJs("error", "Download failed. Opening browser...")
                    Toast.makeText(this, "Opening download in browser...", Toast.LENGTH_SHORT).show()
                    openExternalUri(Uri.parse(url))
                }
            }
        }.start()
    }

    private fun openExternalUri(uri: Uri) {
        try {
            suppressNextBackgroundLock = true
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: Exception) {
            suppressNextBackgroundLock = false
            Toast.makeText(this, "No app available to open link", Toast.LENGTH_SHORT).show()
        }
    }

    private fun isNetworkAvailable(): Boolean {
        return try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN))
        } catch (_: Exception) {
            true
        }
    }

    private fun showOfflineState(failedUrl: String? = null) {
        mainFrameLoadFailed = true
        if (!failedUrl.isNullOrBlank() &&
            failedUrl != "about:blank" &&
            !failedUrl.startsWith("chrome-error://")
        ) {
            lastPortalAttemptUrl = failedUrl
        }
        runOnUiThread {
            startupDismissed = true
            if (::startupOverlay.isInitialized) {
                startupOverlay.animate().cancel()
                startupOverlay.visibility = View.GONE
            }
            webView.animate().cancel()
            webView.alpha = 1f
            webView.visibility = View.INVISIBLE
            runCatching { webView.stopLoading() }
            if (webView.url != "about:blank") {
                runCatching { webView.loadUrl("about:blank") }
            }
            if (::offlineSubtitleView.isInitialized) {
                offlineSubtitleView.text =
                    "No internet connection. Please check your Wi-Fi or mobile data and tap Retry."
            }
            if (::offlineRetryButton.isInitialized) {
                offlineRetryButton.isEnabled = true
                offlineRetryButton.text = "Retry"
            }
            offlineOverlay.visibility = View.VISIBLE
        }
    }

    private fun hideOfflineState() {
        mainFrameLoadFailed = false
        runOnUiThread {
            if (::offlineRetryButton.isInitialized) {
                offlineRetryButton.isEnabled = true
                offlineRetryButton.text = "Retry"
            }
            offlineOverlay.visibility = View.GONE
            webView.visibility = View.VISIBLE
        }
    }

    private fun dpToPx(dp: Int): Int = (dp * resources.displayMetrics.density).toInt()

    private fun createStartupOverlay(): LinearLayout {
        val bgGradient = GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(
                Color.parseColor("#E9F7F3"),
                Color.parseColor("#F4FAF8"),
                Color.WHITE
            )
        )

        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = bgGradient
            setPadding(dpToPx(24), dpToPx(24), dpToPx(24), dpToPx(24))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        val cardBg = GradientDrawable().apply {
            setColor(Color.WHITE)
            cornerRadius = dpToPx(24).toFloat()
            setStroke(dpToPx(1), Color.parseColor("#A7F3D0"))
        }

        val logoCard = FrameLayout(this).apply {
            background = cardBg
            elevation = dpToPx(8).toFloat()
            setPadding(dpToPx(12), dpToPx(12), dpToPx(12), dpToPx(12))
            val lp = LinearLayout.LayoutParams(dpToPx(92), dpToPx(92))
            layoutParams = lp
            alpha = 0f
            scaleX = 0.92f
            scaleY = 0.92f
        }

        val iconView = ImageView(this).apply {
            setImageResource(R.drawable.app_icon)
            scaleType = ImageView.ScaleType.FIT_CENTER
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }
        logoCard.addView(iconView)

        val titleView = TextView(this).apply {
            text = "G4S Cumilla Branch"
            textSize = 20f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#064E3B"))
            gravity = Gravity.CENTER
            setPadding(0, dpToPx(22), 0, dpToPx(10))
        }

        val spinner = ProgressBar(this).apply {
            isIndeterminate = true
            indeterminateTintList = ColorStateList.valueOf(Color.parseColor("#059669"))
            val lp = LinearLayout.LayoutParams(dpToPx(28), dpToPx(28))
            lp.topMargin = dpToPx(4)
            lp.bottomMargin = dpToPx(8)
            layoutParams = lp
        }

        val subtitleView = TextView(this).apply {
            text = "Starting Dashboard..."
            textSize = 12.5f
            setTextColor(Color.parseColor("#64748B"))
            gravity = Gravity.CENTER
        }

        layout.addView(logoCard)
        layout.addView(titleView)
        layout.addView(spinner)
        layout.addView(subtitleView)

        logoCard.animate()
            .alpha(1f)
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(360L)
            .setInterpolator(PathInterpolator(0.22f, 1f, 0.36f, 1f))
            .start()

        return layout
    }

    private fun dismissStartupOverlaySmoothly() {
        runOnUiThread {
            if (startupDismissed) return@runOnUiThread
            val elapsed = SystemClock.elapsedRealtime() - startupLaunchTimeMs
            val waitMs = (240L - elapsed).coerceAtLeast(0L)
            mainHandler.postDelayed({
                if (startupDismissed) return@postDelayed
                startupDismissed = true
                val smoothCurve = PathInterpolator(0.22f, 1f, 0.36f, 1f)
                webView.animate()
                    .alpha(1f)
                    .setDuration(320L)
                    .setInterpolator(smoothCurve)
                    .start()
                if (::startupOverlay.isInitialized && startupOverlay.visibility == View.VISIBLE) {
                    startupOverlay.animate()
                        .alpha(0f)
                        .scaleX(1.02f)
                        .scaleY(1.02f)
                        .setDuration(360L)
                        .setInterpolator(smoothCurve)
                        .withEndAction {
                            startupOverlay.visibility = View.GONE
                            evaluateBiometricGateOnReady()
                        }
                        .start()
                } else {
                    evaluateBiometricGateOnReady()
                }
            }, waitMs)
        }
    }

    private fun createOfflineOverlay(): LinearLayout {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(64, 64, 64, 64)
            setBackgroundColor(Color.parseColor("#ECFDF5"))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        val badge = TextView(this).apply {
            text = "OFFLINE"
            textSize = 12f
            setTextColor(Color.parseColor("#991B1B"))
            setBackgroundColor(Color.parseColor("#FEE2E2"))
            setPadding(28, 10, 28, 10)
            gravity = Gravity.CENTER
        }

        val title = TextView(this).apply {
            text = "You're Offline"
            textSize = 22f
            setTextColor(Color.parseColor("#064E3B"))
            gravity = Gravity.CENTER
            setPadding(0, 28, 0, 0)
        }

        offlineSubtitleView = TextView(this).apply {
            text = "No internet connection. Please check your Wi-Fi or mobile data and tap Retry."
            textSize = 14f
            setTextColor(Color.parseColor("#475569"))
            gravity = Gravity.CENTER
            setPadding(0, 16, 0, 36)
        }

        offlineRetryButton = Button(this).apply {
            text = "Retry"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#059669"))
            setPadding(64, 24, 64, 24)
            setOnClickListener {
                if (!isNetworkAvailable()) {
                    Toast.makeText(
                        this@MainActivity,
                        "Still offline. Please check your internet connection.",
                        Toast.LENGTH_SHORT
                    ).show()
                    return@setOnClickListener
                }
                isEnabled = false
                text = "Connecting..."
                offlineSubtitleView.text = "Reconnecting to G4S Cumilla Branch Dashboard..."
                mainFrameLoadFailed = false
                val currentUrl = webView.url.orEmpty()
                if (currentUrl.isBlank() ||
                    currentUrl == "about:blank" ||
                    currentUrl.startsWith("chrome-error://") ||
                    currentUrl.startsWith("data:")
                ) {
                    webView.loadUrl(lastPortalAttemptUrl ?: BuildConfig.PORTAL_URL)
                } else {
                    webView.reload()
                }
            }
        }

        layout.addView(badge)
        layout.addView(title)
        layout.addView(offlineSubtitleView)
        layout.addView(offlineRetryButton)
        return layout
    }

    private fun getBiometricPrefs() =
        getSharedPreferences(BIOMETRIC_PREFS_NAME, Context.MODE_PRIVATE)

    private fun isBiometricEnabled(): Boolean =
        getBiometricPrefs().getBoolean(KEY_BIOMETRIC_ENABLED, false)

    private fun setBiometricEnabledPref(enabled: Boolean) {
        getBiometricPrefs().edit()
            .putBoolean(KEY_BIOMETRIC_ENABLED, enabled)
            .putBoolean(KEY_BIOMETRIC_SETUP_ANSWERED, true)
            .apply()
    }

    private fun isBiometricSetupAnswered(): Boolean =
        getBiometricPrefs().getBoolean(KEY_BIOMETRIC_SETUP_ANSWERED, false)

    private fun setBiometricSetupAnsweredPref(answered: Boolean) {
        getBiometricPrefs().edit()
            .putBoolean(KEY_BIOMETRIC_SETUP_ANSWERED, answered)
            .apply()
    }

    private fun getBiometricSetupLastPromptAtMs(): Long =
        getBiometricPrefs().getLong(KEY_BIOMETRIC_SETUP_LAST_PROMPT_AT_MS, 0L)

    private fun setBiometricSetupLastPromptAtMs(ms: Long) {
        getBiometricPrefs().edit()
            .putLong(KEY_BIOMETRIC_SETUP_LAST_PROMPT_AT_MS, ms)
            .apply()
    }

    private fun getBiometricSetupSkipDays(): Int {
        val stored = getBiometricPrefs().getInt(KEY_BIOMETRIC_SETUP_SKIP_DAYS, DEFAULT_SETUP_SKIP_DAYS)
        return stored.coerceIn(MIN_SETUP_SKIP_DAYS, MAX_SETUP_SKIP_DAYS)
    }

    private fun setBiometricSetupSkipDaysPref(days: Int) {
        getBiometricPrefs().edit()
            .putInt(KEY_BIOMETRIC_SETUP_SKIP_DAYS, days.coerceIn(MIN_SETUP_SKIP_DAYS, MAX_SETUP_SKIP_DAYS))
            .apply()
    }

    private fun shouldPromptBiometricSetup(): Boolean {
        if (isBiometricEnabled() || mainFrameLoadFailed || !canOfferBiometricSetup()) return false
        if (promptedSetupThisSession) return false
        val lastPromptMs = getBiometricSetupLastPromptAtMs()
        if (lastPromptMs <= 0L) return true
        val elapsed = System.currentTimeMillis() - lastPromptMs
        val intervalMs = getBiometricSetupSkipDays().toLong() * ONE_DAY_MS
        return elapsed >= intervalMs
    }

    private fun getBiometricLockTimeoutMs(): Long {
        val stored = getBiometricPrefs().getLong(KEY_BIOMETRIC_LOCK_TIMEOUT_MS, DEFAULT_LOCK_RECHECK_TIMEOUT_MS)
        return if (stored in ALLOWED_LOCK_TIMEOUTS_MS) stored else DEFAULT_LOCK_RECHECK_TIMEOUT_MS
    }

    private fun setBiometricLockTimeoutMsPref(timeoutMs: Long) {
        getBiometricPrefs().edit()
            .putLong(KEY_BIOMETRIC_LOCK_TIMEOUT_MS, timeoutMs)
            .apply()
    }

    private fun getLastBiometricAuthAtMs(): Long =
        getBiometricPrefs().getLong(KEY_LAST_BIOMETRIC_AUTH_MS, 0L)

    private fun setLastBiometricAuthAtMs(ms: Long) {
        getBiometricPrefs().edit()
            .putLong(KEY_LAST_BIOMETRIC_AUTH_MS, ms)
            .apply()
    }

    private fun isBiometricWindowValid(): Boolean {
        val timeoutMs = getBiometricLockTimeoutMs()
        if (timeoutMs == LOCK_TIMEOUT_NEVER_MS) return !manualLockActive
        if (timeoutMs == LOCK_TIMEOUT_EVERY_OPEN_MS) return false
        val lastAuth = getLastBiometricAuthAtMs()
        if (lastAuth <= 0L) return false
        val elapsed = System.currentTimeMillis() - lastAuth
        if (elapsed < 0L) return false
        return elapsed < timeoutMs
    }

    private fun shouldUnlockWithoutPrompt(isFromBackground: Boolean): Boolean {
        if (manualLockActive) return false
        return when (getBiometricLockTimeoutMs()) {
            LOCK_TIMEOUT_NEVER_MS -> true
            LOCK_TIMEOUT_EVERY_OPEN_MS -> if (isFromBackground) false else isSessionUnlocked
            else -> isBiometricWindowValid()
        }
    }

    private fun isBiometricAllowCredential(): Boolean =
        getBiometricPrefs().getBoolean(KEY_BIOMETRIC_ALLOW_CREDENTIAL, true)

    private fun setBiometricAllowCredentialPref(allowed: Boolean) {
        getBiometricPrefs().edit()
            .putBoolean(KEY_BIOMETRIC_ALLOW_CREDENTIAL, allowed)
            .apply()
    }

    private fun getBiometricCapability(): Int {
        return runCatching {
            BiometricManager.from(this)
                .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK)
        }.getOrDefault(BiometricManager.BIOMETRIC_ERROR_UNSUPPORTED)
    }

    private fun canOfferBiometricSetup(): Boolean {
        val cap = getBiometricCapability()
        return cap == BiometricManager.BIOMETRIC_SUCCESS ||
            cap == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED
    }

    private fun canUseDeviceCredentialFallback(): Boolean {
        val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager ?: return false
        return runCatching { km.isDeviceSecure }.getOrDefault(false)
    }

    private fun buildBiometricStatusJson(): JSONObject {
        val cap = getBiometricCapability()
        val available = cap == BiometricManager.BIOMETRIC_SUCCESS ||
            cap == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED
        val enrolled = cap == BiometricManager.BIOMETRIC_SUCCESS
        val enabled = isBiometricEnabled() && enrolled
        if (isBiometricEnabled() && !enrolled) {
            setBiometricEnabledPref(false)
        }
        return JSONObject().apply {
            put("available", available)
            put("enrolled", enrolled)
            put("enabled", enabled)
            put("answered", isBiometricSetupAnswered())
            put("lockTimeoutMs", getBiometricLockTimeoutMs())
            put("allowDeviceCredential", isBiometricAllowCredential())
            put("deviceSecure", canUseDeviceCredentialFallback())
            put("capability", cap)
        }
    }

    private fun dispatchBiometricStatusToJs() {
        val payload = buildBiometricStatusJson().toString()
        val js = "if (typeof window.__onAndroidBiometricStatus === 'function') { window.__onAndroidBiometricStatus($payload); }"
        webView.post {
            webView.evaluateJavascript(js, null)
        }
    }

    private fun buildBiometricPromptInfo(
        title: String,
        subtitle: String,
        allowDeviceCredential: Boolean
    ): BiometricPrompt.PromptInfo {
        val builder = BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(subtitle)
            .setConfirmationRequired(false)

        if (allowDeviceCredential && canUseDeviceCredentialFallback()) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                builder.setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_WEAK or
                        BiometricManager.Authenticators.DEVICE_CREDENTIAL
                )
            } else {
                @Suppress("DEPRECATION")
                builder.setDeviceCredentialAllowed(true)
            }
        } else {
            builder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK)
            builder.setNegativeButtonText("Cancel")
        }
        return builder.build()
    }

    private fun evaluateBiometricGateOnReady() {
        if (!startupDismissed) return

        val enabled = isBiometricEnabled()
        val cap = getBiometricCapability()

        if (enabled && cap != BiometricManager.BIOMETRIC_SUCCESS) {
            setBiometricEnabledPref(false)
            isSessionUnlocked = true
            dispatchBiometricStatusToJs()
        }

        if (isBiometricEnabled()) {
            isSessionUnlocked = shouldUnlockWithoutPrompt(isFromBackground = false)
            if (!isSessionUnlocked) {
                biometricSetupOverlay.visibility = View.GONE
                showBiometricLockOverlay(autoPrompt = true)
                return
            }
        }

        biometricLockOverlay.visibility = View.GONE

        if (shouldPromptBiometricSetup()) {
            showBiometricSetupOverlay()
        } else if (!::biometricSetupOverlay.isInitialized || biometricSetupOverlay.visibility != View.VISIBLE) {
            biometricSetupOverlay.visibility = View.GONE
        }
    }

    private fun showBiometricLockOverlay(autoPrompt: Boolean) {
        if (!::biometricLockOverlay.isInitialized) return
        biometricSetupOverlay.visibility = View.GONE
        biometricLockStatusView.text = "Scan your fingerprint to continue."
        biometricLockOverlay.visibility = View.VISIBLE
        if (autoPrompt) {
            mainHandler.postDelayed({ promptBiometricUnlock() }, 120L)
        }
    }

    private fun showBiometricSetupOverlay() {
        if (!::biometricSetupOverlay.isInitialized) return
        val isReminder = isBiometricSetupAnswered()
        val cap = getBiometricCapability()
        promptedSetupThisSession = true
        selectedSetupSkipDays = DEFAULT_SETUP_SKIP_DAYS
        setBiometricSetupSkipDaysPref(DEFAULT_SETUP_SKIP_DAYS)
        setBiometricSetupLastPromptAtMs(System.currentTimeMillis())

        if (isReminder) {
            biometricSetupTitleView.text = "Protect G4S Cumilla With Fingerprint"
            if (cap == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) {
                biometricSetupSubtitleView.text =
                    "Give your account extra safety in seconds. Add a fingerprint in phone Settings for fast lock, or skip optionally."
                biometricSetupPrimaryBtn.text = "Set Fingerprint in Settings"
            } else {
                biometricSetupSubtitleView.text =
                    "Stay protected in one touch — lock your provident fund & account data with your fingerprint. Optional — skip anytime."
                biometricSetupPrimaryBtn.text = "Enable Fingerprint Lock"
            }
        } else {
            biometricSetupTitleView.text = "Set Up Fingerprint Lock"
            if (cap == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) {
                biometricSetupSubtitleView.text =
                    "Your phone supports Fingerprint Lock, but no fingerprint is added yet. Register one in Settings for quick security, or skip for now."
                biometricSetupPrimaryBtn.text = "Set Fingerprint in Settings"
            } else {
                biometricSetupSubtitleView.text =
                    "Lock G4S Cumilla with your fingerprint for instant, private access on this device. Optional — you can skip anytime."
                biometricSetupPrimaryBtn.text = "Enable Fingerprint Lock"
            }
        }
        updateBiometricSetupSkipSelectionUi()
        biometricSetupOverlay.visibility = View.VISIBLE
    }

    private fun updateBiometricSetupSkipSelectionUi() {
        val safeDays = selectedSetupSkipDays.coerceIn(MIN_SETUP_SKIP_DAYS, MAX_SETUP_SKIP_DAYS)
        selectedSetupSkipDays = safeDays

        if (::biometricSetupSkipDaysValueView.isInitialized) {
            biometricSetupSkipDaysValueView.text = "$safeDays Days"
        }
        if (::biometricSetupSkipBtn.isInitialized) {
            biometricSetupSkipBtn.text = "Skip for $safeDays Days (Optional)"
        }
        if (::biometricSetupSkip7Btn.isInitialized) {
            val is7 = safeDays == MIN_SETUP_SKIP_DAYS
            biometricSetupSkip7Btn.background = GradientDrawable().apply {
                setColor(Color.parseColor(if (is7) "#ECFDF5" else "#FFFFFF"))
                cornerRadius = dpToPx(8).toFloat()
                setStroke(dpToPx(1), Color.parseColor(if (is7) "#059669" else "#CBD5E1"))
            }
            biometricSetupSkip7Btn.setTextColor(Color.parseColor(if (is7) "#047857" else "#334155"))
        }
        if (::biometricSetupSkip30Btn.isInitialized) {
            val is30 = safeDays == MAX_SETUP_SKIP_DAYS
            biometricSetupSkip30Btn.background = GradientDrawable().apply {
                setColor(Color.parseColor(if (is30) "#ECFDF5" else "#FFFFFF"))
                cornerRadius = dpToPx(8).toFloat()
                setStroke(dpToPx(1), Color.parseColor(if (is30) "#059669" else "#CBD5E1"))
            }
            biometricSetupSkip30Btn.setTextColor(Color.parseColor(if (is30) "#047857" else "#334155"))
        }
        if (::biometricSetupSkipMinusBtn.isInitialized) {
            val canDec = safeDays > MIN_SETUP_SKIP_DAYS
            biometricSetupSkipMinusBtn.isEnabled = canDec
            biometricSetupSkipMinusBtn.alpha = if (canDec) 1f else 0.42f
        }
        if (::biometricSetupSkipPlusBtn.isInitialized) {
            val canInc = safeDays < MAX_SETUP_SKIP_DAYS
            biometricSetupSkipPlusBtn.isEnabled = canInc
            biometricSetupSkipPlusBtn.alpha = if (canInc) 1f else 0.42f
        }
    }

    private fun openDeviceBiometricEnrollSettings(preferManageScreen: Boolean = false) {
        suppressNextBackgroundLock = true
        awaitingFingerprintEnrollReturn = true
        val hasEnrolledFingerprint = getBiometricCapability() == BiometricManager.BIOMETRIC_SUCCESS
        val candidates = mutableListOf<Intent>()

        if (preferManageScreen && hasEnrolledFingerprint) {
            // When fingerprints already exist, Security Settings reliably lets users view/add/rename/delete them across OEMs.
            candidates.add(Intent(Settings.ACTION_SECURITY_SETTINGS))
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                @Suppress("DEPRECATION")
                candidates.add(Intent(Settings.ACTION_FINGERPRINT_ENROLL))
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                candidates.add(Intent(Settings.ACTION_BIOMETRIC_ENROLL))
            }
            candidates.add(Intent(Settings.ACTION_SETTINGS))
        } else {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                candidates.add(
                    Intent(Settings.ACTION_BIOMETRIC_ENROLL).apply {
                        putExtra(
                            Settings.EXTRA_BIOMETRIC_AUTHENTICATORS_ALLOWED,
                            BiometricManager.Authenticators.BIOMETRIC_WEAK
                        )
                    }
                )
                candidates.add(Intent(Settings.ACTION_BIOMETRIC_ENROLL))
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                @Suppress("DEPRECATION")
                candidates.add(Intent(Settings.ACTION_FINGERPRINT_ENROLL))
            }
            candidates.add(Intent(Settings.ACTION_SECURITY_SETTINGS))
            candidates.add(Intent(Settings.ACTION_SETTINGS))
        }

        var launched = false
        for (candidate in candidates) {
            val resolved = runCatching { candidate.resolveActivity(packageManager) }.getOrNull()
            if (resolved == null) continue
            val ok = runCatching {
                startActivity(candidate)
                true
            }.getOrDefault(false)
            if (ok) {
                launched = true
                break
            }
        }

        if (!launched) {
            // Final direct attempt in case package visibility blocked resolveActivity on custom OEM ROMs
            for (fallback in listOf(Intent(Settings.ACTION_SECURITY_SETTINGS), Intent(Settings.ACTION_SETTINGS))) {
                val ok = runCatching {
                    startActivity(fallback)
                    true
                }.getOrDefault(false)
                if (ok) {
                    launched = true
                    break
                }
            }
        }

        if (!launched) {
            awaitingFingerprintEnrollReturn = false
            suppressNextBackgroundLock = false
            Toast.makeText(
                this,
                "Please open Android Settings > Security to manage your fingerprints.",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    private fun handleBiometricEnrollReturn() {
        awaitingFingerprintEnrollReturn = false
        val cap = getBiometricCapability()
        if (::biometricSetupOverlay.isInitialized && biometricSetupOverlay.visibility == View.VISIBLE) {
            showBiometricSetupOverlay()
            if (cap == BiometricManager.BIOMETRIC_SUCCESS) {
                mainHandler.postDelayed({ promptEnableBiometricLock() }, 200L)
            }
        } else if (cap == BiometricManager.BIOMETRIC_SUCCESS && !isBiometricEnabled()) {
            dispatchBiometricStatusToJs()
        }
    }

    private fun promptBiometricUnlock() {
        if (isBiometricPromptShowing || isSessionUnlocked || !isBiometricEnabled()) return
        if (getBiometricCapability() != BiometricManager.BIOMETRIC_SUCCESS) {
            isSessionUnlocked = true
            setBiometricEnabledPref(false)
            biometricLockOverlay.visibility = View.GONE
            dispatchBiometricStatusToJs()
            return
        }

        isBiometricPromptShowing = true
        val prompt = BiometricPrompt(
            this,
            ContextCompat.getMainExecutor(this),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    isBiometricPromptShowing = false
                    suppressNextBackgroundLock = false
                    manualLockActive = false
                    setLastBiometricAuthAtMs(System.currentTimeMillis())
                    isSessionUnlocked = true
                    biometricLockOverlay.visibility = View.GONE
                    dispatchBiometricStatusToJs()
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    isBiometricPromptShowing = false
                    suppressNextBackgroundLock = false
                    if (!isSessionUnlocked && ::biometricLockStatusView.isInitialized) {
                        biometricLockStatusView.text =
                            "Fingerprint check paused. Tap Unlock to try again."
                    }
                }

                override fun onAuthenticationFailed() {
                    if (::biometricLockStatusView.isInitialized) {
                        biometricLockStatusView.text = "Fingerprint not recognized. Try again."
                    }
                }
            }
        )

        runCatching {
            val info = buildBiometricPromptInfo(
                title = "Unlock G4S Cumilla",
                subtitle = "Verify your fingerprint to open the dashboard",
                allowDeviceCredential = isBiometricAllowCredential()
            )
            suppressNextBackgroundLock = true
            prompt.authenticate(info)
        }.onFailure {
            isBiometricPromptShowing = false
            suppressNextBackgroundLock = false
            manualLockActive = false
            isSessionUnlocked = true
            biometricLockOverlay.visibility = View.GONE
        }
    }

    private fun promptEnableBiometricLock() {
        if (isBiometricPromptShowing) return
        if (getBiometricCapability() != BiometricManager.BIOMETRIC_SUCCESS) {
            openDeviceBiometricEnrollSettings()
            return
        }

        isBiometricPromptShowing = true
        val prompt = BiometricPrompt(
            this,
            ContextCompat.getMainExecutor(this),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    isBiometricPromptShowing = false
                    suppressNextBackgroundLock = false
                    manualLockActive = false
                    setBiometricEnabledPref(true)
                    setLastBiometricAuthAtMs(System.currentTimeMillis())
                    isSessionUnlocked = true
                    biometricSetupOverlay.visibility = View.GONE
                    biometricLockOverlay.visibility = View.GONE
                    Toast.makeText(
                        this@MainActivity,
                        "Fingerprint Lock enabled for G4S Cumilla.",
                        Toast.LENGTH_SHORT
                    ).show()
                    dispatchBiometricStatusToJs()
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    isBiometricPromptShowing = false
                    suppressNextBackgroundLock = false
                    if (errorCode != BiometricPrompt.ERROR_USER_CANCELED &&
                        errorCode != BiometricPrompt.ERROR_NEGATIVE_BUTTON &&
                        errorCode != BiometricPrompt.ERROR_CANCELED
                    ) {
                        Toast.makeText(
                            this@MainActivity,
                            errString,
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                    dispatchBiometricStatusToJs()
                }
            }
        )

        runCatching {
            val info = buildBiometricPromptInfo(
                title = "Set Fingerprint Lock",
                subtitle = "Touch the sensor to enable fingerprint protection",
                allowDeviceCredential = false
            )
            suppressNextBackgroundLock = true
            prompt.authenticate(info)
        }.onFailure {
            isBiometricPromptShowing = false
            suppressNextBackgroundLock = false
            Toast.makeText(
                this,
                "Could not open fingerprint prompt on this phone.",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    private fun promptDisableBiometricLock() {
        if (isBiometricPromptShowing) return
        if (getBiometricCapability() != BiometricManager.BIOMETRIC_SUCCESS) {
            manualLockActive = false
            setBiometricEnabledPref(false)
            isSessionUnlocked = true
            dispatchBiometricStatusToJs()
            return
        }

        isBiometricPromptShowing = true
        val prompt = BiometricPrompt(
            this,
            ContextCompat.getMainExecutor(this),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    isBiometricPromptShowing = false
                    suppressNextBackgroundLock = false
                    manualLockActive = false
                    setBiometricEnabledPref(false)
                    setBiometricSetupSkipDaysPref(DEFAULT_SETUP_SKIP_DAYS)
                    setBiometricSetupLastPromptAtMs(System.currentTimeMillis())
                    setLastBiometricAuthAtMs(0L)
                    isSessionUnlocked = true
                    Toast.makeText(
                        this@MainActivity,
                        "Fingerprint Lock turned off.",
                        Toast.LENGTH_SHORT
                    ).show()
                    dispatchBiometricStatusToJs()
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    isBiometricPromptShowing = false
                    suppressNextBackgroundLock = false
                    dispatchBiometricStatusToJs()
                }
            }
        )

        runCatching {
            val info = buildBiometricPromptInfo(
                title = "Turn Off Fingerprint Lock",
                subtitle = "Confirm your fingerprint to disable app lock",
                allowDeviceCredential = isBiometricAllowCredential()
            )
            suppressNextBackgroundLock = true
            prompt.authenticate(info)
        }.onFailure {
            isBiometricPromptShowing = false
            suppressNextBackgroundLock = false
        }
    }

    private fun createBiometricCardContainer(): LinearLayout {
        val cardBg = GradientDrawable().apply {
            setColor(Color.WHITE)
            cornerRadius = dpToPx(20).toFloat()
            setStroke(dpToPx(1), Color.parseColor("#A7F3D0"))
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = cardBg
            elevation = dpToPx(8).toFloat()
            setPadding(dpToPx(22), dpToPx(24), dpToPx(22), dpToPx(22))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                val maxMargin = dpToPx(20)
                setMargins(maxMargin, 0, maxMargin, 0)
            }
        }
    }

    private fun createFingerprintIconBadge(): FrameLayout {
        val badgeBg = GradientDrawable().apply {
            setColor(Color.parseColor("#ECFDF5"))
            cornerRadius = dpToPx(18).toFloat()
            setStroke(dpToPx(1), Color.parseColor("#A7F3D0"))
        }
        val wrap = FrameLayout(this).apply {
            background = badgeBg
            setPadding(dpToPx(14), dpToPx(14), dpToPx(14), dpToPx(14))
            layoutParams = LinearLayout.LayoutParams(dpToPx(64), dpToPx(64))
        }
        val icon = ImageView(this).apply {
            setImageResource(R.drawable.ic_fingerprint_lock)
            scaleType = ImageView.ScaleType.FIT_CENTER
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }
        wrap.addView(icon)
        return wrap
    }

    private fun createG4sLogoBadge(sizeDp: Int = 86): FrameLayout {
        val logoBg = GradientDrawable().apply {
            setColor(Color.WHITE)
            cornerRadius = dpToPx(22).toFloat()
            setStroke(dpToPx(1), Color.parseColor("#E2E8F0"))
        }
        val wrap = FrameLayout(this).apply {
            background = logoBg
            elevation = dpToPx(6).toFloat()
            setPadding(dpToPx(6), dpToPx(6), dpToPx(6), dpToPx(6))
            layoutParams = LinearLayout.LayoutParams(dpToPx(sizeDp), dpToPx(sizeDp)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
            }
        }
        val icon = ImageView(this).apply {
            setImageResource(R.drawable.app_icon)
            scaleType = ImageView.ScaleType.FIT_CENTER
            contentDescription = "G4S Cumilla Branch logo"
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }
        wrap.addView(icon)
        return wrap
    }

    private fun createBiometricLockOverlay(): LinearLayout {
        val rootBg = GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(
                Color.parseColor("#EEF2F7"),
                Color.parseColor("#F8FAFC"),
                Color.parseColor("#ECFDF5")
            )
        )
        val overlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = rootBg
            isClickable = true
            isFocusable = true
            setPadding(dpToPx(20), dpToPx(28), dpToPx(20), dpToPx(28))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        // Main elevated card
        val cardBg = GradientDrawable().apply {
            setColor(Color.WHITE)
            cornerRadius = dpToPx(24).toFloat()
            setStroke(dpToPx(1), Color.parseColor("#CBD5E1"))
        }
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = cardBg
            elevation = dpToPx(10).toFloat()
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                setMargins(dpToPx(10), 0, dpToPx(10), 0)
            }
        }

        // Sleek G4S red-to-navy top accent bar
        val accentBarBg = GradientDrawable(
            GradientDrawable.Orientation.LEFT_RIGHT,
            intArrayOf(
                Color.parseColor("#DC2626"),
                Color.parseColor("#B91C1C"),
                Color.parseColor("#0B1220")
            )
        ).apply {
            val r = dpToPx(24).toFloat()
            cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
        }
        val accentBar = View(this).apply {
            background = accentBarBg
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dpToPx(5)
            )
        }
        card.addView(accentBar)

        // Inner content container
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dpToPx(24), dpToPx(26), dpToPx(24), dpToPx(26))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        // Prominent G4S Cumilla logo
        val logoBadge = createG4sLogoBadge(88)

        val brandTitleView = TextView(this).apply {
            text = "G4S Cumilla Branch"
            textSize = 20.5f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#0B1220"))
            gravity = Gravity.CENTER
            setPadding(0, dpToPx(14), 0, dpToPx(4))
        }

        val lockLabelView = TextView(this).apply {
            text = "APP LOCKED"
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
            letterSpacing = 0.14f
            setTextColor(Color.parseColor("#DC2626"))
            gravity = Gravity.CENTER
        }

        // Subtle divider separating branding from biometric unlock controls
        val divider = View(this).apply {
            setBackgroundColor(Color.parseColor("#E2E8F0"))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dpToPx(1)
            ).apply {
                topMargin = dpToPx(18)
                bottomMargin = dpToPx(20)
            }
        }

        // Clickable circular fingerprint sensor badge
        val fpRingBg = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(Color.parseColor("#ECFDF5"))
            setStroke(dpToPx(2), Color.parseColor("#A7F3D0"))
        }
        val fpBadge = FrameLayout(this).apply {
            background = fpRingBg
            isClickable = true
            isFocusable = true
            contentDescription = "Tap to unlock with fingerprint"
            setPadding(dpToPx(18), dpToPx(18), dpToPx(18), dpToPx(18))
            layoutParams = LinearLayout.LayoutParams(dpToPx(76), dpToPx(76)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
            }
            setOnClickListener { promptBiometricUnlock() }
        }
        val fpIcon = ImageView(this).apply {
            setImageResource(R.drawable.ic_fingerprint_lock)
            scaleType = ImageView.ScaleType.FIT_CENTER
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }
        fpBadge.addView(fpIcon)

        biometricLockStatusView = TextView(this).apply {
            text = "Scan your fingerprint to continue."
            textSize = 13.5f
            setTextColor(Color.parseColor("#475569"))
            gravity = Gravity.CENTER
            setLineSpacing(dpToPx(2).toFloat(), 1f)
            setPadding(0, dpToPx(14), 0, dpToPx(20))
        }

        val btnBg = GradientDrawable(
            GradientDrawable.Orientation.LEFT_RIGHT,
            intArrayOf(
                Color.parseColor("#047857"),
                Color.parseColor("#059669")
            )
        ).apply {
            cornerRadius = dpToPx(14).toFloat()
        }
        biometricUnlockButton = Button(this).apply {
            text = "Unlock with Fingerprint"
            isAllCaps = false
            textSize = 14.5f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.WHITE)
            background = btnBg
            elevation = dpToPx(3).toFloat()
            setPadding(dpToPx(20), dpToPx(14), dpToPx(20), dpToPx(14))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener { promptBiometricUnlock() }
        }

        val footerNote = TextView(this).apply {
            text = "Protected with your device security"
            textSize = 11.5f
            setTextColor(Color.parseColor("#94A3B8"))
            gravity = Gravity.CENTER
            setPadding(0, dpToPx(14), 0, 0)
        }

        body.addView(logoBadge)
        body.addView(brandTitleView)
        body.addView(lockLabelView)
        body.addView(divider)
        body.addView(fpBadge)
        body.addView(biometricLockStatusView)
        body.addView(biometricUnlockButton)
        body.addView(footerNote)
        card.addView(body)
        overlay.addView(card)
        return overlay
    }

    private fun createBiometricSetupOverlay(): LinearLayout {
        val rootBg = GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(
                Color.parseColor("#E9F7F3"),
                Color.parseColor("#F4FAF8"),
                Color.WHITE
            )
        )
        val overlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = rootBg
            isClickable = true
            isFocusable = true
            setPadding(dpToPx(16), dpToPx(24), dpToPx(16), dpToPx(24))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        val card = createBiometricCardContainer()
        val iconBadge = createFingerprintIconBadge()

        val badgeBg = GradientDrawable().apply {
            setColor(Color.parseColor("#ECFDF5"))
            cornerRadius = dpToPx(99).toFloat()
            setStroke(dpToPx(1), Color.parseColor("#6EE7B7"))
        }
        val tagView = TextView(this).apply {
            text = "APP SECURITY  •  OPTIONAL"
            textSize = 10.5f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#047857"))
            background = badgeBg
            setPadding(dpToPx(10), dpToPx(4), dpToPx(10), dpToPx(4))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dpToPx(12)
            }
        }

        biometricSetupTitleView = TextView(this).apply {
            text = "Set Up Fingerprint Lock"
            textSize = 19f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#064E3B"))
            gravity = Gravity.CENTER
            setPadding(0, dpToPx(10), 0, dpToPx(6))
        }

        biometricSetupSubtitleView = TextView(this).apply {
            text = "Lock G4S Cumilla with your fingerprint for instant, private access on this device. Optional — you can skip anytime."
            textSize = 13.5f
            setTextColor(Color.parseColor("#475569"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dpToPx(18))
        }

        val primaryBg = GradientDrawable().apply {
            setColor(Color.parseColor("#059669"))
            cornerRadius = dpToPx(12).toFloat()
        }
        biometricSetupPrimaryBtn = Button(this).apply {
            text = "Enable Fingerprint Lock"
            isAllCaps = false
            textSize = 14.5f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.WHITE)
            background = primaryBg
            setPadding(dpToPx(20), dpToPx(12), dpToPx(20), dpToPx(12))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener {
                if (getBiometricCapability() == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) {
                    openDeviceBiometricEnrollSettings()
                } else {
                    promptEnableBiometricLock()
                }
            }
        }

        val skipSectionBg = GradientDrawable().apply {
            setColor(Color.parseColor("#F8FAFC"))
            cornerRadius = dpToPx(12).toFloat()
            setStroke(dpToPx(1), Color.parseColor("#E2E8F0"))
        }
        val skipPickerCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = skipSectionBg
            setPadding(dpToPx(10), dpToPx(9), dpToPx(10), dpToPx(10))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dpToPx(10)
            }
        }

        val skipPickerLabel = TextView(this).apply {
            text = "Remind again after (7–30 days)"
            textSize = 11.5f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#475569"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dpToPx(7))
        }

        val skipControlsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        biometricSetupSkip7Btn = Button(this).apply {
            text = "7 Days"
            isAllCaps = false
            textSize = 12f
            typeface = Typeface.DEFAULT_BOLD
            minHeight = 0
            minimumHeight = 0
            minWidth = 0
            minimumWidth = 0
            setPadding(dpToPx(11), dpToPx(7), dpToPx(11), dpToPx(7))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                marginEnd = dpToPx(6)
            }
            setOnClickListener {
                selectedSetupSkipDays = MIN_SETUP_SKIP_DAYS
                updateBiometricSetupSkipSelectionUi()
            }
        }

        val stepBtnBgMinus = GradientDrawable().apply {
            setColor(Color.WHITE)
            cornerRadius = dpToPx(8).toFloat()
            setStroke(dpToPx(1), Color.parseColor("#CBD5E1"))
        }
        biometricSetupSkipMinusBtn = Button(this).apply {
            text = "−"
            isAllCaps = false
            textSize = 15f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#334155"))
            background = stepBtnBgMinus
            minHeight = 0
            minimumHeight = 0
            minWidth = 0
            minimumWidth = 0
            setPadding(dpToPx(10), dpToPx(5), dpToPx(10), dpToPx(5))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener {
                selectedSetupSkipDays = (selectedSetupSkipDays - 1).coerceIn(MIN_SETUP_SKIP_DAYS, MAX_SETUP_SKIP_DAYS)
                updateBiometricSetupSkipSelectionUi()
            }
        }

        biometricSetupSkipDaysValueView = TextView(this).apply {
            text = "7 Days"
            textSize = 12.5f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#0F172A"))
            gravity = Gravity.CENTER
            setPadding(dpToPx(8), 0, dpToPx(8), 0)
            layoutParams = LinearLayout.LayoutParams(
                0,
                LinearLayout.LayoutParams.WRAP_CONTENT,
                1f
            )
        }

        val stepBtnBgPlus = GradientDrawable().apply {
            setColor(Color.WHITE)
            cornerRadius = dpToPx(8).toFloat()
            setStroke(dpToPx(1), Color.parseColor("#CBD5E1"))
        }
        biometricSetupSkipPlusBtn = Button(this).apply {
            text = "+"
            isAllCaps = false
            textSize = 15f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#334155"))
            background = stepBtnBgPlus
            minHeight = 0
            minimumHeight = 0
            minWidth = 0
            minimumWidth = 0
            setPadding(dpToPx(10), dpToPx(5), dpToPx(10), dpToPx(5))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                marginEnd = dpToPx(6)
            }
            setOnClickListener {
                selectedSetupSkipDays = (selectedSetupSkipDays + 1).coerceIn(MIN_SETUP_SKIP_DAYS, MAX_SETUP_SKIP_DAYS)
                updateBiometricSetupSkipSelectionUi()
            }
        }

        biometricSetupSkip30Btn = Button(this).apply {
            text = "30 Days"
            isAllCaps = false
            textSize = 12f
            typeface = Typeface.DEFAULT_BOLD
            minHeight = 0
            minimumHeight = 0
            minWidth = 0
            minimumWidth = 0
            setPadding(dpToPx(11), dpToPx(7), dpToPx(11), dpToPx(7))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener {
                selectedSetupSkipDays = MAX_SETUP_SKIP_DAYS
                updateBiometricSetupSkipSelectionUi()
            }
        }

        skipControlsRow.addView(biometricSetupSkip7Btn)
        skipControlsRow.addView(biometricSetupSkipMinusBtn)
        skipControlsRow.addView(biometricSetupSkipDaysValueView)
        skipControlsRow.addView(biometricSetupSkipPlusBtn)
        skipControlsRow.addView(biometricSetupSkip30Btn)
        skipPickerCard.addView(skipPickerLabel)
        skipPickerCard.addView(skipControlsRow)

        val skipBg = GradientDrawable().apply {
            setColor(Color.parseColor("#F8FAFC"))
            cornerRadius = dpToPx(12).toFloat()
            setStroke(dpToPx(1), Color.parseColor("#CBD5E1"))
        }
        biometricSetupSkipBtn = Button(this).apply {
            text = "Skip for 7 Days (Optional)"
            isAllCaps = false
            textSize = 13.5f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#334155"))
            background = skipBg
            setPadding(dpToPx(18), dpToPx(11), dpToPx(18), dpToPx(11))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dpToPx(10)
            }
            setOnClickListener {
                val chosenDays = selectedSetupSkipDays.coerceIn(MIN_SETUP_SKIP_DAYS, MAX_SETUP_SKIP_DAYS)
                setBiometricEnabledPref(false)
                setBiometricSetupAnsweredPref(true)
                setBiometricSetupSkipDaysPref(chosenDays)
                setBiometricSetupLastPromptAtMs(System.currentTimeMillis())
                isSessionUnlocked = true
                biometricSetupOverlay.visibility = View.GONE
                dispatchBiometricStatusToJs()
                Toast.makeText(
                    this@MainActivity,
                    "Skipped for $chosenDays days. You can enable Fingerprint Lock anytime in Tools.",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }

        card.addView(iconBadge)
        card.addView(tagView)
        card.addView(biometricSetupTitleView)
        card.addView(biometricSetupSubtitleView)
        card.addView(biometricSetupPrimaryBtn)
        card.addView(skipPickerCard)
        card.addView(biometricSetupSkipBtn)
        updateBiometricSetupSkipSelectionUi()
        overlay.addView(card)
        return overlay
    }
}
