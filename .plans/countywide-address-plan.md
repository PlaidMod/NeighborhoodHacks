# Plan: every Harris County address works in setup

Iarush, Nov 10, 2026. This file proposes work. It doesn't change `Project_Plan.md` or `Technical_Implementation_Plan.md`; where it disagrees with them, they win. It builds on `.plans/district-coverage-plan.md` §2.1 and Phase 0 (0.1, 0.5), which wrote most of the code but never ran it.

## 1. What's wrong (checked Nov 10 in the code and `agent_handoff.md`)

There are three separate gaps. Each one alone stops some Harris County addresses from getting through setup.

| # | Gap | Where | Effect |
|---|---|---|---|
| 1 | **Production lookup fails for every address.** | `app/api/lookup/route.ts` | The Nov 10 Phase B entry saw `server_error` for every address, City Hall included. **Likely cause (inferred, not verified):** the route calls `lookup_hcad_packed` first and `lookup_boundary_near` on the Census path. Both exist only in migration `20261028210000_district_packing.sql`, which was never applied. `rows()` in `lib/db/raw.ts` throws on any RPC error, and the fallback to `lookup_hcad_parcel` only runs on an *empty* answer, not an error. |
| 2 | **HCAD tax records are loaded for about 30 ZIPs only.** | `hcad_parcels` / `hcad_jurisdictions` (legacy tables, ~400 MB of the ~435 MB database) | Outside those ZIPs the lookup falls back to the Census: city, a school-district hint and the countywide bodies, labeled "not confirmed." MUDs, ESDs and other tax-code bodies come only from boundary layers, which aren't loaded countywide yet. The packed whole-county load (coverage plan 0.1) is written but blocked on Supabase keys. |
| 3 | **`/start` checks addresses against a 97-ZIP demo table.** | `components/prototype/address-form.tsx`, `app/(prototype)/start/onboarding.tsx`, `lib/prototype/zips.ts` | `findJurisdiction()` rejects any ZIP not in the table ("We couldn't place that address yet"). ZIPs that are in it get demo bodies, including made-up MUD IDs from `mudIdFor()`. `/start` never calls `/api/lookup`. Nothing links to `/start` today (the shell's "Change address" goes to `/address`), but the URL still works. One of its demo addresses (2400 Cinco Ranch Blvd, 77494) is in Fort Bend County, so the real lookup will reject it. |

The main setup path (`/address` → `/stake` → `/results` → `/app/use`) already uses the real lookup, so fixing gaps 1 and 2 fixes it. Gap 3 matters only for `/start`.

## 2. Phases

Phases A and D need no keys and can start now. B and C need `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_DB_URL`, which are empty in `.env.local`. Ask the owner (PlaidMod) for them, or have the owner run those steps.

### A. Keep the lookup working while migrations are pending (small, no keys)

1. In `matchParcel()`, if `lookup_hcad_packed` returns an error, try `lookup_hcad_parcel` instead of failing. Do the same for `lookup_boundary_near`: on an error, treat it as no near boundaries. Keep throwing on real failures in the legacy RPC.
2. Tests in `tests/api/lookup-route.test.ts`: packed RPC errors → legacy answers; `lookup_boundary_near` errors → Census answer without "may be in".
3. **Confirm the cause first if anyone has dashboard access:** Supabase → Database → Functions should show no `lookup_hcad_packed`. If it's there, the cause is something else (missing env in Vercel, the Census being down) and step 1 won't help. Check Vercel's function logs for `/api/lookup`.
4. The fix goes live with the owner's next push (Vercel blocks teammates' deploys).

### B. Load the whole county's HCAD records (needs keys)

**Size risk:** ~435 MB now plus ~100 MB packed (estimated) is over the free plan's 500 MB. So the legacy tables must go *before* the full load, not after.

1. Measure the database size in the Supabase dashboard and record it.
2. Check which migrations are applied (`supabase migration list`, or the dashboard's migration history). Apply the pending ones in order: `20261028210000`, `20261028230000`, `20261029010000`, `20261110120000`.
3. Regenerate `lib/database.types.ts`.
4. Seed the catalog and code map: `npm run seed:bodies`, `npm run seed:hcad-jurisdictions`. This also adds the Nov 10 colleges and the district YAML files.
5. **Parity check on the ~30 loaded ZIPs.** Run `.github/workflows/hcad-slice.yml` with those ZIPs (ask before triggering it: it runs under your GitHub account). Then `npm run load:hcad -- --input <slice> --source-year 2026 --source-url <official HCAD URL>`, which is a dry run, then the same with `--apply`. Compare `lookup_hcad_packed` and `lookup_hcad_parcel` on a sample of 50+ addresses, condos included. They must return the same code sets.
6. A migration that drops `hcad_parcels`, `hcad_jurisdictions` and `lookup_hcad_parcel`, and removes the route's fallback (and Phase A's error fallback). Measure again: it should be well under 200 MB.
7. Run the slice with `zips=all`, dry-run, then `--apply`. That's about 1.4M addresses at 2,000 rows per call, so roughly 700 calls. Run it from a laptop, not Vercel.
8. Measure again. The coverage plan's stop line is 400 MB. If it's over 200 MB, stop and record why before loading anything else.

### C. Boundaries for addresses HCAD doesn't have yet (medium, needs keys)

New streets aren't in HCAD's file yet. Coverage plan 0.5 already answers them from boundaries, but only for layers that are loaded.

1. Load the county ISD layer. It needs HCAD's School shapefile converted to GeoJSON, and `ogr2ogr` or `mapshaper` isn't installed here: `npx mapshaper` works without an install.
2. Load the MUD and water-district layers (`npm run load:boundaries`, `HCAD_MUD` and `HCAD_Water_Districts`) for the whole county, not batch by batch. Bodies without a catalog row are dropped by the route anyway.

### D. `/start` on the real lookup (small to medium, no keys)

The CLAUDE.md rule is to replace demo data piece by piece and not drop the screen, so wire it up instead of redirecting it.

1. `components/prototype/address-form.tsx`: remove the `findJurisdiction()` check. Validate with `validateAddress()` and call `/api/lookup`. Reuse `LookupProvider` by adding it to `app/(prototype)/layout.tsx`, or make one direct `fetch` like the provider does. Show the error codes with the existing `Lookup.errors` messages (`outside_harris`, `not_found`, `rate_limited`, `server_error`).
2. `onboarding.tsx`: hold the lookup response instead of `j`. Step 2's chip shows "Harris County", as `profile.tsx` already does for live data. Step 4 lists the lookup's bodies, using `toBody()` from `lib/prototype/live.ts` or the `/results` list, and keeps the "not confirmed" label when `match === 'census'`.
3. `finish()`: save the profile with the ZIP parsed from the address (or `""`), then go to `/app/use?t=<bodies_token>&onboarding=1` instead of `/app`, so the live data replaces the demo.
4. Demo addresses: swap the Fort Bend one for a Harris County address that has a MUD (for example, one in a loaded Cy-Fair ZIP). Each one should then pass through the real lookup.
5. Leave `lib/prototype/zips.ts` alone for the signed-out demo profile (Maya) and `/api/coach`'s sample items. Both are labeled sample data.
6. Check: keyboard-only through all four steps, errors announced with `role="alert"`, and 390 px with no horizontal scroll.

## 3. How to know it's done

Run each address through `/address` and `/start` on production, and record the `X-Lookup` header (`hcad` or `census`) and the bodies:

- Inside Houston: City Hall (901 Bagby St, 77002), and an address in Kingwood (Houston city, Humble ISD).
- Other cities: Baytown (200 Lee Dr), Pasadena (8060 Spencer Hwy), Tomball, Humble, Seabrook, Katy on the Harris side.
- Unincorporated with a MUD: Cypress, Spring, Atascocita, Crosby, Channelview.
- A street newer than HCAD's file: should give a Census answer, plus "From the district map" for ISD and MUD.
- Outside the county: Sugar Land (Fort Bend), Conroe (Montgomery). Both should give `outside_harris`, not `server_error`.

**Done when:** every in-county address returns `hcad` with its MUD/ISD/college/ESD from the tax record (or `census` only for the new street), the two outside addresses get `outside_harris`, and the database is measured and recorded.

## 4. Open questions for the team

- Who has the Supabase service-role key and DB URL? B and C can't start without them.
- Who owns `/start` (P1 or P5)? D changes their screen.

## Progress log

- 2026-11-10: Drafted from a code read. Nothing was run against Supabase or production. Gap 1's cause is inferred from the migration files and the handoff log, not confirmed.
- 2026-11-10: **Phase A done in code.** `matchParcel()` treats an error from `lookup_hcad_packed` as no answer and asks `lookup_hcad_parcel` (once per request; a legacy error still fails). An error from `lookup_boundary_near` means no "may be in" bodies. 4 new route tests (3 fail without the fix). A3 not done: no dashboard or Vercel access here (`vercel whoami`: logged out; `.env.local` has no service or publishable key), so the cause is still unconfirmed. Production City Hall still returned `server_error` before the fix shipped. A4: goes live with the owner's next push.
- 2026-11-10: **Phase D done.** `/start` validates with `validateAddress()`, calls `/api/lookup` (shared `lib/flow/requestLookup.ts`, also used by `LookupProvider`), shows `Lookup.errors`, lists the lookup's bodies closest-first with the `/results` evidence labels and census note, and finishes at `/app/use?t=…&onboarding=1&step=1`. The Fort Bend demo address became 10707 Mason Rd, 77433. Also dropped `/start?a=<address>` (an address in a URL) and moved focus to each step's heading. Checked in Orca's browser at 390 px: keyboard through all four steps, `role="alert"` error, no horizontal scroll. Steps 2–4 used a stubbed lookup reply, because the local lookup has no Supabase key.
- 2026-12-22: Phase A narrowed after review: only a missing function (`PGRST202`, `42883`) counts as no answer. Any other `lookup_hcad_packed` error gives `server_error`; a `lookup_boundary_near` error is logged (code only) and the lookup goes on without "may be in" bodies. Still to be removed in Phase B6.
