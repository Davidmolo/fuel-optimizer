import type { TripLinkageAlertsProps } from "@/components/tms/types";
import { text } from "@/constants/text";
import { cn } from "@/lib/utils";

export default function TripLinkageAlerts({
  issues,
  compact = false,
  hideLabel = false,
}: TripLinkageAlertsProps) {
  if (issues.length === 0) {
    return null;
  }

  const label =
    issues.length === 1 ? text.tms.tripPanel.issue : text.tms.tripPanel.issuesCount(issues.length);

  return (
    <section className="min-w-0" aria-label={label}>
      {hideLabel ? null : <p className="section-label mb-2">{label}</p>}
      <ul className={cn(compact ? "space-y-2.5" : "space-y-3")}>
        {issues.map((issue) => (
          <li key={issue.key} className="min-w-0 border-l-2 border-amber-400/85 pl-2.5">
            <p className={cn("font-medium text-foreground", compact ? "text-xs" : "text-sm")}>{issue.title}</p>
            <p className={cn("mt-0.5 leading-snug text-muted", compact ? "text-[11px]" : "text-xs")}>
              {issue.detail}
            </p>
            {issue.facts?.map((fact) => (
              <p
                key={fact}
                className={cn("mt-0.5 leading-snug text-foreground/75", compact ? "text-[11px]" : "text-xs")}
              >
                {fact}
              </p>
            ))}
            <p className={cn("mt-1 leading-snug text-foreground/90", compact ? "text-[11px]" : "text-xs")}>
              {issue.action}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}