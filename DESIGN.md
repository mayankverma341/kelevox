---
version: alpha
name: Kelevox
colors:
  graphite: "#100e17"
  darkPanel: "#1b1826"
  darkControl: "#262235"
  darkEdge: "#312c42"
  porcelain: "#f6f5f9"
  ink: "#15131c"
  violet: "#8b5cf6"
  plum: "#c24db4"
  alert: "#d92d20"
typography:
  interface:
    fontFamily: "Instrument Sans, system-ui, sans-serif"
  heading:
    fontFamily: "Instrument Serif, Georgia, serif"
rounded:
  panel: 24px
  control: 16px
spacing:
  compact: 8px
  regular: 16px
  section: 24px
---

## Overview

Kelevox is a rider tool. The Android Compose screens inherit the owner's Pillion design. The browser adapts the same Ride, Earnings, and Safety surfaces. On narrow screens, put the live voice action above the order card. Wider screens show voice and the active order side by side.

## Colors

`Color.kt` supplies Android's charcoal-violet canvas, elevated cards and action colors. `Home.kt` uses those roles for Home, and `web/src/styles.css` maps the same canvas, panel, control and edge colors. The brand violet stays distinct from the contrast-adjusted Android action color. Reserve red for safety actions and signals.

## Typography

Use Instrument Sans for short, readable controls and tabular values for prices, timing, and distance. Use Instrument Serif for the brand and page title. Allow system fonts to render local scripts.

## Layout

Keep Start ride or Retry live voice as the primary web action. Browser preview is a secondary test control. On Earnings, selecting one of the seven day bars updates the delivery history, with the selected day indicated by its outline and pressed state. Keep sample payouts visibly labelled in history and totals. Native safety actions remain discoverable on both surfaces.

## Components

The active Android ride shows the orb, short caption, directions and three-button dock. The full transcript and order controls remain one tap away. Web Safety uses a labeled Live Guardian preview and a configurable Android download link. Controls support reduced motion and visible keyboard focus on the web. Settings uses native selects for language and appearance so the OS can provide the picker.
