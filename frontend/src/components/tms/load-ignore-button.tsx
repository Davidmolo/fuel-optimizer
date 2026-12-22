"use client";

import { IconEyeOff } from "@/components/common/icons";
import { text } from "@/constants/text";
import { cn } from "@/lib/utils";

type LoadIgnoreButtonProps = {
  onClick: () => void;
  className?: string;
  size?: "sm" | "md";
};

export default function LoadIgnoreButton({ onClick, className, size = "md" }: LoadIgnoreButtonProps) {
  const label = text.tms.issueIgnore.ignoreLoadAction;

  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-surface-muted hover:text-foreground",
        size === "sm" ? "h-7 w-7" : "h-8 gap-1.5 px-2 text-xs font-medium",
        className,
      )}
    >
      <IconEyeOff className={size === "sm" ? "h-3.5 w-3.5" : "h-3.5 w-3.5"} />
      {size === "md" ? <span>{label}</span> : null}
    </button>
  );
}