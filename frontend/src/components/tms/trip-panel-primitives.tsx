import type { TripPanelDisclosureProps } from "@/components/tms/types";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export function TripPanelCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl bg-surface shadow-[0_1px_2px_rgba(15,23,42,0.04)] ring-1 ring-border/55",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function TripPanelDivider() {
  return <div className="h-px bg-border/70" role="presentation" />;
}

export function TripPanelSection({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("px-3 py-2.5", className)}>{children}</div>;
}

export function TripStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-[10px] font-medium tracking-wide text-muted uppercase">{label}</p>
      <p className="mt-0.5 truncate text-xs font-semibold text-foreground">{value}</p>
    </div>
  );
}

export function TripPanelDisclosure({ summary, preview, defaultOpen = false, children }: TripPanelDisclosureProps) {
  return (
    <details className="group" open={defaultOpen}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 marker:content-none [&::-webkit-details-marker]:hidden">
        <Chevron className="text-muted transition group-open:rotate-180" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-foreground">{summary}</p>
          {preview ? <p className="mt-0.5 line-clamp-1 text-[11px] text-muted group-open:hidden">{preview}</p> : null}
        </div>
      </summary>
      <div className="border-t border-border/60 px-3 pb-2.5 pt-2">{children}</div>
    </details>
  );
}

function Chevron({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={cn("h-3.5 w-3.5 shrink-0", className)}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      aria-hidden
    >
      <path d="M4 6l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
