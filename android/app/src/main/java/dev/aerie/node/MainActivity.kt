package dev.aerie.node

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import mobile.Mobile

/**
 * Minimal control screen: paste the node configuration (it only needs the
 * mesh secret when another node already has the camera pool), start, stop.
 */
class MainActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = getSharedPreferences(AerieService.PREFS, MODE_PRIVATE)
        val config = EditText(this).apply {
            setText(prefs.getString(AerieService.EXTRA_CONFIG, DEFAULT_CONFIG))
            minLines = 12
        }
        val status = TextView(this)
        val start = Button(this).apply {
            text = "Start"
            setOnClickListener {
                prefs.edit().putString(AerieService.EXTRA_CONFIG, config.text.toString()).apply()
                startForegroundService(Intent(this@MainActivity, AerieService::class.java)
                    .putExtra(AerieService.EXTRA_CONFIG, config.text.toString()))
            }
        }
        val stop = Button(this).apply {
            text = "Stop"
            setOnClickListener { stopService(Intent(this@MainActivity, AerieService::class.java)) }
        }
        setContentView(ScrollView(this).apply {
            addView(LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.VERTICAL
                addView(config); addView(start); addView(stop); addView(status)
            })
        })
        handler.post(object : Runnable {
            override fun run() {
                status.text = Mobile.stats().ifEmpty { "stopped" }
                handler.postDelayed(this, 2000)
            }
        })
    }

    companion object {
        val DEFAULT_CONFIG = """
            node:
              labels: [phone]
            memory:
              min: 128MiB
              max_percent: 30
            api:
              listen: ":5080"
            mesh:
              enabled: true
              secret: "change-me-to-the-shared-mesh-secret"
        """.trimIndent()
    }
}
