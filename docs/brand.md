# Brand

Marscal is an [Infrar](https://infrar.io) product and uses its design language. This page is
the reference for colours, type and logo. The names and logos are not covered by the Apache
License, see [NOTICE](../NOTICE).

## Palette

Base tints are marked with ●. Pink, cyan and steel are secondary and serve gradients. Semantic
colours carry states such as errors and success.

| Family | 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| red | `#FFF4F4` | `#FFE6E7` | `#FECFD1` | `#FFACB1` | `#FD7988` | `#EE4764` | ● `#D42C50` | `#B8143F` | `#97002F` | `#750424` | `#4E0014` |
| azure | `#F2F7FF` | `#E1EEFF` | `#C6DFFE` | `#99C6FE` | `#5DA5FD` | ● `#1183F3` | `#0971D5` | `#0660B7` | `#044F97` | `#013C77` | `#01264E` |
| magenta | `#FFF3F7` | `#FFE5ED` | `#FECDDC` | `#FEA5C4` | `#F573A5` | ● `#DE4688` | `#C72F75` | `#AE1C63` | `#900E50` | `#71063D` | `#4B0126` |
| cyan | `#E9FBFF` | `#C1F2FE` | `#87E3F9` | ● `#0BCEEE` | `#10B3CF` | `#0B9AB2` | `#07879D` | `#0A7183` | `#015A69` | `#034551` | `#002C35` |

Steel (tertiary): 100 `#E3E8F4`, 300 ● `#BDC3CF`, 500 `#8998BA`, 700 ● `#626F8E`, 900 ● `#373D4A`.

Neutrals, slightly warm: 0 `#FFFFFF`, 50 `#FBFAF9`, 100 `#F3F2F1`,
200 `#EAE8E7`, 300 `#D7D6D4`, 400 `#C4C2C1`, 500 `#B2B0AE`, 600 `#918E8D`,
700 `#747170`, 800 `#5A5756`, 875 `#4D4B4A` (dark), 900 `#413F3E`,
925 `#363332` (dark), 950 `#2A2827`, 975 `#141313` (dark), 1000 `#0C0C0C`.

Semantic: success 100 `#D3F1D9`, 300 `#87D09A`, 500 ● `#259F56`, 700 `#016C34`, 900 `#023E1C`;
warning 100 `#FFE2CA`, 300 `#FEBB7F`, 500 ● `#EC8904`, 700 `#9C5905`, 900 `#5B3100`;
error 100 `#FEE0DC`, 300 `#FE9E94`, 500 ● `#EF3131`, 700 `#AA0211`, 900 `#640308`;
info 100 `#EBE3FE`, 300 `#C9ACFE`, 500 ● `#9D67E9`, 700 `#6C39AC`, 900 `#3F196B`.

## Gradients

| Name | Definition |
|---|---|
| `infrared` | red/600 `#D42C50` → magenta/500 `#DE4688` |
| `Infrablue` | azure/500 `#1183F3` → cyan/300 `#0BCEEE` |

## Logo colours: reserved

`Black/logo` `#1A1918`, `White/logo` `#FBFAF9`, and the `Red Gradient/logo`
(`#EE4764` → `#D42C50` → `#B8143F`). Never use them outside the Infrar logo.

## Typography

| Font | Role | Weights |
|---|---|---|
| **Space Grotesk** (Florian Karsten) | Titles, figures, codes | Light, Regular, Medium |
| **Host Grotesk** (Element Type) | Text and interface | Light, Regular, Medium |

Both are open source, under the SIL Open Font License. The files and their licences are in
`apps/web/src/fonts`, shared by the app and the website. Letters they do not have use the system
font. Never add a font whose licence does not allow redistribution.

The wordmarks are drawn artwork, not text: never retype them.

### How Marscal uses them

- CSS: `--font` is Host Grotesk, `--font-display` and `--data` are Space
  Grotesk, each followed by the system font stack. Titles (h1, h2)
  use Space Grotesk Medium, figures (times, counts, one-time codes) Regular; text
  and UI use Host Grotesk with weights 300, 400 and 500 only. Technical strings
  (URLs, keys, identifiers) use the system monospace.
- Emails load no fonts: they name these first and fall back to the system font.

## Marscal application

- The Marscal logo (2026-12-25) is the red Mars disk with a narrow, stepped fault
  and two craters, paired with the uppercase, widely spaced `MARSCAL` wordmark. The
  symbol is the one approved on 2026-10-23. Reuse this artwork without redrawing it
  or retyping it.
- The wordmark is original lettering, not a font. It is related to Space Grotesk in
  weight and curves, but it is not the same: the A has a flat top and straight feet,
  and the leg of the R ends in the same straight foot. Never set the name in Space
  Grotesk or Host Grotesk in place of the logo.
- The canonical assets live in `apps/web/public/brand/`: `symbol.svg`,
  `symbol-small.svg` for 32 px and less, monochrome `symbol-mono.svg` and
  `symbol-reverse.svg`, `wordmark.svg`, and horizontal `logo.svg` and
  `logo-reverse.svg`. The small symbol has a wider fault and larger, solid craters,
  so that they stay visible. Every size keeps the fault and both craters. Keep the
  symbol circular, preserve aspect ratios, and place it before or above the
  wordmark. Use a light wordmark on dark backgrounds. The minimum symbol diameter
  is 16 px.
- Artwork colours: Mars `#D04D36`, fault `#141313`, craters `#9A3427`, and `#8E2C20`
  for the craters of the small symbol. They do not replace the Infrar UI palette.
- App branding uses the shared `Wordmark` component, including sign in, the
  application shell and public booking footers. The landing build copies the
  same assets for the English site and privacy page. Both use the
  small symbol as their favicon. Notifications use
  `logo-email.png`, a PNG of the horizontal artwork for email client support; `apple-touch-icon.png`
  is the home screen icon. Regenerate PNGs from the SVGs when artwork changes.
- Light theme: neutral/50 canvas, white (neutral/0) sheet and surfaces,
  neutral/975 text, dark primary buttons, red/600 accent. Dark theme:
  neutral/1000 canvas, neutral/975 sheet and surfaces, neutral/50 text, light
  primary buttons, red/500 accent.

## Logos of others

`apps/web/src/components/apps` holds logos that belong to others, unchanged: the Claude spark from the
press kit of Anthropic, the Claude Code character from its product page, the logo that OpenAI names
for ChatGPT in the public description of the app (`logo_uri`), and the Codex icon from its product
page, in a smaller size. They only say which app is meant, always next to its name.
Do not recolour or redraw them, do not use them on the website or in marketing, and never suggest a
partnership. The app is recognised by its verified address, because any app can choose its own name.

## Interface decisions

Tokens and components are in the [design system](design-system.md).

- **Paper, ink and one ember.** Warm canvas, work on a white raised sheet,
  primary actions in solid ink (the logo body).
- **Red budget.** Red/600 (red/500 in dark) appears only for the focus ring,
  the current or selected marker (current nav icon, tab underline, selected
  row tick or soft fill, selected day and slot), the live "now" marker, and
  three brand moments (sign in, setup complete, booking confirmed), which may
  use the infrared gradient. Never for errors, links, counts, progress,
  warnings or decoration. No button is filled with red/600.
- **Focus** is a 2px ring with a 2px offset: red/600 in light, red/500 in dark.
- **Links use azure**: azure/700 in light, azure/300 in dark. Azure also
  carries informational notices.
- **Errors and destructive actions use the error family.** Quiet destructive
  actions use the error/100 tint with error/700 text; final destructive
  confirms use the solid destructive button (error/700 fill, white text, in
  both themes: white on error/500 is under AA). Warnings use the warning
  family. Cancellation is a neutral status, not an error.
- **AA text.** Muted and faint text are never lighter than neutral/700 in
  light (neutral/500 on the dark surfaces). Neutral/500 and 600 are not used
  for readable text in light mode; disabled controls carry a reason.
- **Status** is a dot and a word in dense rows; tinted pills only for states
  that need action (Pending, Needs attention, Failed).
- **Figures** (times, durations, counts, codes) use Space Grotesk with
  tabular numbers; titles Space Grotesk; text and UI Host Grotesk.
- **Avatars and categories** use quiet tints from the secondary families
  (azure, magenta, cyan, steel), picked from a hash of the name.
- **Charts** use azure for the main series and steel for the secondary one
  (`--chart-1`, `--chart-2`); red is never a series, only the hovered or
  selected bar and the period marker (`--chart-highlight`).
- Shape: controls radius 8, cards 12, overlays 16, pills full. App controls
  36px (28 in dense rows), guest pages 44px. Hairline borders; shadows only
  for raised layers.
