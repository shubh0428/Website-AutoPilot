# Local test guide

Tick each box as you go. Everything runs on your Mac: the database is a local copy, and GitHub, Vercel, Search Console, IndexNow, email, WhatsApp, Stripe and the AI models are stand ins (**mock**) that never contact the real services. No live website is changed. The only outside traffic is the read only scans you start yourself (screens 3 and 15).

## Start

- [ ] Open Terminal and run: `cd ~/Website-AutoPilot && bash scripts/demo-up.sh`
      (first start about 5 minutes, later about 1 minute; it ends by printing your login and a one click sign in link)
- [ ] Open the one click link in Chrome or Safari. You land on the Agent Floor of **Studio Nord**.
      Link used or expired? Run `bash scripts/demo-login.sh` for a new one. Or go to http://localhost:3100/sign-in, enter `demo.owner@example.com`, then open the local mailbox http://127.0.0.1:54324 and click the newest email.
- When you finish for the day: `bash scripts/demo-down.sh` (your data is kept). Start over with fresh demo data: `bash scripts/demo-up.sh --reset`

The demo site is a small interior design site served on your Mac at http://127.0.0.1:4700 (a stand in for a site hosted on Vercel).

## Screen by screen

### 1. Home

- [ ] Click **Home**. You see 7 score tiles: Bot Readability, Site Health, AI Share of Voice, Citation Share, Fact Consistency, Speed, Search Rankings.
- [ ] Each tile has a number, a change "since baseline" and a 4 week trend line; below are "What changed this week" and the top 3 next actions.
- **Pass if** every tile shows a number or an honest "not measured yet". (Bot Readability and Site Health come from a real scan; the 4 week history is demo data.)

### 2. Agent Floor (Agents)

- [ ] Click **Agents**, then **Run test job**.
- [ ] Conductor goes queued, working, done; Scout lights up; a handoff line appears; new lines arrive in the activity stream.
- [ ] Click any card: a drawer opens with its timeline.
- **Pass if** cards change on their own within seconds, without reloading, and the top bar says "Live".

### 3. Watch a real scan live (optional, read only)

- [ ] In Terminal: `bash scripts/demo-scan.sh` (scans https://richkey.ae) or `bash scripts/demo-scan.sh https://any-site.com`. Open the Agent Floor link it prints.
- [ ] Scout, Lens and Doctor work on the cards while Terminal lists what they find; it ends with "Done in ... s".
- **Pass if** the cards move live and that site's **Issues** tab fills with problems. At most 25 pages, one per second, robots.txt respected, autopilot off: nothing is changed or proposed.

### 4. Issues

- [ ] Click **Issues**. A table of problems with severity, page, agent and status.
- [ ] Switch to the board (kanban) view; try the filters; reload and the filters stay.
- [ ] Click a problem: the drawer shows plain English evidence (what bots see, the page, the numbers).
- **Pass if** filters change the list and every problem explains itself.

### 5. Approvals, with keyboard shortcuts (mock GitHub and Vercel)

- [ ] Click **Approvals**. At least 3 changes wait for you, each with a risk tier (Green, Amber, Red), why it matters, Judge results, before and after preview, and its pull request.
- [ ] Press **?**: the shortcut list shows. **J** next, **K** previous, **E** details, **A** approve, **R** reject.
- [ ] Press **A** on one, then press **Undo** in the corner within 5 seconds: it stays in the queue.
- [ ] Press **A** on one and let it go. Press **R** on another and type a reason.
- **Pass if** the approved change leaves the queue and soon shows **live** under Changes; the rejected one shows as rejected with your reason.

### 6. The whole fix pipeline (mock GitHub, Vercel, Search Console, IndexNow)

- [ ] In Terminal: `bash scripts/demo-fix.sh`. It drafts 3 new fixes and tells you which to approve and which to reject. Do that yourself in **Approvals**.
- [ ] Terminal follows along: Courier publishes, Radar tells Search Console and IndexNow ("mock, nothing was sent"), Sentinel watches.
- [ ] The fix it marks as slow is rolled back by Sentinel about a minute after you approve it.
- **Pass if** Terminal ends with "All three are settled": one live, one rolled back with a reason like "largest content paint went from 0.1 s to 3.0 s", one rejected.

### 7. AI answers (sample answers)

- [ ] Click **AI answers**. Share of voice per assistant, the prompts (for example "Best interior designers in Copenhagen"), answers from ChatGPT, Claude, Gemini and Perplexity with the brand highlighted, and which websites they cite.
- **Pass if** it loads, filters work, and every answer is clearly labelled as a sample (no AI keys are connected).

### 8. Changes and rollback (mock GitHub and Vercel)

- [ ] Click **Changes**. A timeline with a live change ("Give AI assistants a map of the site in llms.txt") and one rolled back by Sentinel with its reason.
- [ ] Open the live one: the "Bug to live" steps, pull request, Judge checks, before and after numbers.
- [ ] Press **Roll back...** and confirm.
- **Pass if** within about 20 seconds it shows **rolled back** ("Rolled back from the dashboard") and the problem it fixed is open again under Issues.

### 9. Facts

- [ ] Click **Facts**. Confirmed facts (brand name, phone, founded) and suggested ones waiting for you.
- [ ] A conflict: team size is "6 designers" on /about but "8 designers" on /services. Press **Use this value** on one.
- [ ] Confirm one suggested fact.
- **Pass if** the conflict disappears and the fact shows as confirmed.

### 10. Content

- [ ] Click **Content**. 4 post ideas in different stages (idea, drafting, approved with a date).
- [ ] Change one idea's status or date and reload.
- **Pass if** the change sticks. (Writing a full post needs an AI key; Scribe says so on its card instead of writing sample text.)

### 11. Connections, and a new site from just a URL

- [ ] Click **Connections**. A checklist: "To get started", "So agents can change the site", "So agents can measure results". GitHub, Vercel and Search Console show as connected (local mocks); the rest say what each key unlocks.
- [ ] Top left, open the site menu, click **Add a site**, type only an address (for example `example.com`) and press **Start the free scan**.
- [ ] Go through the 8 steps with **Continue**: Paste URL, Free scan (agents run live), Stack detected (**This is right**), Hand over keys (enter none), Map and confirm, Baseline, First fixes, **Turn autopilot on**.
- **Pass if** you finish without any key, the new site is in the site menu, and its Agent Floor says "Autopilot on". Anything the agents prepare for it goes to a local mock copy, never the real site.

### 12. Reports (mock email)

- [ ] Click **Reports**. The weekly report: scores now, a week ago and at the start, problems found, fixes live, rollbacks, approvals waiting, top 3 next actions.
- [ ] Press **Send now**.
- **Pass if** you get a confirmation. The email is drafted and stored, never sent.

### 13. Settings: kill switch and Undo last 24 hours

- [ ] Click **Settings**: Approval mode, Tiers per rule, Budget, Auto merge, Team, Kill switch, Audit log.
- [ ] Press **Turn kill switch on...** and type the site name to confirm. A red "Paused" banner shows on every page and **Run test job** is refused.
- [ ] Press **Undo last 24 hours...** and confirm. It rolls back every change that went live today, newest first, even with the kill switch on, and says how many.
- [ ] Press **Turn kill switch off**. The banner goes away.
- **Pass if** all of that happens and each action appears in the Audit log.

### 14. Plan and billing, White label (mock Stripe)

- [ ] Top left site menu, **Plan and billing**: 4 plans marked "Prices to be confirmed". Choosing one says billing is not switched on yet; nothing is charged.
- [ ] Site menu, **White label**: what the Agency plan adds.
- **Pass if** both pages load and nothing can be paid.

### 15. Public free scan page

- [ ] Sign out (top right). Open http://localhost:3100/scan, paste an address (for example `https://richkey.ae`) and start the scan.
- [ ] The result page opens at once with Scout, Lens and Doctor working live, then Bot Readability, Site Health, the top problems with evidence, and **Connect your site to fix this automatically**.
- [ ] That button leads to sign in and then the setup wizard with the address already filled in.
- **Pass if** results appear in about 2 minutes. Locally you have 50 free scans a day (the real site allows 5). Reads the public site only.

### 16. Marketing site

- [ ] Open http://localhost:3100 signed out. The headline "Paste a URL. Get found by Google and AI." with the scan box.
- [ ] Scroll: Bots vs humans, The loop, Meet the 22 agents, Before and after, Works with your stack, Dashboard tour, Pricing and FAQ, each with its own scroll effect, and smooth scrolling.
- [ ] Turn on **Reduce motion** (System Settings, Accessibility, Display) and reload: everything is still there, without the movement.
- **Pass if** every section appears, scrolling feels smooth, and nothing is hidden with reduced motion.

## If something looks wrong

- `bash scripts/demo-down.sh` then `bash scripts/demo-up.sh` (keeps your data), or `bash scripts/demo-up.sh --reset` (fresh demo data).
- Logs are in the `.demo/logs` folder. Send them with what you clicked.
