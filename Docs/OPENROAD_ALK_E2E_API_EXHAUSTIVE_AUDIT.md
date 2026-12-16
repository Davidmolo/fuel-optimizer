# OpenRoad External API — exhaustive live audit (alk_trip_id / CoPilot linkage)

**Authority:** Live prod runs only (OpenRoad Ext v1 + Trimble Trip Management). No Mongo.  
**Latest run (UTC):** Collector `2026-12-03T16:27:14.747Z` · Spec pass `2026-12-03T16:54:53.446Z`  
**JSON:** `backend/scripts/e2e-zero-match-case-study-output.json` (`consolidatedRecord`, `openRoadSpecGapClosure`)  
**Spec reference:** `Docs/OpenRoad TMS External API Spec_11182026.txt`  
**Narrative case study:** `Docs/E2E_ZERO_MATCH_CASE_STUDY.md` (§11 = Dec 3)

---

## 1. Scope

This document maps **every OpenRoad surface relevant to alk/Copilot matching** (and adjacent spec endpoints we were asked to exercise) to a **tested** result. Surfaces **not** related to trip linkage are marked **exercised (sample)** or **ruled out** with reason. Historical scripts (Nov 19–23) remain in `consolidatedRecord.runHistory`; **Dec 3** re-confirmed all rows.

---

## 2. OpenRoad External API ↔ audit status

| Spec section / endpoint | Purpose for matching | Dec 3 run | Result (summary) |
|-------------------------|----------------------|-----------|------------------|
| `GET /loads` (active status filter) | Active load population | Collector + spec | **97** / **96** active loads |
| `GET /loads/:id` | — | Not required for fleet E2E | **ruled out** — list + destinations sufficient |
| `GET /assignments` | Truck unit → driver | Collector | Used for GPS path |
| `GET /trucks` | Unit normalization | Collector + spec | Active trucks; sample for `gps_logs` |
| `GET /driver_routes` (`load_id[]`) | Primary `alk_trip_id` per leg | Collector + spec | **82** legs with alk (collector); **81** legs field-complete (spec) |
| `GET /driver_routes?alk_trip_id=<id>` | Reverse: live tablet → OR leg | Spec | **0/12** live ids found |
| `GET /driver_routes?alk_trip_id[]=` | Batch reverse filter | Spec | **0 rows** for all live ids |
| `GET /driver_routes/:id` | Single leg vs list consistency | Spec | **15/15** OK |
| `GET /driver_routes?driver_id=` | Leg history per driver | Spec | **tested** (sample) |
| `GET /driver_routes` sort / `updated_at[gte]` | Incremental sync | Spec | **69** loads / **98** legs updated (24h window); `sort=-updated_at` **OK** |
| `GET /loads/:load_id/change_logs` `record_type=DriverRoute` | Replan / alk id churn | Spec | **96** loads, **0** errors, **588** `alk_trip_id` field changes |
| `GET /loads/:load_id/change_logs/:id` | Single replan entry | Spec | **OK** (old/new alk in `changes`) |
| `GET /loads/:load_id/mobile_change_logs` | Driver app changes | Spec | **exercised** (sample; not alk surface) |
| `GET /driver_route_paths` | Planned GeoJSON vs load stops | Spec | **35/35** paths OK; **35** path-geometry matches (2 mi) — **planned** only |
| `GET /driver_route_state_reports` | IFTA / state mileage | Spec | **20/20** OK |
| `GET /destinations?load_id=` | Stop coords for GPS | Spec | **exercised** (sample) |
| `GET /gps_logs` | Telematics trail | Spec | **exercised** (sample) — not alk linkage |

**DriverRoute fields read (spec “planning figures”):** `id`, `load_id`, `driver_id`, `alk_trip_id`, `loaded_miles`, `empty_miles`, `duration_loaded`, `duration_empty`, `route_type`, `destination_from_id`, `destination_to_id`, `created_at`, `updated_at` — **81/81** populated on active legs (spec pass).

---

## 3. Trimble Trip Management ↔ audit status

| Call | Purpose | Dec 3 |
|------|---------|-------|
| `GET /trips/search` per tablet (`InProgress` / `Dispatched` / `ReceivedByClient`) | Live fleet set | **12** live trips (collector) |
| `GET /trip/{alkTripId}` for each OpenRoad leg id | OpenRoad → Trimble status | **82/82 Planned** (collector breakdown) |
| `GET /trip/{alkTripId}` for primary legs | Live gate for matcher | **0/79** primary ids live (spec) |
| Live trip ∩ OpenRoad leg ids | Core zero-match test | **0** |
| 2-mile GPS on **live tablet stops** | Production fallback | **0** E2E matches (collector); **0** stop gps (spec) |
| 2-mile GPS on **planned path** geometry | Alternate geometry | **35** (spec) — does **not** assign live `alkTripId` |

Tablet routing list: `Docs/Assets-v2.csv` (Activated + TripManagement rows only).

---

## 4. Production matcher paths (collector)

Same logic as app code: `pickOpenRoadAlkTripId` → `GET /trip` → live status gate → else `searchTripsByDriverId` + 2-mile GPS.

| Outcome | Dec 3 count |
|---------|------------|
| Matched via alk (live gate) | **0** |
| Matched via GPS | **0** |
| No match | **97** |
| `rootCauseReproduced` | **true** |

---

## 5. Verdict (Dec 3)

- **Id-based linkage to live tablet:** still **no** — intersection **0**, reverse **0/12**, primary live gate **0/79**.
- **Root cause:** unchanged — OpenRoad `alk_trip_id` = **last planned** trip; tablets run **different live** trips; **588** replans in change logs in this pass.
- **API exhaustiveness:** all Maaz/Gedas gap endpoints **re-tested**; no remaining “untested filter” on the alk linkage path. Failure is **data semantics**, not missing HTTP coverage.

---

## 6. Re-run commands

From `backend/`:

```bash
$env:APP_ENV='prod'; npx tsx scripts/e2e-zero-match-case-study-live.ts
$env:APP_ENV='prod'; npx tsx scripts/full-spec-alk-investigation.ts
node scripts/merge-e2e-consolidated-record.mjs
```

---

## 7. Run history (headlines)

| Date (UTC) | Collector | Spec pass |
|------------|-----------|-----------|
| 2026-11-19 | 95 loads, 14 live, 0∩, 1 gps | 0/14 reverse, 432 replans |
| 2026-11-20 | 105 loads, 13 live, 1 alk, 2 gps | 0/14 reverse, 643 replans |
| 2026-11-23 | 99 loads, 13 live, 1 alk, 2 gps | 0/12 reverse, 568 replans |
| **2026-12-03** | **97 loads, 12 live, 0 alk, 0 gps** | **0/12 reverse, 588 replans, 0 primary live** |

Full payloads: `backend/scripts/full-spec-alk-investigation-output.json`.