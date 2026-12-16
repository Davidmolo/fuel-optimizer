# Fuel Optimizer — Status, Integrations, and Pricing (David Brief)

One-page summary for decisions on OpenRoad, Trimble, Relay vs HERE fuel pricing, and what is blocked today.

---

## Where we are today (what works)

- **Fuel recommendations** use **Relay transaction data** (fleet card retail + discounted diesel) for stations the fleet has fueled at, plus **merchant contracts** in Fuel Optimizer.
- **Open Road** active loads sync on a schedule (~every 10 minutes). There is **no push/webhook** from OpenRoad when a driver accepts a load or taps **Open in CoPilot**.
- **Send to CoPilot** from Fuel Optimizer builds a Trimble trip with recommended fuel stops. If a matching active trip exists on the tablet, we **update fuel stops in place** instead of sending a duplicate route.
- **Trip matching without ExternalTripId:** we match OpenRoad loads to Trimble trips by **truck + pickup/delivery GPS within ~2 miles**. This works often but can **miss or mis-match** when stops share terminals, geocodes drift, or multiple trips exist.
- **Trip delete via Trimble API** was verified (e.g. tablet 999): `DELETE /trip/{alkTripId}` removes a planned/dispatched trip. That is **not** the main production path; **in-place modify** is preferred so the driver does not re-accept a whole new route.

---

## What is blocked (needs vendor fix or paid OpenRoad work)

| Item | Impact | Owner / cost |
|------|--------|----------------|
| **Trimble: Modify Trip on OpenRoad-originated trips** | Trips created via OpenRoad **Open in CoPilot** (not Fuel Optimizer Plan Trip) may **fail or not support** `PUT /trip/modify` for fuel stops. Finn (Trimble) confirmed a **known bug**; we are **waiting for their fix** before production in-place updates on those trips. | Trimble — **no fee**, ETA from Trimble |
| **No ExternalTripId yet** | Reliable link OpenRoad load ↔ Trimble trip requires OpenRoad to pass **ExternalTripId** in the CoPilot launch JSON (stored as trip **name** in Trimble). Without it we rely on GPS matching. | OpenRoad — **quoted below** |
| **OpenRoad waiting on our answer** | ExternalTripId scope and/or polling vs webhook approach — **OpenRoad is waiting for a decision** (~2+ weeks on ExternalTripId). | David / product |
| **Open in CoPilot button** | OpenRoad’s button sends **OpenRoad’s route without Fuel Optimizer fuel stops**. Fuel Optimizer **cannot repurpose** that button as our dispatch trigger. For FO-driven routes: driver must **skip** that button, or OpenRoad must **hide/remove/replace** it (OpenRoad app change). | OpenRoad — likely part of ExternalTripId / mobile release |
| **OpenRoad API breaking changes (Gedas)** | Field renames (`normalized_time_from/to`, `first_name`/`last_name`, financials on Load Financials, `zip_code`). Requires **our backend mapper updates** — not a vendor charge. | Internal dev |

---

## OpenRoad ExternalTripId (what it is and why we need it)

**Problem it solves:** Know **exactly which Trimble trip** belongs to which OpenRoad load so we can **modify fuel stops on the active trip** without wrong-trip updates or forcing a new trip acceptance.

**How it would work (after OpenRoad build + Trimble modify fix):**

1. Driver accepts load in OpenRoad (unchanged).
2. OpenRoad sends route to CoPilot (launch payload includes **ExternalTripId**; requires **CoPilot 10.28.2.142+** per OpenRoad).
3. Fuel Optimizer syncs load (poll today ~10 min; faster only with webhooks or tighter polling).
4. Engine computes fuel plan using **Relay** (and optional HERE fallback — see below).
5. Fuel Optimizer finds Trimble trip by **name = ExternalTripId**, then **modify trip** to insert fuel stops **in place**.
6. Driver continues on same CoPilot trip with fuel stops added — **no second full route acceptance** if modify succeeds.

**OpenRoad quoted cost:** **5 hours × $250/h = $1,250** for ExternalTripId in launch payload, plus **mobile app release** (CoPilot version requirement).

**Alternative OpenRoad quoted:** **Custom webhooks** (~**$5,000 / 20 hours**) for instant events on accept / CoPilot — **not required** if we accept polling delay and ExternalTripId path.

**What we do today without it:** GPS/tablet trip matching + manual or automated **Send to CoPilot** after load appears in Fuel Optimizer.

---

## Trimble trip modification vs new trip / delete

- **Preferred:** `PUT /trip/modify` on **InProgress** trip — keeps completed stops, updates open legs with fuel stops.
- **Delete + new trip:** Possible via API but **not automatic** on every send; production design avoids duplicate popups when modify works.
- **Current blocker:** Modify on trips **started from OpenRoad CoPilot launch** until Trimble ships fix.

---

## Fuel pricing — options and recommendation

### Relay (current source of truth)

- Prices from **fleet fuel card transactions** (`discounted_price_per_unit`, `retail_price_per_unit`).
- Reflects **what customers actually pay** at contracted merchants.
- **Limitation:** Catalog is **stations the fleet has used**; prices update when someone fuels there (sync ~every 3 hours). **Stale or missing** prices at known stops are possible (Mantas: possibly **daily inaccuracy** if David accepts Relay-only).

### HERE Fuel Prices API v3 (evaluated supplement)

**Pricing (Base plan):**

| Monthly transactions | Rate per 1,000 |
|---------------------|----------------|
| 0 – 200,000 | ~$6.00 ($5.83 listed) |
| 200,001 – 1,000,000 | ~$4.60 ($4.66 listed) |
| 1,000,000+ | Enterprise quote |

- **One transaction = one HTTP request** (each corridor search, circle search, pagination page, etc.).
- **Estimated usage:** cache corridor search; call when **route changes** → ~**5,000–15,000 requests/month** for a few dozen active trucks → **~$50–90/month**.
- **Much cheaper than Barchart** (our Barchart trial key returned **401 inactive**).

**How we would use HERE (if David approves):**

- **Fallback only** when Relay has **no recent price** at a **known** stop — **not** main ranking.
- **Never** primary fuel **cost calculation** unless David explicitly chooses pump retail over fleet card (Mantas: **David’s call**).

**Core issue:** HERE = **retail/cash pump** prices; Relay = **fleet card** prices. Ranking on HERE alone → **wrong station** recommendations.

**Technical guardrails if implemented:** pin **one US diesel type** (e.g. truck diesel ID **11**) so cash and credit are not mixed; HERE IDs **do not** map to Relay `relayLocationId` — **cannot recommend new stations** from HERE alone without Relay + contract.

**Coverage:** US corridors **usable**; gap is **uneven truck-stop price quality** (stale/modeled prices), not “no US data.”

### Other sources mentioned

| Source | Status |
|--------|--------|
| **Barchart** `getFuelPrices` | Key **inactive** (401) |
| **WEX sitelocator** (David link) | Consumer map, **not an API** |
| **WEX developer portal** (Mantas) | Fleet Fabric / cards — **not** the fleet sites/pricing API (`fleetapi.wexinc.com` needs separate contract) |
| **Xavvy** | No public pricing; inquiry only |

---

## Costs summary (vendor charges)

| Item | Approx. cost | Notes |
|------|----------------|-------|
| OpenRoad **ExternalTripId** | **$1,250** one-time + app release | OpenRoad waiting for go-ahead |
| OpenRoad **webhooks** (optional) | **~$5,000** | Faster events; not needed for core modify flow |
| **HERE** Base plan | **~$50–90/month** | Only if we add fallback pricing |
| **Trimble** modify fix | **$0** | Waiting on Trimble |
| **Relay** | Existing integration | Transaction API / fleet accounts |
| Barchart | N/A until account reactivated | — |

---

## Decisions David should make (open questions)

1. **Approve OpenRoad ExternalTripId ($1,250)?** OpenRoad is **waiting for answer**.
2. **Relay-only fuel pricing** vs **Relay + HERE fallback** vs **HERE for display only** — Mantas: if Relay-only is OK with **occasional stale/wrong prices**, HERE may be **optional**.
3. **Accept ~10 minute** load visibility delay unless we pay for **webhooks** or increase polling.
4. **Open in CoPilot:** require OpenRoad to **disable or replace** for FO-managed trucks so drivers do not get **two competing routes**.
5. **Proceed with OpenRoad API field migration** (Gedas breaking changes) on our side.

---

## What to tell David (alignment checklist)

Maaz should confirm David has been told (not only “two platforms”):

- [ ] **ExternalTripId** purpose, **$1,250** OpenRoad quote, and that **OpenRoad awaits our decision**
- [ ] **Trimble modify-trip bug** on OpenRoad-started trips — **wait for Trimble** before counting on in-place fuel stops
- [ ] **Fuel pricing options:** Relay today; HERE ~$50–90/mo as optional fallback; Barchart dead; WEX links not a drop-in API
- [ ] **Open in CoPilot** cannot be Fuel Optimizer’s trigger; operational workaround vs OpenRoad UI change
- [ ] **End-to-end flow** after approval: accept load → CoPilot trip with ExternalTripId → FO modifies trip with fuel stops (once Trimble fixed)
- [ ] **Current delay:** OpenRoad poll ~10 min; no instant accept event without paid webhook

---

## Bottom lines

- **CoPilot / OpenRoad path:** Not fully production-ready until **David approves ExternalTripId** and **Trimble fixes modify** on externally launched trips.
- **HERE:** **Viable supplement, not replacement** for Relay; **Base plan POC** reasonable; **no enterprise quote** at our volume; **David chooses** Relay vs HERE for **fuel cost calculations**.
- **Relay-only:** Cheapest operationally; accept **missing/stale** prices at some known stops unless we add HERE fallback.

**Mantas question (for David):** Should **fuel cost calculations** use **Relay (fleet card)** or **HERE (pump retail)** pricing?
