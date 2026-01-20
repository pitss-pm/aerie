package dev.aerie.node

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Starts recording again after a restart or an update, if it was running. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val prefs = context.getSharedPreferences(AerieService.PREFS, Context.MODE_PRIVATE)
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (prefs.getBoolean(AerieService.WANTED, false)) AerieService.start(context)
    }
}
