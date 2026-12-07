# Autopilot Design Studio

The single source of truth for the design side of Autopilot Core. Written so a non developer can follow
it. If anything here disagrees with a prompt, a seed file or a vendored skill, this document wins.

## What it does, in one paragraph

A client writes a plain sentence about what they want, for example "our home page looks dated and nobody
enquires". The Design Studio reads their existing site, works out what kind of business it is, and shows
three complete redesigns of each page they asked about, rendered as real pages they can look at. The
client picks one, or mixes parts of two, or says what is off and gets a new set. When they are happy, the
change arrives as a pull request on their own repository with a preview link, and nothing goes live until
they press approve. After it goes live it is watched for a week and can be undone with one click.

## What it is not

It is not a page builder and it is not a theme. It never pushes to a client's main branch, never edits a
live site directly, and never invents facts, prices or awards. It redesigns the site that already exists.

## The stages

```mermaid
flowchart TD
  A[Design Brief chat] --> B[Muse reads the brand]
  B --> C[Wayfinder audits the pages]
  C --> D[getDesignContext from the Design Brain]
  D --> E[Composer and Animator build 3 options]
  E --> F[Critic scores them]
  F -->|below threshold| E
  F --> G[Guard checks motion and access]
  G -->|fails a guardrail| E
  G --> H[Client picks, mixes or rejects]
  H -->|Not quite| E
  H -->|Pick this| I[Builder opens a pull request]
  I --> J[Preview built, guardrails run again]
  J --> K[Client approves in the popup]
  K --> L[Merged, Sentinel watches for 7 days]
  L -->|worse| M[One click rollback]
  L --> N[Showcase filled in]
```

Nothing reaches the client between Composer and Critic. A design that fails the Critic or the Guard goes
back with the reason attached and is rebuilt. The client only ever sees work that already passed.

## The Design Brain

The Design Brain is the knowledge base that drives every recommendation. It is the reason the studio can
say "a Noida interior design firm's home page should open like this, and here is why", rather than
producing the same template for everyone.

```mermaid
flowchart LR
  subgraph Knowledge
    I[industries] --> BP[page_blueprints]
    PT[page_types] --> BP
    DD[design_directions] --> BP
    ST[section_types] --> BP
    BP --> PAT[patterns]
  end
  subgraph Per client
    BK[brand_kits]
    REC[recommendations and feedback]
  end
  subgraph Taste
    SK[vendored skills]
    TELLS[banned AI tells]
  end
  I --> CTX[getDesignContext]
  BK --> CTX
  BP --> CTX
  PAT --> CTX
  SK --> CTX
  TELLS --> CTX
  CTX --> COMP[Composer prompt]
  REC --> CTX
  CUR[Curator and test lab] --> PAT
```

### The pieces

| Piece | Plain meaning |
|---|---|
| `industries` | What kind of business, who buys, what makes them trust a site |
| `page_types` | Home, about, services, product detail, and so on |
| `section_types` | The bands a page is built from: hero, gallery, testimonials, footer |
| `design_directions` | Style profiles such as Calm Luxury or Bold Commerce, with dials and banned tells |
| `patterns` | The real component and animation library, each with licence, weight and test results |
| `page_blueprints` | For one industry, one page and one direction: the ordered list of sections |
| `brand_kits` | One per client: logo, colours, fonts, tone, motion comfort |
| `recommendations` | What we showed, what they said, what we changed. The Brain learns from this |

### Retrieval

`getDesignContext(siteId, pageType)` returns one object ready to drop into a prompt: the industry
profile, the brand kit, the top three directions with reasons, the blueprint, the approved patterns
ranked by industry fit and past results, the banned tells, and the relevant skill excerpts. The large
static part is kept separate from the per client part so it can be cached between calls.

## The agents

Each one is a worker graph, using the same emitter, internal tagging and cost logging as the SEO agents.

| Agent | Job | Writes anything? |
|---|---|---|
| Muse | Reads the live site, logo and uploads, drafts the Brand Kit | No, drafts for approval |
| Wayfinder | UX audit of key pages on three screen sizes | No, read only |
| Composer and Animator | Build three rendered options per page | Sandbox only |
| Critic | Scores brand fit, hierarchy, type, spacing, motion, AI tells | No |
| Guard | Motion safety and accessibility | No |
| Builder | Turns the chosen option into a pull request with a preview | Client repo, pull request only |

Built but not enabled: Imagesmith (needs an image model key), Merchant (product feeds), Experimenter
(needs analytics and a conversion event).

## Guardrails

Checked in code before any approval request is created. A change that fails any of these goes back to
Composer with the reason and is never shown for approval.

1. **Speed.** Mobile LCP under 2.5 seconds, and never more than 5 percent worse than the page is today.
   CLS under 0.1.
2. **Readable by search engines and AI.** The bot word count and the headings must not drop against the
   current page. No key text locked inside canvas, 3D or an image.
3. **Accessibility.** Zero serious or critical axe issues. Reduced motion respected. Nothing flashes more
   than three times a second. Contrast passes.
4. **Brand.** Only Brand Kit tokens. The logo is never altered.
5. **Licence.** Only sources on the allowlist below.
6. **Undo.** Every change is a pull request. Sentinel watches after merge. One click rollback.
7. **Real photos first** for interior design and real estate. Any generated image is labelled as an
   illustration.

## Licences

Only MIT, Apache 2.0 or another clear commercial use licence. Every vendored item carries its LICENSE
file and a pinned commit.

**Vendored:** Taste Skill (MIT), Hallmark (MIT), Impeccable (Apache 2.0), Vercel Web Interface Guidelines
(MIT), Awesome DESIGN.md (MIT), Emil Kowalski skills (MIT), Magic UI (MIT), Lenis (MIT), Three.js (MIT),
React Three Fiber (MIT), GSAP.

**Inspiration only, rebuilt as our own code, never copied:** React Bits, Aceternity UI, 21st.dev,
MotionSites, and every reference site named in the pattern seeds.

Two notes for legal, recorded rather than hidden:

- **GSAP** is allowed in client site code. Its standard licence restricts building tools that compete
  with Webflow's visual animation builder. Review this before we ever build a visual animation editor.
- **React Bits** is MIT plus Commons Clause. Commons Clause forbids selling software whose value derives
  substantially from it, and this product sells design generation, so it is parked. If we want one of its
  effects, we rebuild it from scratch as our own MIT code.

When two skills disagree, for example about banned fonts, our `design_directions` win.

## Cost and memory

Every model call goes through the existing `spentToday` budget gate, plus a per site design cap,
`DESIGN_DAILY_CAP_USD`, default 3. The large static Design Brain context uses prompt caching. Cost per
agent run is logged the same way the SEO agents log it.

Models reuse the worker's existing three, set by `MODEL_STRONG`, `MODEL_MID` and `MODEL_FAST`:

| Setting | Default | Used by |
|---|---|---|
| `MODEL_STRONG` | `claude-opus-5-5` | Critic, and Composer only when asked for a comparison |
| `MODEL_MID` | `claude-sonnet-5-5` | Composer and Animator, the brief chat, Muse |
| `MODEL_FAST` | `claude-haiku-5-5` | Classification and tagging |

Composer drafts on the mid model on purpose. One section is well scoped work, and the Critic, the
guardrails and the vendored skills already catch weak output, so the strong model is spent on judgement
rather than on every draft. That also keeps the regenerate loop affordable, which matters more than a
small taste edge on a first attempt. A compose job may pass `"model": "strong"` to draft with the strong
model instead, so the two can be compared on the same page.

Composing is done one section at a time. A whole page in one reply runs past the token limit and is cut
off mid tag, after the cost has already been paid. A section always finishes, the cost is visible per
section, and a page that runs long stops with most of itself built.

Memory: the worker runs with `WORKER_CONCURRENCY=1`, one shared Chromium, previews rendered one at a
time, pages closed after use. If memory passes **6 GB** during the test lab or preview rendering, the run
stops and reports rather than crashing. The cap on the current plan is 8 GB.

## What the client sees

A Design tab on their site, switched on per site by `sites.features.design`.

1. **Brief chat.** One question at a time: confirm the industry, the goal, the audience, which pages,
   brand files, sites they like and why, what they dislike, how much movement they are comfortable with,
   and for shops, which products to feature.
2. **Recommendations.** Per page: the blueprint as a visual outline, then three rendered options, each
   with a one line reason. Buttons: Pick this, Mix, Not quite. Not quite asks what is off, adjusts the
   dials and rebuilds, capped per day by budget.
3. **Popups** for three moments: options ready, approval needed, result ready.

Our own platform work never appears on a client's dashboard and never counts against their budget.

## Showcase

Per site: a before and after slider on desktop and mobile, a scroll recording of each, the scores before
and after (design score, AI tells, Lighthouse performance and LCP, accessibility issues, bot word count),
the three options offered and the one chosen, and a timeline linking the pull request and the preview.
Optionally shareable as a read only public link with no internal data, and exportable as a one page PDF.
