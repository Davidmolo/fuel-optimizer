# End-to-end case study: zero intersection between live Trimble trips and OpenRoad `alk_trip_id`

> **Authoritative record (Dec 3, 2026):** `backend/scripts/e2e-zero-match-case-study-output.json` — **`consolidatedRecord`** + **`openRoadSpecGapClosure`**. **API exhaustiveness table:** `Docs/OPENROAD_ALK_E2E_API_EXHAUSTIVE_AUDIT.md`. §§1–7 = Nov 19 narrative; §9–10 = history; **§11 = Dec 3 rerun.**

**Collector script:** `backend/scripts/e2e-zero-match-case-study-live.ts`  
**Spec gap script:** `backend/scripts/full-spec-alk-investigation.ts`

**Latest collector (UTC):** `2026-12-03T16:27:14.747Z`  
**Latest spec gap closure (UTC):** `2026-12-03T16:54:53.446Z`

---

## 1. Purpose

Determine whether active OpenRoad loads can be matched to **live** CoPilot/Trimble tablet trips using OpenRoad External API `driver_routes.alk_trip_id`, with GPS 2-mile fallback when the alk path fails.

This case study answers:

- Do **live** tablet `alkTripId` values appear on any active load’s `driver_routes` legs?
- Does production matching (alk first, live status gate, then GPS) produce matches on **fresh** API data?
- Is the earlier “zero match” root cause (**last-planned OpenRoad id vs newer live tablet trip**) reproducible without Mongo?

---

## Important: two directions (do not confuse)

**“All trips found” applies only OpenRoad → Trimble, not Trimble → OpenRoad.**

| Direction | Question | What happened in this run |
|-----------|----------|---------------------------|
| **OpenRoad → Trimble** | Does each OpenRoad `alk_trip_id` resolve in Trimble `GET /trip/{id}`? | **Yes:** **78 / 78** ids were found. **Every** record returned Trimble status **`Planned`**. **None** were `InProgress`, `Dispatched`, or `ReceivedByClient`. The matcher’s **live gate** therefore rejected all **78** alk-path attempts (`Planned` is not a live status). |
| **Trimble (live) → OpenRoad** | Does each **live** tablet `alkTripId` appear as `alk_trip_id` on any **active** load (`driver_routes`, any leg)? | **No:** **0** of **15** live Trimble trip ids (other runs: **12–14**) appeared on the **~79** active loads that carry an OpenRoad `alk_trip_id`. Live trips and OpenRoad-stored ids are **different id values**, not “every Trimble trip matching a load.” |

Do **not** read “78/78 found in Trimble” as “78 loads matched a live CoPilot trip.” Found in Trimble means the **planned** trip exists; **matching** requires a **live** status (or GPS fallback).

---

## 2. Methodology

### 2.1 Live pulls (included)

| Source | Calls |
|--------|--------|
| **OpenRoad** | `GET /loads` (active statuses), `GET /driver_routes` for all active load ids, `GET /assignments` (Truck), `GET /trucks` (active) |
| **Trimble** | `GET /trips/search` per dispatchable tablet (4 pages × 25, live statuses only), `GET /trip/{alkTripId}` for **every** distinct OpenRoad leg id and **every** live tablet id |

**Truck unit resolution:** `assignment_id` → OpenRoad truck `unit` via `/trucks` (not raw `assignment_unit` when equipment is embedded).

**Tablet list for Trimble search:** `Docs/Assets-v2.csv` — **Activated** rows with **TripManagement** only. Used solely to obtain `tspDriverId` values for API calls (not compared against OpenRoad ids).

**Matching logic (same as production):**

1. Primary path: `pickOpenRoadAlkTripId` on fresh `driver_routes` for the load’s primary driver → `GET /trip/{id}` → accept only `InProgress`, `Dispatched`, `ReceivedByClient`.
2. Fallback: live trips on assigned tablet → 2-mile GPS match on load destinations.

### 2.2 Excluded (not used as inputs)

- MongoDB (`TmsLoad`, fleet sync, stored `openroadAlkTripId`, cached `trimbleTrip`)
- Prior audit JSON / sync timestamps as comparison inputs

### 2.3 Timestamps on Trimble records

Trimble `GET /trip` responses in this integration expose `tripDuration` / `tripDriveDuration`, `tspDriverId`, `tmsTripId`, and stop count — **not** a dedicated `plannedAt` / `startedAt` field in our typed client. Evidence for “planned vs live” is therefore **tripStatus** plus id set comparison, not wall-clock alignment.

---

## 3. Results (fresh run)

### 3.1 Population

| Metric | Value |
|--------|------:|
| Active OpenRoad loads | **94** |
| `driver_routes` legs with `alk_trip_id` | **78** |
| Unique OpenRoad `alk_trip_id` values (all legs) | **78** |
| Loads with primary-driver `alk_trip_id` | **77** |
| Loads with no primary `alk_trip_id` | **17** |
| Live Trimble trips on fleet (search) | **15** |
| Dispatchable tablets searched (CSV) | **45** |

### 3.2 Set intersection (core zero-match check)

| Check | Result |
|-------|--------:|
| Live Trimble `alkTripId` ∩ OpenRoad leg ids (any leg) | **0** |
| Live Trimble `alkTripId` ∩ primary-driver OpenRoad ids | **0** |

**Format:** All ids are **9-digit numeric strings** on both sides; **no** prefix, encoding, or alternate bridge id.

### 3.3 Trimble status of OpenRoad-sourced ids (OpenRoad → Trimble only)

Each of the **78** OpenRoad `alk_trip_id` values was fetched from Trimble (see **§ Important: two directions** — this is not the live-tablet → OpenRoad leg check):

| Trimble `tripStatus` | Count |
|----------------------|------:|
| **Planned** | **78** |
| InProgress / Dispatched / ReceivedByClient | **0** |

All **15** live tablet trips: **InProgress** (per search + `GET /trip` confirmation).

### 3.4 End-to-end matching (fresh inputs)

| Outcome | Count |
|---------|------:|
| Matched via OpenRoad `alk_trip_id` (live gate) | **0** |
| Matched via GPS fallback | **1** |
| No match | **93** |

**GPS match example:**

| Field | Value |
|-------|--------|
| Load | **2436722** (`en_route_to_consignee`) |
| Truck unit | **237** |
| OpenRoad primary `alk_trip_id` | **335459783** (Trimble **Planned**) |
| Matched live trip | **335484472** (**InProgress**) |

### 3.5 Live Trimble trip ids (fleet scan)

```
335122610, 335193915, 335687424, 335727787, 335484472, 335716530,
334625765, 335711384, 335358201, 335139384, 335133432, 335477707,
335725979, 335116179, 335382378
```

---

## 4. Root cause (with evidence)

**Root cause:** OpenRoad `driver_routes.alk_trip_id` is the **last planned** CoPilot trip for that driver leg (per OpenRoad External API spec). Tablets often execute a **different, newer** trip record (`InProgress`). The identifiers are the same **type** (`alkTripId`) but **different values** at the same time — so exact intersection is empty and the alk-path matcher correctly returns zero until OpenRoad’s stored id matches a **live** Trimble status.

| Evidence | Observation |
|----------|-------------|
| Intersection | **0 / 15** live ids appear on **any** of **78** OpenRoad leg ids |
| OpenRoad ids in Trimble | **78 / 78** → **`Planned`** |
| Live ids in Trimble | **15 / 15** → **`InProgress`** |
| Not a format bug | Same 9-digit numeric `alkTripId`; `tmsTripId` is internal guid (`{uuid}_1`), not used by OpenRoad |
| Spec | `Docs/OpenRoad TMS External API Spec_11182026.txt`: `alk_trip_id` = trip route planner **last planned** for leg; replan → new id |

**Reproduced on fresh data:** `rootCauseReproduced: true` in collector output.

---

## 5. Unit / truck examples (live vs OpenRoad on same unit)

| Truck unit | Live tablet `alkTripId` | Status | Active load(s) on unit | OpenRoad primary `alk_trip_id` | Match? |
|------------|-------------------------|--------|-------------------------|--------------------------------|--------|
| **243** | **335122610** | InProgress | *(none in active set)* | — | — |
| **262** | **335193915** | InProgress | 2431133 | **335144551** | No |
| **246** | **335687424** | InProgress | 2437773 | **335539534** | No |
| **192** | **335727787** | InProgress | 2436288 | **335428268** | No |
| **237** | **335484472** | InProgress | 2436722 | **335459783** | No (GPS matched live id) |
| **210** | **335716530** | InProgress | 2437567, 2431473 | **335703632**, **335534366** | No |
| **250** | **335711384** | InProgress | 2439505 | **335695478** | No |

**Truck 243:** Live trip **335122610** with no active OpenRoad load on unit — illustrates live tablet activity **not** reflected on current active load rows.

**Truck 237:** Same unit, same load window — OpenRoad still points at **planned** **335459783** while tablet runs **335484472** (GPS picks live trip).

### Sample live trip record (Trimble `GET /trip`)

| alkTripId | tripStatus | truckUnit | tspDriverId | tmsTripId | tripDurationMinutes | stops |
|-----------|------------|-----------|-------------|-----------|---------------------|-------|
| 335122610 | InProgress | 243 | 1000 | `88f379fefdde461f9139b13796514b2c_1` | 30.48 | 1 |
| 335484472 | InProgress | 237 | 1010 | `55b8b2a4e0c34bc786564e1a1a0921d1_1` | 1193.7 | 2 |

### Sample OpenRoad-sourced id (Trimble `GET /trip`)

| alkTripId | tripStatus | tspDriverId (on trip) | tripDurationMinutes | stops |
|-----------|------------|------------------------|---------------------|-------|
| 335706326 | **Planned** | null | 475.9 | 3 |
| 335695478 | **Planned** | 1024 (unit **250**) | 1253.6 | 3 |

OpenRoad id **335695478** is planned for unit **250**’s load **2439505**; live on unit **250** at scan time was **335711384**.

---

## 6. Conclusion

1. **Zero intersection holds** on fully live data: **15** live Trimble trips vs **78** OpenRoad leg ids → **0** shared ids.
2. **Zero alk-path E2E matches** is expected: OpenRoad ids resolve to **Planned**; matcher requires **live** statuses.
3. **Root cause is confirmed:** not caching, not id format, not a missing mapping layer — **planned vs executing trip** on the same `alkTripId` namespace, plus replan/queue effects.
4. **GPS fallback remains necessary** when OpenRoad’s planned id lags the tablet (1 match in this run).
5. **Product / integration implications:** treat OpenRoad `alk_trip_id` as **“last planned route id for the leg”** until OpenRoad and Trimble statuses align; for Send, either sync more frequently after replan, accept `Planned` under a defined policy, or rely on GPS/live search for the tablet’s current trip.

---

## 7. Re-run

From `backend/`:

```bash
$env:APP_ENV='local'; npx tsx scripts/e2e-zero-match-case-study-live.ts
```

Writes/updates `backend/scripts/e2e-zero-match-case-study-output.json`.

**Related:** `Docs/FRESH_ALK_MATCH_E2E_RESULTS.md` (earlier audits same day).

---

## 8. Full spec-aware pass (Gedas + OpenRoad External API)

**Run (UTC):** `2026-11-19T18:56:00.416Z`  
**Script / JSON:** `backend/scripts/full-spec-alk-investigation.ts` → `backend/scripts/full-spec-alk-investigation-output.json`  
**Inputs:** Live OpenRoad Ext v1 + Trimble only (no Mongo).

### Summary counts by step

| Step | Spec surface | Result |
|------|----------------|--------|
| **(1) Reverse `alk_trip_id`** | `GET /driver_routes?alk_trip_id=<id>` for each **14** live Trimble ids | **0 / 14** found (`count: 0`, empty `rows`) — **none** on active OpenRoad legs |
| **(2) Replan history** | `GET /loads/:load_id/change_logs?record_type=DriverRoute` for **94** active loads | **0** HTTP errors; **432** `alk_trip_id` change entries (create/update/destroy); sample shows rapid replan (e.g. load **2440890**: `335761938` destroyed → `335761981` within seconds) |
| **(3) Incremental** | `updated_at[gte]` last 24h on `/loads` and `/driver_routes` | **65** loads updated (page 1 `meta.total`); **89** driver routes updated in window (first page; see JSON) |
| **(4) Path vs GPS** | `GET /driver_route_paths?driver_route_id=` vs 2‑mile rule on Trimble **stops** | **35/35** paths OK; **2** live‑tablet stop GPS matches; **35** loads match via **OpenRoad planned path** geometry; **33** loads match path-only (no live stop match). **Does not** pair live `alkTripId` to OpenRoad id |
| **(5) DriverRoute fields** | `loaded_miles`, `empty_miles`, `duration_*`, `route_type`, `destination_*_id`, `created_at`, `updated_at`, leg `id` | Returned on legs (25+ samples in JSON); `updated_at` on legs aligns with replan churn in change logs |
| **(6) State reports** | `GET /driver_route_state_reports?driver_route_id=` | **20/20** OK; IFTA state mileage rows returned (sample in JSON) |
| **(7) Live gate** | Trimble `GET /trip/{id}` for **77** primary OpenRoad ids | **0** live (`InProgress`/`Dispatched`/`ReceivedByClient`); intersection with live fleet ids **0** |

### Verdict (alk_trip_id linkage to **live** tablet trip)

**No live Trimble trip matches an active OpenRoad load via `alk_trip_id` by any id-based method** (intersection, reverse lookup, or live-gated primary path).

| Method | Matches to live tablet / active load `alk_trip_id` |
|--------|---------------------------------------------------|
| Set intersection (live ⊆ `driver_routes`) | **0** |
| Reverse `GET /driver_routes?alk_trip_id=` | **0 / 14** |
| OpenRoad → Trimble live gate (primary ids) | **0 / 77** |
| Trimble stop GPS (live trips, 2 mi) | **2** loads (still different ids than OpenRoad `alk_trip_id`) |
| OpenRoad **planned** path GPS (2 mi) | **35** loads — **not** a substitute for live `alkTripId` match |

**Root cause (unchanged, strengthened):** Spec/Gedas: stored `alk_trip_id` is the **last planned** trip; **432** change-log replans show ids churning while tablets run **other** live trips. Reverse lookup proves live ids are **not indexed** on OpenRoad `driver_routes` at query time.

**Gedas items validated:** multi-leg ids, replan in change logs, filter active loads; **canceled-trip staleness** not fully audited (all primary ids still **Planned**, not canceled). **Incremental sync** pattern confirmed useful (`updated_at[gte]`).

**Re-run:**

```bash
$env:APP_ENV='local'; npx tsx scripts/full-spec-alk-investigation.ts
```

---

## 9. Consolidated record (history — Nov 19–20)

**Status:** Every OpenRoad External API surface from the Maaz/Gedas gap table was first closed on **Nov 20**; **Nov 23 §10** re-ran the full prod stack and **confirmed** the same bottom line. Prior runs remain in JSON `consolidatedRecord.runHistory` and §§1–8.

### 9.1 Sources compared

| Source | Role |
|--------|------|
| **Gedas** (email / OR guidance) | `alk_trip_id` = last **planned** CoPilot trip per leg; replan → new id; visible in `DriverRoute` change logs |
| **`Docs/OpenRoad TMS External API Spec_11182026.txt`** | `driver_routes`, `change_logs`, `driver_route_paths`, `driver_route_state_reports`, `updated_at` filters, `GET /driver_routes/:id` |
| **Maaz** (meeting / “gutto”) | Two directions (OpenRoad→Trimble vs live→OpenRoad); no shipped “external trip id” stamp; one active trip per driver assumed in discussion |
| **`Docs/FRESH_ALK_MATCH_E2E_RESULTS.md`** | Nov 19 audit chain (Mongo sync audit, intersection, fresh-alk) |

### 9.2 Every method attempted (scripts)

| Method | Script(s) | Nov 19 | Nov 20 (latest) |
|--------|-----------|--------|-------------------|
| Mongo post-sync E2E alk audit | `alk-trip-match-e2e-audit.ts` | 0 alk / 0 gps | *(historical)* |
| Live Trimble scan ∩ OpenRoad ids | `compare-live-trimble-to-openroad-alk.ts` | 0 / 14 | — |
| Fresh live OpenRoad + Trimble E2E | `fresh-alk-match-e2e.ts` | 0 intersection | — |
| Case study collector (alk gate + GPS 2 mi) | `e2e-zero-match-case-study-live.ts` | 95 loads, 14 live, 0∩, 1 gps | **105** loads, **13** live, **0∩**, **1 alk**, **2 gps** |
| Reverse `GET /driver_routes?alk_trip_id=` | `full-spec-alk-investigation.ts` | **0 / 14** | **0 / 14** |
| Batch `alk_trip_id[]` | same | — | **0 rows** |
| `GET /driver_routes/:id` | same | — | **15/15** OK |
| `change_logs` DriverRoute + single `/:id` | same | **432** alk changes / 94 loads | **643** changes / **115** loads |
| `updated_at[gte]` + `sort=-updated_at` | same | 65 loads / 89 legs (24h) | **90** loads / **93** legs (24h) |
| `driver_route_paths` vs 2 mi GPS | same | 35 paths; 2 stop gps | **44/44** paths; **2** stop gps; **42** path geometry |
| DriverRoute field population | same | samples | **101/101** legs all planning fields |
| `driver_route_state_reports` (IFTA) | same | 20/20 | **20/20** |
| gps_logs / destinations / `driver_id` filter | same | — | tested (not alk linkage) |
| Trimble `GET /trip` live gate on primary ids | collectors + full-spec | **0 / 77** live | **1 / 98** live *(rare)* |

### 9.3 Nov 20 headline numbers (archived)

| Metric | Collector (`17:27Z`) | Spec pass (`18:32Z`) |
|--------|----------------------|----------------------|
| Active loads | **105** | **115** |
| Live Trimble trips | **13** / **14** | **0** intersection; **0/14** reverse |
| E2E alk / gps | **1** / **2** | **643** replans in change logs |

**Nov 19 baseline (`17:25Z`):** 95 loads, 14 live, 0 intersection, 0 alk, 1 gps.

*(Latest numbers: **§10**.)*

### 9.4–9.6 Nov 20 gap checklist / verdict

See JSON `openRoadSpecGapClosure` from `2026-11-20T18:32Z` run (superseded by §10 Nov 23 checklist).

### 9.7 Re-run (prod)

```bash
$env:APP_ENV='prod'; npx tsx scripts/e2e-zero-match-case-study-live.ts
$env:APP_ENV='prod'; npx tsx scripts/full-spec-alk-investigation.ts
```

Regenerates collector JSON, merges `openRoadSpecGapClosure`, then optionally:

```bash
node scripts/merge-e2e-consolidated-record.mjs
```

---

## 10. Nov 23 confirmation run (full prod setup — fully re-tested)

**Purpose:** Re-run collector + full-spec + merge on **23 Nov 2026** so OpenRoad/Gedas/Maaz cannot claim any untested endpoint. **Result: bottom line unchanged; root cause fully confirmed.**

### 10.1 Headline numbers

| Metric | Collector `14:22Z` | Spec pass `14:44Z` |
|--------|-------------------|---------------------|
| Active loads | **99** | **102** |
| `driver_routes` legs with alk | **85** | **88** legs sampled |
| Live Trimble trips (fleet search) | **13** | **12** *(activity drift between passes)* |
| Live ∩ OpenRoad leg ids | **0** | **0** |
| Reverse `alk_trip_id` | — | **0/12** (batch filter **0 rows**) |
| `alk_trip_id` changes (DriverRoute change logs) | — | **568** on **102** loads, **0** HTTP errors |
| E2E matched via alk (live gate) | **1** | **1/85** primary ids live in Trimble |
| E2E matched via GPS 2 mi | **2** | **1** stop gps / **30** planned-path geometry (spec) |
| OpenRoad alk → Trimble (collector primary set) | **80** Planned, **3** Canceled, **1** InProgress, **1** Completed | — |
| `rootCauseReproduced` | **true** | `rootCauseUnchanged`: **true** |

**E2E match examples (collector):**

| Load | Via | Detail |
|------|-----|--------|
| **2446586** | alk | **336093849** — InProgress |
| **2448036** | gps | OpenRoad **336182244** → live **336185715** (unit **237**) |
| **2438969** | gps | OpenRoad **336120183** → live **336120193** (unit **254**) |

### 10.2 Full 14-item `gapChecklist` (Nov 23 JSON)

| # | Item | Result |
|---|------|--------|
| 1 | Reverse `alk_trip_id` | **0/12** |
| 1b | Batch `alk_trip_id[]` | **0 rows** |
| 2 | `GET /driver_routes/:id` | **15/15** OK |
| 3 | `change_logs` DriverRoute | **568** changes, **102** loads |
| 3b | Single change_log `/:id` | OK (alk old→new) |
| 3c | `mobile_change_logs` sample | OK |
| 4 | `updated_at[gte]` (24h) | **78** loads / **30** driver_routes updated |
| 4b | `sort=-updated_at` | OK |
| 5 | `driver_route_paths` | **32/32**; path GPS **30** (not live id link) |
| 6 | DriverRoute fields | **88/88** populated on legs |
| 7 | IFTA `driver_route_state_reports` | **20/20** |
| 8 | gps_logs / destinations / `driver_id` | tested |
| 13 | Live ∩ leg ids | **0** |
| 14 | Primary alk live gate | **1/85** |

### 10.3 `gedasMaazNotes` + verdict (Nov 23)

- **Gedas:** last-planned id + **568** replan log lines (**88** legs / **102** loads in spec pass).  
- **Maaz:** no dual-active on scan; external trip id stamp **not in API**.  
- **Verdict:** `anyLiveTrimbleMatchesOpenRoadAlkOnActiveLoad: false`; intersection **0**; reverse **0**; rare **1** primary InProgress does **not** fix fleet-wide alk linkage. Paths/IFTA/incremental sync **work** but **do not** bind live tablet trips to OpenRoad `alk_trip_id`.

**Bottom line (confirmed):** OpenRoad stores **last-planned** CoPilot ids; tablets run **different live** trips — same conclusion as Nov 19–20 after every spec surface was exercised again.

**Artifacts:** `backend/scripts/e2e-zero-match-case-study-output.json` (`consolidatedRecord`), `backend/scripts/full-spec-alk-investigation-output.json`.

---

## 11. Dec 3, 2026 — full prod rerun (API re-exhausted)

**Runs:** Collector ~20 min · Spec investigation ~9 min · `merge-e2e-consolidated-record.mjs`

### 11.1 Headline numbers

| Metric | Collector `16:27Z` | Spec pass `16:54Z` |
|--------|-------------------|---------------------|
| Active loads | **97** | **96** |
| Legs with `alk_trip_id` | **82** | **81** (fields populated) |
| Live Trimble trips | **12** | **12** |
| Live ∩ OpenRoad leg ids | **0** | **0** |
| Reverse `alk_trip_id` | — | **0/12** |
| DriverRoute replans (change logs) | — | **588** on **96** loads |
| E2E alk / GPS | **0** / **0** | primary live **0/79**; stop gps **0**; path gps **35** |
| OpenRoad alk → Trimble | **82 Planned** | — |
| `rootCauseReproduced` / `rootCauseUnchanged` | **true** | **true** |

**Note:** No alk or GPS E2E wins this run (vs Nov 23’s 1+2); intersection and reverse lookup still **0**. Bottom line unchanged.

### 11.2 Gap checklist (14 items) — Dec 3

Same surfaces as §10.2; results from JSON `openRoadSpecGapClosure`: reverse **0/12**, batch **0 rows**, single leg **15/15**, change logs **588**, paths **35/35**, IFTA **20/20**, incremental **69** loads / **98** legs (24h), all auxiliary samples **OK**.

### 11.3 Where to read full API ↔ spec mapping

See **`Docs/OPENROAD_ALK_E2E_API_EXHAUSTIVE_AUDIT.md`** — endpoint-by-endpoint status against `OpenRoad TMS External API Spec_11182026.txt` plus Trimble calls.