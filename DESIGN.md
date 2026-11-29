---
version: alpha
name: Kelevox
colors:
  graphite: "#191622"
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

Kelevox is a rider tool. The Android Compose screens inherit the owner's Pillion design. The browser adapts the same Ride, Earnings, and Safety surfaces. On narrow screens, keep the header, order card, main action, and bottom navigation in that order. Wider screens put voice status beside the active order.

## Colors

The Android theme in `android/app/src/main/java/app/pillion/ui/theme/Home.kt` owns the porcelain, graphite, and violet-to-plum ramp the browser follows. Reserve red for safety actions and signals. Both surfaces support light and dark presentation.

## Typography

Use Instrument Sans for short, readable controls and tabular values for prices, timing, and distance. Use Instrument Serif for the brand and page title. Allow system fonts to render local scripts.

## Layout

Place the ride controls next to the selected order and keep the delivery queue one action away. Keep simulated information labelled anywhere it influences a decision. Native safety actions remain discoverable on both surfaces.

## Components

The voice orb represents the rider session. The primary button starts or ends that session. Android-specific actions have an explicit availability label on the web. Controls support reduced motion and visible keyboard focus on the web.
