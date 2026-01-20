package dev.aerie.node

import android.content.Context
import android.net.ConnectivityManager
import android.net.TrafficStats
import android.os.Build
import android.os.StatFs
import android.os.SystemClock
import mobile.Mobile
import org.json.JSONObject
import java.net.Inet4Address
import java.net.NetworkInterface

/** One reading of this device and its mesh, for the screen and the notification. */
class Stats(
    val overview: JSONObject?,
    val me: JSONObject?,
    val down: Double,
    val up: Double,
) {
    private val load = me?.optJSONObject("load")
    val memUsed = load?.optDouble("mem_used", 0.0) ?: 0.0
    val memBudget = me?.optDouble("mem_budget", 0.0) ?: 0.0
    val pressure = load?.optBoolean("pressure") ?: false
    val received = load?.optDouble("received", 0.0) ?: 0.0
    val sent = load?.optDouble("sent", 0.0) ?: 0.0
    val devices = overview?.optJSONArray("nodes")?.length() ?: 0

    fun cameras(): List<JSONObject> {
        val a = overview?.optJSONArray("cameras") ?: return emptyList()
        return (0 until a.length()).map { a.getJSONObject(it) }.filter { it.optBoolean("on") }
    }

    /** Everything worth knowing, a line each. */
    fun lines(context: Context): List<String> {
        val cams = cameras()
        val mine = cams.count { it.optString("active") == me?.optString("id") }
        val storage = overview?.optJSONObject("storage") ?: JSONObject()
        val search = overview?.optJSONObject("discovery") ?: JSONObject()
        val disk = StatFs(context.filesDir.path)
        @Suppress("DEPRECATION")
        val free = disk.availableBlocks.toDouble() * disk.blockSize
        @Suppress("DEPRECATION")
        val total = disk.blockCount.toDouble() * disk.blockSize
        val uid = context.applicationInfo.uid
        val appIn = TrafficStats.getUidRxBytes(uid).coerceAtLeast(0).toDouble()
        val appOut = TrafficStats.getUidTxBytes(uid).coerceAtLeast(0).toDouble()
        val phoneIn = TrafficStats.getTotalRxBytes().coerceAtLeast(0).toDouble()
        val phoneOut = TrafficStats.getTotalTxBytes().coerceAtLeast(0).toDouble()
        val error = storage.optString("error")
        return listOf(
            "Mesh: $devices ${if (devices == 1) "device" else "devices"} · cameras ${cams.count { it.optString("active").isNotEmpty() }}/${cams.size}, $mine here",
            "Now: ↓ ${Ui.rate(down)}  ↑ ${Ui.rate(up)}",
            "Aerie data since phone start: ↓ ${Ui.size(appIn)}  ↑ ${Ui.size(appOut)}",
            "Phone data since start: ↓ ${Ui.size(phoneIn)}  ↑ ${Ui.size(phoneOut)}",
            "Video in memory: ${Ui.size(memUsed)} of ${Ui.size(memBudget)}" + if (pressure) " · short of memory" else "",
            "Phone storage: ${Ui.size(free)} free of ${Ui.size(total)}",
            "${storage.optString("name", "Storage")}: ${storage.optInt("recordings")} recordings, ${Ui.size(storage.optDouble("bytes", 0.0))}, ${storage.optInt("queued")} waiting" + if (error.isNotEmpty()) " · uploads failing" else "",
            "Camera search: " + (if (search.optBoolean("auto")) "on" else "off") + " · ${search.optInt("added")} added, ${search.optInt("found")} not added",
        )
    }

    /** Turns readings into rates. */
    class Sampler(private val context: Context) {
        private var at = 0L
        private var rx = 0L
        private var tx = 0L
        private var ticks = 0

        fun read(): Stats {
            val now = SystemClock.elapsedRealtime()
            val inNow = TrafficStats.getTotalRxBytes()
            val outNow = TrafficStats.getTotalTxBytes()
            var down = 0.0
            var up = 0.0
            if (at > 0 && now > at && inNow >= rx && outNow >= tx) {
                down = (inNow - rx) * 1000.0 / (now - at)
                up = (outNow - tx) * 1000.0 / (now - at)
            }
            at = now
            rx = inNow
            tx = outNow
            val o = if (Mobile.running()) runCatching { JSONObject(Mobile.overview()) }.getOrNull() else null
            var me: JSONObject? = null
            val nodes = o?.optJSONArray("nodes")
            for (i in 0 until (nodes?.length() ?: 0)) nodes!!.getJSONObject(i).let { if (it.optBoolean("self")) me = it }
            return Stats(o, me, down, up)
        }

        /**
         * Tells the node which networks the phone is on now (Wi-Fi or its own
         * hotspot), so cameras that joined with new addresses are found.
         */
        fun followNetwork() {
            if (ticks++ % 3 != 0 || !Mobile.running()) return
            val cidrs = runCatching {
                NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback && !it.isPointToPoint && !it.name.startsWith("rmnet") && !it.name.startsWith("ccmni") }
                    .flatMap { it.interfaceAddresses }
                    .filter { it.address is Inet4Address && it.address.isSiteLocalAddress }
                    .map { "${it.address.hostAddress}/${it.networkPrefixLength.toInt().coerceAtLeast(22)}" }
            }.getOrDefault(emptyList())
            Mobile.setNetworks(cidrs.joinToString(","))
            dns(context)?.let { Mobile.setDNS(it) }
        }
    }

    companion object {
        /** The name server of the network in use; Android 6 and later tell. */
        fun dns(context: Context): String? {
            if (Build.VERSION.SDK_INT < 23) return null
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            return cm.getLinkProperties(cm.activeNetwork)?.dnsServers?.firstOrNull()?.hostAddress
        }
    }
}
