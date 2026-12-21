import { requireService } from "../api/production";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from "../components/Shared";
import { useSupport, useSupportQuery } from "../SupportProvider";

export function ActivityPage() {
  const host = useSupport();

  const query = useSupportQuery(
    ["activity"],
    () => requireService(host.services, "listActivity")(),
    Boolean(host.services.listActivity),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Activity Log"
        description="Audit trail of human replies, assignments, resolutions, configuration changes, and workflow saves."
      />

      {query.isLoading && <LoadingState label="Loading activity..." />}
      {query.isError && (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : "Failed to load activity."}
          onRetry={() => void query.refetch()}
        />
      )}

      {!query.isLoading && (query.data?.length ?? 0) === 0 && (
        <EmptyState
          title="No activity recorded yet"
          description="Actions taken in the Support Center will appear here."
        />
      )}

      {query.data && query.data.length > 0 && (
        <div className="ai-card overflow-x-auto">
          <table className="ai-table">
            <thead>
              <tr>
                <th>Type</th>
                <th>Actor</th>
                <th>Description</th>
                <th>Status</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {query.data.map((event) => (
                <tr key={event.id}>
                  <td className="font-mono text-xs">{event.type}</td>
                  <td>{event.actor}</td>
                  <td>{event.description}</td>
                  <td>
                    <StatusBadge
                      label={event.status}
                      tone={
                        event.status === "success"
                          ? "success"
                          : event.status === "failed"
                            ? "danger"
                            : "warning"
                      }
                    />
                  </td>
                  <td className="ai-muted text-xs">
                    {new Date(event.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
