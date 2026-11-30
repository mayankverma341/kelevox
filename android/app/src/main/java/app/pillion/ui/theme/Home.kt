package app.pillion.ui.theme

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.pillion.R

/**
 * The home screen (Ride tab before a ride) from design/pillion-home-handoff.html: light = C11
 * (`phone premium orderglass refined polish c8card`), dark = C13 (the same + `darkmode softglow`).
 * Every value is the one the CSS rules for those classes resolve to; the comments name the rule.
 */
@Immutable
data class HomeColors(
    val isDark: Boolean,
    /** `.phone` / `.phone.darkmode.softglow` background: two elliptical spots over a flat colour. */
    val page: BackgroundLayers,
    /** `.refined{color}` / `.darkmode .hello`. */
    val ink: Color,
    /** `.refined .sub` / `.darkmode .sub`. */
    val sub: Color,
    /** `.bar` / `.darkmode .bar`. */
    val bar: Color,
    /** `.capsule` (+ `.polish .capsule`) / `.darkmode .capsule`; `.refined .capbtn` / `.darkmode .capbtn`. */
    val capsuleFill: Color,
    val capsuleBorder: Color,
    val capsuleShadows: List<CssShadow>,
    val capsuleIcon: Color,
    /** `.refined .sos.pill` / `.darkmode .sos.pill`. */
    val sosFill: Color,
    val sosBorder: Color,
    val sosShadows: List<CssShadow>,
    /** `.refined .fixchip` / `.darkmode .fixchip`. */
    val fixFill: Color,
    val fixBorder: Color,
    val fixInk: Color,
    /** `.orderglass::before` (violet) and `::after` (blue), with their `filter: blur()` in dp. */
    val glowViolet: Color,
    val glowBlue: Color,
    val glowBlur: Float,
    /** `.refined .card.glasscard` / `.darkmode .card.glasscard`: 140° gradient, edge, inset top line, shadows. */
    val cardTop: Color,
    val cardBottom: Color,
    val cardBorder: Color,
    val cardHighlight: Color,
    val cardShadows: List<CssShadow>,
    /** "Current order" (`.polish.c8card .glasscard .chip`), the name, the meta row and its icons. */
    val label: Color,
    val name: Color,
    val meta: Color,
    val metaIcon: Color,
    /** `.polish.c8card .glasscard .note`. */
    val noteFill: Color,
    val noteBorder: Color,
    val noteInk: Color,
    /** `.refined .glasscard .soft` / `.polish.c8card.darkmode .glasscard .soft`. */
    val softFill: Color,
    val softBorder: Color,
    val softInk: Color,
    val softHighlight: Color,
    val softShadows: List<CssShadow>,
    /** `.refined .glasscard .link`, `.refined .glasscard .hint`. */
    val link: Color,
    val hint: Color,
    /** `.sheet.clear`: transparent → [sheetMid] at 26 % → [sheetEnd]. */
    val sheetMid: Color,
    val sheetEnd: Color,
    /** `.polish .start.big` / `.darkmode .start.big`. */
    val startShadows: List<CssShadow>,
    /** `.refined .tabs.float` / `.darkmode .tabs.float`, `.refined .tab(.on)` / `.darkmode .tab(.on)`. */
    val tabsFill: Color,
    val tabsBorder: Color,
    val tabsShadows: List<CssShadow>,
    val tabInk: Color,
    val tabOnFill: Color,
    val tabOnInk: Color,
    // Ride done (design/pillion-ride-done-handoff.html, `.rd` and its `.darkmode` rules).
    /** `.rows` / `.r` borders. */
    val rule: Color,
    /** `.dur b`, `.r .v` (dark: white). */
    val strong: Color,
    /** Text in a glass card without a colour of its own (`.darkmode .card.glasscard{color}`). */
    val cardInk: Color,
    /** `.dur span`, `.r .k`, `.rnote`, `.rsafe .grow small`. */
    val muted: Color,
    /** `.rnote svg`. */
    val noteIcon: Color,
    /** `.okic`: the green circle behind the shield-check. */
    val okFill: Color,
    val okIcon: Color,
    /** `.shieldic` (light; dark uses `.darkmode .fixchip`'s red): a ride with safety events. */
    val alertFill: Color,
    val alertIcon: Color,
)

/** Kelevox brand blue primary CTA gradient. */
val HomeStartGradient = listOf(0f to Color(0xFF1B44CF), 0.55f to Color(0xFF2455F5), 1f to Color(0xFF4C74FF))

val HomeLight = HomeColors(
    isDark = false,
    page = BackgroundLayers(
        top = Color(0xFFF4F6FC),
        bottom = Color(0xFFF4F6FC),
        spots = listOf(
            BackgroundLayers.Spot(Color(0xFFFFFFFF), cx = 0.15f, cy = 0.10f, rx = 0.90f, ry = 0.50f, stop = 0.60f),
            BackgroundLayers.Spot(Color(0xFFDDE6FA), cx = 0.90f, cy = 1.00f, rx = 0.80f, ry = 0.45f, stop = 0.70f),
        ),
    ),
    ink = Color(0xFF11182B),
    sub = Color(0xFF4B5773),
    bar = Color(0xC7F4F6FC),
    capsuleFill = Color(0xD9FFFFFF),
    capsuleBorder = Color(0xF2FFFFFF),
    capsuleShadows = listOf(CssShadow(Color(0x0F142044), 1f, 2f), CssShadow(Color(0x14142044), 6f, 16f)),
    capsuleIcon = Color(0xFF1E2A4A),
    sosFill = SosMid,
    sosBorder = Color(0xFFB42318),
    sosShadows = listOf(CssShadow(Color(0x40B42318), 2f, 6f)),
    fixFill = Color(0xFFFDECEC),
    fixBorder = Color(0xFFF1B8B8),
    fixInk = Color(0xFF8E1B1B),
    glowViolet = Color(0x8C2455F5),
    glowBlue = Color(0x738BA6FF),
    glowBlur = 8f,
    cardTop = Color(0xBDFFFFFF),
    cardBottom = Color(0x70FFFFFF),
    cardBorder = Color(0xE6FFFFFF),
    cardHighlight = Color(0xF2FFFFFF),
    cardShadows = listOf(CssShadow(Color(0x1F1E3A8A), 16f, 36f), CssShadow(Color(0x141E3A8A), 1f, 3f)),
    label = Color(0xFF11182B),
    name = Color(0xFF11182B),
    meta = Color(0xFF1E2A4A),
    metaIcon = Color(0xFF4B5773),
    noteFill = Color(0x8CFFFFFF),
    noteBorder = Color(0xE6FFFFFF),
    noteInk = Color(0xFF334060),
    softFill = Color(0xB8FFFFFF),
    softBorder = Color(0xF2FFFFFF),
    softInk = Color(0xFF11182B),
    softHighlight = Color(0xFFFFFFFF),
    softShadows = listOf(CssShadow(Color(0x141E3A8A), 2f, 8f)),
    link = Color(0xFF1B44CF),
    hint = Color(0xFF4B5773),
    sheetMid = Color(0xEBF4F6FC),
    sheetEnd = Color(0xFFEDF1FA),
    startShadows = listOf(CssShadow(Color(0x292455F5), 4f, 12f), CssShadow(Color(0x1F2455F5), 1f, 2f)),
    tabsFill = Color(0xF7FFFFFF),
    tabsBorder = Color(0x0F11182B),
    tabsShadows = listOf(CssShadow(Color(0x0F142044), 1f, 2f), CssShadow(Color(0x1A142044), 10f, 26f)),
    tabInk = Color(0xFF334060),
    tabOnFill = Color(0xFFDCE5FF),
    tabOnInk = Color(0xFF142044),
    rule = Color(0x1411182B),
    strong = Color(0xFF11182B),
    cardInk = Color(0xFF11182B),
    muted = Color(0xFF4B5773),
    noteIcon = Color(0xFF647292),
    okFill = Color(0xFFE3F5EA),
    okIcon = Color(0xFF157F3D),
    alertFill = Color(0xFFFDECEC),
    alertIcon = Color(0xFFC62828),
)

val HomeDark = HomeColors(
    isDark = true,
    page = BackgroundLayers(
        top = DarkColors.background,
        bottom = DarkColors.background,
        spots = listOf(
            BackgroundLayers.Spot(Color(0x182455F5), cx = 0.10f, cy = 0.05f, rx = 0.90f, ry = 0.50f, stop = 0.60f),
            BackgroundLayers.Spot(Color(0x148BA6FF), cx = 0.95f, cy = 1.00f, rx = 0.80f, ry = 0.45f, stop = 0.70f),
        ),
    ),
    ink = DarkColors.ink,
    sub = DarkColors.inkSecondary,
    bar = DarkColors.background.copy(alpha = 0.8f),
    capsuleFill = Color(0x0FFFFFFF),
    capsuleBorder = Color(0x17FFFFFF),
    capsuleShadows = emptyList(),
    capsuleIcon = Color(0xFFE6ECFF),
    sosFill = SosMid,
    sosBorder = Color(0xFFF04438),
    sosShadows = listOf(CssShadow(Color(0x66000000), 2f, 8f)),
    fixFill = Color(0x1FEF4444),
    fixBorder = Color(0x61EF4444),
    fixInk = Color(0xFFFCA5A5),
    glowViolet = Color(0x1F2455F5),
    glowBlue = Color(0x148BA6FF),
    glowBlur = 18f,
    cardTop = DarkColors.surfaceHigh.copy(alpha = 0.85f),
    cardBottom = DarkColors.surface.copy(alpha = 0.75f),
    cardBorder = DarkColors.hairline,
    cardHighlight = Color(0x24FFFFFF),
    cardShadows = listOf(CssShadow(Color(0x73000000), 18f, 40f)),
    label = Color(0xFFF4F7FF),
    name = Color(0xFFFFFFFF),
    meta = Color(0xFFD5DEF2),
    metaIcon = Color(0xFF9AA7C4),
    noteFill = Color(0x0DFFFFFF),
    noteBorder = Color(0x17FFFFFF),
    noteInk = Color(0xFFC5D0E8),
    softFill = Color(0x14FFFFFF),
    softBorder = Color(0x21FFFFFF),
    softInk = Color(0xFFFFFFFF),
    softHighlight = Color(0x14FFFFFF),
    softShadows = emptyList(),
    link = Color(0xFF8BA6FF),
    hint = Color(0xFF9AA7C4),
    sheetMid = DarkColors.background.copy(alpha = 0.92f),
    sheetEnd = DarkColors.background,
    startShadows = listOf(CssShadow(Color(0x472455F5), 6f, 18f)),
    tabsFill = DarkColors.surface.copy(alpha = 0.94f),
    tabsBorder = Color(0x14FFFFFF),
    tabsShadows = listOf(CssShadow(Color(0x66000000), 10f, 26f)),
    tabInk = Color(0xFFAAB6D3),
    tabOnFill = Color(0x382455F5),
    tabOnInk = Color(0xFFDBE5FF),
    rule = Color(0x17FFFFFF),
    strong = Color(0xFFFFFFFF),
    cardInk = Color(0xFFF4F7FF),
    muted = Color(0xFF9AA7C4),
    noteIcon = Color(0xFF7D8CAE),
    okFill = Color(0x2422C55E),
    okIcon = Color(0xFF4ADE80),
    alertFill = Color(0x1FEF4444),
    alertIcon = Color(0xFFFCA5A5),
)

object Home {
    /** Follows the app's theme (Settings, the moon/sun button, night during a ride). */
    val colors: HomeColors
        @Composable @ReadOnlyComposable get() = if (Pillion.colors.isDark) HomeDark else HomeLight
}

/** `.phone.premium`: Instrument Sans for everything, Instrument Serif for the wordmark and the greeting. */
@OptIn(ExperimentalTextApi::class)
val InstrumentSans = FontFamily(
    listOf(FontWeight.Normal, FontWeight.Medium, FontWeight.SemiBold, FontWeight.Bold).map { weight ->
        Font(R.font.instrument_sans_variable, weight, variationSettings = FontVariation.Settings(FontVariation.weight(weight.weight)))
    }
)
val InstrumentSerif = FontFamily(Font(R.font.instrument_serif_regular, FontWeight.Normal))

/** The home screen's type, from the same rules (sizes in sp = the design's px). */
object HomeType {
    private fun sans(size: Float, weight: FontWeight, lineHeight: Float? = null, tracking: Float = 0f) = TextStyle(
        fontFamily = InstrumentSans,
        fontSize = size.sp,
        fontWeight = weight,
        lineHeight = lineHeight?.sp ?: TextStyle.Default.lineHeight,
        letterSpacing = tracking.em,
    )

    /** `.phone.premium .brand`: 27, serif, -0.01em. */
    val brand = TextStyle(fontFamily = InstrumentSerif, fontSize = 27.sp, letterSpacing = (-0.01).em)
    /** `.phone.premium .hello`: 38 / 1.05, serif, -0.015em. */
    val hello = TextStyle(fontFamily = InstrumentSerif, fontSize = 38.sp, lineHeight = 39.9.sp, letterSpacing = (-0.015).em)
    /** `.refined .sub`: 15. */
    val sub = sans(15f, FontWeight.Normal)
    /** `.polish .fixchip`: 13, 600. */
    val fix = sans(13f, FontWeight.SemiBold)
    /** `.refined .sos.pill`: 15, 700, 0.06em. */
    val sos = sans(15f, FontWeight.Bold, tracking = 0.06f)
    /** `.refined .glasscard .chip`: 13, 700, 0.08em, upper case. */
    val label = sans(13f, FontWeight.Bold, tracking = 0.08f)
    /** `.refined .glasscard .oname`: 32 / 1.1, 700, -0.02em. */
    val name = sans(32f, FontWeight.Bold, lineHeight = 35.2f, tracking = -0.02f)
    /** `.refined .glasscard .meta`: 16, 500. */
    val meta = sans(16f, FontWeight.Medium)
    /** `.polish.c8card .glasscard .note`: 15 / 1.4. */
    val note = sans(15f, FontWeight.Normal, lineHeight = 21f)
    /** `.polish.c8card .glasscard .soft` / `.link`: 16, 600, -0.005em. */
    val button = sans(16f, FontWeight.SemiBold, tracking = -0.005f)
    /** `.refined .glasscard .hint`: 14 / 1.45. */
    val hint = sans(14f, FontWeight.Normal, lineHeight = 20.3f)
    /** `.polish .start.big`: 19, 600, -0.005em. */
    val start = sans(19f, FontWeight.SemiBold, tracking = -0.005f)
    /** `.refined .tab`: 14, 600, -0.005em. */
    val tab = sans(14f, FontWeight.SemiBold, tracking = -0.005f)
    /** Ride done `.dur b`: 30 / 1.1, 700, -0.02em. */
    val duration = sans(30f, FontWeight.Bold, lineHeight = 33f, tracking = -0.02f)
    /** Ride done `.r .v` and `.rsafe .grow b`: 16, 600. */
    val value = sans(16f, FontWeight.SemiBold)
    /** Ride done `.rsafe .grow small`: 14. */
    val small = sans(14f, FontWeight.Normal)
}
