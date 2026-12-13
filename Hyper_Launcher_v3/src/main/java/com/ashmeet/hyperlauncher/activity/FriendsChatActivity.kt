package com.ashmeet.hyperlauncher.activity

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Bundle
import android.webkit.*
import android.widget.*

class FriendsChatActivity : Activity() {
    private val origin = "https://insane.insanehost.qzz.io"
    private lateinit var web: WebView
    private var pending: PermissionRequest? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(12,11,13))
            fitsSystemWindows = true
        }
        layout.addView(Button(this).apply {
            text = "‹  Back to launcher"
            setOnClickListener { finish() }
        })
        web = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mediaPlaybackRequiresUserGesture = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
            }
            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest) {
                    if (request.origin.toString().trimEnd('/') != origin ||
                        web.url != "$origin/connect.html" || pending != null ||
                        request.resources.toList() != listOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                        request.deny()
                    } else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    } else {
                        pending = request
                        requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 77)
                    }
                }
                override fun onPermissionRequestCanceled(request: PermissionRequest) {
                    if (pending === request) pending = null
                }
            }
        }
        layout.addView(web, LinearLayout.LayoutParams(-1,0,1f))
        setContentView(layout)
        web.loadUrl("$origin/connect.html")
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (code != 77) return
        val req = pending ?: return
        pending = null
        if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED && web.url == "$origin/connect.html")
            req.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
        else req.deny()
    }

    override fun onStop() {
        web.evaluateJavascript("if(typeof hang==='function')hang()",null)
        super.onStop()
    }

    override fun onDestroy() {
        pending?.deny()
        (web.parent as? LinearLayout)?.removeView(web)
        web.destroy()
        super.onDestroy()
    }
}
