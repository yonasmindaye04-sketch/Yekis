import type { AgentTool, AgentToolDefinition } from "./types.js";

/** Convert a typed tool definition into the untyped registry shape. */
export function defineTool<TInput, TOutput>(
  definition: AgentToolDefinition<TInput, TOutput>,
): AgentTool {
  return {
    name: definition.name,
    displayName: definition.displayName,
    category: definition.category,
    description: definition.description,
    scope: definition.scope,
    readOnly: definition.readOnly,
    inputSchema: definition.inputSchema as AgentTool["inputSchema"],
    outputSchema: definition.outputSchema as AgentTool["outputSchema"],
    timeoutMs: definition.timeoutMs ?? 5_000,
    execute: (input, actor) => definition.execute(input as TInput, actor),
  };
}
