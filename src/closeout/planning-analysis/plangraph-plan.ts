import { parse as parseYaml } from "yaml";
import { isNonArtifactPlanningClass, type PlanningSource } from "./policy.js";

export const PLANGRAPH_PLAN_RATIONALE = "plangraph plan: validated by planctl plan-check, not by this audit";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isPlangraphPlan(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (!Array.isArray(value.nodes)) return false;
  if (value.nodes.length === 0) {
    return typeof value.project_policy === "number"
      && Number.isInteger(value.project_policy)
      && typeof value.graph_id === "string"
      && value.graph_id.length > 0;
  }
  return value.nodes.every((node) => (
    isRecord(node)
    && typeof node.id === "string"
    && node.id.length > 0
    && typeof node.node_type === "string"
    && node.node_type.startsWith("t.")
  ));
}

function parsePlangraphJson(content: string): unknown {
  if (!content.trimStart().startsWith("{")) return undefined;
  try {
    parseYaml(content);
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}

export function isPlangraphPlanSource(content: string): boolean {
  return isPlangraphPlan(parsePlangraphJson(content));
}

export function contextualizePlangraphPlanSources(
  sources: readonly PlanningSource[],
): readonly PlanningSource[] {
  return sources.map((source) => {
    if (source.compoundEnvelope !== undefined) return source;
    if (source.declaredClass !== undefined && !isNonArtifactPlanningClass(source.declaredClass)) {
      return source;
    }
    if (!isPlangraphPlanSource(source.content)) return source;
    return {
      ...source,
      classificationRationale: PLANGRAPH_PLAN_RATIONALE,
      declaredClass: "reference",
    };
  });
}
