import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button, Skeleton } from "./Shared";

/** Honest loading placeholder shown while a control-plane request is in flight. */
export function LoadingState({
  label = "Loading live data...",
  rows = 4,
}: {
  label?: string;
  rows?: number;
}) {
  return (
    <div className="px-4 pt-4 pb-5 sm:px-6" role="status" aria-live="polite" aria-busy="true">
      <div className="mb-3 flex items-center gap-2 text-[12px] font-medium text-[var(--tx-tertiary)]">
        <RefreshCw className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        <span>{label}</span>
      </div>
      <div className="grid gap-3" aria-hidden="true" inert>
        {Array.from({ length: rows }).map((_, index) => (
          <Skeleton
            key={index}
            className={index === 0 ? "h-20 w-full" : "h-12 w-full"}
          />
        ))}
      </div>
    </div>
  );
}

/** Error panel with retry for a failed control-plane resource load. */
export function ErrorState({
  message,
  onRetry,
  title = "Could not load live data",
}: {
  message: string;
  onRetry?: () => void;
  title?: string;
}) {
  return (
    <div className="px-4 pt-4 pb-5 sm:px-6" role="alert">
      <div className="flex flex-col gap-3 rounded-xl border border-[var(--bd-default)] bg-[var(--bg-surface)] p-4 shadow-[var(--sh-card)] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--st-danger)]" />
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-[var(--st-danger)]">
              {title}
            </p>
            <p className="mt-0.5 break-words text-[12px] leading-5 text-[var(--tx-secondary)]">
              {message}
            </p>
          </div>
        </div>
        {onRetry && (
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={onRetry}
          >
            Retry
          </Button>
        )}
      </div>
    </div>
  );
}

/** Compact inline error for failed mutations or field actions. */
export function InlineError({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="text-[12px] font-medium leading-5 text-[var(--st-danger)]"
    >
      {message}
    </p>
  );
}

/** Success feedback for mutations. */
export function InlineNotice({
  message,
}: {
  message: string | null | undefined;
}) {
  if (!message) return null;
  return (
    <p
      role="status"
      className="text-[12px] font-medium leading-5 text-[var(--st-success)]"
    >
      {message}
    </p>
  );
}
