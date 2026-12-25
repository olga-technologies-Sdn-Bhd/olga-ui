package com.olgamobile

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.media.AudioAttributes
import android.net.Uri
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
    // A sound of Ol-ga's own (res/raw), or null for the phone's default.
    data class Category(val id: String, val name: String, val importance: Int, val sound: Int? = null)
    listOf(
      Category("messages", "Messages", NotificationManager.IMPORTANCE_HIGH),
      Category("commit_alerts", "Commits and meetings", NotificationManager.IMPORTANCE_HIGH, R.raw.olga_commit),
      Category("golive_alerts", "Go Live matches", NotificationManager.IMPORTANCE_HIGH, R.raw.olga_commit),
      Category("reminders", "Next-step reminders", NotificationManager.IMPORTANCE_HIGH, R.raw.olga_reminder),
      Category("events", "Events", NotificationManager.IMPORTANCE_DEFAULT),
      Category("general", "Other updates", NotificationManager.IMPORTANCE_DEFAULT),
    ).forEach { c ->
      val channel = NotificationChannel(c.id, c.name, c.importance)
      c.sound?.let {
        val audio = AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_NOTIFICATION)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build()
        channel.setSound(Uri.parse("android.resource://$packageName/$it"), audio)
      }
      manager.createNotificationChannel(channel)
    }
    // Firebase's "Miscellaneous" from builds before these categories existed, and
    // "commits"/"golive" from before they had Ol-ga's sound (a category's sound
    // can't change once made, so they were replaced).
    listOf("fcm_fallback_notification_channel", "commits", "golive").forEach(manager::deleteNotificationChannel)
  }
}
