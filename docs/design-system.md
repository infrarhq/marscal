# Marscal design system

The working reference for building Marscal screens. It implements the
approved interface on top of the [brand](brand.md) and is the contract for
code: tokens live in `apps/web/src/styles.css`, components in
`apps/web/src/components/ui`, the app chrome in `components/Shell.tsx`,
`components/chrome.tsx` and `components/CommandMenu.tsx`.

Rules that apply everywhere:

- Colours only through the CSS custom properties below. No hex values in
  components or page CSS.
- Use the components in `components/ui`. Do not re-implement buttons, fields, tabs,
  badges, dialogs, sheets, menus or toasts in an area.
- Every visible string goes through i18n with `en` and `it` entries. Sentence
  case, plain, no dashes as punctuation.
- Page CSS lives next to the page (`pages/app/overview.css`,
  `components/bookings/bookings.css`, ...) and uses tokens only.

## 1. Principles

1. **Paper, ink and one ember.** Warm canvas, white sheet, solid ink actions.
   Red is spent only where the red budget allows (section 3).
2. **Figures are the voice.** Space Grotesk for titles, times, durations,
   counts and codes, with tabular numbers. Host Grotesk for text and UI. Every
   layout must hold up on the system font, shown while the fonts load.
3. **One grammar per job.** One row anatomy, one save capsule for settings
   forms, one command bar for document editors, a docked inspector for triage
   lists, an overlay sheet for composing, underline tabs for views, a
   segmented control for modes and filters.
4. **Show the consequence.** Pair settings with a live preview. Destructive
   dialogs name the object and everyone who is notified.
5. **Calm by default, loud on failure.** Status is a dot and a word. Tinted
   pills only for states that need action. Refreshes never blank or dim
   content. Errors stay with Try again. Nothing that emails a guest offers Undo.
6. **Guests first.** Public pages use 44px controls, are mobile first, and
   have full dark parity.
7. **Honest states.** Never show 0 when the value is unknown. Every disabled
   control says why. First run, empty search, loading and failed are four
   different designs.
8. **Accessible by construction.** AA text tokens only, visible focus on
   everything, reduced motion variants, room for long texts and 12 hour clocks.

## 2. Tokens

All tokens are CSS custom properties on `:root`, redefined for dark mode in two
identical blocks (`@media (prefers-color-scheme: dark)` for System, and
`:root[data-theme="dark"]` for an explicit choice). Keep the two dark blocks in
sync when you add a role.

### Palette (primitives)

`--red-50 … --red-950`, `--azure-50 … --azure-900`, `--magenta-100/300/400/500/700`,
`--cyan-100/200/300/800`, `--steel-100/300/500/700/900`, `--neutral-0 … --neutral-1000`
(including 875, 925, 975), `--success-*`, `--warning-*`, `--error-*`, `--info-*`
(100, 300, 500, 700, 900). Primitives are for defining roles. Components use
roles, never primitives, except the two documented brand cases (logo artwork,
brand moment gradients).

### Colour roles

| Role | Light | Dark | Use |
|---|---|---|---|
| `--bg` | neutral/50 | neutral/1000 | Canvas behind the sidebar and sheet |
| `--surface` | neutral/0 | neutral/975 | The sheet, cards, inputs |
| `--surface-2` | neutral/100 | 975 + 950 mix | Hover fills, sunken areas, segmented track |
| `--surface-3` | neutral/200 | neutral/950 | Skeleton shimmer, stronger fills |
| `--surface-raised` | neutral/0 | 975 + 950 mix | Current nav pill and other raised items |
| `--inverse`, `--on-inverse`, `--on-inverse-muted` | neutral/975, 50, 400 | neutral/50, 975, 700 | Toasts, save capsule, tooltips |
| `--overlay` | neutral/975 at 42% | black at 60% | Scrims behind dialogs, sheets, the drawer |
| `--border` | neutral/200 | neutral/925 | Hairlines, card edges, dividers |
| `--border-strong` | neutral/300 | neutral/875 | Inputs, secondary buttons |
| `--border-hover` | neutral/400 | neutral/800 | Input hover |
| `--text` | neutral/975 | neutral/50 | Primary text |
| `--text-2` | neutral/800 | neutral/300 | Secondary text |
| `--muted` | neutral/700 | neutral/500 | Helper text, meta, captions (AA) |
| `--faint` | neutral/700 | neutral/500 | Placeholders, overlines (AA; never lighter) |
| `--disabled-text` | neutral/600 | neutral/700 | Disabled labels only, always with a reason |
| `--link`, `--link-hover` | azure/700, 800 | azure/300, 200 | Links. Never red |
| `--icon`, `--icon-strong` | neutral/700, 800 | neutral/500, 300 | Icons |
| `--primary`, `--primary-hover`, `--on-primary` | neutral/975, 900, 50 | neutral/50, 200, 975 | Primary (ink) actions |
| `--accent` | red/600 | red/500 | The red budget only |
| `--accent-strong` | red/700 | red/400 | Accent text on light fills |
| `--accent-soft`, `--accent-soft-2`, `--on-accent-soft` | red/50, 100, 700 | red/500 at 13%, 22%, red/300 | Selected row fill, selection badge |
| `--on-accent` | white | white | Text on a red fill (selected day) |
| `--focus`, `--focus-soft` | red/600, red/100 | red/500, red/500 at 30% | Focus ring and input focus halo |
| `--success`, `--success-soft`, `--success-solid` | success/700, 100, 500 | success/300, 500 at 16%, 500 | Status |
| `--warning`, `--warning-soft`, `--warning-solid` | warning/700 mixed 20% with 900 (AA on its tint), 100, 500 | warning/300, 500 at 16%, 500 | Status |
| `--danger`, `--danger-soft`, `--danger-solid` | error/700, 100, 500 | error/300, 500 at 16%, 500 | Errors |
| `--danger-strong`, `--on-danger` | error/700, white | error/700, white | Destructive solid button (white on error/500 fails AA) |
| `--on-inverse-success`, `--on-inverse-danger` | success/300, error/300 | success/700, error/700 | Status icons on the inverse toast |
| `--info`, `--info-soft`, `--info-solid` | info/700, 100, 500 | info/300, 500 at 18%, 500 | Info status (violet) |
| `--neutral-solid` | steel/500 | steel/500 | Neutral status dot (Cancelled) |
| `--chart-ink` | neutral/800 | neutral/300 | First chart series |
| `--chart-1 … --chart-4` | azure/500, steel/500, magenta/500, cyan/300 | azure/400, steel/500, magenta/400, cyan/200 | Chart series: main series azure, secondary steel (Insights frame) |
| `--chart-highlight` | red/600 | red/500 | Hovered or selected bar and the period marker only, never a series |
| `--chart-grid` | neutral/200 | neutral/925 | Chart grid lines |
| `--tint-azure` / `--on-tint-azure` | azure/100 / 700 | azure/500 18% / azure/300 | Avatars, categories, info notice |
| `--tint-magenta` / `--on-tint-magenta` | magenta/100 / 700 | magenta/500 18% / magenta/300 | Avatars, categories |
| `--tint-cyan` / `--on-tint-cyan` | cyan/100 / 800 | cyan/300 16% / cyan/200 | Avatars, categories |
| `--tint-steel` / `--on-tint-steel` | steel/100 / 900 | steel/500 20% / steel/300 | Avatars, categories |

Gradients (brand moments only): `--gradient-infrared` (red/600 to
magenta/500, vertical), `--gradient-infrared-x` (horizontal),
`--gradient-infrablue`, `--glow-infrared` (radial glow for sign in, setup
complete and booking confirmed).

### Type

| Token | Value | Use |
|---|---|---|
| `--font` | Host Grotesk, then system | Text and UI (300 at 16px and above, 400, 500) |
| `--font-display` | Space Grotesk, then system | Titles |
| `--data` | Space Grotesk | Figures |
| `--mono` | system monospace | URLs, keys, identifiers |
| `--type-display-hero` | 48/52 display | Greeting, brand moments |
| `--type-display-xl` | 32/38 display | Page title (`h1`) |
| `--type-display-l` | 24/30 display | Sheet title, inspector title |
| `--type-display-m` | 18/24 display | Card and section titles (`h2`, `.card-head h3`) |
| `--type-figure-xl` | 56/60 Space Grotesk Light | Hero time |
| `--type-figure-l` | 32/36 | Stat values, inspector time |
| `--type-figure-m` | 18/24 | Agenda times |
| `--type-figure-s` | 13/18 | Durations, codes in rows |
| `--type-lead` | 17/26 Host Grotesk Light | Page lead under the title |
| `--type-body`, `--type-body-strong` | 14/20 | Body, labels of buttons |
| `--type-small`, `--type-small-strong` | 13/18 | Meta lines, field labels |
| `--type-caption`, `--type-caption-strong` | 12/16 | Helper text, badges |
| `--type-overline` | 11/16 Medium, uppercase, 0.055em | Overlines (`.overline`) |
| `--type-mono` | 12/16 mono | URLs and keys |

Use them as `font: var(--type-small);`. The `font` shorthand resets
`font-variant-numeric`, so add `font-variant-numeric: tabular-nums` after it
for figures (the `.figure-*` classes do this).

Utility classes: `.t-display-hero`, `.t-display-xl`, `.t-display-l`,
`.t-display-m`, `.t-lead`, `.t-body`, `.t-small`, `.t-caption`, `.overline`,
`.figure`, `.figure-xl`, `.figure-l`, `.figure-m`, `.figure-s`, `.muted`,
`.text-2`, `.small`, `.xsmall`, `.strong`, `.truncate`, `.nowrap`, `.sr-only`,
`.mono`, `.link-btn`.

### Space, radius, size, elevation, motion

- Spacing: `--space-4`, `-8`, `-12`, `-16`, `-20`, `-24`, `-32`, `-40`, `-48`.
  Icon to label 4 to 8, inside controls 8, between rows 12, card content 16,
  card padding 20, between cards 24, page top 32, public sections 40, page
  sides 48.
- Radius: `--radius-sm` 8 (controls, `--radius-control`), `--radius` 12
  (cards, popovers, `--radius-card`), `--radius-lg` 16 (dialogs, sheets,
  `--radius-overlay`), `--radius-full` (pills, avatars, the capsule).
  `--radius-xs` 6 for small inner items.
- Control heights: `--control-sm` 28 (dense rows), `--control-md` 36 (app
  default), `--control-lg` 44 (guest pages). Fields use `--control-field`,
  buttons `--control-button`; a page can set both on its root (public pages:
  `--control-field: 44px; --control-button: 44px`).
- Elevation: cards and the sheet sit flat on a hairline. `--shadow-sm` for the
  selected nav pill and secondary buttons, `--shadow-md` for menus and
  popovers, `--shadow-lg` for dialogs, sheets, toasts and the capsule. In dark
  mode raised layers also step up one surface.
- Motion: `--dur-fast` 120ms (hover, press), `--dur-base` 180ms (popovers,
  toasts), `--dur-slow` 240ms (sheets, drawer), easing `--ease`. A global
  `prefers-reduced-motion` rule shortens every animation and transition; do
  not rely on motion to convey state.
- Layers: `--z-sticky` 20, `--z-drawer` 40, `--z-overlay` 50, `--z-popover`
  55, `--z-toast` 70.
- Chrome: `--sidebar-w` 240, `--topbar-h` 56, `--sheet-inset` 8,
  `--inspector-w` 400.

## 3. Red budget

Red/600 (red/500 in dark) is `--accent`. It appears only for:

1. The focus ring (`--focus`, 2px, 2px offset).
2. The current or selected marker: the icon of the current nav item, the tab
   underline, a selected row tick and soft fill (`.list-row.selected`), the
   selected day and slot on the booker.
3. The live "now" marker in agendas.
4. Three brand moments: sign in, setup complete, booking confirmed (may use the
   infrared gradient or `--glow-infrared`).

Never red for errors (use `--danger*`), links (`--link`), counts, progress,
warnings or decoration. `.btn.accent` is retired and now renders as primary
ink.

## 4. App chrome

```
┌──────────┬─────────────────────────────────────────────┐
│ sidebar  │ sheet (inset 8, radius 12, hairline)         │
│ 240      │ ┌ top bar 56: breadcrumbs ……… page actions ┐ │
│          │ │                                          │ │
│          │ │ page (scrolls inside the sheet)          │ │
└──────────┴─────────────────────────────────────────────┘
```

- Sidebar (top to bottom): lockup (`Wordmark` 24), search trigger with ⌘K /
  Ctrl K, Home, Bookings (pending request count), Event types, Availability
  (also current on `/app/calendars`), Teams, the "Tools" group (Routing forms,
  Workflows, Insights), spacer, "Your booking page" card (copy, open),
  Settings (also current on Security, Connected apps, Embed, Webhooks, API keys),
  Organisation (instance admins; also current on Members, Billing,
  Authentication, Advanced), account row. The current item is a raised pill with a red
  icon.
- Account menu (the account row): name, email, theme control System, Light,
  Dark, Security (email sign in accounts), Sign out.
- Two factor gate: when `me.security.enrollmentRequired`, every route other
  than `/app/security` redirects there; the nav shows Security first, a note
  explaining the requirement, and every other item locked with a lock icon and
  the tooltip "Add a second factor to unlock". Search and the command menu
  are disabled.
- Below 900px: a 56px top bar (lockup, copy booking link, menu), the sidebar
  becomes a drawer from the left with a scrim and a close button, the sheet
  becomes full width on the canvas, the page top bar keeps only the actions
  (sticky under the app bar), the page scrolls the window.
- "Your booking page" (sidebar card, the phone app bar copy icon and the
  command menu's copy and open actions) is disabled with its reason when the
  public profile would be empty: no event types yet ("Create an event type
  first, then share your link") or none that is visible and personal ("Your
  booking page has no visible event types yet"). The profile lists only
  visible personal event types. The Shell rechecks on navigation until the
  page has something to show; while the check is loading or failed, the
  actions stay enabled. The card does not print the address, which rarely fits:
  the tooltip of "Copy link" has it whole.
- The pending count calls `api.bookings("pending")` on load, on navigation
  (at most every 30 s) and on window focus. After accepting or rejecting a
  request, call `useChrome()?.refreshCounts()`.

### Page chrome API

Every page inside the shell declares its breadcrumbs, top bar actions and width
with `<PageChrome>` (exported from `components/ui`):

```tsx
import { Button, PageChrome, PageHead } from "../../components/ui";

export function EventTypesPage() {
  const t = useT();
  return (
    <>
      <PageChrome
        actions={
          <Link className={buttonClass({ variant: "primary" })} to="/app/event-types/new">
            <Icon name="plus" />
            {t("events.new")}
          </Link>
        }
      />
      <PageHead title={t("nav.eventTypes")} lead={t("events.subtitle")} />
      …
    </>
  );
}
```

| Prop | Type | Notes |
|---|---|---|
| `crumbs` | `{ label: ReactNode; to?: string }[]` | Optional. Without it the Shell shows the section default (`Bookings`, `Settings › Webhooks`, `Availability › Calendars`). The last crumb is the current page. Detail pages pass their own: `[{ label: t("nav.eventTypes"), to: "/app/event-types" }, { label: form.title }]`. |
| `actions` | `ReactNode` | Rendered in the top bar, right aligned, through a portal (page state and handlers work as usual). On phones they stay visible under the app bar. |
| `width` | `"default" \| "narrow" \| "wide" \| "full"` | default caps the page at 1280 and pads 32/48; narrow 880; wide removes the cap; full removes cap and padding (use with `InspectorLayout`, then add `className="page"` to your own inner wrapper). |
| `title` | `string` | Browser tab title. Defaults to a string last crumb, else the section name. |

`useChrome()` returns `{ refreshCounts, openCommandMenu(query?) }` (plus the
slots) or `null` outside the shell (public pages).

Top bar actions should be few: one primary at most, secondary buttons or icon
buttons, or a `CommandBar` for document editors. Do not repeat the page title
in the top bar; the page head carries it.

### Command menu

⌘K / Ctrl K or the sidebar search opens it. It lists every page (including
settings sub pages and Calendars), upcoming and pending bookings (and past
bookings found by the server search once the query has two characters), event
types, and actions: copy booking link, new event type, open booking page,
theme (light, dark, system), sign out. Arrow keys move, Enter opens, Escape
closes; matches are highlighted. Bookings open at
`/app/bookings?open=<uid>` (with `tab=pending` or `tab=past` when needed); the
bookings page must honour `open` for every tab. Pages can open the menu with
`useChrome()?.openCommandMenu("query")`.

### Settings sub navigation

`SettingsLayout` renders `PageHead` "Settings" and underline `RouteTabs`:
Profile, Security (email sign in accounts; a green dot when two factor is on),
a divider, Connected apps, Embed, Webhooks, API keys. Breadcrumbs come from the Shell
(`Settings › Profile`). Settings pages render only their content under the
tabs. On phones the tabs scroll sideways with an edge fade and the current
tab is kept in view.

A settings tab with a triage inspector (webhook deliveries) keeps the default
page width and uses `<InspectorLayout dock="sheet">`: above 1100px the
inspector is pinned to the right edge of the sheet, under the top bar, beside
the Settings head and tabs, and the page makes room for it. Below 1100px it
floats and becomes a bottom sheet as usual. To change its width, set
`--inspector-w` on the page: `.page:has(.wh-page) { --inspector-w: 460px; }`.

### Organisation sub navigation

`OrganisationLayout` (instance admins only; others go to `/app`) renders
`PageHead` "Organisation" and underline `RouteTabs` from `organisationTabs()`
in `chrome.tsx`: Company profile, Members, Billing (cloud only), a divider,
Authentication, Advanced. Breadcrumbs come from the Shell
(`Organisation › Members`); Advanced sets its own
(`Organisation › Advanced › <view>`). Pages under it render only their content,
switch sub views with `Segmented` (Members: People, Invitations; Advanced: Settings, Group mappings, Audit log), and dock triage
inspectors with `<InspectorLayout dock="sheet">` as Settings does.

Booking links always go through `publicPath(me.organisationSlug, ...)` from
`@marscal/contracts`, so an instance with a booking namespace gets
`/<namespace>/giulia/intro-call` everywhere a link is shown or copied.

## 5. Components

Import from `apps/web/src/components/ui`. `components/availability/kit.tsx`
re-exports `Popover`, `OverflowMenu`, `MenuItem`, `MoreIcon`, `SaveBar`,
`TimeZoneSelect` and `useUnsavedWarning` for older imports; new code imports
from `components/ui`.

### Buttons

```tsx
<Button variant="primary" icon="plus">New event type</Button>
<Button>Cancel</Button>                                   // secondary (paper)
<Button variant="ghost" size="sm" iconEnd="chevronRight">All bookings</Button>
<Button variant="danger" icon="trash">Delete</Button>     // quiet error tint
<Button variant="destructive">Cancel booking</Button>     // final confirm, solid error/700
<Button variant="primary" loading={busy}>{busy ? t("action.saving") : t("action.save")}</Button>
<IconButton icon="more" label={t("action.more")} />       // label is required (name + tooltip)
<Link className={buttonClass({ variant: "primary", size: "sm" })} to="…">…</Link>
```

| Prop | Values |
|---|---|
| `variant` | `primary` (ink), `secondary` (default), `ghost`, `danger`, `destructive` |
| `size` | `sm` 28, `md` 36 (default), `lg` 44 |
| `icon`, `iconEnd` | Icon names |
| `loading` | Spinner instead of the icon, `aria-busy`, disabled |
| `block` | Full width |

Plain class names still work: `.btn`, `.btn.primary`, `.btn.ghost`,
`.btn.danger`, `.btn.destructive`, `.btn.sm`, `.btn.lg`, `.btn.icon`,
`.btn.block`. Disabled buttons use a neutral fill, not opacity; when the
reason is not obvious, set `title` with the reason or show it next to the
button. One primary per view.

Hover fills of buttons and other controls (menu items, rows, tabs, nav items,
inputs) sit inside `@media (hover: hover)`, so on touch screens a tapped
button keeps its own colour. Write new hover rules the same way; do not add
`(hover: none)` overrides to undo a hover fill.

`CopyButton` copies and shows an inline check with "Copied" for 1.5 s, and a
toast only on failure: `<CopyButton text={url} label={t("action.copyLink")} />`,
`<CopyButton text={url} iconOnly label={t("nav.copyBookingLink")} />`.
`useCopy()` returns `[copied, copy(text)]` for custom triggers.

### Status

```tsx
<StatusDot tone="success">{t("bookings.status.accepted")}</StatusDot>   // dense rows
<Badge tone="warning" dot>{t("bookings.status.pending")}</Badge>        // needs action
<Badge>{t("role.admin")}</Badge>                                        // meta label
<Badge outline>{t("events.hosts.host")}</Badge>
<Badge tone="accent" dot>{t("availability.thisOne")}</Badge>            // selection only
```

Tones: `neutral` (default), `accent` (selection only), `success`, `warning`,
`danger`, `info`. Mapping for bookings: Confirmed success, Needs confirmation
warning (pill), Rejected danger, Cancelled (any) neutral, Rescheduled info.
Failed deliveries danger (pill). Cancellation is not an error.

### Avatar

`<Avatar name="Giulia Rossi" image={user.image} size="sm" />`, sizes `xs` 20, `sm` 24, `md` 32
(default), `lg` 40, `xl` 64. The tint (azure, magenta, cyan, steel) comes from
a hash of the name (`avatarTint(name)`), so a person keeps the same colour
everywhere; pass `tint` to force one. Missing names show a user icon.
`image` is the person's photo. Without one, or when it does not load, the
initials stay. Pass it wherever the API returns it.
`<AvatarGroup people={[{ name, image }]} max={3} />` overlaps and adds +N. Earlier avatars
sit on top (the `stack` prop of `Avatar`, set by the group), and `xs` and `sm`
overlap only 4px, so the first person's initials stay readable.

### Photo and logo

`PictureControl` shows a picture with its upload, change and remove actions and
the reason when a file is refused. A picture saves at once and does not wait
for the save capsule. `ProfilePhoto` adds the crop dialog: drag or arrow keys
to move, a slider to zoom. Guests see the company logo above public pages at
40px high and up to 200px wide, on `--logo-ground` with `--logo-inset` around
it. That ground is light in the dark theme too, because most logos are drawn
for a light page.

### Tabs and segmented control

```tsx
<Tabs value={tab} onChange={setTab} label={t("bookings.title")}
  tabs={[{ value: "upcoming", label: t("…"), count: 12 }, { value: "pending", label: t("…"), count: 2 }]} />
<RouteTabs label={t("nav.settingsTabs")}
  tabs={[{ to: "/app/settings", label: t("nav.profile"), end: true },
         { to: "/app/embed", label: t("nav.embed"), separatorBefore: true }]} />
<Segmented value={view} onChange={setView} label={t("…")} size="sm"
  options={[{ value: "day", label: t("…") }, { value: "week", label: t("…"), count: 4 }]} />
```

Tabs are underline tabs for page views (red underline on the current tab,
muted counts, arrow keys move). `dot` adds a small status dot with a screen
reader label. When a tab bar is wider than its space (phones, long labels)
it scrolls sideways: `Tabs` and `RouteTabs` fade the edge that has more tabs
behind it (`.tabs.fade-start`, `.tabs.fade-end`) and keep the current tab in
view, so areas need no local fade. Segmented is a radio group for modes and
filters (ink on paper, never red). A segment that opens a popover (a "Custom"
range) stays a radio: ARIA does not allow `aria-haspopup` or `aria-expanded`
on a radio, so let the popover take focus when it opens (a field with
`data-autofocus`), which announces it.

### Fields and inputs

```tsx
<Field label={t("settings.name")} hint={t("…")} error={nameError}>
  <Input value={name} onChange={(e) => setName(e.target.value)} />
</Field>
<Field label={t("settings.bio")} optional labelEnd={`${bio.length} / 1000`}>
  <textarea value={bio} onChange={…} />
</Field>
<Input icon="search" placeholder={t("…")} />                       // leading icon
<SearchInput value={q} onChange={…} placeholder={t("…")} />
<Input prefix="marscal.io/" value={username} suffix={<Icon name="check" />} />
<select>…</select>                                                  // styled natively
<TimeZoneSelect value={zone} onChange={setZone} />                // "Europe/Rome (GMT+02:00)"
<TimeZoneSelect value={zone} onChange={setZone} showNow />        // "Europe/Rome · 09:05 now"
<TimeZoneSelect value={zone} onChange={setZone} placement="up"
  formatValue={(z) => z.replaceAll("_", " ")} />                  // custom trigger label
<Switch checked={on} onChange={setOn} label={t("…")} />             // ink when on
<ToggleRow title={t("…")} description={t("…")} checked={on} onChange={setOn} />
<Checkbox checked={v} onChange={setV} label={t("…")} description={t("…")} />
<Radio name="kind" checked={kind === "a"} onChange={() => setKind("a")} label={t("…")} />
<CodeInput value={code} onChange={setCode} onComplete={submit} label={t("login.code.label")} />
```

`Field` shows the label (13 medium), an "Optional" tag when `optional`, the
control, then the helper or the error. A single child control is named by the
label text only (`aria-labelledby`, unless it has its own `aria-label`; a
plain wrapper such as a `div` around a textarea is left alone and its control
keeps the enclosing label), so the
hint, the error and a `labelEnd` counter are not read as part of its name; the
hint or the error is its `aria-describedby`, and with `error` it also gets
`aria-invalid`. Required is the default and has no
marker (`required` still prints a quiet asterisk for older call sites). Inputs
are 36px (`--control-field`), radius 8, focus border red with a soft halo. The
old `.input-group` with `.addon` still works. Search fields (`SearchInput`, any
`type="search"`) draw the browser's clear button as an `x` in `--icon`.

`TimeZoneSelect` options: `showNow` appends the current time in the selected
zone (refreshed every minute; 12 or 24 hour clock from the signed in user, or
pass `hour12`), `formatValue(zone)` replaces the trigger label (the booker
uses it for a short label), `placement="up"` opens the list above the trigger
(for pickers at the bottom of a panel).

### Menus and popovers

```tsx
<OverflowMenu label={t("action.more")} items={[
  { label: t("action.duplicate"), icon: "copy", onSelect: duplicate },
  { label: t("action.delete"), icon: "trash", danger: true, divider: true, onSelect: remove },
]} />
<div className="mc-pop-wrap">
  <Button onClick={() => setOpen(true)}>…</Button>
  <Popover open={open} onClose={() => setOpen(false)} align="end" placement="up">…</Popover>
</div>
```

`MenuItem`: `label`, `icon?`, `onSelect`, `danger?`, `divider?`,
`shortcut?`, `disabled?`, `title?` (tooltip), `description?` (a muted second
line, e.g. what a role means), `reason?` (why it is disabled, shown as the
second line while `disabled`, and as the tooltip). Disabled items, danger
ones included, use `--disabled-text` for the label and the icon. They are
`aria-disabled`, not `disabled`: they stay focusable and in the arrow key
loop but do nothing when picked, and the reason (or the `title` in a hidden
span) is their `aria-describedby`, so keyboard and screen reader users hear
why.

A popover sizes to its content (`width: max-content`, at least 220px, at most
360px or the screen less 32px); `full` matches the trigger's width. One that
would reach past the window (an end aligned menu near the left edge of a
phone) is moved back inside a 16px gutter. Menu items
are at least 32px tall and grow when a long label wraps.

```tsx
<OverflowMenu label={t("action.more")}
  note={t("teams.syncedNote")}                       // caption under the items
  items={[
    { label: t("teams.role.owner"), description: t("teams.role.ownerHint"), onSelect: … },
    { label: t("teams.leave"), icon: "logout", disabled: true,
      reason: t("teams.leave.askOwner"), onSelect: () => {} },
  ]} />
```

`Menu` renders a list for custom popovers (`items`, `onDone`, `note`). Arrow
keys move between items; Escape closes the top-most layer only.
`OverflowMenu` returns focus to its button after Escape or a pick, so a dialog
opened from the menu hands focus back to the button when it closes.
`Popover`'s `onClose` receives the reason, `"escape"` or `"outside"`, for
custom triggers that want the same behaviour.

### Toasts

```tsx
const toast = useToast();
toast(t("settings.saved"), "success");
toast(errorMessage(err), "danger");                     // stays until dismissed
toast(t("…"), "success", { action: { label: t("action.view"), onClick: … } });
```

Inverse pill at the bottom centre of the sheet (above a save capsule), at most
three. Toasts confirm local actions. **Never offer Undo for anything that
notifies a guest** (cancel, reschedule, reject); those go through the job
outbox and cannot be undone.

### Dialog

```tsx
<Dialog size="sm" tone="danger"
  title={t("bookings.cancel.title", { title })}
  description={t("bookings.cancel.lead", { names })}
  onClose={close} busy={busy}
  footer={<>
    <Button onClick={close}>{t("bookings.cancel.keep")}</Button>
    <Button variant="destructive" loading={busy} onClick={confirm}>{t("bookings.cancel.confirm")}</Button>
  </>}>
  <ConsequenceList items={[
    { icon: "mail", text: t("…", { names }) },
    { icon: "calendar", text: t("…") },
    { icon: "info", text: t("…") },
  ]} />
</Dialog>
```

Sizes `sm` 440, `md` 520 (default), `lg` 720 (`wide` still works). Radius 16,
scrim, focus is trapped and returns to the trigger, Escape and the scrim close
it unless `busy`. `footer` is wrapped in one `.foot-end` group (as in
`Sheet`), so the buttons never wrap one by one: pass them as a fragment, no
local wrapper. `footerStart` holds a left aligned action, note or checkbox;
a long one wraps and moves the button group to its own line, and on phones
(where the footer and the group stack) it comes first, right above the
primary action. Spacing follows the Bookings cancel frame: 20px between the
head and the body, 24px from the last field's helper line to the buttons,
24px under them. `icon`
adds a 40px tile above the title; `tone="danger"` tints it with the error
family, `tone="success"` with the success family (secret revealed, created).
`className` goes on the dialog box, e.g. guest pages set 44px controls:
`<Dialog className="pub-dialog" …>` with
`.pub-dialog { --control-field: var(--control-lg); --control-button: var(--control-lg); }`. Destructive dialogs name the object in the
title, list the consequences and who is notified, and end with a `destructive`
button labelled with the action ("Cancel booking", not "Confirm").

`useConfirm()` builds the same dialog:

```tsx
const confirm = useConfirm();
if (await confirm({
  title: t("events.delete.title", { title }),
  message: t("events.delete.body"),
  consequences: [{ icon: "link", text: t("…") }],
  confirmLabel: t("events.delete.confirm"),
})) remove();
```

`danger` defaults to true (destructive button); pass `danger: false` for a
neutral confirm.

### Sheet (compose)

```tsx
<Sheet title={name} meta={t("…")} headerActions={<Switch … />} wide
  onClose={close} busy={saving}
  footerStart={t("workflows.reach", { count })}
  footer={<><Button onClick={close}>{t("action.cancel")}</Button>
          <Button variant="primary" loading={saving} onClick={save}>{t("action.save")}</Button></>}>
  …
</Sheet>
```

An overlay from the right, inset 8px, radius 16, 560 wide (720 with `wide`),
full screen on phones. Use it to compose or edit one thing (workflow, webhook,
time away, team member). `Drawer` is the same component under its old name.

### Inspector (triage)

```tsx
<PageChrome width="full" />
<InspectorLayout inspector={selected && (
  <Inspector label={selected.title} onClose={() => setSelected(null)}
    position={{ index: i + 1, total: rows.length }}
    onPrevious={i > 0 ? prev : undefined} onNext={i < rows.length - 1 ? next : undefined}
    headerActions={<OverflowMenu … />}
    footer={<><Button size="sm">{t("…")}</Button>
            <span className="foot-end"><Button size="sm" variant="danger">{t("…")}</Button></span></>}>
    …
  </Inspector>
)} onDismiss={() => setSelected(null)}>
  <div className="page">…list…</div>
</InspectorLayout>
```

A docked 400px right column with a sticky header (previous, next, "2 of 12",
actions, close), a scrolling body and a sticky footer. `title` (and an
optional `subtitle`) puts the title on the header row, before the controls,
as in the Bookings and Webhooks frames:
`<Inspector label={d.url} title={t("webhooks.deliveries")} subtitle={d.url} …>`.
Keep a header title short when the header also carries navigation and
actions: the title shares the row with them. On the bottom sheet the title
moves to its own line under the controls.
`InspectorLayout dock="sheet"` pins it to the sheet edge on pages that keep
the normal padding (see Settings sub navigation). Below 1100px it floats
over the page with a scrim; below 900px it becomes a bottom sheet. Use it for
bookings, admin users, routing responses and webhook deliveries. Inside, use
`KeyValue` for label and value pairs. Keep the list readable while it is open
and mark the open row `selected`.

### Saving

- **SaveCapsule** for settings forms and the schedule editor: a floating
  inverse pill that appears only with unsaved changes. Saves with ⌘S / Ctrl S
  and warns before leaving the tab.

  ```tsx
  <SaveCapsule dirty={dirty} saving={save.busy} onSave={onSave} onDiscard={() => setForm(baseline)} />
  // or with a form: <form id="profile" onSubmit={…}> … <SaveCapsule dirty={dirty} formId="profile" />
  ```

  `message` replaces "Unsaved changes" (for example a validation hint),
  `error` colours it, `saveLabel` renames Save. The capsule sizes to its
  content; when that is too wide, the state words wrap, never the buttons.
  Under 560px it spans the screen (16px gutters), the state uses the caption
  size and wraps to two lines, and Discard becomes an undo icon button with
  the same label, so Save stays in view.

- **CommandBar** for document editors (event type, routing form), in the top
  bar:

  ```tsx
  <PageChrome
    crumbs={[{ label: t("nav.eventTypes"), to: "/app/event-types" }, { label: title }]}
    actions={<CommandBar state={isNew ? "new" : save.busy ? "saving" : dirty ? "dirty" : "saved"}
      onSave={onSave} onDiscard={() => setForm(baseline)}
      saveLabel={isNew ? t("action.create") : undefined}
      menu={[{ label: t("action.duplicate"), icon: "copy", onSelect: onDuplicate },
             { label: t("action.delete"), icon: "trash", danger: true, divider: true, onSelect: onDelete }]}>
      <Button icon="eye" onClick={preview}>{t("action.preview")}</Button>
    </CommandBar>}
  />
  ```

  States: `new` (Not created yet), `dirty` (Unsaved changes, with Discard),
  `saving`, `saved` (All changes saved, Save disabled), `error` (Not saved,
  with Discard). Unsaved is a neutral dot, not a warning. On phones the state
  words keep their own line above the actions (never a lone dot or check) and
  Discard becomes an icon button, so the actions fit one row.

- `SaveBar` (old sticky bar) still renders for editors not yet migrated.
- `useUnsavedWarning(dirty)` warns before closing the tab.

### Page structure

```tsx
<PageHead overline={today} title={t("…")} lead={t("…")} actions={…} back={<BackLink to="/app/teams" label={t("nav.teams")} />} />
<SubHead subtitle={t("…")} actions={…} />
<Section title={t("…")} description={t("…")} actions={…}>…</Section>
<Card title={t("…")} description={t("…")} actions={…} footer={…} pad={false}>…</Card>
```

`PageHead` takes `title`, `lead` (`subtitle` is the same), `overline`,
`actions`, `back`, `meta`, `compact`. Titles use Display/XL 32. Cards are flat
(hairline, radius 12, no shadow); the card title uses Display/M 18. Prefer
sections on the sheet over cards nested in cards.

### Stats and figures

```tsx
<StatStrip>
  <StatTile label={t("…")} value={5} unit={t("…")} />
  <StatTile label={t("…")} value={17} unit={t("…")} note={t("…")} noteTone="success" />
  <StatTile label={t("…")} value={unknown ? null : hours} />   // null shows "No data yet"
  <StatTile label={t("…")} value={undefined} loading />
</StatStrip>
```

Values use Space Grotesk 32 with tabular numbers. Never pass 0 for an unknown
value. Use `.figure-*` classes for times and durations in rows.

Durations use one rule everywhere, through `formatDuration(t, minutes)` from
`lib/time`: minutes under an hour ("45 min"), then hours ("1 h", "2 h") and
hours with minutes ("1 h 30 min"). Lists of options join the formatted values
with " · " ("15 min · 30 min"). Do not print a bare number with a separate
"min" unit.

### Row anatomy

```tsx
<ListRow lead={<span className="icon-tile"><Icon name="video" /></span>}
  title={b.title} meta={<>{names} · {location}</>}
  trail={<StatusDot tone="success">{t("…")}</StatusDot>}
  onClick={() => open(b)} selected={open?.uid === b.uid} divided />
```

Lead (3px colour bar, avatar 24 to 32, or `.icon-tile` 32), body (title 14
medium, meta 13 muted with middle dots), trail (status, figure, avatars,
actions). Comfortable 64px, `compact` 48px. `selected` adds the soft red fill
and the 2px red tick; `past` mutes the text; `divided` draws hairlines between
rows. With `to` the row is a link, with `onClick` a button: then keep other
buttons out of `trail` (use a separate column or the inspector). The CSS
classes (`.list-row`, `.lead`, `.body`, `.title`, `.meta`, `.trail`) can be
used directly for custom layouts. Tables (`table.table`) use sentence case
headers; add `.num` to numeric cells.

### Empty, loading and error states

```tsx
<Empty icon="calendar" title={t("…")} action={<Button variant="primary">…</Button>} secondaryAction={…}>{t("…")}</Empty>
<Empty kind="filtered" title={t("…", { query })}>{t("…")}</Empty>
<LoadingRows rows={4} />  <Skeleton height={36} width="60%" />  <Spinner />
<RefetchLine active={loading && Boolean(data)} />   // 2px, takes no room
<ErrorNote error={error} onRetry={reload} />
<Alert tone="warning" title={t("…")} action={<Button size="sm">…</Button>}>{t("…")}</Alert>
```

First run empty states have a neutral icon tile, a title, one sentence and
actions; filtered empty states are text only. Skeletons match the final
geometry. Refreshing keeps content visible with the 2px `RefetchLine`. Errors
use `ErrorNote` with Try again. `Alert` tones: `info` (azure), `neutral`,
`success`, `warning`, `danger`.

### Keyboard and overlays

- `Kbd`: `<Kbd mod>K</Kbd>` shows ⌘K or Ctrl K; `<Kbd>esc</Kbd>`.
- `useShortcut({ key: "s", mod: true }, handler, active)`.
- `useOverlayLayer(onClose, active)`: register a custom overlay so Escape
  closes only the top-most one.
- `useFocusTrap(ref, active)`: keep Tab inside a custom overlay, focus
  `[data-autofocus]` or the overlay, return focus on close.

### Data hooks

`useLoad(load, deps)` returns `{ data, error, loading, reload, setData }`.
Only the newest request writes state: a slow response to an older request
(a previous range or filter) is ignored.
`useAction()` returns `{ busy, error, run, setError }`. `errorMessage(err)`,
`isNotFound(err)`.

## 6. Patterns

- **Page head:** overline (optional, a date or context), display title, one
  lead sentence, actions on the right (or in the top bar via `PageChrome`;
  not both).
- **Triage lists** (bookings, admin users, responses, deliveries):
  `PageChrome width="full"`, `InspectorLayout`, list rows with `selected`, the
  inspector with previous and next, actions in its footer.
- **Composing** (workflow, webhook, time away, member): `Sheet` with a footer
  of Cancel and Save, and a left note with the consequence.
- **Settings forms** (profile, admin settings, team settings, schedule):
  sections with the label and description on the left and controls on the
  right, one `SaveCapsule`.
- **Document editors** (event type, routing form): breadcrumbs plus
  `CommandBar` in the top bar, a section rail on the left, a live preview on
  the right.
- **Status:** a dot and a word in rows; tinted pills only for Pending, Needs
  attention, Failed.
- **Disabled controls:** always with a visible reason (managed by your
  identity provider, blocked by policy, it is you).
- **Copy feedback:** inline check for 1.5 s; a toast only on failure.
- **Responsive:** every app page works from 1440 down to 390. Under 900px the
  grids (`.grid-2/3/4`) stack, `StatStrip` becomes two columns, the inspector
  becomes a bottom sheet, sheets go full screen, dialog footers stack. Design
  for long labels and the 12 hour clock: let labels
  wrap or truncate with a title.
- **Dark mode:** tokens handle it. Never use a primitive in a component; check
  any custom colour in both themes.

## 7. Icons

`<Icon name="calendar" size={16} />` from `components/icons.tsx`. Stroke icons
on a 24 grid; 16px and below use a 1.5 stroke, 20px and above 1.75. Colour
follows `currentColor`; use `--icon` (default) and `--icon-strong`. Names
include navigation (`home`, `clock`, `calendar`, `sun`, `users`, `route`,
`zap`, `chart`, `settings`, `shield`), actions (`plus`, `edit`, `copy`,
`trash`, `refresh`, `download`, `external`, `send`, `undo`, `printer`), arrows
(`arrowLeft`, `arrowRight`, `arrowUp`, `arrowDown`, `arrowUpRight` and
`arrowDownRight` for trends, `chevronLeft/Right/Up/Down`,
`chevronsUpDown`, `enter`), status (`check`, `checkCircle`, `alert`,
`alertCircle`, `info`, `lock`), and `more`, `moreVertical`, `search`,
`filter`, `sort`, `list`, `command`, `calendarPlus`, `panelLeft`, `minus`,
`bell`.

## 8. Shared strings

`common.ts` holds the shared vocabulary. Time ranges: `time.range`
("{start} to {end}") for a range in a sentence or a tooltip; `time.to` is the
bare connector ("to") for markup that puts its own elements between the two
times. `time.zoneNow` formats `TimeZoneSelect showNow`. `state.optional` is
the lowercase tag "optional". Add new glyphs to the set instead of inline SVG.

## 9. Brand

`<Wordmark size={24} />` is the approved logo (symbol plus outlined wordmark).
Never redraw the mark or retype the wordmark, never recolour it. The terracotta
and crater colours belong to the artwork only. `.brand-bar` is the infrared
hairline for brand moments.
