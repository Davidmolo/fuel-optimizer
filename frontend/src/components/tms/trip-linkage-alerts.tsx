import { text } from "@/constants/text";
import type { TripLinkageIssue } from "@/lib/trip-linkage-status";
import { cn } from "@/lib/utils";

type TripLinkageAlertsProps = {
  issues: TripLinkageIssue[];
  compact?: boolean;
};

function IssueList({ issues, dense }: { issues: TripLinkageIssue[]; dense?: boolean }) {
  return (
    <ul className={cn(dense ? "space-y-2" : "space-y-2")}>
      {issues.map((issue) => (
        <li key={issue.key} className="min-w-0 border-t border-border/80 pt-2 first:border-t-0 first:pt-0">
          <p className={cn("font-medium text-foreground", dense ? "text-xs" : "text-sm")}>{issue.title}</p>
          <p className={cn("mt-0.5 leading-snug text-muted", dense ? "text-[11px]" : "text-xs")}>{issue.detail}</p>
          <p className={cn("mt-0.5 font-medium text-foreground/90", dense ? "text-[11px]" : "text-xs")}>
            {issue.action}
          </p>
        </li>
      ))}
    </ul>
  );
}

export default function TripLinkageAlerts({ issues, compact = false }: TripLinkageAlertsProps) {
  if (issues.length === 0) {
    return null;
  }

  if (compact) {
    const preview = issues.map((issue) => issue.title).join(" · ");
    const label =
      issues.length === 1 ? text.tms.tripPanel.issue : text.tms.tripPanel.issuesCount(issues.length);

    return (
      <details
        className="group rounded-[var(--radius-lg)] border border-border border-l-[3px] border-l-amber-500/80 bg-background"
        open={issues.length <= 2}
      >
        <summary className="cursor-pointer list-none px-2.5 py-2 marker:content-none [&::-webkit-details-marker]:hidden">
          <div className="flex items-start gap-2">
            <ButtonChevron />
            <div className="min-w-0 flex-1">
              <p className="section-label">{label}</p>
              <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted group-open:hidden">{preview}</p>
            </div>
          </div>
        </summary>
        <div className="border-t border-border px-2.5 pb-2.5 pt-2">
          <IssueList issues={issues} dense />
        </div>
      </details>
    );
  }

  return (
    <div className="space-y-2">
      {issues.map((issue) => (
        <div
          key={issue.key}
          className="rounded-[var(--radius-lg)] border border-border border-l-[3px] border-l-amber-500/80 bg-background px-3 py-2.5"
        >
          <p className="text-sm font-medium text-foreground">{issue.title}</p>
          <p className="mt-1 text-xs text-muted">{issue.detail}</p>
          <p className="mt-1.5 text-xs font-medium text-foreground/90">{issue.action}</p>
        </div>
      ))}
    </div>
  );
}
function ButtonChevron() {
  return (
    <span
      className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center text-muted transition group-open:rotate-180"
      aria-hidden
    >
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.75">
        <path d="M4 6l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
