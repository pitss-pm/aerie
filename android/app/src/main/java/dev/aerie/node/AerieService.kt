package dev.aerie.node

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import mobile.Logger
import mobile.Mobile

/**
 * Runs one Aerie node in a foreground service. Video only ever lives in this
 * process's memory: the Go node streams cameras into RAM and uploads them.
 */
class AerieService : Service() {
    private var multicastLock: WifiManager.MulticastLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var wakeLock: PowerManager.WakeLock? = null

    private val batteryReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
            val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
            val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
            val charging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
                status == BatteryManager.BATTERY_STATUS_FULL
            if (level >= 0) Mobile.setBattery((level * 100 / scale).toLong(), charging)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForegroundNotification()
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean(WANTED, true).apply()
        if (!Mobile.running()) {
            val config = intent?.getStringExtra(EXTRA_CONFIG)
                ?: getSharedPreferences(PREFS, MODE_PRIVATE).getString(EXTRA_CONFIG, null)
            if (config == null) {
                stopSelf()
                return START_NOT_STICKY
            }
            acquireLocks()
            val deviceId = "android-" + Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID)
            try {
                Mobile.start(withDns(config), deviceId, object : Logger {
                    override fun log(level: String, line: String) {
                        when (level) {
                            "error" -> Log.e(TAG, line)
                            "warn" -> Log.w(TAG, line)
                            else -> Log.i(TAG, line)
                        }
                    }
                })
            } catch (e: Exception) {
                Log.e(TAG, "cannot start node", e)
                stopSelf()
                return START_NOT_STICKY
            }
            registerReceiver(batteryReceiver, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        }
        // Restarted by the system after being killed: rejoin the mesh, which
        // hands this device its share of cameras again.
        return START_STICKY
    }

    override fun onDestroy() {
        runCatching { unregisterReceiver(batteryReceiver) }
        // Uploads what is still buffered, within node.shutdown_timeout.
        Thread { Mobile.stop() }.apply { start(); join(25_000) }
        multicastLock?.release()
        wifiLock?.release()
        wakeLock?.release()
        super.onDestroy()
    }

    private fun acquireLocks() {
        val wifi = applicationContext.getSystemService(WIFI_SERVICE) as WifiManager
        multicastLock = wifi.createMulticastLock("aerie-mesh").apply { setReferenceCounted(false); acquire() }
        @Suppress("DEPRECATION")
        wifiLock = wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "aerie-stream").apply { acquire() }
        val power = getSystemService(POWER_SERVICE) as PowerManager
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aerie:stream").apply { acquire() }
    }

    /** Go builds without cgo have no resolv.conf on Android; hand them the system DNS. */
    private fun withDns(config: String): String {
        if (Regex("(?m)^\\s*dns:").containsMatchIn(config)) return config
        val cm = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
        val dns = cm.getLinkProperties(cm.activeNetwork)?.dnsServers?.firstOrNull()?.hostAddress ?: return config
        val block = Regex("(?m)^node:[ \\t]*$")
        return when {
            block.containsMatchIn(config) -> config.replaceFirst(block, "node:\n  dns: \"$dns\"")
            !Regex("(?m)^node:").containsMatchIn(config) -> "node:\n  dns: \"$dns\"\n$config"
            else -> config // inline node: {...}; set node.dns yourself
        }
    }

    private fun startForegroundNotification() {
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "Aerie node", NotificationManager.IMPORTANCE_LOW))
        }
        val n: Notification = (if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this))
            .setContentTitle("Aerie is recording cameras")
            .setContentText("Video is kept in memory and uploaded to the cloud")
            .setSmallIcon(android.R.drawable.presence_video_online)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(1, n)
        }
    }

    companion object {
        const val TAG = "Aerie"
        const val CHANNEL = "aerie"
        const val PREFS = "aerie"
        const val EXTRA_CONFIG = "config"
        /** Set while the user wants it running, to come back after a restart. */
        const val WANTED = "wanted"

        fun start(context: Context) {
            val i = Intent(context, AerieService::class.java)
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(i) else context.startService(i)
        }
    }
}
