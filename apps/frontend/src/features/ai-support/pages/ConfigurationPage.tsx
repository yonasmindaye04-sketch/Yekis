import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import type { AgentConfiguration } from "../api/contracts";
import { requireService } from "../api/production";
import { ErrorState, LoadingState, PageHeader, StatusBadge } from "../components/Shared";
import { useSupport, useSupportQuery } from "../SupportProvider";

export function ConfigurationPage() {
  const host = useSupport();
  const queryClient = useQueryClient();
  const query = useSupportQuery(
    ["configuration"],
    () => requireService(host.services, "getConfiguration")(),
    Boolean(host.services.getConfiguration),
  );

  const [draft, setDraft] = useState<AgentConfiguration | null>(null);

  useEffect(() => {
    if (query.data) setDraft(query.data);
  }, [query.data]);

  const saveMutation = useMutation({
    mutationFn: (next: AgentConfiguration) =>
      requireService(host.services, "saveConfiguration")(next),
    onSuccess: (saved) => {
      setDraft(saved);
      void queryClient.invalidateQueries({
        queryKey: ["ai-support", host.mode, host.user.id, "configuration"],
      });
    },
  });

  if (query.isLoading) return <LoadingState label="Loading agent configuration..." />;
  if (query.isError) {
    return (
      <ErrorState
        message={query.error instanceof Error ? query.error.message : "Failed to load configuration."}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (!draft) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Configuration"
        description="Manage system instructions, model parameters, escalation thresholds, and memory retention."
        actions={<StatusBadge label={`Version ${draft.version}`} tone="info" />}
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate(draft);
        }}
        className="ai-card space-y-5 p-5"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="font-medium">Agent Name</span>
            <input
              className="ai-control w-full"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>

          <label className="space-y-1 text-sm">
            <span className="font-medium">Tone</span>
            <input
              className="ai-control w-full"
              value={draft.tone}
              onChange={(e) => setDraft({ ...draft, tone: e.target.value })}
            />
          </label>
        </div>

        <label className="block space-y-1 text-sm">
          <span className="font-medium">System Instructions</span>
          <textarea
            rows={3}
            className="ai-control w-full"
            value={draft.systemInstructions}
            onChange={(e) => setDraft({ ...draft, systemInstructions: e.target.value })}
          />
        </label>

        <label className="block space-y-1 text-sm">
          <span className="font-medium">Policy Constraints</span>
          <textarea
            rows={2}
            className="ai-control w-full"
            value={draft.policyConstraints}
            onChange={(e) => setDraft({ ...draft, policyConstraints: e.target.value })}
          />
        </label>

        <div className="grid gap-4 sm:grid-cols-3">
          <label className="space-y-1 text-sm">
            <span className="font-medium">Temperature</span>
            <input
              type="number"
              step="0.1"
              min="0"
              max="2"
              className="ai-control w-full"
              value={draft.temperature}
              onChange={(e) => setDraft({ ...draft, temperature: Number(e.target.value) })}
            />
          </label>

          <label className="space-y-1 text-sm">
            <span className="font-medium">Confidence Threshold</span>
            <input
              type="number"
              step="0.05"
              min="0"
              max="1"
              className="ai-control w-full"
              value={draft.confidenceThreshold}
              onChange={(e) =>
                setDraft({ ...draft, confidenceThreshold: Number(e.target.value) })
              }
            />
          </label>

          <label className="space-y-1 text-sm">
            <span className="font-medium">Retention Days</span>
            <input
              type="number"
              min="1"
              className="ai-control w-full"
              value={draft.retentionDays}
              onChange={(e) => setDraft({ ...draft, retentionDays: Number(e.target.value) })}
            />
          </label>
        </div>

        <div className="flex items-center justify-between pt-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
            />
            Agent Enabled
          </label>

          <button type="submit" disabled={saveMutation.isPending} className="ai-button">
            <Save className="h-4 w-4" />
            {saveMutation.isPending ? "Saving..." : "Save Configuration"}
          </button>
        </div>
      </form>
    </div>
  );
}
