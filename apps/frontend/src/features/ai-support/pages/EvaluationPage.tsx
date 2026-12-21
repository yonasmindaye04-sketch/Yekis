import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Play, Plus } from "lucide-react";
import type { EvaluationResult } from "../api/contracts";
import { requireService } from "../api/production";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from "../components/Shared";
import { useSupport, useSupportQuery } from "../SupportProvider";

export function EvaluationPage() {
  const host = useSupport();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [input, setInput] = useState("");
  const [expectedOutcome, setExpectedOutcome] = useState("");
  const [lastResult, setLastResult] = useState<EvaluationResult | null>(null);

  const query = useSupportQuery(
    ["scenarios"],
    () => requireService(host.services, "listScenarios")(),
    Boolean(host.services.listScenarios),
  );

  const createMutation = useMutation({
    mutationFn: () =>
      requireService(host.services, "createScenario")({
        name,
        input,
        expectedOutcome,
      }),
    onSuccess: () => {
      setName("");
      setInput("");
      setExpectedOutcome("");
      void queryClient.invalidateQueries({
        queryKey: ["ai-support", host.mode, host.user.id, "scenarios"],
      });
    },
  });

  const runMutation = useMutation({
    mutationFn: (id: string) => requireService(host.services, "runEvaluation")(id),
    onSuccess: (res) => setLastResult(res),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Evaluation"
        description="Define test scenarios and run regression checks against agent policy constraints."
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && input.trim()) createMutation.mutate();
        }}
        className="ai-card grid gap-3 p-4 sm:grid-cols-3"
      >
        <input
          className="ai-control"
          placeholder="Scenario name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className="ai-control"
          placeholder="Customer input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <div className="flex gap-2">
          <input
            className="ai-control flex-1"
            placeholder="Expected outcome"
            value={expectedOutcome}
            onChange={(e) => setExpectedOutcome(e.target.value)}
          />
          <button type="submit" disabled={createMutation.isPending} className="ai-button">
            <Plus className="h-4 w-4" />
            Add
          </button>
        </div>
      </form>

      {lastResult && (
        <div className="ai-card flex items-center justify-between p-4 text-sm">
          <div>
            <strong>Last Evaluation:</strong> {lastResult.response}
          </div>
          <StatusBadge
            label={lastResult.passed ? "Passed" : "Failed"}
            tone={lastResult.passed ? "success" : "danger"}
          />
        </div>
      )}

      {query.isLoading && <LoadingState label="Loading scenarios..." />}
      {query.isError && (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : "Failed to load scenarios."}
          onRetry={() => void query.refetch()}
        />
      )}

      {!query.isLoading && (query.data?.length ?? 0) === 0 && (
        <EmptyState
          title="No evaluation scenarios"
          description="Create a scenario above to validate agent responses."
        />
      )}

      {query.data && query.data.length > 0 && (
        <div className="ai-card overflow-x-auto">
          <table className="ai-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Input</th>
                <th>Expected</th>
                <th className="text-right">Run</th>
              </tr>
            </thead>
            <tbody>
              {query.data.map((scenario) => (
                <tr key={scenario.id}>
                  <td className="font-medium">{scenario.name}</td>
                  <td>{scenario.input}</td>
                  <td className="ai-muted text-xs">{scenario.expectedOutcome}</td>
                  <td className="text-right">
                    <button
                      type="button"
                      onClick={() => runMutation.mutate(scenario.id)}
                      className="ai-control py-1 text-xs"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Run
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
