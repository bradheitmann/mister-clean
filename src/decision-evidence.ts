export const DECISION_EVIDENCE_SCHEMA_ID = "mister-clean.decision-evidence/1";

export type DecisionEvidenceProblemCode = string;

export interface DecisionEvidenceProblem {
  readonly line: number | null;
  readonly path: string;
  readonly code: DecisionEvidenceProblemCode;
  readonly detail: string;
}

export interface DecisionEvidenceReport {
  readonly valid: boolean;
  readonly closed: "sidecar_match" | "sidecar_mismatch" | "sidecar_missing" | "unclosed";
  readonly lines: number;
  readonly problems: readonly DecisionEvidenceProblem[];
  readonly summary: { readonly decisions: number; readonly aggregates: number; readonly groups: number };
}

export interface DecisionEvidenceValidateOptions {
  readonly allowUnclosed?: boolean;
}

export function validateDecisionEvidenceFile(
  _jsonl: Uint8Array,
  _sidecar: string | null,
  _options: DecisionEvidenceValidateOptions = {},
): DecisionEvidenceReport {
  return { valid: false, closed: "unclosed", lines: 0, problems: [], summary: { decisions: 0, aggregates: 0, groups: 0 } };
}
