package dev.aerie.node

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import mobile.Mobile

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
    private val sampler by lazy { Stats.Sampler(this) }
    private lateinit var details: TextView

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
        details = text("", 13f, Ui.TEXT).apply { setLineSpacing(d(4).toFloat(), 1f) }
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
            put(details)
            put(keep)
            put(settings)
            put(config)
        }
        setContentView(ScrollView(this).apply { setBackgroundColor(Ui.BG); addView(column) })
    }

    override fun onResume() {
        super.onResume()
        join()
        drawKeepRunning()
        handler.post(tick)
    }

    override fun onPause() {
        handler.removeCallbacks(tick)
        super.onPause()
    }

    /**
     * Joins the mesh without being asked, once there is a key to join with.
     * Only pressing Stop keeps it off.
     */
    private fun join() {
        val prefs = getSharedPreferences(AerieService.PREFS, MODE_PRIVATE)
        if (Mobile.running() || prefs.getBoolean(STOPPED, false) || config.text.toString().contains(NO_SECRET)) return
        start()
    }

    private fun start() {
        getSharedPreferences(AerieService.PREFS, MODE_PRIVATE).edit().putString(AerieService.EXTRA_CONFIG, config.text.toString()).putBoolean(STOPPED, false).apply()
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf("android.permission.POST_NOTIFICATIONS"), 1)
        AerieService.start(this)
        // Recording only goes on if the system lets it: ask once, up front.
        if (!KeepRunning.batteryExempt(this) && !asked) {
            asked = true
            AlertDialog.Builder(this)
                .setTitle("Keep recording in the background?")
                .setMessage("Android stops apps to save battery, which would stop recording. Allow Aerie to ignore battery optimisation. Keep the phone charging.")
                .setPositiveButton("Allow") { _, _ -> KeepRunning.askBattery(this) }
                .setNegativeButton("Not now", null)
                .show()
        }
    }

    private fun stop() {
        getSharedPreferences(AerieService.PREFS, MODE_PRIVATE).edit().putBoolean(AerieService.WANTED, false).putBoolean(STOPPED, true).apply()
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

        val stats = sampler.read()
        speed.add(stats.down, stats.up)
        mesh.set(stats.overview)
        memory.set(stats.memUsed, stats.memBudget, stats.pressure)
        details.text = if (stats.overview == null) "" else stats.lines(this).joinToString("\n")
        state.text = when {
            !running -> "Stopped"
            stats.devices < 2 -> "Running alone · looking for the mesh"
            else -> "In a mesh of ${stats.devices} devices"
        }
    }

    companion object {
        private const val STOPPED = "stopped"
        private const val NO_SECRET = "change-me-to-the-shared-mesh-secret"
        private var asked = false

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
