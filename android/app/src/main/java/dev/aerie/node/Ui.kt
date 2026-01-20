package dev.aerie.node

import android.content.Context
import java.util.Locale

/** Colours and formatting shared by the screen and its drawings. */
object Ui {
    const val BG = 0xFF000000.toInt()
    const val CARD = 0xFF171717.toInt()
    const val LINE = 0xFF2E2E2E.toInt()
    const val TEXT = 0xFFFAFAFA.toInt()
    const val DIM = 0xFFA3A3A3.toInt()
    const val ACCENT = 0xFF4F6FF0.toInt()
    const val IN = 0xFF338CED.toInt()
    const val OUT = 0xFFE76624.toInt()
    const val LINK = 0xFF00A888.toInt()
    const val OK = 0xFF0AAC23.toInt()
    const val WARN = 0xFFD28E05.toInt()
    const val BAD = 0xFFEB6263.toInt()

    fun dp(c: Context, v: Float) = v * c.resources.displayMetrics.density

    fun rate(b: Double): String = when {
        b >= 1e6 -> String.format(Locale.US, "%.1f MB/s", b / 1e6)
        else -> String.format(Locale.US, "%.0f KB/s", b / 1e3)
    }

    fun size(b: Double): String = when {
        b >= 1e9 -> String.format(Locale.US, "%.1f GB", b / 1e9)
        else -> String.format(Locale.US, "%.0f MB", b / 1e6)
    }

    fun hops(h: Int) = when {
        h < 0 -> ""
        h == 0 -> "direct"
        h == 1 -> "1 hop"
        else -> "$h hops"
    }
}
