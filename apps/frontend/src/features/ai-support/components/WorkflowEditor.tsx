import { useCallback } from "react";
import {
  addEdge,
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Plus, Save, UploadCloud } from "lucide-react";
import type { Workflow } from "../api/contracts";

interface Props {
  workflow: Workflow;
  saving?: boolean;
  onSave: (next: Workflow) => void;
  onPublish?: (workflowId: string) => void;
}

export function WorkflowEditor({
  workflow,
  saving = false,
  onSave,
  onPublish,
}: Props) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(workflow.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(workflow.edges);

  const onConnect = useCallback(
    (connection: Connection) => {
      setEdges((eds) => addEdge(connection, eds));
    },
    [setEdges],
  );

  const addStepNode = () => {
    const newId = `step-${Date.now()}`;
    setNodes((prev) => [
      ...prev,
      {
        id: newId,
        position: { x: 240 + prev.length * 40, y: 240 },
        data: { label: "New tool step", kind: "tool" },
      },
    ]);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{workflow.name}</h2>
          <p className="ai-muted text-xs">
            Version {workflow.version} · {workflow.published ? "Published" : "Draft"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={addStepNode} className="ai-control">
            <Plus className="h-4 w-4" />
            Add Step
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => onSave({ ...workflow, nodes, edges })}
            className="ai-button"
          >
            <Save className="h-4 w-4" />
            {saving ? "Saving..." : "Save Draft"}
          </button>
          {onPublish && (
            <button
              type="button"
              disabled={saving || workflow.published}
              onClick={() => onPublish(workflow.id)}
              className="ai-control"
            >
              <UploadCloud className="h-4 w-4" />
              {workflow.published ? "Published" : "Publish"}
            </button>
          )}
        </div>
      </div>

      <div
        className="ai-card overflow-hidden"
        style={{ height: 480 }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          fitView
        >
          <Background />
          <Controls />
          <MiniMap />
        </ReactFlow>
      </div>
    </div>
  );
}
