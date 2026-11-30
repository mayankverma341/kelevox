package app.pillion.ui.theme

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color

/**
 * Pillion's colour tokens, taken from the glass-orb design (design/pillion-glass-orb-handoff.html):
 * Dark charcoal-violet and light pearl lavender. One accent, the violet-to-pink of the mic
 * button; red is for safety only.
 */
@Immutable
data class PillionColors(
    val isDark: Boolean,
    /** Flat page colour (sheets, window); the page itself draws [pillionBackground]. */
    val background: Color,
    /** Solid cards and sheets where glass would sit on something busy. */
    val surface: Color,
    /** Chips and small solid fills. */
    val surfaceHigh: Color,
    val hairline: Color,
    val ink: Color,
    val inkSecondary: Color,
    /** Violet: selected tab, the wordmark dot. Text on it is [onAccent]. */
    val accent: Color,
    val onAccent: Color,
    val alert: Color,
    /** Neutral chart bars (3:1 against cards). */
    val chartBar: Color,
    /** Text colours for done / failed / needs-a-check. */
    val success: Color,
    val danger: Color,
    val caution: Color,
    /** The crash countdown's full-screen red (white text). */
    val alertScreen: Color,
    /** Glass panels (.pill, .glass): translucent fill, 1 dp edge, and in light a soft two-layer shadow. */
    val glassFill: Color,
    val glassBorder: Color,
    val glassShadows: List<CssShadow>,
    /** The round icon chip in a panel (.ic). */
    val chipFill: Color,
    val chipIcon: Color,
    /** The mic button (.mic) and its shadow. */
    val micShadow: CssShadow,
    /** The glow behind the globe (.v5-orb::before). */
    val orbGlow: Color,
    /** The status pill's dot per voice state (.v7-dot) and its glow. */
    val dotIdle: Color,
    val dotListening: Color,
    val dotListeningGlow: Color,
    val dotThinking: Color,
    val dotThinkingGlow: Color,
    val dotSpeaking: Color,
    val dotSpeakingGlow: CssShadow,
    /** The page canvas and any background glow layers. */
    val backgroundLayers: BackgroundLayers,
)

/** A CSS box-shadow: offset down [y] dp, blur [blur] dp. */
@Immutable
data class CssShadow(val color: Color, val y: Float, val blur: Float)

/** CSS `radial-gradient(RX% RY% at CX% CY%, color 0%, transparent STOP%)` over a vertical linear gradient. */
@Immutable
data class BackgroundLayers(val top: Color, val bottom: Color, val spots: List<Spot>) {
    @Immutable
    data class Spot(val color: Color, val cx: Float, val cy: Float, val rx: Float, val ry: Float, val stop: Float)
}

/** The mic button's gradient (135°) and SOS button's radial red, the same in both themes. */
val MicGradientStart = Color(0xFF1B44CF)
val MicGradientEnd = Color(0xFF4C74FF)
/** Mic ring while listening: `0 0 0 (4 + level × 14)px rgba(36,85,245,.22)`. */
val MicRing = Color(0x382455F5)
val SosCenter = Color(0xFFFF6B5E)
val SosMid = Color(0xFFD92D20)
val SosEdge = Color(0xFFA8160C)
val SosShadow = CssShadow(Color(0x59FF3C28), y = 10f, blur = 28f)
private val DarkCanvas = Color(0xFF0C101B)

val LightColors = PillionColors(
    isDark = false,
    background = Color(0xFFF4F6FC),
    surface = Color(0xFFFFFFFF),
    surfaceHigh = Color(0xFFE7ECF8),
    hairline = Color(0xFFDBE2F2),
    ink = Color(0xFF11182B),
    inkSecondary = Color(0xFF4B5773),
    accent = Color(0xFF2455F5),
    onAccent = Color(0xFFFFFFFF),
    alert = SosMid,
    chartBar = Color(0xFF8390AD),
    success = Color(0xFF17735C),
    danger = Color(0xFFB42318),
    caution = Color(0xFF8A5300),
    alertScreen = Color(0xFFB3140F),
    glassFill = Color(0x9EFFFFFF),
    glassBorder = Color(0xF2FFFFFF),
    glassShadows = listOf(
        CssShadow(Color(0x0F142044), y = 1f, blur = 2f),
        CssShadow(Color(0x1A1E3370), y = 10f, blur = 30f),
    ),
    chipFill = Color(0x1A2455F5),
    chipIcon = Color(0xFF2455F5),
    micShadow = CssShadow(Color(0x592455F5), y = 10f, blur = 26f),
    orbGlow = Color(0x332455F5),
    dotIdle = Color(0xFF8E8E93),
    dotListening = Color(0xFF2455F5),
    dotListeningGlow = Color(0xE63B6CF8),
    dotThinking = Color(0xFF8BA6FF),
    dotThinkingGlow = Color(0xE68BA6FF),
    dotSpeaking = Color(0xFF11182B),
    dotSpeakingGlow = CssShadow(Color(0x5911182B), y = 0f, blur = 8f),
    backgroundLayers = BackgroundLayers(
        top = Color(0xFFF4F6FC),
        bottom = Color(0xFFE9EEF9),
        spots = listOf(
            BackgroundLayers.Spot(Color(0xFFFFFFFF), cx = 0.20f, cy = 0.15f, rx = 0.90f, ry = 0.55f, stop = 0.60f),
            BackgroundLayers.Spot(Color(0xFFDCE5FB), cx = 0.90f, cy = 0.95f, rx = 0.80f, ry = 0.50f, stop = 0.70f),
        ),
    ),
)

val DarkColors = PillionColors(
    isDark = true,
    background = DarkCanvas,
    surface = Color(0xFF131A2D),
    surfaceHigh = Color(0xFF1A243D),
    hairline = Color(0xFF273556),
    ink = Color(0xFFF4F7FF),
    inkSecondary = Color(0xFF9AA7C4),
    accent = Color(0xFF8BA6FF),
    onAccent = Color(0xFF0E1320),
    alert = SosMid,
    chartBar = Color(0xFF6B7B9E),
    success = Color(0xFF5FD4B4),
    danger = Color(0xFFFF8A7F),
    caution = Color(0xFFFFC94D),
    alertScreen = Color(0xFFB3140F),
    glassFill = Color(0xB3131A2D),
    glassBorder = Color(0xFF273556),
    glassShadows = emptyList(),
    chipFill = Color(0x0DFFFFFF),
    chipIcon = Color(0xFF8BA6FF),
    micShadow = CssShadow(Color(0x592455F5), y = 10f, blur = 28f),
    orbGlow = Color(0x388BA6FF),
    dotIdle = Color(0xFF8E8E93),
    dotListening = Color(0xFF5B8DEF),
    dotListeningGlow = Color(0xE65B8DEF),
    dotThinking = Color(0xFF8BA6FF),
    dotThinkingGlow = Color(0xE68BA6FF),
    dotSpeaking = Color(0xFFFFFFFF),
    dotSpeakingGlow = CssShadow(Color(0xE6FFFFFF), y = 0f, blur = 10f),
    backgroundLayers = BackgroundLayers(top = DarkCanvas, bottom = DarkCanvas, spots = emptyList()),
)

/**
 * The same tokens as Material roles, so stock components and custom controls use the same accents.
 */
fun PillionColors.toColorScheme(): ColorScheme {
    val scheme = if (isDark) darkColorScheme() else lightColorScheme()
    return scheme.copy(
        primary = accent,
        onPrimary = onAccent,
        primaryContainer = accent,
        onPrimaryContainer = onAccent,
        secondary = ink,
        onSecondary = background,
        secondaryContainer = surfaceHigh,
        onSecondaryContainer = ink,
        tertiary = caution,
        onTertiary = background,
        background = background,
        onBackground = ink,
        surface = surface,
        onSurface = ink,
        surfaceVariant = surfaceHigh,
        onSurfaceVariant = inkSecondary,
        surfaceTint = Color.Transparent,
        surfaceBright = surface,
        surfaceDim = background,
        surfaceContainerLowest = surface,
        surfaceContainerLow = surface,
        surfaceContainer = surface,
        surfaceContainerHigh = surface,
        surfaceContainerHighest = surfaceHigh,
        inverseSurface = ink,
        inverseOnSurface = background,
        inversePrimary = accent,
        outline = inkSecondary,
        outlineVariant = hairline,
        error = danger,
        onError = background,
        errorContainer = surfaceHigh,
        onErrorContainer = ink,
        scrim = Color.Black,
    )
}
