"use client";

import { text } from "@/constants/text";

export default function TripRouteMapLegend({
  hasTrip,
  useCorridorStations,
}: {
  hasTrip: boolean;
  useCorridorStations: boolean;
}) {
  return (
    <div className="pointer-events-none absolute bottom-2 left-2 z-[400] max-w-[calc(100%-4.5rem)]">
      <div className="flex flex-wrap gap-x-3 gap-y-1 rounded-xl border border-border/80 bg-white/92 px-2.5 py-1.5 shadow-[0_8px_20px_rgba(15,23,42,0.08)] backdrop-blur-sm">
        {hasTrip ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
              <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#16a34a] text-[8px] text-white">
                ➤
              </span>
              {text.map.truck}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
              <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-primary text-[8px] font-bold text-white">
                1
              </span>
              {text.map.pickup}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
              <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-primary text-[8px] font-bold text-white">
                2
              </span>
              {text.map.delivery}
            </span>
          </>
        ) : null}
        {useCorridorStations ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
              <span className="h-1.5 w-6 rounded-full bg-[#38bdf8]/50" />
              {text.map.corridor}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
              <span className="rounded-full bg-[#7c3aed] px-1.5 py-0.5 text-[9px] font-semibold text-white">
                {text.map.fuelOrder}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
              <span className="rounded-full bg-[#059669] px-1.5 py-0.5 text-[9px] font-semibold text-white">
                {text.map.laterFill}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
              <span className="rounded-full bg-[#ca8a04] px-1.5 py-0.5 text-[9px] font-semibold text-white">
                {text.map.cheapest}
              </span>
            </span>
          </>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
            <span className="h-2 w-2 rounded-full bg-[#ea580c]" />
            {text.map.relayStation}
          </span>
        )}
      </div>
    </div>
  );
}
