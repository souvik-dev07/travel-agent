---
name: Modern Calm Travel Intelligence (SWENA)
colors:
  surface: '#f2fcf6'
  surface-dim: '#d2dcd7'
  surface-bright: '#f2fcf6'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#ecf6f0'
  surface-container: '#e6f0eb'
  surface-container-high: '#e0ebe5'
  surface-container-highest: '#dbe5df'
  on-surface: '#141d1a'
  on-surface-variant: '#414845'
  inverse-surface: '#29322f'
  inverse-on-surface: '#e9f3ee'
  outline: '#727975'
  outline-variant: '#c1c8c4'
  surface-tint: '#47645a'
  primary: '#001811'
  on-primary: '#ffffff'
  primary-container: '#102d25'
  on-primary-container: '#77968b'
  inverse-primary: '#aecdc1'
  secondary: '#526442'
  on-secondary: '#ffffff'
  secondary-container: '#d2e6bc'
  on-secondary-container: '#576846'
  tertiary: '#310100'
  on-tertiary: '#ffffff'
  tertiary-container: '#580200'
  on-tertiary-container: '#ff513a'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#c9eadd'
  primary-fixed-dim: '#aecdc1'
  on-primary-fixed: '#022019'
  on-primary-fixed-variant: '#304c43'
  secondary-fixed: '#d5e9bf'
  secondary-fixed-dim: '#b9cda4'
  on-secondary-fixed: '#111f05'
  on-secondary-fixed-variant: '#3b4c2c'
  tertiary-fixed: '#ffdad4'
  tertiary-fixed-dim: '#ffb4a7'
  on-tertiary-fixed: '#400100'
  on-tertiary-fixed-variant: '#920700'
  background: '#f2fcf6'
  on-background: '#141d1a'
  surface-variant: '#dbe5df'
typography:
  headline-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 32px
    fontWeight: '600'
    lineHeight: 40px
  body-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  telemetry-md:
    fontFamily: Space Mono
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 18px
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1.5rem
  gutter-sm: 1rem
  margin: 2rem
  margin-sm: 1rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2.5rem
---

# SWENA — Modern Calm Travel Intelligence Design System

## 1. Identity & System Foundation
- **Product:** SWENA (Sovereign Travel Intelligence)
- **Palette Anchors:**
  - **Light Canvas:** `#F6F9F6` (~60% dominant light ground)
  - **Light Surface:** `#F0F5F1` (Substantial framing areas, route ribbons, selected cards)
  - **Evergreen:** `#102D25` (Brand identity, headers, structure)
  - **Sage Feature Surfaces:** `#9CAF88` (Primary action mapping and accents)
  - **Tomato:** `#E8412C` (Action Accent for primary conversion CTAs: `"Start planning"`, `"Calculate route"`, `"Find a workable route"`)
  - **Neutral / Text:** `#111A17` / dark text on light backgrounds
  - **Semantic Status:** Success `#237644`, Warning `#765723`, Error `#B3261E`, Info/Focus `#235B76`

## 2. Typography Rules by Context
- **Headings & Body:** Plus Jakarta Sans is used universally for clean, modern legibility across marketing and app views.
- **Technical Telemetry Only:** Space Mono (13px, `tabular-nums` for coordinates, elevations, transit times, audit IDs)

## 3. Component Geometry
- **Buttons & Inputs:** 44px min touch height, 10px corner radius (`rounded-[10px]`)
- **Cards & Enclosures:** 16px corner radius (`rounded-[16px]`), 24px desktop padding
- **Glass:** Restrained translucent light surface (`rgba(240, 245, 241, 0.82)`), 16px blur, fine hairline edge, 100% solid fallback guaranteed.