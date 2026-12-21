import { useState } from "react";
import {
  Activity,
  Bot,
  CheckCircle2,
  Clock,
  MessageSquare,
  ShieldAlert,
} from "lucide-react";
import type { DateRange } from "../api/contracts";
import { requireService } from "../api/production";
import { ConversationTrendChart } from "../components/SupportCharts";
import {
  DateRangeSelector,
  ErrorState,
  LoadingState,
  MetricCard,
  PageHeader,
} from "../components/Shared";
import { useSupport, useSupportQuery } from "../SupportProvider";

export function OverviewPage() {
  const host = useSupport();
  const [range, setRange] = useState<DateRange>("7d");

  const query = useSupportQuery(
    ["dashboard", range],
    () => requireService(host.services, "getDashboard")(range),
    Boolean(host.services.getDashboard),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description="Real-time operational health and resolution metrics for the Yekis AI Support Center."
        actions={<DateRangeSelector value={range} onChange={setRange} />}
      />

      {query.isLoading && <LoadingState label="Loading dashboard metrics..." />}
      {query.isError && (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : "Failed to load dashboard."}
          onRetry={() => void query.refetch()}
        />
      )}

      {query.data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              title="Total Conversations"
              value={query.data.totalConversations.toLocaleString()}
              description={`Last ${range}`}
              icon={<MessageSquare className="h-4 w-4" />}
            />
            <MetricCard
              title="AI Resolved"
              value={query.data.aiResolved.toLocaleString()}
              description="Verified resolved by AI"
              icon={<Bot className="h-4 w-4" />}
            />
            <MetricCard
              title="Escalations"
              value={query.data.escalations.toLocaleString()}
              description="Routed to human specialists"
              icon={<ShieldAlert className="h-4 w-4" />}
            />
            <MetricCard
              title="Avg Response"
              value={
                query.data.averageResponseMs !== null
                  ? `${(query.data.averageResponseMs / 1000).toFixed(2)}s`
                  : "—"
              }
              description="Median first reply"
              icon={<Clock className="h-4 w-4" />}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <MetricCard
              title="First Contact Resolution"
              value={query.data.firstContactResolution !== null ? `${query.data.firstContactResolution}%` : "—"}
              icon={<CheckCircle2 className="h-4 w-4" />}
            />
            <MetricCard
              title="Tool Success Rate"
              value={query.data.toolSuccessRate !== null ? `${query.data.toolSuccessRate}%` : "—"}
              icon={<Activity className="h-4 w-4" />}
            />
            <MetricCard
              title="Retrieval Precision"
              value={query.data.retrievalPrecision !== null ? `${query.data.retrievalPrecision}%` : "—"}
              icon={<Bot className="h-4 w-4" />}
            />
          </div>

          <ConversationTrendChart data={query.data.trends} />
        </>
      )}
    </div>
  );
}
