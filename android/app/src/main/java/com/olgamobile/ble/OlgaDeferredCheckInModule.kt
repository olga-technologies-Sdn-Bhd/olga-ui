package com.olgamobile.ble

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import java.util.concurrent.atomic.AtomicBoolean
import com.android.installreferrer.api.InstallReferrerClient
import com.android.installreferrer.api.InstallReferrerStateListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext

class OlgaDeferredCheckInModule(private val context: ReactApplicationContext) :
    NativeOlgaDeferredCheckInSpec(context) {
  companion object {
    const val NAME = NativeOlgaDeferredCheckInSpec.NAME
  }

  private val preferences = context.getSharedPreferences("olga_deferred_check_in", Context.MODE_PRIVATE)
  override fun getName() = NAME

  override fun recover(browserUrl: String, callbackScheme: String, promise: Promise) {
    if (preferences.getBoolean("complete", false)) {
      promise.resolve("")
      return
    }
    val client = InstallReferrerClient.newBuilder(context).build()
    val finished = AtomicBoolean(false)
    val handler = Handler(Looper.getMainLooper())

    fun finish(result: () -> Unit) {
      if (!finished.compareAndSet(false, true)) return
      try {
        result()
      } finally {
        runCatching { client.endConnection() }
      }
    }

    fun unavailable() = finish {
      promise.reject("REFERRER_UNAVAILABLE", "Install referrer unavailable")
    }

    val timeout = Runnable { unavailable() }
    handler.postDelayed(timeout, 15000)
    try {
      client.startConnection(object : InstallReferrerStateListener {
        override fun onInstallReferrerSetupFinished(responseCode: Int) {
          handler.removeCallbacks(timeout)
          finish {
            try {
              when (responseCode) {
                InstallReferrerClient.InstallReferrerResponse.OK -> {
                  val raw = client.installReferrer.installReferrer
                  val ticket = Uri.parse("https://referrer.invalid/?$raw").getQueryParameter("olga_check_in")
                  promise.resolve(ticket ?: "")
                }
                InstallReferrerClient.InstallReferrerResponse.FEATURE_NOT_SUPPORTED -> promise.resolve("")
                else -> promise.reject("REFERRER_UNAVAILABLE", "Install referrer unavailable")
              }
            } catch (_: Exception) {
              promise.reject("REFERRER_UNAVAILABLE", "Install referrer unavailable")
            }
          }
        }

        override fun onInstallReferrerServiceDisconnected() {
          handler.removeCallbacks(timeout)
          unavailable()
        }
      })
    } catch (_: Exception) {
      handler.removeCallbacks(timeout)
      unavailable()
    }
  }

  override fun complete(promise: Promise) {
    if (preferences.edit().putBoolean("complete", true).commit()) promise.resolve(null)
    else promise.reject("REFERRER_UNAVAILABLE", "Could not save install handoff state")
  }
}
