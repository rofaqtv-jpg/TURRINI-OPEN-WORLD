package com.agon.app.game

import android.annotation.SuppressLint
import android.graphics.Color
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView

import androidx.webkit.WebViewAssetLoader

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun GameHost(modifier: Modifier = Modifier) {

    AndroidView(
        modifier = modifier,
        factory = { context ->

            val assetLoader = WebViewAssetLoader.Builder()
                .setDomain("appassets.androidplatform.net")
                .addPathHandler(
                    "/assets/",
                    WebViewAssetLoader.AssetsPathHandler(context)
                )
                .build()

            WebView(context).apply {

                setBackgroundColor(Color.BLACK)

                settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = true
                    databaseEnabled = true

                    allowFileAccess = false
                    allowContentAccess = true

                    mediaPlaybackRequiresUserGesture = false
                    javaScriptCanOpenWindowsAutomatically = false
                }

                webChromeClient = object : WebChromeClient() {

                    override fun onConsoleMessage(
                        consoleMessage: ConsoleMessage
                    ): Boolean {

                        Log.e(
                            "TURRINI_JS",
                            "${consoleMessage.message()} | Line: ${consoleMessage.lineNumber()}"
                        )

                        return true
                    }
                }

                webViewClient = object : WebViewClient() {

                    override fun shouldInterceptRequest(
                        view: WebView?,
                        request: WebResourceRequest?
                    ): android.webkit.WebResourceResponse? {

                        return request?.url?.let {
                            assetLoader.shouldInterceptRequest(it)
                        }
                    }

                    override fun onPageFinished(
                        view: WebView?,
                        url: String?
                    ) {
                        super.onPageFinished(view, url)

                        Log.d("TURRINI_WEB", "Page loaded: $url")
                    }

                    override fun onReceivedError(
                        view: WebView?,
                        request: WebResourceRequest?,
                        error: WebResourceError?
                    ) {
                        super.onReceivedError(view, request, error)

                        Log.e(
                            "TURRINI_WEB",
                            "Resource error: ${error?.description} | URL: ${request?.url}"
                        )
                    }
                }

                loadUrl(
                    "https://appassets.androidplatform.net/assets/game/index.html"
                )
            }
        }
    )
}
