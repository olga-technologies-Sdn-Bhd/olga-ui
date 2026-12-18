package com.olgamobile

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.common.assets.ReactFontManager
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.olgamobile.ble.OlgaBlePackage

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // The app's own native modules.
          add(OlgaBlePackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    // Inter with all its weights (res/font/inter.xml), used as fontFamily "Inter".
    ReactFontManager.getInstance().addCustomFont(this, "Inter", R.font.inter)
    createNotificationChannels()
    loadReactNative(this)
  }

  // Notification categories in Android settings, so members can mute one (say Events)
  // without missing the others. Core sends each push to one of these IDs.
  private fun createNotificationChannels() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(NotificationManager::class.java) ?: return
    listOf(
      Triple("messages", "Messages", NotificationManager.IMPORTANCE_HIGH),
      Triple("commits", "Commits and requests", NotificationManager.IMPORTANCE_HIGH),
      Triple("golive", "Go Live matches", NotificationManager.IMPORTANCE_HIGH),
      Triple("events", "Events", NotificationManager.IMPORTANCE_DEFAULT),
      Triple("general", "Other updates", NotificationManager.IMPORTANCE_DEFAULT),
    ).forEach { (id, name, importance) ->
      manager.createNotificationChannel(NotificationChannel(id, name, importance))
    }
    // Firebase's "Miscellaneous" from builds before these categories existed.
    manager.deleteNotificationChannel("fcm_fallback_notification_channel")
  }
}
