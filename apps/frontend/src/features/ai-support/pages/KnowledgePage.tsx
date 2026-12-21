import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Search, Trash2, Upload } from "lucide-react";
import { requireService } from "../api/production";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from "../components/Shared";
import { useSupport, useSupportQuery } from "../SupportProvider";

export function KnowledgePage() {
  const host = useSupport();
  const queryClient = useQueryClient();
  const [category, setCategory] = useState("Policy");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<
    { id: string; title: string; relevance: number; page?: number }[] | null
  >(null);

  const docsQuery = useSupportQuery(
    ["documents"],
    () => requireService(host.services, "listDocuments")(),
    Boolean(host.services.listDocuments),
  );

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: ["ai-support", host.mode, host.user.id, "documents"],
    });

  const uploadMutation = useMutation({
    mutationFn: (file: File) =>
      requireService(host.services, "uploadDocument")(file, category),
    onSuccess: () => void invalidate(),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => requireService(host.services, "deleteDocument")(id),
    onSuccess: () => void invalidate(),
  });

  const reprocessMutation = useMutation({
    mutationFn: (id: string) => requireService(host.services, "reprocessDocument")(id),
    onSuccess: () => void invalidate(),
  });

  const retrieveMutation = useMutation({
    mutationFn: (q: string) => requireService(host.services, "retrieveKnowledge")(q),
    onSuccess: (res) => setSearchResults(res),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge Base"
        description="Upload policy documents, trigger reprocessing, and test retrieval against the active backend."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="ai-control"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="Policy">Policy</option>
              <option value="Billing">Billing</option>
              <option value="FAQ">FAQ</option>
            </select>
            <label className="ai-button cursor-pointer">
              <Upload className="h-4 w-4" />
              Upload Document
              <input
                type="file"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) uploadMutation.mutate(file);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
        }
      />

      {/* Retrieval test */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (searchQuery.trim()) retrieveMutation.mutate(searchQuery.trim());
        }}
        className="ai-card flex flex-wrap items-center gap-2 p-4"
      >
        <input
          className="ai-control flex-1"
          placeholder="Test knowledge retrieval (e.g. payment transfer policy)..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
        <button type="submit" disabled={retrieveMutation.isPending} className="ai-control">
          <Search className="h-4 w-4" />
          Retrieve
        </button>
        {searchResults && (
          <div className="mt-2 w-full text-xs">
            {searchResults.length === 0 ? (
              <span className="ai-muted">No matching references returned.</span>
            ) : (
              <ul className="space-y-1">
                {searchResults.map((ref) => (
                  <li key={ref.id} className="flex items-center justify-between">
                    <span>
                      <strong>{ref.title}</strong>
                      {ref.page ? ` (p. ${ref.page})` : ""}
                    </span>
                    <StatusBadge label={`${Math.round(ref.relevance * 100)}%`} tone="success" />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </form>

      {docsQuery.isLoading && <LoadingState label="Loading documents..." />}
      {docsQuery.isError && (
        <ErrorState
          message={docsQuery.error instanceof Error ? docsQuery.error.message : "Failed to load documents."}
          onRetry={() => void docsQuery.refetch()}
        />
      )}

      {!docsQuery.isLoading && (docsQuery.data?.length ?? 0) === 0 && (
        <EmptyState
          title="No documents uploaded"
          description="Upload a document above to track extraction, embedding, and indexing status."
        />
      )}

      {docsQuery.data && docsQuery.data.length > 0 && (
        <div className="ai-card overflow-x-auto">
          <table className="ai-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Category</th>
                <th>Status</th>
                <th>Extraction</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {docsQuery.data.map((doc) => (
                <tr key={doc.id}>
                  <td className="font-medium">{doc.name}</td>
                  <td>{doc.category}</td>
                  <td>
                    <StatusBadge
                      label={doc.status}
                      tone={doc.status === "indexed" ? "success" : doc.status === "failed" ? "danger" : "warning"}
                    />
                  </td>
                  <td className="ai-muted text-xs">{doc.extractionStatus}</td>
                  <td>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => reprocessMutation.mutate(doc.id)}
                        className="ai-control py-1 text-xs"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Reprocess
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteMutation.mutate(doc.id)}
                        className="ai-control py-1 text-xs"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                    </div>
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
