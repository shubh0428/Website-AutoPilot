# DESIGN.md: the Autopilot Core design system

Every agent building UI reads this file first. It is the plain text twin of `packages/ui/src/tokens.ts` and `apps/web/app/globals.css`; change all three together (`pnpm check:contrast` reads the tokens). Source of truth for the rules: spec section 23.

The product should feel like a live control room where you watch 22 specialists work. Calm surfaces, one sharp accent, numbers that move, motion that explains what changed. Not a stock admin template.

## 1. Tokens

### Colour, dark theme (default)

| Token           | Value                    | Use                                                               |
| --------------- | ------------------------ | ----------------------------------------------------------------- |
| `bg`            | `#0B0B0D`                | Page background                                                   |
| `surface`       | `#141417`                | Cards, panels                                                     |
| `surface-2`     | `#1C1C21`                | Raised rows, inputs, hover fills                                  |
| `border`        | `rgba(255,255,255,0.08)` | Every 1 px line                                                   |
| `border-strong` | `rgba(255,255,255,0.16)` | Focused inputs, selected cards                                    |
| `text`          | `#EDEDEF`                | Body and headings                                                 |
| `text-muted`    | `#A1A1AA`                | Secondary copy, labels                                            |
| `accent` (volt) | `#C8F031`                | Live indicators, the primary action, focus ring. The only accent. |
| `accent-ink`    | `#0B0B0D`                | Text on the accent                                                |
| `green`         | `#2FBF71`                | Green tier, success                                               |
| `amber`         | `#F5A524`                | Amber tier, waiting                                               |
| `red`           | `#E5484D`                | Red tier, errors, kill switch                                     |

### Colour, light theme

| Token           | Value                                         |
| --------------- | --------------------------------------------- |
| `bg`            | `#FAFAF7`                                     |
| `surface`       | `#FFFFFF`                                     |
| `surface-2`     | `#F1F1EC`                                     |
| `border`        | `rgba(17,17,19,0.10)`                         |
| `border-strong` | `rgba(17,17,19,0.22)`                         |
| `text`          | `#111113`                                     |
| `text-muted`    | `#55555D`                                     |
| `accent`        | `#5E7A00` (darkened volt, passes AA on light) |
| `accent-ink`    | `#FFFFFF`                                     |
| `green`         | `#1D7A49`                                     |
| `amber`         | `#8F5B00`                                     |
| `red`           | `#C0262D`                                     |

### Layer colours (agent cards only: a 2 px top border and the layer chip, never fills)

| Layer          | Colour    |
| -------------- | --------- |
| Command        | `#94A3B8` |
| Sense          | `#22D3EE` |
| Diagnose       | `#A78BFA` |
| Fix            | `#C8F031` |
| Grow           | `#F472B6` |
| Ship and guard | `#2DD4BF` |

Every text and background pair passes WCAG AA (4.5:1 body, 3:1 large text and UI). CI checks this from the tokens.

### Type

- **Geist** for UI. **Geist Mono** for logs, numbers, code and timestamps. **Instrument Serif** for marketing display headlines only, never in the dashboard. Geist and Geist Mono count as one family; no route uses more than two families.
- Scale (px): 12, 13, 14, 16, 20, 24, 32, 48, 72. Body 14 in the dashboard, 16 on marketing. Mobile inputs are at least 16.
- Weights: 400 body, 500 labels and buttons, 600 names and headings. Headings change size and weight with hierarchy; they are never all the same.
- `font-variant-numeric: tabular-nums` on every metric, counter, time and table number.
- Sentence case everywhere. No tracked uppercase micro labels.

### Space, shape, depth

- 4 px base grid: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 96.
- Radius: 10 px cards and panels, 8 px controls, 999 px pills.
- 1 px borders instead of heavy shadows. One elevation (`shadow-pop`) for drawers, dialogs and popovers only.

### Icons

- Lucide monoline icons, 16 px in dense UI, 20 px in navigation, stroke 1.75.
- Each agent has its own monoline glyph (`apps/web/components/agent-glyph.tsx`), same 24 px grid and stroke weight as Lucide. Never emoji.

## 2. Components

| Component    | Rules                                                                                                                                                                                                                                                                                                                                                          |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Button       | Variants: `primary` (accent fill, accent-ink text), `secondary` (surface-2 fill, border), `ghost` (no fill), `danger` (red outline, red text). Height 36 desktop, 44 on touch. Never two `primary` buttons side by side: pair a primary with a secondary or ghost. Loading keeps the label and adds a spinner. Menu items that open more input end with "...". |
| Pill (state) | Small rounded label with a dot or ring. Agent states: idle grey dot, queued hollow ring, thinking three pulsing dots, working animated bar, waiting approval amber ring plus Review, blocked with "Connect X", error red with Details, done volt check for a few seconds.                                                                                      |
| Card         | `surface`, 1 px `border`, radius 10, padding 16. Hover lifts 2 px (transform only).                                                                                                                                                                                                                                                                            |
| AgentCard    | Header (glyph, name semibold, subtitle muted, layer chip), state pill, current task (one line, type on, full text on hover), progress bar or shimmer, counters "Found today" and "Fixed today" with tickers, 7 day sparkline, last change chip, admin footer (model, tokens, cost). 2 px layer colour top border.                                              |
| ScoreTile    | Label, big tabular number with ticker, delta vs baseline, 30 day sparkline, one plain sentence, VERIFIED or ESTIMATED tag.                                                                                                                                                                                                                                     |
| Drawer       | Right side, 480 px desktop, full width on mobile, focus trapped, Esc closes, returns focus to the opener.                                                                                                                                                                                                                                                      |
| Dialog       | Destructive actions confirm. The kill switch asks the user to type the site name.                                                                                                                                                                                                                                                                              |
| Toast        | Bottom right, plain sentence, Undo when the action is reversible, auto dismiss 6 s, paused on hover.                                                                                                                                                                                                                                                           |
| Empty state  | Says what is missing and what it unlocks: "Connect GitHub to let Courier open pull requests".                                                                                                                                                                                                                                                                  |
| Skeleton     | Same shape and size as the final layout so nothing shifts.                                                                                                                                                                                                                                                                                                     |

## 3. Motion

- Motion explains a state change; it never decorates.
- UI durations 150 to 250 ms. Enter: ease out `cubic-bezier(0.22, 1, 0.36, 1)`. Exit: ease in, shorter. Layout changes: spring (stiffness 400, damping 32).
- Number tickers for changing scores and counters. Progress bars animate width with a 200 ms ease out.
- Handoff beam between agent cards: one short line travelling 450 ms, then gone.
- No animation on high frequency actions (typing, keyboard navigation, list filtering).
- Under `prefers-reduced-motion: reduce` every transform animation is off; state still changes instantly, pulses become static.

## 4. Interface guidelines (checked by `pnpm selfcheck`)

- Keyboard works everywhere; visible `:focus-visible` ring (2 px accent, 2 px offset). Dialogs and drawers trap and restore focus.
- Hit targets at least 24 px, 44 px on touch layouts. Mobile inputs at least 16 px font.
- Never disable zoom; never block paste.
- Loading buttons keep their label. Show loaders after about 200 ms and keep them at least 400 ms.
- URL as state: filters, tabs, selected agent and pagination live in the query string.
- Optimistic updates roll back with an error toast on failure.
- Destructive actions confirm or offer Undo.
- `touch-action: manipulation` on controls; honour `prefers-reduced-motion`.

## 5. Do and do not

Do:

- Left align most content; vary layouts between sections; use real product screens and real data.
- Keep copy plain: the reader runs a business, not a server.
- Label every client facing claim VERIFIED or ESTIMATED.

Do not (the slop lint fails the build):

- Tracked uppercase micro labels.
- Text on photos with low contrast.
- Two filled primary buttons side by side.
- A gradient where a real image or illustration belongs; default purple to blue gradients; glow blobs; glassmorphism on everything (at most one `backdrop-blur`, for the sticky top bar).
- Emoji as icons.
- Every section centred, every card grid identical, every heading the same weight.
- Placeholder copy ("Lorem ipsum", "Empowering your success", "Unlock the power of") or stock photo heroes.
- More than 2 type families on a route, more than 1 accent colour, raw hex colours in components (use tokens).
- Em dashes or en dashes.

## 6. Self check before every UI pull request

1. `pnpm --filter @autopilot/web build && pnpm --filter @autopilot/web start`
2. `pnpm selfcheck --phase pN --routes /,/sign-in,...` saves screenshots at 390, 768 and 1440 px to `docs/screenshots/pN/`, runs axe-core (0 serious or critical), the guideline checks above and the runtime slop checks.
3. `pnpm check:slop` for the source level lint.
4. Attach the screenshots to the pull request.
