# Vendored skills

Written guidance from other people, kept here so our agents judge design the way good designers do
rather than the way a model guesses. Each folder under `vendor/` holds the guidance, its `LICENSE` and a
`PINNED_COMMIT.txt` naming the exact commit we took it from.

We vendor only the written guidance, not the tooling: no build files, no runtime code. Nothing here is
executed. It is read, excerpted and placed into prompts.

## What we use, and who uses it

| Skill | Licence | Used by | When |
|---|---|---|---|
| `taste-skill` | MIT | Composer, Critic | The dials, variance, motion and density, and the list of things that make a page look machine made |
| `hallmark` | MIT | Wayfinder, Critic | Audit rules for hierarchy, typography, spacing and contrast |
| `impeccable` | Apache 2.0 | Critic, Guard | Interface quality rules and accessibility detail |
| `web-interface-guidelines` | MIT | Wayfinder, Guard | Vercel's interface rules: focus, keyboard, form behaviour, loading states |
| `awesome-design-md` | MIT | Composer | A reading list of design documents, used for reference wording |
| `emil-kowalski-skills` | MIT | Composer, Animator | Design engineering, in particular how animation should feel |

## When they disagree

They will. One skill bans a typeface another recommends.

**Our `design_directions` win.** The direction a client has chosen is the contract with that client, and
no vendored opinion overrides it. Skills inform the direction; they do not replace it.

Order of authority, highest first:

1. The client's approved Brand Kit
2. The chosen design direction, including its banned tells
3. Our guardrails for speed, readability and accessibility
4. Vendored skill guidance
5. The model's own judgement

## Not vendored, and why

| Source | Reason |
|---|---|
| React Bits | MIT plus Commons Clause. Commons Clause forbids selling software whose value derives substantially from it, and we sell design generation. Never vendor. Rebuild any effect we want as our own MIT code. |
| Anthropic frontend design skill | No licence file, so default copyright applies and we may not copy it. |
| Aceternity UI, 21st.dev | No single verifiable commercial use licence. Inspiration only. |
| MotionSites | Blocked by the owner until its licence is confirmed, because the site sells paid plans. |

Everything in that table may be looked at and described in words. None of it may be copied. If we want
an effect from one of them, we describe what it does and build it from scratch as our own code.

## Updating

Pinned on purpose. To move to a newer version, change the commit, re-vendor, re-read the licence in case
it changed, and run the Critic against a known page to check the guidance still produces the same scores.
