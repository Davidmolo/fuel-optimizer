# OpenRoad `alk_trip_id` ↔ Trimble/CoPilot matching — end-to-end test summary

**Context:** Calls and audits on **19 November 2026** (UTC). Scripts live under `backend/scripts/`.

## Purpose

Validate matching an active OpenRoad load to the correct **live** CoPilot/Trimble tablet trip using:

1. **Primary path:** OpenRoad External API `GET /driver_routes` → `alk_trip_id` per driver leg, matched to Trimble `GET /trip/{alkTripId}` with a **live-only** status gate (`InProgress`, `Dispatched`, `ReceivedByClient`).
2. **Fallback:** GPS **2-mile** rule on live trips for the load’s assigned tablet (`tspDriverId` from unit → CoPilot asset).

Goal: confirm whether OpenRoad’s route id can replace fragile GPS-only matching before Send / in-progress fuel updates.

---

## Important: two directions (do not confuse)

**“All trips found” applies only OpenRoad → Trimble, not Trimble → OpenRoad.**

| Direction | Question | What we saw |
|-----------|----------|-------------|
| **OpenRoad → Trimble** | Does each OpenRoad `alk_trip_id` resolve in Trimble `GET /trip/{id}`? | **Yes** on the live case-study pull: **78 / 78** (full leg set; **80 / 80** on the ~16:18 UTC fresh E2E for loads with a primary id). **Every** resolved trip was status **`Planned`**; **none** `InProgress`. The **live gate** rejected all alk-path matches because `Planned` is not a live status. |
| **Trimble (live) → OpenRoad** | Does each **live** tablet `alkTripId` appear as `alk_trip_id` on any of **~79** active loads? | **No:** **0** of **12–15** live Trimble trips (fleet scans this day) matched any stored/fresh OpenRoad `alk_trip_id` on an active load. That is **id-set intersection**, not “Trimble couldn’t find trips.” |

Do **not** read “every OpenRoad id exists in Trimble” as “every load matched a live tablet trip.”

---

## Test 1 — E2E audit after Mongo sync (`alk-trip-match-e2e-audit.ts`)

| Metric | Result |
|--------|--------|
| Active loads | **79** |
| Loads with `openroadAlkTripId` (post-sync) | **79** |
| Matched via OpenRoad `alk_trip_id` | **0** |
| Matched via GPS fallback | **0** (GPS attempted on **1** load only) |
| No match | **79** |

**Why alk path failed:** For sampled ids, fresh Trimble reads returned **`Planned`**, not live statuses — so `openRoadAlkTripIsLive` correctly rejected them.

**Why GPS barely ran:** **78** loads could not resolve a CoPilot vehicle (`tspDriverId`) from `truckUnit` → fleet `trimbleAssetId` (assignment/unit mapping gap in that run), so the matcher never reached GPS for most loads.

---

## Test 2 — Live Trimble fleet scan vs stored OpenRoad ids (`trimble-live-vs-openroad-alk-audit.ts`)

Fleet scan (capped **4×25** search pages per tablet, live statuses only):

| Metric | Result |
|--------|--------|
| Live Trimble trips (InProgress / Dispatched / ReceivedByClient) | **12** |
| Of those, matching `openroadAlkTripId` on an active load | **0** |
| Active loads with OpenRoad `alk_trip_id` | **79** |
| OpenRoad ids that appear in the live Trimble set | **0** |

**Example (truck 243):** Tablet **live** trip **`335122610`** (In Progress) vs OpenRoad **`alk_trip_id` on the load row** pointing at a **different planned** id (same numeric id format, not the live trip).

---

## Test 3 — Explicit intersection (`compare-live-trimble-to-openroad-alk.ts`)

Direct set check: live Trimble trip IDs vs OpenRoad `alk_trip_id` on active loads (~**16:16 UTC**).

| Metric | Result |
|--------|--------|
| Live Trimble trips in scan | **14** (12 in an earlier capped run; count drift as fleet activity changed) |
| Active loads with OpenRoad `alk_trip_id` | **79** |
| **Matches** | **0** |

**Format check:** Both sides use **numeric** alk trip ids as strings (e.g. `335122610` vs `335706326`); no prefix/format mismatch — ids simply do not overlap between “live on tablet” and “last planned from OpenRoad.”

Side-by-side samples paired each live Trimble id with an unrelated OpenRoad id on another load (`sameId: false` throughout).

---

## Test 4 — Fresh API-only re-run (`fresh-alk-match-e2e.ts`)

**No Mongo** for loads, trips, or cached `alk_trip_id`. Live pulls only:

- `GET /loads` (active)
- `GET /driver_routes`
- `GET /assignments` + `GET /trucks` (resolve real **unit** numbers)
- Trimble `GET /trip/{id}` + per-tablet trip search (live statuses)
- **Only non-DB aid:** `Docs/Assets-v2.csv` for unit → `tspDriverId` when running GPS fallback (routing to Trimble API, not comparison data)

**Snapshot ~16:18 UTC 19 Nov.** Full JSON: `backend/scripts/fresh-alk-match-e2e-output.json`.

| Metric | Result |
|--------|--------|
| Active loads (OpenRoad) | **97** |
| Fresh `alk_trip_id` from `driver_routes` | **79** |
| No `alk_trip_id` on primary driver leg | **17** |
| OpenRoad id exists in Trimble | **80** (of those with ids) |
| Trimble status for those OpenRoad ids | **All `Planned`** → **0** alk matches |
| Live tablet trips fleet-wide (CSV dispatchable tablets) | **13** |
| Live Trimble ids equal any fresh OpenRoad `alk_trip_id` | **0** |
| GPS fallback attempts (had `tspDriverId`) | **37** |
| GPS matches | **1** |
| Unmatched | **96** |

**Sole GPS match:**

| Field | Value |
|-------|--------|
| Load | **2436722** |
| Truck unit | **237** |
| OpenRoad planned `alk_trip_id` | **335459783** |
| Matched live Trimble trip | **335484472** (`InProgress`) |

**Fresh side-by-side examples (planned vs live on same or nearby units):**

- Load **2439743:** OpenRoad **335706326** → Trimble **`Planned`**; tablet had no live trip in quick sample.
- Truck **250:** OpenRoad **335695478** → **`Planned`**; live on tablet **335711384**.
- Truck **243:** live **335122610** vs OpenRoad planned ids in the **3356xx** range on other loads.

---

## Conclusions

1. **Live gate is behaving as designed.** Matching on OpenRoad `alk_trip_id` only succeeds when Trimble reports **In Progress, Dispatched, or Received by Client**. In these runs, OpenRoad’s id almost always resolved to **`Planned`** in Trimble → **0** alk-path matches.

2. **The mismatch is timing/status, not id format.** OpenRoad and Trimble use the same numeric alk trip ids. The problem is **which** trip each side points at: OpenRoad `driver_routes` reflects the **last planned** route for that leg; tablets often run a **different, already-live** trip (replan, multi-trip queue, or plan not yet promoted to live).

3. **GPS fallback still matters.** With correct unit → tablet mapping, one load matched on GPS while alk path failed on **`Planned`** — consistent with “planned id on OpenRoad, live id on tablet.”

4. **Spec vs observed behavior (Gedas / External API):** Documentation states `alk_trip_id` on `driver_routes` is tied to the driver’s route and **can change when a trip is replanned** (refresh via load sync / `updated_at`; replan → new id). Field semantics may describe the **current planned** CoPilot trip for that leg rather than guaranteed parity with the tablet’s **live** trip until statuses align.

5. **Operational gaps to track:** Loads without `alk_trip_id` on the primary leg (**17** in the fresh run), units without a dispatchable CoPilot asset in **Assets-v2** (**60** loads hit `no_tsp` in that run), and fleet scan page caps (rare live trips beyond page 4).

---

## Scripts and artifacts

| Artifact | Path |
|----------|------|
| Synced E2E audit | `backend/scripts/alk-trip-match-e2e-audit.ts` |
| Live Trimble vs OpenRoad (Mongo alk on loads) | `backend/scripts/trimble-live-vs-openroad-alk-audit.ts` |
| Explicit live-id intersection | `backend/scripts/compare-live-trimble-to-openroad-alk.ts` |
| Fresh API-only E2E | `backend/scripts/fresh-alk-match-e2e.ts` |
| Fresh run output | `backend/scripts/fresh-alk-match-e2e-output.json` |
| OpenRoad External API spec | `Docs/OpenRoad TMS External API Spec_11182026.txt` |

**Re-run fresh audit (from `backend`):**

```bash
$env:APP_ENV='local'; npx tsx scripts/fresh-alk-match-e2e.ts
```