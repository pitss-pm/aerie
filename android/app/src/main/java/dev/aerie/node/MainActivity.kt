package dev.aerie.node

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.drawable.GradientDrawable
import android.net.TrafficStats
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import mobile.Mobile
import org.json.JSONObject

/** What this device and the mesh are doing, live. */
class MainActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var state: TextView
    private lateinit var toggle: Button
    private lateinit var speed: SpeedView
    private lateinit var mesh: MeshView
    private lateinit var memory: MemoryView
    private lateinit var keep: LinearLayout
    private lateinit var config: EditText
    private var lastAt = 0L
    private var lastIn = 0L
    private var lastOut = 0L

    private val tick = object : Runnable {
        override fun run() {
            refresh()
            handler.postDelayed(this, 1000)
        }
    }

    private fun d(v: Int) = Ui.dp(this, v.toFloat()).toInt()

    private fun text(s: String, sp: Float, color: Int) = TextView(this).apply {
        text = s
        textSize = sp
        setTextColor(color)
    }

    private fun button(label: String, color: Int, action: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        setTextColor(Ui.TEXT)
        @Suppress("DEPRECATION")
        setBackgroundDrawable(GradientDrawable().apply { setColor(color); cornerRadius = d(8).toFloat() })
        setOnClickListener { action() }
    }

    private fun LinearLayout.put(v: View, top: Int = 10) = addView(v, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = d(top) })

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = getSharedPreferences(AerieService.PREFS, MODE_PRIVATE)
        state = text("", 13f, Ui.DIM)
        toggle = button("Start", Ui.ACCENT) { if (Mobile.running()) stop() else start() }
        speed = SpeedView(this)
        mesh = MeshView(this)
        memory = MemoryView(this)
        keep = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        config = EditText(this).apply {
            setText(prefs.getString(AerieService.EXTRA_CONFIG, DEFAULT_CONFIG))
            setTextColor(Ui.TEXT)
            textSize = 12f
            visibility = View.GONE
        }
        val settings = button("Settings", Ui.CARD) { config.visibility = if (config.visibility == View.GONE) View.VISIBLE else View.GONE }
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(d(12), d(14), d(12), d(24))
            put(text("Aerie", 24f, Ui.TEXT), 0)
            put(state, 2)
            put(toggle)
            put(speed)
            put(mesh)
            put(memory)
            put(keep)
            put(settings)
            put(config)
        }
        setContentView(ScrollView(this).apply { setBackgroundColor(Ui.BG); addView(column) })
    }

    override fun onResume() {
        super.onResume()
        lastAt = 0
        drawKeepRunning()
        handler.post(tick)
    }

    override fun onPause() {
        handler.removeCallbacks(tick)
        super.onPause()
    }

    private fun start() {
        getSharedPreferences(AerieService.PREFS, MODE_PRIVATE).edit().putString(AerieService.EXTRA_CONFIG, config.text.toString()).apply()
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf("android.permission.POST_NOTIFICATIONS"), 1)
        AerieService.start(this)
        // Recording only goes on if the system lets it: ask once, up front.
        if (!KeepRunning.batteryExempt(this)) {
            AlertDialog.Builder(this)
                .setTitle("Keep recording in the background?")
                .setMessage("Android stops apps to save battery, which would stop recording. Allow Aerie to ignore battery optimisation. Keep the phone charging.")
                .setPositiveButton("Allow") { _, _ -> KeepRunning.askBattery(this) }
                .setNegativeButton("Not now", null)
                .show()
        }
    }

    private fun stop() {
        getSharedPreferences(AerieService.PREFS, MODE_PRIVATE).edit().putBoolean(AerieService.WANTED, false).apply()
        stopService(Intent(this, AerieService::class.java))
    }

    private fun drawKeepRunning() {
        keep.removeAllViews()
        val exempt = KeepRunning.batteryExempt(this)
        keep.put(text(if (exempt) "✓ Battery optimisation is off for Aerie" else "⚠ Android may stop Aerie to save battery", 13f, if (exempt) Ui.OK else Ui.WARN), 4)
        if (!exempt) keep.put(button("Turn off battery optimisation", Ui.ACCENT) { KeepRunning.askBattery(this) }, 6)
        keep.put(text("Some phones also close apps on their own. Allow Aerie to auto-start and run in the background, and lock it in the recent apps list.", 12f, Ui.DIM), 6)
        keep.put(button("Open background settings", Ui.CARD) { KeepRunning.openMakerSettings(this) }, 6)
    }

    private fun refresh() {
        val running = Mobile.running()
        toggle.text = if (running) "Stop" else "Start"
        @Suppress("DEPRECATION")
        toggle.setBackgroundDrawable(GradientDrawable().apply { setColor(if (running) Ui.CARD else Ui.ACCENT); cornerRadius = d(8).toFloat() })

        // The whole phone's traffic, per second.
        val now = SystemClock.elapsedRealtime()
        val rx = TrafficStats.getTotalRxBytes()
        val tx = TrafficStats.getTotalTxBytes()
        if (lastAt > 0 && now > lastAt && rx >= lastIn && tx >= lastOut) {
            speed.add((rx - lastIn) * 1000.0 / (now - lastAt), (tx - lastOut) * 1000.0 / (now - lastAt))
        }
        lastAt = now
        lastIn = rx
        lastOut = tx

        val o = if (running) runCatching { JSONObject(Mobile.overview()) }.getOrNull() else null
        mesh.set(o)
        val nodes = o?.optJSONArray("nodes")
        var me: JSONObject? = null
        for (i in 0 until (nodes?.length() ?: 0)) nodes!!.getJSONObject(i).let { if (it.optBoolean("self")) me = it }
        val load = me?.optJSONObject("load")
        memory.set(load?.optDouble("mem_used", 0.0) ?: 0.0, me?.optDouble("mem_budget", 0.0) ?: 0.0, load?.optBoolean("pressure") ?: false)
        state.text = when {
            !running -> "Stopped"
            nodes == null || nodes.length() < 2 -> "Running alone · looking for the mesh"
            else -> "In a mesh of ${nodes.length()} devices"
        }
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
              token: "change-me"
            mesh:
              enabled: true
              secret: "change-me-to-the-shared-mesh-secret"
        """.trimIndent()
    }
}
