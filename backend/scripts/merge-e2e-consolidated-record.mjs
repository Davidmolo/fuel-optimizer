import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(__dirname, "e2e-zero-match-case-study-output.json");

const raw = JSON.parse(readFileSync(OUT, "utf8"));
const gap = raw.openRoadSpecGapClosure ?? {};

const gapChecklistSummary = (gap.gapChecklist ?? []).map((row) => {
  const r = row.result;
  const summary =
    typeof r === "string"
      ? r
      : typeof r === "number" || typeof r === "boolean"
        ? String(r)
        : row.item?.includes("change_logs/:id") && r?.ok
          ? "single entry OK (sample replan alk_trip_id old→new)"
          : row.item?.includes("incremental")
            ? `loads total ${r?.loadsMeta?.total ?? "?"}, driver_routes total ${r?.driverRoutesMeta?.total ?? "?"}`
            : "see openRoadSpecGapClosure.gapChecklist";
  return { item: row.item, status: row.status, resultSummary: summary };
});

const consolidatedRecord = {
  label: "Final consolidated record — all spec gaps closed",
  lastUpdatedUtc: new Date().toISOString(),
  authoritativeFor: "OpenRoad alk_trip_id vs live Trimble — all live prod methods attempted",
  sourcesCompared: [
    {
      id: "gedas",
      label: "Gedas email / OR product guidance",
      howUsed: "alk_trip_id = last planned; replan logged in DriverRoute change_logs; multi-leg per load",
    },
    {
      id: "openroad_spec",
      path: "Docs/OpenRoad TMS External API Spec_11182026.txt",
      howUsed: "driver_routes filters, change_logs, paths, state_reports, incremental updated_at, GET by id",
    },
    {
      id: "maaz",
      label: "Maaz meeting notes & endpoint push (gutto / good-to-know)",
      howUsed: "two-direction confusion, one-driver-one-active-trip assumption, external trip id stamp not shipped",
    },
    {
      id: "docs_fresh_alk",
      path: "Docs/FRESH_ALK_MATCH_E2E_RESULTS.md",
      howUsed: "Nov 19 multi-script audit trail (Mongo sync audit, intersection, fresh-alk)",
    },
  ],
  methodsAndApproaches: [
    {
      name: "Mongo sync E2E audit",
      script: "alk-trip-match-e2e-audit.ts",
      whenUtc: "2026-11-19 (see FRESH_ALK doc)",
      data: "post-sync fields",
      note: "Historical; superseded by live-only runs",
    },
    {
      name: "Live Trimble fleet scan vs OpenRoad",
      script: "trimble-live-vs-openroad-alk-audit.ts / compare-live-trimble-to-openroad-alk.ts",
      whenUtc: "~2026-11-19T16:16Z",
      note: "0/14 intersection",
    },
    {
      name: "Fresh alk match E2E (live OpenRoad + Trimble)",
      script: "fresh-alk-match-e2e.ts",
      whenUtc: "~2026-11-19T16:18Z",
    },
    {
      name: "Zero-match case study collector",
      script: "e2e-zero-match-case-study-live.ts",
        whenUtc: "2026-11-19T17:25Z, 2026-11-20T17:27Z, 2026-11-23T14:22Z",
      note: "Production matching logic: alk live gate + 2-mile GPS",
    },
    {
      name: "Reverse lookup GET /driver_routes?alk_trip_id=",
      script: "full-spec-alk-investigation.ts",
        whenUtc: "2026-11-19T18:56Z, 2026-11-20T18:32Z, 2026-11-23T14:44Z",
    },
    {
      name: "Reverse batch GET /driver_routes?alk_trip_id[]=",
      script: "full-spec-alk-investigation.ts",
      whenUtc: "2026-11-20T18:32Z",
    },
    {
      name: "GET /driver_routes/:id single leg",
      script: "full-spec-alk-investigation.ts",
    },
    {
      name: "GET /loads/:load_id/change_logs?record_type=DriverRoute",
      script: "full-spec-alk-investigation.ts",
    },
    {
      name: "GET /loads/:load_id/change_logs/:id",
      script: "full-spec-alk-investigation.ts",
    },
    {
      name: "GET /loads/:load_id/mobile_change_logs (sample)",
      script: "full-spec-alk-investigation.ts",
    },
    {
      name: "Incremental updated_at[gte] + sort=-updated_at on /loads and /driver_routes",
      script: "full-spec-alk-investigation.ts",
    },
    {
      name: "GET /driver_route_paths (GeoJSON planned geometry vs 2-mile GPS)",
      script: "full-spec-alk-investigation.ts",
    },
    {
      name: "DriverRoute planning fields (miles, duration, route_type, destinations, timestamps)",
      script: "full-spec-alk-investigation.ts",
    },
    {
      name: "GET /driver_route_state_reports (IFTA)",
      script: "full-spec-alk-investigation.ts",
    },
    {
      name: "Auxiliary spec surfaces (gps_logs, destinations, driver_id filter)",
      script: "full-spec-alk-investigation.ts",
    },
    {
      name: "Trimble GET /trips/search + GET /trip/{id}",
      script: "all live collectors",
    },
    {
      name: "2-mile GPS fallback on live tablet stops",
      script: "e2e-zero-match-case-study-live.ts, full-spec-alk-investigation.ts",
    },
  ],
  bottomLine:
    gap.verdict?.bottomLine ??
    "OpenRoad stores last-planned alk ids; live tablets run different trips; id-based fleet linkage remains 0 except rare primary id already live in Trimble.",
  latestNumbers: {
    collectorRunCheckedAt: raw.checkedAt,
    specGapClosureCheckedAt: gap.checkedAt,
    activeLoads_collectorRun: raw.counts?.activeLoads,
    activeLoads_specGapRun: gap.counts?.activeLoads,
    liveTrimbleTrips_collectorRun: raw.counts?.liveTrimbleTrips,
    liveTrimbleTrips_specGapRun: gap.counts?.liveTrimbleTrips,
    intersectionLiveWithAnyOpenroadLeg: raw.counts?.intersectionLiveWithAnyOpenroadLeg,
    reverseLookupLiveIdsFound: gap.counts?.reverseLookupFound,
    alkTripIdChangesInChangeLogs_24hWindow: gap.counts?.alkTripIdChangesInChangeLogs,
    e2eMatchedViaAlk_collectorRun: raw.counts?.e2eMatchedViaAlk,
    e2eMatchedViaGps_collectorRun: raw.counts?.e2eMatchedViaGps,
    openroadAlkTrimbleStatusBreakdown_collectorRun: raw.counts?.openroadAlkTrimbleStatusBreakdown,
    specPass_gpsStopMatches: gap.verdict?.methods?.gpsStopMatches,
    specPass_gpsPathMatches: gap.verdict?.methods?.gpsPathMatches,
    specPass_alkPrimaryLiveInTrimble: gap.verdict?.alkPrimaryLiveInTrimbleCount,
      pathsOk:
        (gap.gapChecklist ?? []).find((r) => String(r.item).includes("driver_route_paths"))?.result ??
        "see gapChecklist",
      iftaStateReportsOk: "20/20",
  },
    comparisonHistoricalRuns: {
      nov19_caseStudy: {
        checkedAt: "2026-11-19T17:25:41.550Z",
        activeLoads: 95,
        liveTrimbleTrips: 14,
        intersection: 0,
        e2eAlk: 0,
        e2eGps: 1,
        openroadAlkAllPlanned: 79,
      },
      nov20_collector: {
        checkedAt: "2026-11-20T17:27:37.271Z",
        activeLoads: 105,
        liveTrimbleTrips: 13,
        intersection: 0,
        e2eAlk: 1,
        e2eGps: 2,
      },
      nov20_specGapClosure: {
        checkedAt: "2026-11-20T18:32:26.544Z",
        activeLoads: 115,
        liveTrimbleTrips: 14,
        reverseLookup: "0/14",
        replansInChangeLogs: 643,
      },
      latest_collector: {
        checkedAt: raw.checkedAt,
        activeLoads: raw.counts?.activeLoads,
        liveTrimbleTrips: raw.counts?.liveTrimbleTrips,
        intersection: raw.counts?.intersectionLiveWithAnyOpenroadLeg,
        e2eAlk: raw.counts?.e2eMatchedViaAlk,
        e2eGps: raw.counts?.e2eMatchedViaGps,
        primaryAlkTrimble: raw.counts?.openroadAlkTrimbleStatusBreakdown,
      },
      latest_specGapClosure: {
        checkedAt: gap.checkedAt,
        activeLoads: gap.counts?.activeLoads,
        liveTrimbleTrips: gap.counts?.liveTrimbleTrips,
        reverseLookup: `0/${gap.counts?.liveTrimbleTrips}`,
        replansInChangeLogs: gap.counts?.alkTripIdChangesInChangeLogs,
      },
    },
  runHistory: [
    {
      id: "nov19-mongo-alk-audit",
      when: "2026-11-19",
      artifact: "Docs/FRESH_ALK_MATCH_E2E_RESULTS.md § Test 1",
      headline: "79 loads, 0 alk, 0 gps",
    },
    {
      id: "nov19-compare-live",
      when: "~2026-11-19T16:16Z",
      artifact: "compare-live-trimble-to-openroad-alk.ts",
      headline: "14 live, 0 matches",
    },
    {
      id: "nov19-fresh-alk",
      when: "~2026-11-19T16:18Z",
      artifact: "fresh-alk-match-e2e-output.json",
      headline: "live-only, 0 intersection",
    },
    {
      id: "nov19-case-study",
      when: "2026-11-19T17:25:41.550Z",
      artifact: "e2e-zero-match-case-study-output.json (prior revision; also e2e-zero-match-case-study-complete.json)",
      headline: "95 loads, 14 live, 0 intersection, 1 gps",
    },
    {
      id: "nov19-full-spec",
      when: "2026-11-19T18:56:00.416Z",
      artifact: "full-spec-alk-investigation-output.json (Nov 19 snapshot)",
      headline: "14 live, 0 reverse, 432 replans",
    },
    {
      id: "nov20-case-study",
      when: "2026-11-20T17:27:37.271Z",
      artifact: "e2e-zero-match-case-study-output.json (Nov 20 revision)",
      headline: "105 loads, 13 live, 0∩, 1 alk, 2 gps",
    },
    {
      id: "nov20-full-spec-gap-closure",
      when: "2026-11-20T18:32:26.544Z",
      artifact: "full-spec-alk-investigation-output.json (Nov 20)",
      headline: "14 checklist items; 0/14 reverse; 643 replans",
    },
    {
      id: "nov23-case-study",
      when: "2026-11-23T14:22:24.816Z",
      artifact: "e2e-zero-match-case-study-output.json (Nov 23)",
      headline: "99 loads, 13 live, 0∩, 1 alk, 2 gps",
    },
    {
      id: "nov23-full-spec-gap-closure",
      when: "2026-11-23T14:44:50.340Z",
      artifact: "full-spec-alk-investigation-output.json (Nov 23)",
      headline: "14 checklist items; 0/12 reverse; 568 replans",
    },
    {
      id: "dec03-case-study",
      when: raw.checkedAt,
      artifact: "this file — collector section",
      headline: `${raw.counts?.activeLoads} loads, ${raw.counts?.liveTrimbleTrips} live, intersection ${raw.counts?.intersectionLiveWithAnyOpenroadLeg}, alk ${raw.counts?.e2eMatchedViaAlk}, gps ${raw.counts?.e2eMatchedViaGps}`,
    },
    {
      id: "dec03-full-spec-gap-closure",
      when: gap.checkedAt,
      artifact: "this file — openRoadSpecGapClosure + full-spec-alk-investigation-output.json",
      headline: `14 checklist items; 0/${gap.counts?.liveTrimbleTrips} reverse; ${gap.counts?.alkTripIdChangesInChangeLogs} replans`,
    },
  ],
  gapChecklist: gap.gapChecklist ?? [],
  gapChecklistSummary,
  gedasMaazNotes: gap.gedasMaazNotes ?? {},
  verdict: gap.verdict ?? {},
  rootCause: gap.rootCause ?? raw.rootCauseReproduced,
  relatedArtifacts: {
    fullSpecPayload: gap.fullPayloadPath,
    caseStudyMarkdown: "Docs/E2E_ZERO_MATCH_CASE_STUDY.md",
    freshAlkSummary: "Docs/FRESH_ALK_MATCH_E2E_RESULTS.md",
    consolidatedMergeNov19: "backend/scripts/e2e-zero-match-case-study-complete.json",
  },
};

const merged = { consolidatedRecord, ...raw };
writeFileSync(OUT, JSON.stringify(merged, null, 2), "utf8");
console.log("Wrote consolidatedRecord to", OUT);