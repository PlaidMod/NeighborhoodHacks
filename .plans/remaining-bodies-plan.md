# Plan: the planned governments that aren't tracked yet

Iarush, Nov 10, 2026. This file proposes work. It doesn't change `Project_Plan.md` or `Technical_Implementation_Plan.md`. Where it disagrees with them or with `.plans/agent-scraper-spec.md`, they win.

## 1. What's missing (checked Nov 10 against `data/bodies.yaml` and `data/sources.yaml`)

| Plan # | Body | In catalog? | Agenda source? | Plan's alert tier |
|---|---|---|---|---|
| 3 | Harris County Flood Control District | yes (`flood_control`) | through Commissioners Court sections (`section_body_map`) | SMS, through Commissioners Court |
| 4 | Port of Houston Authority | yes (`port_houston`) | Commissioners Court sections only; the Port Commission's own meetings aren't scraped | Weekly only |
| 6 | HCC, San Jacinto College, Lee College | HCC only (`hcc_board`) | none | SMS |
| 8 | Regional water authorities (North, West, Central Harris County; North Fort Bend) | no | none | Weekly only |
| 9 | Emergency Services Districts (about 33 HCAD codes, `HC EMERG SRV DIST ###`) | no; the lookup lists them as uncovered | none | SMS |
| 10 | METRO | no | none | Weekly only |
| 11 | HCAD and the Appraisal Review Board | yes (`hcad`) | none needed | One protest-deadline reminder a year |
| — | Six regional bodies (H-GAC TPC, TxDOT Houston, TCEQ, PUC, Subsidence District, SJRA) | yes, `regional_coming_soon` | none, by design | none |

The body types (`esd`, `water_authority`, `port`, `metro`, `hcad`) already exist in `lib/contracts/bodyTypes.ts` and `lib/ingest/catalog.ts`. **No shared-contract change is expected** for phases A–E. Phase F would be one; see there.

## 2. Phases

Each phase follows the district rollout's steps (`.plans/district-coverage-plan.md` §4): catalog → lookup → source → batch check → live lookup check → handoff entry. Verify every URL and vendor by hand before it goes into `sources.yaml`. Every guess below is marked **verify**.

### A. Flood Control and Port: confirm, then fill the gap (small)
1. Run `npm run scrape -- --source hc_commissioners_court` and confirm items land on `flood_control` and `port_houston` through `section_body_map`. If the header text has changed, fix the map.
2. Port Commission meetings: find where Port Houston posts its own agendas (**verify** vendor). If it's a supported adapter, add `port_houston_commission` with `body_id: port_houston`. Keep the plan's tier: weekly only, no SMS.

### B. Community colleges (3 bodies)
1. **HCC:** find its agenda system (**verify**; possibly BoardDocs, which `lib/adapters/boarddocs.ts` handles) and add `hcc_board` to `sources.yaml`.
2. **San Jacinto College** (HCAD code 047) and **Lee College** (046): add catalog rows (`type: college_board`, `sms_eligible: true`), map their HCAD codes in `data/hcad-jurisdiction-map.yaml`, then add sources.
3. Check: the lookup for an address in each district returns that college.

### C. Emergency Services Districts (~33 bodies)
1. Extend `scripts/build-district-catalog.ts` with an ESD batch (`--batch E1`…`E4`, up to 10 each), using `displayHcadName()` for names. Build IDs from names, never codes (`hc_esd_9`).
2. Board facts: **verify** how Harris County ESD commissioners are chosen (Health & Safety Code ch. 775) before writing `elected_or_appointed`. Check `Project_Plan.md` "Facts fixed in earlier revisions" first.
3. Boundaries: **verify** whether the county publishes an ESD layer for `load:boundaries`. Without one, lookup works from HCAD tax codes only.
4. Sources: run `scripts/survey-district-sites.ts` per batch. Many ESDs share the fire department's website; record "no agendas online" with the official notice location where that's true. Nothing is invented.
5. Speak up already defaults to a written comment for ESDs (Project_Plan Speak up rules).

### D. Regional water authorities (4 bodies)
1. Catalog rows with `type: water_authority`, `sms_eligible: false`. **Verify** how each board is chosen.
2. They charge fees, not property taxes, so there are no HCAD codes. Lookup needs boundary polygons (**verify** a source for each; NHCRWA and WHCRWA publish maps). North Fort Bend only matters for addresses in Fort Bend; check the plan's Fort Bend coverage before adding it.
3. Sources: survey each site; add those on a supported adapter.

### E. METRO
1. Catalog row `metro` (`type: metro`, `sms_eligible: false`).
2. Lookup: "inside the service area" needs a boundary (**verify** METRO's published service-area map or an H-GAC layer). Until then, leave it out of the lookup rather than guess.
3. Source: **verify** the board's agenda system and add it.

### F. HCAD protest reminder
1. One alert a year: the protest deadline (May 15, or 30 days after the notice is mailed, whichever is later; **verify** against Tax Code §41.44 and HCAD's site).
2. This needs a new alert kind in the alerts pipeline (tech plan §11). **That's a shared-contract question**: raise it with P3 before building. Not on the agenda-ingest path.

### G. Regional bodies (moving past "coming soon")
Out of scope unless the team decides otherwise: the plan keeps them as names and descriptions with no data. Their current state is in `.plans/regional-bodies-addition-spec.md`. If the team wants agendas later, each one needs its own adapter survey; TCEQ and PUC are statewide and would need item filtering to Houston-area matters.

## 3. Suggested order
A (confirms what's already there) → B (3 bodies, same pattern as school boards) → C (largest, most residents affected) → D → E → F (needs P3).

## 4. Open questions for the team
- Should ESDs count in the "Who governs you?" quiz now? `esd` is already a quiz type.
- Fort Bend coverage for North Fort Bend Water Authority.
- Whether METRO waits for a verified service-area boundary.
- The HCAD reminder's alert kind (P3).

## 5. Progress log
- 2026-11-10: Drafted. Nothing built yet. Plan stress test status for Iarush: check `plan_stress_test.md`.
- 2026-11-10: Phase A done (plan stress test: Iarush done Oct 28).
  - A1: `npm run scrape -- --source hc_commissioners_court` gave 2 meetings (Nov 12, Nov 19) and 345 items. 7 landed on `flood_control` through the "Flood Control District" header, so that mapping works. None landed on `port_houston`. A scan of every Court agenda since June 2025 (73 meetings, Legistar API) found no "Port of Houston Authority" header. The Port's yearly tax-rate hearing and adoption items (Sept 18, 2025; Sept 17, 2026) sit under "Management and Budget", so they land on `commissioners_court`, which sets that tax. Map left unchanged: D10 is header-based, and moving to title matching would be a spec change.
  - A2: The Port Commission posts its own agendas as PDFs at https://porthouston.com/about/public-meetings/agendas-minutes/ (checked Nov 10; our bot user agent gets a 200). It's Port Houston's own WordPress site, not a meeting vendor, and the PDF list loads through a JavaScript folder-library plugin, so it isn't in the page HTML that `llm_extract` reads. No supported adapter fits, so no `port_houston_commission` source was added. `port_houston` stays weekly only, through Commissioners Court.
  - Fixed `port_houston`'s `meeting_info_url` and `source_url` in `data/bodies.yaml`: the old Port page returned 404; they now point at the agendas page above.
- 2026-11-10: A2 follow-up (Iarush asked for a Port reader): the agendas page uses the Document Library Pro plugin, whose documents are public on the WordPress REST API (`/wp-json/wp/v2/dlp_document`, categories 316 regular agendas, 318 special agendas, 315 minutes). New adapter `wp_document_library` (`lib/adapters/wpDocumentLibrary.ts`) reads it: it takes the posted notice for each meeting (not the "Public Book" backup), marks "CANCELLED" notices, reads the time from the notice, and sends the notice PDF to the shared AI extraction. Results mode reads posted minutes. Source `port_houston_commission` added (`body_id: port_houston`, still weekly only). Live scrape found the Nov 10 budget meeting (9:15 a.m., matches the notice) and the cancelled Nov 10 special meeting. Items not extracted: `.env.local` has no `OPENROUTER_API_KEY` and the Gemini key gave none. Migration `20261110120000_wp_document_library_adapter.sql` widens `sources_adapter_check`; not applied.
- 2026-11-10: Phase B partly done. Port rerun skipped: `.env.local` still has no `OPENROUTER_API_KEY`.
  - HCAD codes checked on the jurisdiction list: 046 Lee Jr College District, 047 San Jacinto Jr College District, 048 Houston City College (already mapped).
  - B2: `san_jacinto_college_board` and `lee_college_board` added to the catalog and the code map. Sources: San Jacinto on `llm_extract` (its board page's `MM-DD-YY-board-meeting-agenda.pdf` files; 3 meetings found Sept–Nov, items need an AI key); Lee on `boardbook` org 747 (6 meetings, 62 items Sept–Oct; times match BoardBook).
  - B1 blocked: HCC posts agendas on NovusAgenda (`hcc.novusagenda.com/agendapublic/`), which no adapter reads. Needs a new adapter or the manual adapter (team call).
  - B3 not done: production `/api/lookup` returns `server_error` for every address, and the empty service-role key blocks seeding. After seeding, check 200 Lee Dr, Baytown (046) and 8060 Spencer Hwy, Pasadena (047).
- 2026-11-10: Phase C partly done.
  - C1: ESD batches E1–E4 (31 codes, every `HC EMERG SRV DIST` on HCAD's list) added to `.plans/district-rollout-batches.md`. `build-district-catalog.ts` builds them through `esdBody()` (`lib/ingest/districtCatalog.ts`): IDs `hc_esd_<number>`, `type: esd`, SMS-eligible, tax set by the ESD itself. 31 bodies and codes written to the generated `*.districts.yaml` files. Harris County OCA counts 33 ESDs; the other two aren't on HCAD's list under an ESD name (not reconciled).
  - C2: Harris County OCA (review of ESDs) says commissioners are appointed by Commissioners Court or, in some districts, elected; which applies is per district. Rows say exactly that and nothing more.
  - C3 not done: no county ESD boundary layer was found or loaded (OCA shows coverage maps only). Lookup works from HCAD tax codes.
  - C4: survey run for E1–E4 (`tmp/survey/E*.md`). Sources added on `llm_extract` for ESDs 8, 17, 20, 28, 29, 47, 48 and 80; each scrape (Sept–Dec 2026) found 2–6 meetings with dates from file names. Items not extracted (no AI key). ESD 10 left out: its page names meetings by month only, so dates would be guessed. ESD 20's site was a guessed domain (`hcesd20.org`), and its PDFs name the district. The other 23 have no source and no `no_agendas_online` reason yet: a hand check is needed (ESDs 1 and 2 have no known site; 9, 16 and 24 failed to load; 13 returned 403). `check-district-batch.ts`: 8 pass, 23 fail on the source step; database steps skipped (no Supabase keys).
  - Fixed `survey-district-sites.ts`, which crashed on `district-sites.yaml` rows that have no website.
- 2026-12-22: Phase C, item C4 done as far as the sites allow: 27 ESDs have a source, 1 has a `no_agendas_online` reason, 3 are pending.
  - Nov 11 work (not logged then): the `duda_collection` adapter for ESDs sharing one site vendor, migration `20261111120000` (not applied), a full-host option in the Diligent adapter, and sources for ESDs 1, 3, 4, 5, 7, 11, 14, 15, 16, 25 and 75. Reviewed on Dec 22; fixes are in the handoff entry of that date.
  - Meetings found for Sept 1–Dec 31, 2026 (no items, no AI key). Nov 11 sources: ESD 1: 4, ESD 3: 8, ESD 4: 7 (1 cancelled), ESD 5: 4, ESD 7: 3, ESD 11: 4, ESD 14: 4, ESD 15: 4, ESD 16: 7 (3 cancelled), ESD 25: 4, ESD 75: 4. New sources: ESD 6: 1, ESD 9: 9 (1 cancelled), ESD 10: 5, ESD 13: 4, ESD 21: 8, ESD 46: 3, ESD 50: 8, ESD 60: 4.
  - Follow-up the same day: `llm_extract` keeps a named regular and a named special meeting on one date (ESDs 1 and 9 gain one each), and the shared link-discovery changes were compared with the committed version on 100 older sources. Results are in the handoff entry.
  - ESD 10: titles give only a month, but each agenda PDF's name has the full date, and the notices checked agree with it. A PDF without a full date is skipped.
  - ESD 19: hcesd19.org has no meetings, agendas or notices; reason recorded in `data/district-sites.yaml`.
  - Pending: ESD 2 (hcesd2.org is disabled, no other site found), ESD 12 (hcesd12.net/meeting-agendas/ uses the WP File Download plugin, which no adapter reads), ESD 24 (hcesd24.org gives a 404 and an expired certificate).
  - Still open: C3 (no ESD boundary layer), seeding and the live lookup check (no Supabase keys).
- 2026-12-22: B1 checked, nothing built. HCC's agendas page says it "is transitioning to a new Board meeting management platform", and its NovusAgenda iframe is commented out. `hcc.novusagenda.com` timed out from this network in curl and in Orca's browser. No new platform is linked or was found by search, so `hcc_board` has no source. Next: recheck https://www.hccs.edu/about-us/board-of-trustees/meeting-agendas--minutes/ for the new link before choosing an adapter.
- 2026-12-22: Phases D and E partly done. Catalog, three sources and the lookup authority rule are in; **no boundary is wired into the loader yet**, so none of the five can appear in a lookup.
  - Boundaries found (compared on a ~100 m grid; nothing saved in the repo):
    - `nhcrwa`: its own layer, https://services7.arcgis.com/J4DUhTE5Ib36d1gd/arcgis/rest/services/NHCRWA_boundary/FeatureServer/3 (11 features, edited Apr 2026, 346 sq mi). The City of Houston's copy differs by 0.5 sq mi.
    - `whcrwa`: Harris-Galveston Subsidence District layer, https://services8.arcgis.com/7yRcAUzp7kyx5Z0i/arcgis/rest/services/WaterAuthorities/FeatureServer/0, **OBJECTID 37, 40 and 41 only**. Those match the authority's Aug 2026 map (whcrwa.com/wp-content/uploads/2026/10/WHCRWA-Boundary.pdf). OBJECTID 38, 39 and 42, near Humble and Greenspoint, are not on that map at all: leave them out. Houston's copy is off by about 4 sq mi each way.
    - `chcrwa`: same Subsidence District layer, NAME = 'CHCRWA'. Matches the county polygons of its 11 member districts within 0.3 sq mi.
    - `nfbwa`: layer 1 ("NFBWA Boundary") of the map service behind the official map on nfbwa.com, https://utility.arcgis.com/usrsvcs/servers/ec1639591e7e46a5849d6b49a3d386c4/rest/services/External_Client/NFBWA_Surface_Connections/MapServer/1. About 1.8 of its 141 sq mi fall in Harris County.
    - `metro`: METRO's own layer, https://services5.arcgis.com/p8QKnlioaN3sruqA/arcgis/rest/services/METRO_transit_layers/FeatureServer/6 (edited Mar 2026). **Trap:** its GeoJSON export returns the 90 holes (excluded areas, about 80 sq mi) as separate polygons. Loaded as is, excluded areas would count as inside. Rebuild the holes first; the area is then 1,306.9 sq mi against the layer's own 1,306.84.
    - TCEQ's server (gisweb.tceq.texas.gov) returned HTTP 522 on every try, so it wasn't compared.
  - Loader work left: `load-boundaries.ts` only maps HCAD codes, requires EPSG:2278 as the source (the Subsidence District layer is 3857) and rejects features outside its Houston-area bounds, so query the Subsidence District layer by authority. In `/api/lookup`, the 50 m "may be in" rule also covers `water_authority`: exclude `nfbwa`, which should appear only when truly inside. Then test sample points inside and outside.
  - Sources: `nhcrwa`, `whcrwa`, `chcrwa` on `llm_extract`. Each page shows only current agendas, so Sept 1–Dec 31 gave 1 meeting each.
  - `nfbwa`: no source. Its page had no agendas posted; an Apr 2026 archived copy linked `/uploads/files/general/Agenda-04.22.26-NFBWA.pdf`, so `llm_extract` should fit. Recheck before the January meeting.
  - `metro`: no source. Agendas are on ridemetro.granicus.com, whose robots.txt disallows all bots, and no adapter reads Granicus.
- 2026-12-22: Phases D and E, boundaries wired and dry-run (replaces "no boundary is wired" and "Loader work left" above). Nothing is loaded: no Supabase keys.
  - `nhcrwa`: 11 polygons, 1 hole, 345.9 sq mi. `whcrwa`: 3 polygons, 7 holes, 225.1. `chcrwa`: 16 polygons, 2 holes, 7.6. `nfbwa`: 1 polygon, 2 holes, 141.1. `metro`: 12 polygons, 92 holes, 1,308.6. Each is within 1% of the source's own figure.
  - Sample points (31 in all, in `data/boundary-sources.yaml`) are Census geocodes of city halls and the Klein ISD office, plus points in county MUD polygons. METRO leaves out Pasadena, Baytown, Deer Park, Tomball and Jersey Village, matching its member-city list. North Fort Bend covers Cinco MUDs 6 and 9 in Harris County, and a second official layer agrees.
  - METRO and Central Harris have rings that touch themselves at a corner, which PostGIS refuses; the loader splits them. The result has the same area as the layers' own ring data (difference 0.0 sq mi).
  - The 50 m "may be in" rule no longer covers any water authority, not only `nfbwa`: their boundary is the authority, and that label says to check a tax bill they aren't on.
  - METRO's one-cent sales tax is confirmed on ridemetro.org.
  - Still open: loading and live lookup checks (keys), and agenda sources for `nfbwa` and `metro`.
- 2026-12-22: Phase F done except loading. No new alert kind was needed: `protest_deadline` already existed, but nothing wrote the `protest` row it reads.
  - Row added in `data/deadlines.yaml`, loaded by the new `npm run seed:deadlines -- --apply` (after `seed:bodies`). **Not loaded: no Supabase keys.**
  - Rule: the later of May 15 or the 30th day after the notice is delivered (Tax Code §41.44(a)(1)); a mailed notice counts as delivered when mailed (§1.07(c)). The Comptroller's calendar and HCAD's site agree on May 15. HCAD hasn't posted a 2027 date.
  - May 15, 2027 is a Saturday, so filing on Monday, May 17 is still on time (§1.06). The row keeps May 15, the earlier date.
  - The copy now gives both dates and says to check the notice. A plain date was also being read as UTC, which would have shown May 14 and sent the reminder a day early; fixed.
  - Open: `alerts_sent` allows one `protest_deadline` per user, ever, so anyone reminded in 2027 gets nothing in 2028. Fixing that changes the alert contract (P3).
- 2026-12-22: Independent review fixes (details in the handoff entry of that date).
  - **ESD totals:** still 27 with a source, 1 `no_agendas_online`, 3 pending, but ESD 80's source had been finding nothing since its site changed. On `duda_collection` it finds 4 meetings for Sept 1–Dec 31, so all 27 now return meetings. ESD 20's count is unchanged at 3; Sept 10 now uses the regular agenda.
  - San Jacinto's special meetings are typed special (Dec 2 and 4).
  - Correction to Phase F's open point: once migration `20261028210000` is applied, `alerts_sent` rows are deleted after 90 days, so the reminder isn't limited to one per user, ever.
