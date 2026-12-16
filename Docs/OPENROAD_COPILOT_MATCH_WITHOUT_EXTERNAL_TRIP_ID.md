# OpenRoad to CoPilot matching without ExternalTripId

Checked **Friday, 13 November 2026** against OpenRoad loads, live Trimble trips, and the CoPilot asset export in Docs (Assets version 2, synced same day). Meeting notes: Docs transcript 1.

## 1. How matching works today

### Step by step

**Step 1.** Pull active loads from OpenRoad: assigned, heading to shipper, at shipper, picked up, delayed, heading to receiver, at receiver. Exclude finished, billed, closed, and canceled.

**Step 2.** The OpenRoad load payload does not include a truck id or unit number. The only vehicle-related field is `driver_id` on each destination stop. During sync we take the first driver id on the stops, look up that driver’s current truck assignment for unit and OpenRoad truck id, or fall back to Samsara by driver name, then store `truckUnit` on the load. CoPilot matching uses `truckUnit` matched to `FleetVehicle.unitNumber` to get `trimbleAssetId`. That id identifies the truck, not the driver.

**Step 3.** Search all trips on that vehicle in Trimble. Keep only live ones: in progress, dispatched, or received by client. Ignore drafts.

**Step 4.** Match each live trip to the load. The load’s first and last geocoded stops must each be within two miles of a stop on the trip.

**Step 5.** If no match is found, Send creates a new trip. The fuel update refuses instead, so it does not create a duplicate trip.

**Sync and matcher reference (background detail).** The scheduled OpenRoad job keeps loads in these active statuses: assigned, en route to shipper, at shipper, picked up, delayed, en route to consignee, at consignee. It does **not** keep only one load per truck. Delivered, billed, closed, canceled, and booked loads with no driver are left out. Each load’s truck is tied to the fleet record’s Trimble asset id, which on this account is the CoPilot vehicle id (not the OpenRoad driver number). Trip search keeps only In Progress, Dispatched, and Received by Client; planned drafts are ignored. A trip counts as a match only when the load’s first and last stops are each within two miles of a stop on that trip. If Send to CoPilot finds no match, it creates a new trip. If the in progress fuel update finds no match, it refuses and does not create a second trip. A failed update on a trip that did match also does not create a second trip.

### What the two mile rule means (plain language)

Fuel Optimizer only treats a CoPilot trip as “this OpenRoad load” when **both** the load’s pickup **and** its delivery sit within **two miles** of a stop on that trip. One close end is not enough. That keeps us from attaching fuel to a random route on the same truck. When the tablet trip is a different city than the freight, or Trimble only returns one stop, the check fails on purpose and we do not silently guess.

## 2. What the meeting asked for

From Docs transcript 1: At about 33 minutes, Mantas said OpenRoad already routes to the right driver when the driver taps Open in CoPilot, and asked why we cannot reuse that same driver link. At about 37 minutes, he said that if the same driver has two trips the same day, a driver id alone cannot tell them apart. Maaz asked whether one driver can have two trips, or one draft and one active, or two active; Andrew said no. At about 44 minutes, Andrew’s workaround was: do not start from the OpenRoad load; read the trip already on CoPilot, add the fuel stops, and write that trip back (he was unsure it would work). Maaz said OpenRoad could pass one external trip id to us and to CoPilot for about five hours of work and **$1,250**; OpenRoad also said that is not built yet. David said he would ask Gedas about the price. OpenRoad was not in the meeting, and nobody accepted the quote.

## 3. Andrew’s claim versus the OpenRoad list

Andrew said a driver does not have two live trips, a draft plus a live trip, or two active trips. On **13 November**, OpenRoad showed **19** trucks with at least two active loads (up to **four** on unit **677**). CoPilot showed at most one In Progress trip per vehicle where a trip was present; drafts sat beside live trips where we saw them. “One live CoPilot trip” was true where a live trip existed; “one active load per driver” was not.

Multi-load pairwise check (multi-load pair audit script, same load mirror as above): **33** pairs on those trucks; **0** with both pickups and deliveries within two miles (closest pair **146** miles between pickups and **160** miles between deliveries); **0** would match if one load’s stops were treated as the tablet trip. Lanes are different, but multiple loads per truck remain. Examples: truck **252**, CoPilot asset **653** — load **2422940** Bellevue Ohio to Sparta Wisconsin (en route to consignee); load **2420082** Sparta Wisconsin to Holland Michigan (en route to shipper); load **2417416** Wyoming Michigan to Valley Nebraska (assigned). Unit **677**, four loads, all en route to shipper: **2423698** Sioux City Iowa to Lewisport Kentucky; **2420450** St Joseph Missouri to Onawa Iowa; **2418249** Oklahoma City Oklahoma to Saint Joseph Missouri; **2426448** Owensboro Kentucky to Jefferson Georgia.

## 4. Where Mantas and Andrew’s proposed logic breaks

Meeting ideas only: **Andrew** said the one live trip on the tablet is this load: read it and add fuel. **Mantas** said follow load to driver to truck to CoPilot id (the same link OpenRoad uses).

**How to read “Outcome”:** Plain language result if we followed that idea on **13 November** data. This is not a product bug list.

| Whose idea | Unit or truck | Outcome in plain words (13 November) |
|------------|---------------|--------------------------------------|
| **Andrew:** the only live trip is this load | **243** | Load **2359696** was not active (at consignee): Westerville Ohio to Box Elder South Dakota. Live trip **334628832** had one stop near Denver (map coordinates 39.708424, -105.014038); about **1,168** miles from pickup and about **319** miles from delivery, so the two mile rule failed. Treating that trip as this load would put fuel on the wrong haul. |
| | **250, 260, 262, 237, 238, 192** | Production matching found **0** load and trip pairs. Most had no active load on the truck; **250** had no live trip on the live check. “Use the live trip” would often mean fuel with no matching freight, or nothing to attach to. |
| | **253, 255** | No active OpenRoad load on those units, but a live tablet trip can still exist. The shortcut attaches fuel to whatever is running, not to a load in our mirror. |
| | **Seven focus trucks** | **6 of 7** live trips showed only **one** stop after the full trip fetch, so both pickup and delivery cannot be within two miles. Unit **237** was the exception (two stops) but still hundreds of miles off the load: wrong route, not a math error. |
| **Mantas:** load to driver to truck to CoPilot id | **252** | Three active loads on one truck at once; the chain does not tell you which load is the one. |
| | **Seven focus trucks** | **87** active loads fleet-wide, but **none** on these seven units while live tablet trips remained; load, truck, and trip do not line up. |
| | **243** (illustrates driver and tablet link) | We already search by tablet id; trip **334628832** is not load **2359696** (Westerville Ohio to Box Elder South Dakota versus a Denver area stop). Driver and tablet link alone does not pick the right freight. |

**Checks behind the table (13 November):** Seven trucks **243, 250, 260, 262, 237, 238, 192**: **0** had both an active load on the unit and a successful production match. **6 of 7** live In Progress trips returned only one stop in Trimble.

## 5. Rebuttal (meeting talking points)

**Mantas, about 33 minutes:** CoPilot vehicle search already runs; the trip is not the load (truck **243**, load **2359696**, Denver versus Ohio to South Dakota). A driver id cannot choose among truck **252**’s three loads (**2422940**, **2420082**, **2417416**).

**Mantas, about 37 minutes:** The multi-load caution is correct and is already happening: **19** trucks with at least two loads; focus seven trucks had **0** distance matches.

**Andrew (one live trip):** CoPilot had at most one In Progress trip per vehicle; OpenRoad multi-load disagrees. “Only live trip” points to the wrong route (truck **243** first).

**Andrew, about 44 minutes:** Reading and writing the running trip hits the wrong route. The OpenRoad modify defect was not retested **13 November**. Send creates a new trip when the two mile check fails.

**The $1,250 stamp:** Trips had a blank name and a system id that is not the load number. The meeting recorded a quote, not an acceptance. David would push Gedas on price. The stamp does not replace a working modify path.

## 6. Data gaps (13 November 2026)

Facts about **missing or weak data**, not about whose meeting idea was right.

| Area                                           | What we saw (13 November 2026)                                                                                                                                                                                                                                                                            | Gap or impact                                                                                             |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **OpenRoad database snapshot**                 | **87** active loads (last synced **2026-11-13 at 14:53:00 UTC**); **0** missing map coordinates; **5** loads with no truck unit on the row. Assignment and load sync ran in the same session as this write-up.                                                                                            | **5** loads have no truck key on the row, so matching cannot start from a vehicle for those loads.        |
| **Trimble read timing**                        | Live trip search and full trip fetch from **14:48:29 to 14:49:11 UTC** (not cached in the app).                                                                                                                                                                                                           | Point in time only; we have no stored trip history to replay.                                             |
| **Trimble read (CoPilot vehicle id)**          | **80 of 87** loads could not resolve a CoPilot vehicle id from the load’s truck unit plus fleet data (**2** could).                                                                                                                                                                                       | The matcher never reaches the distance check for those **80** loads.                                      |
| **Trimble read (unit 101)**                    | Not in the export, no CoPilot vehicle id on the fleet vehicle; **no** active load on unit **101** on this check.                                                                                                                                                                                          | Unit **101** cannot be used as a CoPilot dispatch target from this export.                                |
| **Trimble read (focus trip fields)**           | On the focus trucks, trips came back with an empty name and a system trip id ending in “_1” (not the load number, not a Fuel Optimizer trip id).                                                                                                                                                          | Without ExternalTripId, trip metadata does not tie reliably back to the OpenRoad load number.             |
| **CoPilot asset file (sync totals)**           | Docs Assets version 2 converted to the fleet export file (**57** rows). CoPilot asset sync script reported export count **57**, matched and updated **51**, skipped or unmatched **6**; **51** fleet rows received CoPilot ids; **56** active trucks have a CoPilot vehicle id on file.                   | **6** licenses did not refresh fleet ids; **56** of the active fleet have a tablet id on file after sync. |
| **CoPilot asset file (skipped or misaligned)** | Unit **242**: export id **1036** Assigned only (fleet still **981**). Unit **693**: id **451** Assigned only. Unit **263**: id **648**, no Trip Management. Unit **259**: id **965**, no Trip Management. Unit **623**: id **GOXXII_066**, no Trip Management. Unit **999**: test tablet, always skipped. | Those units lack a dispatchable, sync-updated CoPilot id, or are test units, or are not Activated.        |
| **CoPilot asset file (updated)**               | Units **199, 248, 211, 266** received ids **1008, 1037, 1040, 767**. Unit **249** received id **979**.                                                                                                                                                                                                    | These fleet rows matched the **13 November** export after sync.                                           |
| **Scope (history and modify)**                 | No CoPilot trip history stored. No production modify call sent. Trimble allows in progress edits with limits; Finn noted that modify often fails on trips opened from OpenRoad’s CoPilot button (not retested **13 November**); notes say nothing about ELD or hours of service.                          | We cannot prove past overlap; we cannot confirm Andrew’s write-back path from this run.                   |
| **Scope (alternate Trimble search)**           | We did not try searching by load number or trip name.                                                                                                                                                                                                                                                     | We only know that searching by vehicle id does not join those returned fields to the load row today.      |

## Summary and bottom line

**Do not tell the meeting we can skip ExternalTripId.** On **13 November 2026**, a fresh OpenRoad mirror plus live Trimble produced **0** reliable matches on the seven truck focus set. **87** loads; **56** trucks with a CoPilot id after asset sync; **80** loads stopped before the distance check because of data gaps; **19** trucks with multiple loads; **33** pairs with **0** within two miles and **0** cross matches. Andrew’s and Mantas’s shortcuts fail in the table above, not because we dropped the two mile rule.

Root cause on the focus trucks: the tablet route is not the OpenRoad freight; **6 of 7** trips show one stop. Truck **243**: Ohio to South Dakota load versus Denver on trip **334628832**. The **$1,250** stamp is the missing link (load number on the CoPilot trip). The modify bug is a separate second gate (not retested **13 November**).
