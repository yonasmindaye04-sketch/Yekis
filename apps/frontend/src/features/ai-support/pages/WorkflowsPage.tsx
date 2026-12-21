import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Workflow } from "../api/contracts";
import { requireService } from "../api/production";
import { EmptyState, ErrorState, LoadingState, PageHeader } from "../components/Shared";
import { WorkflowEditor } from "../components/WorkflowEditor";
import { useSupport, useSupportQuery } from "../SupportProvider";

export function WorkflowsPage() {
  const host = useSupport();
  const queryClient = useQueryClient();

  const query = useSupportQuery(
    ["workflows"],
    () => requireService(host.services, "listWorkflows")(),
    Boolean(host.services.listWorkflows),
  );

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: ["ai-support", host.mode, host.user.id, "workflows"],
    });

  const saveMutation = useMutation({
    mutationFn: (workflow: Workflow) =>
      requireService(host.services, "saveWorkflow")(workflow),
    onSuccess: () => void invalidate(),
  });

  const publishMutation = useMutation({
    mutationFn: (id: string) =>
      requireService(host.services, "publishWorkflow")(id),
    onSuccess: () => void invalidate(),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workflows"
        description="Edit decision graphs, add tool steps, save draft versions, and publish."
      />

      {query.isLoading && <LoadingState label="Loading workflows..." />}
      {query.isError && (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : "Failed to load workflows."}
          onRetry={() => void query.refetch()}
        />
      )}

      {!query.isLoading && (query.data?.length ?? 0) === 0 && (
        <EmptyState
          title="No workflows configured"
          description="Connect a backend workflow source or use demo mode to edit a sample payment flow."
        />
      )}

      {query.data?.map((workflow) => (
        <WorkflowEditor
          key={`${workflow.id}-v${workflow.version}`}
          workflow={workflow}
          saving={saveMutation.isPending || publishMutation.isPending}
          onSave={(next) => saveMutation.mutate(next)}
          onPublish={
            host.services.publishWorkflow
              ? (id) => publishMutation.mutate(id)
              : undefined
          }
        />
      ))}
    </div>
  );
}
