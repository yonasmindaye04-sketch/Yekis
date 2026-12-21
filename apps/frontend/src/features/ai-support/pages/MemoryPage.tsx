import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { requireService } from "../api/production";
import { EmptyState, ErrorState, LoadingState, PageHeader } from "../components/Shared";
import { useSupport, useSupportQuery } from "../SupportProvider";

export function MemoryPage() {
  const host = useSupport();
  const queryClient = useQueryClient();

  const query = useSupportQuery(
    ["memory"],
    () => requireService(host.services, "listMemory")(),
    Boolean(host.services.listMemory),
  );

  const clearMutation = useMutation({
    mutationFn: (id: string) => requireService(host.services, "clearMemory")(id),
    onSuccess: () =>
      void queryClient.invalidateQueries({
        queryKey: ["ai-support", host.mode, host.user.id, "memory"],
      }),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Memory"
        description="Inspect authorized, redacted session summaries and clear expired or sensitive records."
      />

      {query.isLoading && <LoadingState label="Loading memory records..." />}
      {query.isError && (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : "Failed to load memory."}
          onRetry={() => void query.refetch()}
        />
      )}

      {!query.isLoading && (query.data?.length ?? 0) === 0 && (
        <EmptyState
          title="No memory records"
          description="Session summaries will appear here once stored by the backend."
        />
      )}

      {query.data && query.data.length > 0 && (
        <div className="ai-card overflow-x-auto">
          <table className="ai-table">
            <thead>
              <tr>
                <th>Session</th>
                <th>Summary</th>
                <th>Expires</th>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {query.data.map((record) => (
                <tr key={record.id}>
                  <td className="font-mono text-xs">{record.sessionId}</td>
                  <td>{record.summary}</td>
                  <td className="ai-muted text-xs">{new Date(record.expiresAt).toLocaleDateString()}</td>
                  <td className="text-right">
                    <button
                      type="button"
                      onClick={() => clearMutation.mutate(record.id)}
                      className="ai-control py-1 text-xs"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clear
                    </button>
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
