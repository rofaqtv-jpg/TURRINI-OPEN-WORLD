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
import android.widget.Toast
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun GameHost(modifier: Modifier = Modifier) {

    AndroidView(
        modifier = modifier,
        factory = { context ->

            WebView(context).apply {

                setBackgroundColor(Color.BLACK)

                settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = true
                    databaseEnabled = true

                    allowFileAccess = true
                    allowContentAccess = true
                    allowFileAccessFromFileURLs = true
                    allowUniversalAccessFromFileURLs = true

                    mediaPlaybackRequiresUserGesture = false
                }

                webChromeClient = object : WebChromeClient() {

                    override fun onConsoleMessage(
                        consoleMessage: ConsoleMessage
                    ): Boolean {

                        Log.e(
                            "GAME_JS",
                            "${consoleMessage.message()} | Line: ${consoleMessage.lineNumber()}"
                        )

                        return true
                    }
                }

                webViewClient = object : WebViewClient() {

                    override fun onPageFinished(
                        view: WebView?,
                        url: String?
                    ) {
                        super.onPageFinished(view, url)

                        Log.d("GAME_WEB", "Page loaded: $url")
                    }

                    override fun onReceivedError(
                        view: WebView?,
                        request: WebResourceRequest?,
                        error: WebResourceError?
                    ) {
                        super.onReceivedError(view, request, error)

                        Log.e(
                            "GAME_WEB",
                            "Error: ${error?.description}"
                        )
                    }
                }

                loadUrl("file:///android_asset/game/index.html")
            }
        }
    )
}
