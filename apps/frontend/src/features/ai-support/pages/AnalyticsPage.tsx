import { useState } from "react";
import type { DateRange } from "../api/contracts";
import { requireService } from "../api/production";
import {
  ConversationTrendChart,
  ResolutionBreakdownChart,
} from "../components/SupportCharts";
import {
  DateRangeSelector,
  ErrorState,
  LoadingState,
  PageHeader,
} from "../components/Shared";
import { useSupport, useSupportQuery } from "../SupportProvider";

export function AnalyticsPage() {
  const host = useSupport();
  const [range, setRange] = useState<DateRange>("30d");

  const query = useSupportQuery(
    ["dashboard", range],
    () => requireService(host.services, "getDashboard")(range),
    Boolean(host.services.getDashboard),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description="Deep-dive resolution performance, escalation rates, and AI vs human breakdown."
        actions={<DateRangeSelector value={range} onChange={setRange} />}
      />

      {query.isLoading && <LoadingState label="Loading analytics..." />}
      {query.isError && (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : "Failed to load analytics."}
          onRetry={() => void query.refetch()}
        />
      )}

      {query.data && (
        <div className="grid gap-6 xl:grid-cols-2">
          <ConversationTrendChart data={query.data.trends} />
          <ResolutionBreakdownChart data={query.data.trends} />
        </div>
      )}
    </div>
  );
}
