# CLAUDE.md

Project guide for coding agents. Claude Code loads this file; `AGENTS.md` sends every other agent here.

## What this repo is

ShowUp HTX: a user enters a Houston-area address and sees every local government that affects them, what each one is deciding next, and how to speak up before the vote. It's built by a 5-person high school team (parts P1–P5) and was made for Neighborhood Hacks 2026. That deadline was Oct 23, 2026, and work has continued since, mostly on covering more governments and addresses. The GitHub repo is public.

## Binding rules

@INSTRUCTIONS.md

When drafting the Devpost write-up, leave the AI-disclosure section for a teammate to write. The team decided to disclose AI use there; see `agent_handoff.md`.

## Start and end of a session

- **Handoff log (required).** Five teammates' agents share this repo, and `agent_handoff.md` carries its current state. At the start, read the newest entries. The file is over 3,000 lines with the newest first, so read the first 120 lines or so, then search it for the files you're about to change. After you add, edit or delete anything, add an entry before you finish or commit, using the template at the top of that file. Flag any change to a shared contract.
- **Plan stress test (once per teammate).** PlaidMod, Marie Gary Blueberry and Iarush have done it. For anyone else, follow the rules at the top of `plan_stress_test.md`: run it before other work, unless they say to skip it or do it later. **Exception:** if you're running autonomously under a `.plans/` spec, don't stop for it. Note in that spec's progress log that it's pending.

## Where the spec lives

| File | Covers |
|---|---|
| `Project_Plan.md` | What the product does, the team split, and settled domain facts |
| `Technical_Implementation_Plan.md` | How it's built: stack (§1), file layout (§2), DB schema (§16) |
| `.plans/agent-scraper-spec.md` | P2's agenda and news work. Wins over the two plan files there; §12 lists what other parts must know |
| `.plans/news-coverage-perspectives-spec.md` | The "What news coverage says" block (P2 and P3) |
| `.plans/countywide-address-plan.md`, `.plans/remaining-bodies-plan.md`, `.plans/district-coverage-plan.md` | Coverage work after the hackathon. These are proposals, so the plan files win over them |

- **Shared contracts.** Other parts are built against these, so a silent change breaks them: the DB schema (tech plan §16), the `Meeting` and `Item` types (§6), the `bodies_token` format (§3), the `classify()` signature (§8), and `lib/prototype/types.ts`.
- **Don't change the plan files** unless a teammate asks for that specific change. If something conflicts with the plan, follow the plan and raise the conflict. The plan or spec also wins over the owner's planning-review entry in `agent_handoff.md`.
- **The scraper spec's step-by-step process was for the original build** (§0, §1 and §7: the `scrapper` branch and a commit after each step). `INSTRUCTIONS.md` §2 decides when to commit now. The spec's contracts and its "never do" list (§10) still apply.
- **Check `Project_Plan.md`, "Facts fixed in earlier revisions," before writing civic copy.** It settles HISD's appointed board, who sets Flood Control and Port taxes, voter-registration age and others.

## The UI

The prototype UI is the app's UI. Its screens are in `app/(prototype)/` (`/app/*` and `/start`), with the sidebar shell in `components/prototype/`. The public pages are in `app/(public)/`.

- Demo data is in `lib/prototype/` and shows a "Sample data" label. **Replace it piece by piece with real data; don't drop or redesign a screen to do it.** `lib/prototype/live.ts` maps real data onto the screens' types, and `lib/prototype/profile.tsx` prefers it over the demo whenever it's there.
- When you wire a screen to real data, record which screen and which data in `agent_handoff.md`.
- Where a screen and the plan disagree on behavior (tier names, stakes, neutrality, privacy), the plan wins: change the screen, not the plan.
- `web/` is the original prototype, kept as a reference with its own `package.json`. The root's tools ignore it. Make changes at the root, not there.

**Before UI work, read `DESIGN.md`**, starting with its note on where it differs from the app.

- Color tokens are in `app/globals.css`: four base variables (`--brick`, `--surface`, `--denim`, `--ink`), with every other shade derived from them. Use tokens only, with no hex values or `text-[#…]` in components.
- Shared pieces are in `components/civic.tsx`. Prototype screens use the demo-data versions of `BodyIcon` and `TierPill` from `components/prototype/civic.tsx`; when a screen is fully on real data, switch it to the shared ones.
- Add shadcn components with `npx shadcn@latest add <name>`, then restyle them to match `components/ui/`.
- Build in keyboard access, visible focus and 4.5:1 text contrast (DESIGN.md §13). Layouts must work at 390px wide with no horizontal scroll.
- UI text goes in both `messages/en.json` and `messages/es.json`.

## Commands

Run these from the repo root (Node 22 or later):

```bash
npm run dev                                    # http://localhost:3000
npm run build
npm run typecheck                              # next typegen, then tsc --noEmit
npm run lint                                   # eslint .
npm test                                       # vitest, then npm run test:p4 (Node's test runner)
npx vitest run tests/platform/tokens.test.ts   # one test file
npm run test:live                              # network tests in tests/live/ (none are committed yet)
npm run scrape -- --source <id>                # sources in data/sources.yaml, output in tmp/scrape
npm run ingest -- --source <id>                # saves agendas to Supabase (also --seed, --scheduled, --dry-run)
npm run news -- --out tmp/news                 # news collector (--articles fetches article text)
npm run admin -- set-password <email>          # /admin password (accounts: npm run admin -- create-all)
npx tsx scripts/check-district-batch.ts --batch <ids>   # checks a district rollout batch
```

- `npm test` runs in UTC with `fetch` blocked (`tests/setup/no-network.ts`). Put tests that need the network in `tests/live/`.
- Some tests time out when the machine is busy, most often `tests/unit/news-isolation.test.ts`. Rerun a timed-out file alone before treating it as a real failure.
- ESLint blocks imports of news code from `lib/adapters`, `lib/ingest`, `lib/rules`, `lib/stories` and `lib/sms`. That separation is a product rule (D26, D32), so fix the design rather than the lint rule.
- `data/*.districts.yaml` files are built by `scripts/build-district-catalog.ts`. Change the script and rerun it.
- Next.js 16 differs from older versions: `middleware.ts` is `proxy.ts`, and `cookies()` and `headers()` must be awaited. Before writing Next-specific code, read the relevant guide in `node_modules/next/dist/docs/`.

## Hosting and data

- **Environment:** values live in `.env.local` (names in `.env.example`) and in Vercel. Never commit them. Local copies differ, and many have empty Supabase or AI keys. Without an AI key, scrapes that need extraction return meetings but no items; without `SUPABASE_SERVICE_ROLE_KEY`, seeding and real lookups don't work. Check that a key is set without printing its value, and report what you couldn't verify.
- **Supabase:** project `showup-htx` (ID `elsvhqqwdxwsuvkbchdq`). A migration in `supabase/migrations/` may not be applied yet; check `agent_handoff.md` before relying on one.
- **Vercel:** project `showup-htx` on the `majority-illusion` team. Production is https://showup-htx-six.vercel.app, and pushes to `main` deploy. While the repo was private, Vercel blocked deploys of teammates' commits until the owner pushed or deployed. The repo is now public and nobody has recorded whether that still happens, so check the deployment before saying a change is live.
- **AI:** every model call goes through OpenRouter (`lib/openrouter.ts`, used by `lib/gemini.ts` and `lib/adapters/gemini.ts`), and falls back to `GEMINI_API_KEY` only if `OPENROUTER_API_KEY` is missing. Model names stay in the `GEMINI_*_MODEL` variables, and each must be on OpenRouter's model list with structured output.
- **Alerts:** they go out as browser notifications (Web Push: `lib/push/`, `public/sw.js`, `app/api/alerts/push`; keys in `VAPID_*`). The texting code stays but is off, so text sign-up shows a labeled preview (tech plan §11).

## Product rules that are easy to break

- **Neutrality** (Project_Plan §9, DESIGN.md §10): the app is only useful if people of any view trust it.
  - Never recommend a position.
  - Never invent officials' names or quotes.
  - Every story and item links to its source, and AI-written stories carry their label.
- **The AI coach never ghostwrites** (tech plan §14). Its output has no field for replacement text, and any quote it returns must be an exact substring of the user's draft.
- **Privacy** (tech plan §19; scraper spec §5.4):
  - No addresses or comment drafts in the DB, server cookies, accounts, links or logs. The street address may stay only in the reader's browser profile (`showup.profile.v1`), and every sign-out button uses `SignOutForm`, which clears it.
  - `bodies_token` carries body IDs only.
  - Personnel and closed-session items never store or show the private person's name ("an employee" instead).
  - The service-role key stays server-only, with RLS on every table and no `anon` policies.
- **Time:** all deadlines and meeting times use `America/Chicago`.
