package dev.aerie.node

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.os.SystemClock
import android.view.View
import org.json.JSONObject
import kotlin.math.max
import kotlin.math.min

/** A view that redraws itself while it can be seen. */
abstract class Animated(context: Context) : View(context) {
    protected val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    protected val box = RectF()
    protected fun d(v: Float) = Ui.dp(context, v)
    protected fun now() = SystemClock.uptimeMillis() / 1000f

    protected fun animate(visible: Boolean = windowVisibility == VISIBLE) {
        if (visible && isShown) postInvalidateDelayed(33)
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (visibility == VISIBLE) invalidate()
    }

    protected fun text(c: Canvas, s: String, x: Float, y: Float, sp: Float, color: Int, align: Paint.Align = Paint.Align.LEFT, bold: Boolean = false) {
        paint.style = Paint.Style.FILL
        paint.color = color
        paint.textSize = d(sp)
        paint.textAlign = align
        paint.isFakeBoldText = bold
        c.drawText(s, x, y, paint)
        paint.isFakeBoldText = false
    }

    protected fun card(c: Canvas, l: Float, t: Float, r: Float, b: Float, edge: Int) {
        box.set(l, t, r, b)
        paint.style = Paint.Style.FILL
        paint.color = Ui.CARD
        c.drawRoundRect(box, d(10f), d(10f), paint)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = d(1f)
        paint.color = edge
        c.drawRoundRect(box, d(10f), d(10f), paint)
    }
}

/** Data in and out per second, with the last two minutes. */
class SpeedView(context: Context) : Animated(context) {
    private val inbound = FloatArray(60)
    private val outbound = FloatArray(60)
    private var down = 0.0
    private var up = 0.0
    private var shownDown = 0.0
    private var shownUp = 0.0
    private val path = Path()

    fun add(down: Double, up: Double) {
        this.down = down
        this.up = up
        System.arraycopy(inbound, 1, inbound, 0, inbound.size - 1)
        System.arraycopy(outbound, 1, outbound, 0, outbound.size - 1)
        inbound[inbound.size - 1] = down.toFloat()
        outbound[outbound.size - 1] = up.toFloat()
        invalidate()
    }

    override fun onMeasure(w: Int, h: Int) = setMeasuredDimension(MeasureSpec.getSize(w), d(130f).toInt())

    override fun onDraw(c: Canvas) {
        // The figures glide to their new value.
        shownDown += (down - shownDown) * 0.15
        shownUp += (up - shownUp) * 0.15
        val w = width.toFloat()
        card(c, d(1f), d(1f), w - d(1f), height - d(1f), Ui.LINE)
        text(c, "↓ Incoming", d(14f), d(22f), 12f, Ui.DIM)
        text(c, Ui.rate(shownDown), d(14f), d(48f), 22f, Ui.IN, bold = true)
        text(c, "↑ Outgoing", w / 2, d(22f), 12f, Ui.DIM)
        text(c, Ui.rate(shownUp), w / 2, d(48f), 22f, Ui.OUT, bold = true)
        var top = 1f
        for (i in inbound.indices) top = max(top, max(inbound[i], outbound[i]))
        line(c, inbound, top * 1.1f, Ui.IN)
        line(c, outbound, top * 1.1f, Ui.OUT)
        if (Math.abs(down - shownDown) + Math.abs(up - shownUp) > 500) animate()
    }

    private fun line(c: Canvas, v: FloatArray, top: Float, color: Int) {
        val left = d(14f)
        val step = (width - 2 * left) / (v.size - 1)
        val bottom = height - d(12f)
        val tall = d(56f)
        path.reset()
        for (i in v.indices) {
            val y = bottom - v[i] / top * tall
            if (i == 0) path.moveTo(left, y) else path.lineTo(left + i * step, y)
        }
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = d(2f)
        paint.color = color
        c.drawPath(path, paint)
    }
}

/** How full the video memory is, and whether the system is short of it. */
class MemoryView(context: Context) : Animated(context) {
    private var used = 0.0
    private var budget = 1.0
    private var pressure = false
    private var shown = 0f

    fun set(used: Double, budget: Double, pressure: Boolean) {
        this.used = used
        this.budget = max(budget, 1.0)
        this.pressure = pressure
        invalidate()
    }

    override fun onMeasure(w: Int, h: Int) = setMeasuredDimension(MeasureSpec.getSize(w), d(112f).toInt())

    override fun onDraw(c: Canvas) {
        val share = min(1.0, used / budget).toFloat()
        shown += (share - shown) * 0.1f
        card(c, d(1f), d(1f), width - d(1f), height - d(1f), if (pressure) Ui.BAD else Ui.LINE)
        val color = when {
            pressure -> Ui.BAD
            shown > 0.85f -> Ui.WARN
            else -> Ui.ACCENT
        }
        box.set(d(18f), d(20f), d(94f), d(96f))
        paint.style = Paint.Style.STROKE
        paint.strokeCap = Paint.Cap.ROUND
        paint.strokeWidth = d(9f)
        paint.color = Ui.LINE
        c.drawArc(box, 135f, 270f, false, paint)
        paint.color = color
        c.drawArc(box, 135f, max(2f, 270f * shown), false, paint)
        paint.strokeCap = Paint.Cap.BUTT
        text(c, "${(shown * 100).toInt()}%", d(56f), d(64f), 17f, Ui.TEXT, Paint.Align.CENTER, true)
        text(c, "Video memory", d(112f), d(38f), 12f, Ui.DIM)
        text(c, "${Ui.size(used)} of ${Ui.size(budget)}", d(112f), d(60f), 17f, Ui.TEXT, bold = true)
        // A short system pulses, so that it is noticed.
        val pulse = if (pressure) (128 + 127 * Math.sin(now() * 5.0)).toInt() else 255
        paint.style = Paint.Style.FILL
        paint.color = if (pressure) Ui.BAD else Ui.OK
        paint.alpha = pulse
        c.drawCircle(d(117f), d(78f), d(5f), paint)
        paint.alpha = 255
        text(c, if (pressure) "Memory pressure: the system is short" else "No memory pressure", d(128f), d(83f), 12f, if (pressure) Ui.BAD else Ui.DIM)
        if (pressure || Math.abs(share - shown) > 0.002f) animate()
    }
}

/**
 * The mesh as a wire map: storage on top, the devices in the middle with this
 * one first, cameras below. Dots move along a wire as fast as data does.
 */
class MeshView(context: Context) : Animated(context) {
    private var state: JSONObject? = null
    private val path = Path()

    fun set(o: JSONObject?) {
        state = o
        requestLayout()
        invalidate()
    }

    private fun peers(): List<JSONObject> {
        val a = state?.optJSONArray("nodes") ?: return emptyList()
        val all = (0 until a.length()).map { a.getJSONObject(it) }
        return all.sortedBy { !it.optBoolean("self") }
    }

    override fun onMeasure(w: Int, h: Int) {
        val others = max(peers().size - 1, 0)
        setMeasuredDimension(MeasureSpec.getSize(w), d(if (others > 2) 470f else 400f).toInt())
    }

    override fun onDraw(c: Canvas) {
        val o = state
        val w = width.toFloat()
        val h = height.toFloat()
        card(c, d(1f), d(1f), w - d(1f), h - d(1f), Ui.LINE)
        if (o == null) {
            // Waiting: rings spreading from this device.
            for (i in 0..2) {
                val t = (now() * 0.4f + i / 3f) % 1f
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = d(2f)
                paint.color = Ui.ACCENT
                paint.alpha = ((1 - t) * 200).toInt()
                c.drawCircle(w / 2, h / 2, d(20f) + t * d(110f), paint)
                paint.alpha = 255
            }
            text(c, "Stopped", w / 2, h / 2 + d(5f), 14f, Ui.DIM, Paint.Align.CENTER)
            animate()
            return
        }
        val nodes = peers()
        val me = nodes.firstOrNull() ?: return
        val others = nodes.drop(1)
        val storage = o.optJSONObject("storage") ?: JSONObject()
        val cameras = o.optJSONArray("cameras")?.let { a -> (0 until a.length()).map { a.getJSONObject(it) } } ?: emptyList()

        val storeX = w / 2
        val storeY = d(40f)
        val meX = if (others.isEmpty()) w / 2 else w * 0.28f
        val midY = h * 0.45f
        val at = HashMap<String, Pair<Float, Float>>()
        at[me.optString("id")] = meX to midY
        others.forEachIndexed { i, n ->
            val y = midY + (i - (others.size - 1) / 2f) * d(78f)
            at[n.optString("id")] = w * 0.73f to y
        }

        // Wires to the storage.
        val none = storage.optString("type") == "discard"
        for (n in nodes) {
            val (x, y) = at[n.optString("id")] ?: continue
            val upload = n.optJSONObject("load")?.optDouble("upload", 0.0) ?: 0.0
            if (!none) wire(c, x, y - d(30f), storeX, storeY + d(22f), if (upload > 0) Ui.OUT else Ui.LINE, upload)
        }
        // Wires between devices, with latency and hops.
        val links = me.optJSONObject("links") ?: JSONObject()
        for (n in others) {
            val id = n.optString("id")
            val (x, y) = at[id] ?: continue
            val link = links.optJSONObject(id)
            wire(c, meX + d(56f), midY, x - d(56f), y, if (link == null) Ui.LINE else Ui.LINK, if (link == null) 0.0 else 120e3)
            if (link != null) {
                val label = listOf(String.format(java.util.Locale.US, "%.0f ms", link.optDouble("rtt")), Ui.hops(link.optInt("hops", -1))).filter { it.isNotEmpty() }.joinToString(" · ")
                text(c, label, (meX + x) / 2, (midY + y) / 2 - d(6f), 11f, Ui.DIM, Paint.Align.CENTER)
            }
        }
        // Cameras and their wires.
        val shown = cameras.filter { it.optBoolean("on") }
        val per = if (shown.size > 4) (shown.size + 1) / 2 else max(shown.size, 1)
        shown.forEachIndexed { i, cam ->
            val row = i / per
            val inRow = min(per, shown.size - row * per)
            val x = w * (i - row * per + 0.5f) / inRow
            val y = h - d(36f) - (if (shown.size > per) (1 - row) * d(52f) else 0f)
            val owner = at[cam.optString("active")]
            val rate = cam.optDouble("rate", 0.0)
            if (owner != null) wire(c, x, y - d(20f), owner.first, owner.second + d(30f), Ui.IN, max(rate, 1.0))
            val half = min(w / per / 2 - d(4f), d(52f))
            card(c, x - half, y - d(20f), x + half, y + d(22f), if (owner == null) Ui.BAD else Ui.LINE)
            text(c, fit(cam.optString("name"), half * 2 - d(10f), 11f), x, y - d(2f), 11f, Ui.TEXT, Paint.Align.CENTER)
            text(c, if (owner == null) "offline" else Ui.rate(rate), x, y + d(14f), 10f, Ui.DIM, Paint.Align.CENTER)
            if (cam.optBoolean("motion")) {
                paint.style = Paint.Style.FILL
                paint.color = Ui.OK
                paint.alpha = (150 + 100 * Math.sin(now() * 6.0)).toInt()
                c.drawCircle(x + half - d(7f), y - d(12f), d(4f), paint)
                paint.alpha = 255
            }
        }
        // Devices on top of the wires.
        for (n in nodes) {
            val (x, y) = at[n.optString("id")] ?: continue
            val self = n.optBoolean("self")
            card(c, x - d(56f), y - d(30f), x + d(56f), y + d(30f), if (self) Ui.ACCENT else Ui.LINE)
            text(c, fit(n.optString("id"), d(102f), 12f), x, y - d(10f), 12f, Ui.TEXT, Paint.Align.CENTER, true)
            val streams = shown.count { it.optString("active") == n.optString("id") }
            text(c, "$streams ${if (streams == 1) "stream" else "streams"}" + if (self) " · this" else "", x, y + d(6f), 10f, Ui.DIM, Paint.Align.CENTER)
            val battery = n.optJSONObject("battery")
            text(c, if (battery == null) n.optString("platform") else "${if (battery.optBoolean("charging")) "⚡ " else ""}${battery.optInt("level")}%", x, y + d(21f), 10f, Ui.DIM, Paint.Align.CENTER)
        }
        val name = storage.optString("name", "Storage")
        val error = storage.optString("error").isNotEmpty()
        card(c, storeX - d(80f), storeY - d(22f), storeX + d(80f), storeY + d(22f), if (error) Ui.BAD else Ui.LINE)
        text(c, name, storeX, storeY - d(3f), 12f, Ui.TEXT, Paint.Align.CENTER, true)
        text(c, if (error) "uploads failing" else if (none) "nothing is kept" else "${storage.optInt("queued")} waiting to upload", storeX, storeY + d(13f), 10f, if (error) Ui.BAD else Ui.DIM, Paint.Align.CENTER)
        animate()
    }

    private fun fit(s: String, width: Float, sp: Float): String {
        paint.textSize = d(sp)
        val n = paint.breakText(s, true, width, null)
        return if (n >= s.length) s else s.substring(0, max(n - 1, 1)) + "…"
    }

    private fun wire(c: Canvas, x1: Float, y1: Float, x2: Float, y2: Float, color: Int, rate: Double) {
        path.reset()
        path.moveTo(x1, y1)
        val my = (y1 + y2) / 2
        path.cubicTo(x1, my, x2, my, x2, y2)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = d(if (rate > 0) min(5.0, 1.5 + Math.sqrt(rate / 1e6) * 2).toFloat() else 1f)
        paint.color = color
        paint.alpha = 150
        c.drawPath(path, paint)
        paint.alpha = 255
        if (rate <= 0) return
        // Dots along the curve, faster with more data.
        val speed = min(1.2, 0.25 + rate / 500e3).toFloat()
        paint.style = Paint.Style.FILL
        paint.color = Ui.TEXT
        for (i in 0..2) {
            val t = (now() * speed + i / 3f) % 1f
            val u = 1 - t
            val x = u * u * u * x1 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x2
            val y = u * u * u * y1 + 3 * u * u * t * my + 3 * u * t * t * my + t * t * t * y2
            c.drawCircle(x, y, d(2.5f), paint)
        }
    }
}
