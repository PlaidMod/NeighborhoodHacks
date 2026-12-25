# PlaidMod: finish and deploy ShowUp HTX

Written Dec 25, 2026. The code is done and live. What's left is **database work that needs your Supabase, Vercel and OpenRouter access.** Do the parts in order. Parts 1–3 matter most.

| Part | What it does | Needed? |
|---|---|---|
| 1. Apply database updates | Gets the site collecting agendas again | **Yes, first** |
| 2. Load the new governments | Adds ESDs, colleges, water authorities, METRO and the HCAD deadline | Yes |
| 3. Load the boundary maps | Lets water authorities and METRO show up for an address | Yes |
| 4. Load every Harris County address | Exact answers for the whole county, not just 30 ZIP codes | Yes, but it can wait a day |
| 5. Turn on the daily cleanup | Keeps the database from filling up | Yes, after part 1 |
| 6. Final check | Confirms it all works | Yes |

## What works now and what doesn't (checked Dec 25)

- **Works:** the site is up, and address lookup answers again. City Hall (901 Bagby St) gets a full match.
- **Broken:** no new agendas since **Nov 3**. The "Ingest agendas" job fails on every run.
- **Likely cause:** the database only accepts source types it knows about. The code has newer types, and the database updates that allow them were never applied. Every one of the job's 6 groups contains at least one of those types, so all 6 fail. Part 1 should fix this. If it doesn't, the Vercel logs will say why.

## Before you start (10 minutes)

1. On Windows, use **Git Bash** for the commands below, not PowerShell. You need Node 22 or later and the GitHub CLI (`gh auth login`).
2. Get the latest code, from the repo's root folder:
   ```bash
   git checkout main
   git pull
   npm ci
   ```
3. Your `.env.local` needs real values for `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API Keys → Secret keys). Never commit this file or paste keys into a chat.
4. In Vercel → project `showup-htx` → Settings → Environment Variables, check that Production has:
   - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `OPENROUTER_API_KEY` (without it, most sources find meetings but no agenda items)
   - `CRON_SECRET` (the same value as the GitHub repo secret `CRON_SECRET`)
   - `BODIES_TOKEN_SECRET`, `IP_HASH_SECRET`, `ADMIN_EMAILS`
   - `SITE_URL` = `https://showup-htx-six.vercel.app`
   - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (browser notifications)
   - `DEMO_MODE` is `false` or missing

   If you change any of these, redeploy (Deployments → newest → Redeploy). Changes don't apply until you do. Don't replace `BODIES_TOKEN_SECRET` or the `VAPID_*` keys if they already have values: that breaks saved links and notification sign-ups.
5. **Set a spending limit on the OpenRouter key** (openrouter.ai → Keys). There are now 370 sources, up from a handful in October, and nobody has estimated the AI cost yet.

---

## Part 1: Apply the database updates (15 minutes)

1. Open Supabase → project `showup-htx` → **SQL Editor**. If the project is paused, restore it first.
2. See what's already applied. Run:
   ```sql
   select
     to_regclass('public.hcad_addresses') is not null as packing_applied,
     (select pg_get_constraintdef(oid) from pg_constraint where conname = 'sources_adapter_check') as allowed_types;
   ```
3. Run these files from `supabase/migrations/`, **in this order**. Open each one, copy all of it into a new query, and press Run. Wait for "Success" before the next.

   | # | File | Skip it if |
   |---|---|---|
   | 1 | `20261028210000_district_packing.sql` | `packing_applied` was `true` |
   | 2 | `20261028230000_diligent_adapter.sql` | `allowed_types` already lists `diligent` |
   | 3 | `20261029010000_utilitytaxservice_adapter.sql` | it already lists `utilitytaxservice` |
   | 4 | `20261110120000_wp_document_library_adapter.sql` | it already lists `wp_document_library` |
   | 5 | `20261111120000_duda_collection_adapter.sql` | it already lists `duda_collection` |

   None of these deletes any data. If one fails, stop and send the exact error to Iarush.
4. Tell Supabase's API about the new functions:
   ```sql
   notify pgrst, 'reload schema';
   ```
5. Run the check from step 2 again. `packing_applied` should be `true`, and `allowed_types` should include `duda_collection`.
6. Start the agenda job: GitHub → Actions → **Ingest agendas** → Run workflow, with both boxes blank. Or run `gh workflow run ingest.yml`.

**Done when:** all 6 jobs are green, which can take about 10 minutes. Green means the job ran. One district's website being down won't turn it red.

**If it's still red:** open Vercel → Logs, filter to `/api/cron/ingest`, and read the newest error. "Missing environment variable" means go back to "Before you start," step 4. For anything else, send the error to Iarush.

**Filling in takes days.** Each run reads at most 12 new AI agendas, and lately GitHub has started only about 3 runs a day. Expect a week or two for all the sources. You can start extra runs by hand.

---

## Part 2: Load the new governments (5 minutes)

Run these one at a time. The `--check` versions change nothing.

```bash
npm run seed:bodies -- --check
npm run seed:hcad-jurisdictions -- --check
npm run seed:deadlines -- --check
```

Expected: 575 governments, 563 tax-code mappings and 1 deadline. Then save them, **in this order**:

```bash
npm run seed:bodies -- --apply
npm run seed:hcad-jurisdictions -- --apply
npm run seed:deadlines -- --apply
```

It's safe to run these again. They update rows instead of duplicating them.

---

## Part 3: Load the water authority and METRO maps (10 minutes)

1. Download the four official map files:
   ```bash
   mkdir -p tmp/scratch/hcad
   Q='query?where=1%3D1&outFields=*&outSR=4326&f=geojson'
   NH=https://services7.arcgis.com/J4DUhTE5Ib36d1gd/arcgis/rest/services/NHCRWA_boundary/FeatureServer/3
   HG=https://services8.arcgis.com/7yRcAUzp7kyx5Z0i/arcgis/rest/services/WaterAuthorities/FeatureServer/0
   NF=https://utility.arcgis.com/usrsvcs/servers/ec1639591e7e46a5849d6b49a3d386c4/rest/services/External_Client/NFBWA_Surface_Connections/MapServer/1
   ME=https://services5.arcgis.com/p8QKnlioaN3sruqA/arcgis/rest/services/METRO_transit_layers/FeatureServer/6

   curl -f -o tmp/scratch/hcad/NHCRWA_Boundary.geojson "$NH/$Q"
   curl -f -o tmp/scratch/hcad/NFBWA_Boundary.geojson "$NF/$Q"
   curl -f -o tmp/scratch/hcad/METRO_Service_Area.geojson "$ME/$Q"
   curl -f -G -o tmp/scratch/hcad/HGSD_WaterAuthorities.geojson "$HG/query" \
     --data-urlencode "where=NAME IN ('WHCRWA','CHCRWA')" -d "outFields=*&outSR=4326&f=geojson"
   ```
2. Test them. This changes nothing. Each should say its sample points match:
   ```bash
   npm run load:boundaries -- --input tmp/scratch/hcad/NHCRWA_Boundary.geojson --layer NHCRWA_Boundary --source-year 2026
   npm run load:boundaries -- --input tmp/scratch/hcad/HGSD_WaterAuthorities.geojson --layer HGSD_WaterAuthorities --source-year 2023
   npm run load:boundaries -- --input tmp/scratch/hcad/NFBWA_Boundary.geojson --layer NFBWA_Boundary --source-year 2026
   npm run load:boundaries -- --input tmp/scratch/hcad/METRO_Service_Area.geojson --layer METRO_Service_Area --source-year 2026
   ```
   If one refuses, the official map has changed. Skip that file and tell Iarush; don't force it.
3. Save them. Use the same terminal window, so `$NH` and the others are still set:
   ```bash
   npm run load:boundaries -- --input tmp/scratch/hcad/NHCRWA_Boundary.geojson --layer NHCRWA_Boundary --source-year 2026 --source-url "$NH" --apply
   npm run load:boundaries -- --input tmp/scratch/hcad/HGSD_WaterAuthorities.geojson --layer HGSD_WaterAuthorities --source-year 2023 --source-url "$HG" --apply
   npm run load:boundaries -- --input tmp/scratch/hcad/NFBWA_Boundary.geojson --layer NFBWA_Boundary --source-year 2026 --source-url "$NF" --apply
   npm run load:boundaries -- --input tmp/scratch/hcad/METRO_Service_Area.geojson --layer METRO_Service_Area --source-year 2026 --source-url "$ME" --apply
   ```

**Done when:** looking up 901 Bagby St, Houston on the site lists METRO.

---

## Part 4: Load every Harris County address (1–2 hours)

Only about 30 ZIP codes have exact tax records now. Other addresses get a partial answer or "not found."

> **Warning: follow this order.** The database was at 435 MB of its 500 MB limit in October, and above 500 MB it becomes read-only. Step 5 frees the space that step 6 needs.

1. Check the size. **If it's over 460 MB, stop and tell Iarush.**
   ```sql
   select pg_size_pretty(sum(pg_database_size(datname))) from pg_database;
   ```
2. Map one missing tax code. In `data/hcad-jurisdiction-map.yaml`, add this under `mappings:`. It's the former North Forest ISD area, now part of Houston ISD. Without it, those addresses won't show the HISD board.
   ```yaml
     - code: '012'
       source_name: HOUSTON ISD (FORMERLY NFISD)
       body_id: hisd_board
   ```
   Then run `npm run seed:hcad-jurisdictions -- --apply`, and commit the change.
3. Load the same 30 ZIP codes into the new, smaller tables:
   ```bash
   gh workflow run hcad-slice.yml -f year=2026 -f zips=77002,77003,77004,77006,77007,77008,77019,77021,77098,77433,77009,77011,77018,77023,77025,77027,77030,77054,77056,77096,77065,77070,77095,77429,77020,77022,77026,77040,77041,77064
   gh run list --workflow hcad-slice.yml --limit 1     # wait for "completed success", and copy the run ID
   gh run download <run ID> -n hcad-slice-2026 -D tmp/scratch/hcad/slice-30
   npm run load:hcad -- --input tmp/scratch/hcad/slice-30 --source-year 2026
   npm run load:hcad -- --input tmp/scratch/hcad/slice-30 --source-year 2026 --source-url https://hcad.org/pdata/pdata-property-downloads.html --apply
   ```
4. Compare the old and new tables on 200 random addresses:
   ```sql
   with sample as (
     select site_address_norm as a from public.hcad_parcels group by 1 order by random() limit 200
   ), compared as (
     select a,
       (select array_agg(distinct array_to_string(o.jurisdiction_codes, ',')) from public.lookup_hcad_parcel(a) as o) as old_codes,
       (select array_agg(distinct array_to_string(n.jurisdiction_codes, ',')) from public.lookup_hcad_packed(a) as n) as new_codes
     from sample
   )
   select count(*) as checked, count(*) filter (where old_codes is distinct from new_codes) as different from compared;
   ```
   `different` should be 0, or a few if HCAD updated its records since October. **If it's more than 5, stop and tell Iarush.** Don't do step 5.
5. **This deletes data.** Empty the old address tables, only after step 4 passes. The new tables have replaced them, and the data can be downloaded from HCAD again.
   ```sql
   truncate table public.hcad_jurisdictions, public.hcad_parcels;
   ```
   Empty them; **don't drop them.** The site's code still calls the old lookup function, and dropping the tables would break lookups.

   Run the size query again. It should be far smaller. If it's still over 200 MB, stop and tell Iarush.
6. Load the whole county:
   ```bash
   gh workflow run hcad-slice.yml -f year=2026 -f zips=all
   gh run list --workflow hcad-slice.yml --limit 1     # wait for "completed success", and copy the run ID
   gh run download <run ID> -n hcad-slice-2026 -D tmp/scratch/hcad/slice-all
   export NODE_OPTIONS=--max-old-space-size=8192
   npm run load:hcad -- --input tmp/scratch/hcad/slice-all --source-year 2026
   npm run load:hcad -- --input tmp/scratch/hcad/slice-all --source-year 2026 --source-url https://hcad.org/pdata/pdata-property-downloads.html --apply
   ```
   Keep the laptop awake. If it stops partway, run the last command again; it's safe to repeat.
7. Check the size once more and write it in `agent_handoff.md`. We expect 100–200 MB in total. The team's limit is 400 MB.

The whole-county load has never been run, so its time and size are estimates.

---

## Part 5: Turn on the daily cleanup (5 minutes)

The Housekeeping job has never run, because its file has a formatting mistake. Do this after part 1.

**What it deletes, every day:** rate-limit and queued-alert rows older than 7 days, sent-alert records older than 90 days, and admin notices acknowledged more than 90 days ago. It also moves agenda items older than 8 months into file storage, and removes stored agenda text after 24 months. This is the team's plan from `.plans/district-coverage-plan.md` §2.

1. In `.github/workflows/housekeeping.yml`, replace the last line (`run: curl ...`) with these two, keeping the indentation:
   ```yaml
           run: |
             curl -fsS --max-time 310 -H "Authorization: Bearer ${CRON_SECRET}" "${APP_URL}/api/cron/housekeeping"
   ```
2. Commit and push to `main`.
3. Run it once: `gh workflow run housekeeping.yml`. It should turn green.

Leave **Ingest agendas** on as well. Its file still says to turn it off after the hackathon, but the site needs it.

---

## Part 6: Final check (10 minutes)

Look these up at https://showup-htx-six.vercel.app/address:

| Address | Expected |
|---|---|
| 901 Bagby St, Houston 77002 | City Council, HISD, HCC, METRO |
| 10707 Mason Rd, Cypress 77433 | CFISD, Lone Star College and its water district |
| 200 Lee Dr, Baytown 77520 | Lee College (after part 4), and **no** METRO |
| 8060 Spencer Hwy, Pasadena 77505 | San Jacinto College (after part 4; "not found" today), and **no** METRO |
| An address in Sugar Land | A message that it's outside Harris County |

- [ ] All 6 "Ingest agendas" jobs are green, and a scheduled run the next day is too
- [ ] "Housekeeping" is green
- [ ] The addresses above look right
- [ ] A few government pages show meetings dated after Nov 3
- [ ] `/admin` opens, and its review list has been checked for new items
- [ ] OpenRouter spending looks reasonable after the first day
- [ ] Database size is written down
- [ ] An entry is added at the top of `agent_handoff.md`

## What will still be missing

These aren't mistakes, and nothing here fixes them:

- **Houston City College:** it's switching agenda websites and hasn't linked the new one yet.
- **METRO:** its agenda website doesn't allow bots. **North Fort Bend Water Authority** posts no agendas online. Both still appear in lookups.
- **ESDs 2, 12 and 24:** no website we can read. **ESD 19** posts none online.
- **Some MUD pages** were reset for 2027. Recheck them after January 12.
- **Text messages** stay off. Alerts are browser notifications.
- **The HCAD deadline reminder** goes out on one day only, May 8, 2027. Check that the alerts job ran that day.

## If something goes wrong

- **The site breaks after a push:** Vercel → Deployments → the last good one → Instant Rollback. This doesn't undo database changes.
- **A command fails:** copy the exact error to Iarush, without any keys. Don't move on to the next part if this one isn't done.
- **More detail:** `docs/p1-data-loading.md` (data loading) and the newest entries in `agent_handoff.md`.
