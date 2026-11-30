import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tokens = JSON.parse(readFileSync(resolve(root, 'design/tokens.json'), 'utf8'));
const checkOnly = process.argv.includes('--check');
const webOnly = process.argv.includes('--web');

function composeColor(hex) {
  return `Color(0xFF${hex.slice(1).toUpperCase()})`;
}

function buildCss() {
  const { dark, light } = tokens.color;
  const { radius, spacing } = tokens;
  return `/* Generated from design/tokens.json by scripts/sync-tokens.mjs. Do not edit hex values directly. */
:root {
  color-scheme: dark;
  --radius-panel: ${radius.panel}px;
  --radius-control: ${radius.control}px;
  --space-compact: ${spacing.compact}px;
  --space-regular: ${spacing.regular}px;
  --space-section: ${spacing.section}px;
  --bg: ${dark.bg.toLowerCase()};
  --surface: ${dark.surface.toLowerCase()};
  --panel: ${dark.surface.toLowerCase()};
  --panel-top: ${dark.surfaceHigh.toLowerCase()};
  --line: ${dark.hairline.toLowerCase()};
  --ink: ${dark.ink.toLowerCase()};
  --muted: ${dark.inkMuted.toLowerCase()};
  --soft: ${dark.surfaceHigh.toLowerCase()};
  --soft-active: #202f54;
  --accent: ${dark.accent.toLowerCase()};
  --on-accent: ${dark.onAccent.toLowerCase()};
  --focus: ${dark.accent.toLowerCase()};
  --valid: ${dark.success.toLowerCase()};
  --sample: ${dark.warning.toLowerCase()};
  --safety: ${dark.danger.toLowerCase()};
  --sos-fill: ${dark.sos.toLowerCase()};
}

:root[data-theme="light"] {
  color-scheme: light;
  --bg: ${light.bg.toLowerCase()};
  --surface: ${light.surface.toLowerCase()};
  --panel: ${light.surface.toLowerCase()};
  --panel-top: ${light.surface.toLowerCase()};
  --line: ${light.hairline.toLowerCase()};
  --ink: ${light.ink.toLowerCase()};
  --muted: ${light.inkMuted.toLowerCase()};
  --soft: ${light.surfaceHigh.toLowerCase()};
  --soft-active: #dfe8ff;
  --accent: ${light.accent.toLowerCase()};
  --on-accent: ${light.onAccent.toLowerCase()};
  --focus: ${light.accent.toLowerCase()};
  --valid: ${light.success.toLowerCase()};
  --sample: ${light.warning.toLowerCase()};
  --safety: ${light.danger.toLowerCase()};
  --sos-fill: ${light.sos.toLowerCase()};
}
`;
}

function buildKotlin() {
  const { light, dark } = tokens.color;
  const { radius, spacing } = tokens;
  return `package app.pillion.ui.theme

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
        bg = ${composeColor(light.bg)},
        surface = ${composeColor(light.surface)},
        surfaceHigh = ${composeColor(light.surfaceHigh)},
        hairline = ${composeColor(light.hairline)},
        ink = ${composeColor(light.ink)},
        inkMuted = ${composeColor(light.inkMuted)},
        accent = ${composeColor(light.accent)},
        onAccent = ${composeColor(light.onAccent)},
        success = ${composeColor(light.success)},
        warning = ${composeColor(light.warning)},
        danger = ${composeColor(light.danger)},
        sos = ${composeColor(light.sos)},
    )

    val Dark = Palette(
        bg = ${composeColor(dark.bg)},
        surface = ${composeColor(dark.surface)},
        surfaceHigh = ${composeColor(dark.surfaceHigh)},
        hairline = ${composeColor(dark.hairline)},
        ink = ${composeColor(dark.ink)},
        inkMuted = ${composeColor(dark.inkMuted)},
        accent = ${composeColor(dark.accent)},
        onAccent = ${composeColor(dark.onAccent)},
        success = ${composeColor(dark.success)},
        warning = ${composeColor(dark.warning)},
        danger = ${composeColor(dark.danger)},
        sos = ${composeColor(dark.sos)},
    )

    object Radius {
        val panel = ${radius.panel}.dp
        val control = ${radius.control}.dp
    }

    object Spacing {
        val compact = ${spacing.compact}.dp
        val regular = ${spacing.regular}.dp
        val section = ${spacing.section}.dp
    }
}
`;
}

const targets = [
  { path: resolve(root, 'web/src/tokens.css'), content: buildCss(), scope: 'web' },
  { path: resolve(root, 'android/app/src/main/java/app/pillion/ui/theme/DesignTokens.kt'), content: buildKotlin(), scope: 'android' },
].filter((target) => !webOnly || target.scope === 'web');

const norm = (s) => s.replace(/\r\n/g, '\n');
let stale = false;
for (const { path, content } of targets) {
  let existing = '';
  try { existing = norm(readFileSync(path, 'utf8')); } catch {}
  if (checkOnly) {
    if (existing !== norm(content)) {
      console.error(`Design tokens out of sync: ${path}. Run "node scripts/sync-tokens.mjs".`);
      stale = true;
    }
  } else if (existing !== norm(content)) {
    writeFileSync(path, content, 'utf8');
    console.log(`Updated ${path}`);
  }
}

if (stale) process.exit(1);
if (checkOnly) console.log('Design tokens in sync.');
