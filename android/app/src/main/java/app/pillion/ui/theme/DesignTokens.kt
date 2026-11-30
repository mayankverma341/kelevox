package app.pillion.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/** Generated from design/tokens.json by scripts/sync-tokens.mjs. Do not edit directly. */
object DesignTokens {
    data class Palette(
        val bg: Color,
        val surface: Color,
        val surfaceHigh: Color,
        val hairline: Color,
        val ink: Color,
        val inkMuted: Color,
        val accent: Color,
        val onAccent: Color,
        val success: Color,
        val warning: Color,
        val danger: Color,
        val sos: Color,
    )

    val Light = Palette(
        bg = Color(0xFFF4F6FC),
        surface = Color(0xFFFFFFFF),
        surfaceHigh = Color(0xFFE7ECF8),
        hairline = Color(0xFFDBE2F2),
        ink = Color(0xFF11182B),
        inkMuted = Color(0xFF4B5773),
        accent = Color(0xFF2455F5),
        onAccent = Color(0xFFFFFFFF),
        success = Color(0xFF16714B),
        warning = Color(0xFF995A08),
        danger = Color(0xFFB42318),
        sos = Color(0xFFD92D20),
    )

    val Dark = Palette(
        bg = Color(0xFF0C101B),
        surface = Color(0xFF131A2D),
        surfaceHigh = Color(0xFF1A243D),
        hairline = Color(0xFF273556),
        ink = Color(0xFFF4F7FF),
        inkMuted = Color(0xFF9AA7C4),
        accent = Color(0xFF8BA6FF),
        onAccent = Color(0xFF0E1320),
        success = Color(0xFF5FD4B4),
        warning = Color(0xFFFFC94D),
        danger = Color(0xFFFF8A7F),
        sos = Color(0xFFD92D20),
    )

    object Radius {
        val panel = 24.dp
        val control = 16.dp
    }

    object Spacing {
        val compact = 8.dp
        val regular = 16.dp
        val section = 24.dp
    }
}
