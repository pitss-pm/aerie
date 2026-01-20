package dev.aerie.node

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings

/**
 * Android and many phone makers stop apps in the background. An app cannot
 * turn that off by itself; it can only ask, and take the user to the setting.
 */
object KeepRunning {
    /** Android's battery optimisation, from 6.0 on. */
    fun batteryExempt(c: Context): Boolean =
        Build.VERSION.SDK_INT < 23 || (c.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(c.packageName)

    fun askBattery(a: Activity) {
        if (Build.VERSION.SDK_INT < 23) return
        open(a, Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${a.packageName}")))
    }

    // Where some makers keep their own list of apps that may run.
    private val MAKERS = listOf(
        "com.miui.securitycenter" to "com.miui.permcenter.autostart.AutoStartManagementActivity",
        "com.coloros.safecenter" to "com.coloros.safecenter.permission.startup.StartupAppListActivity",
        "com.oppo.safe" to "com.oppo.safe.permission.startup.StartupAppListActivity",
        "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
        "com.huawei.systemmanager" to "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
        "com.samsung.android.lool" to "com.samsung.android.sm.ui.battery.BatteryActivity",
        "com.oneplus.security" to "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity",
        "com.asus.mobilemanager" to "com.asus.mobilemanager.autostart.AutoStartActivity",
    )

    /** Opens the maker's background app list, or this app's own settings. */
    fun openMakerSettings(a: Activity) {
        for ((pkg, cls) in MAKERS) {
            val i = Intent().setComponent(ComponentName(pkg, cls))
            if (a.packageManager.resolveActivity(i, PackageManager.MATCH_DEFAULT_ONLY) != null && open(a, i)) return
        }
        open(a, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${a.packageName}")))
    }

    private fun open(a: Activity, i: Intent): Boolean = try {
        a.startActivity(i)
        true
    } catch (e: Exception) {
        false
    }
}
