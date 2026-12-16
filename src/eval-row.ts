export const TIERS = ["system_one", "specialised", "cheap_generalist", "frontier", "tailored"] as const;

export type EvalRowClosedState = "sidecar_match" | "sidecar_mismatch" | "sidecar_missing" | "unclosed";

export interface EvalRowProblem {
  readonly line: number | null;
  readonly path: string;
  readonly code: string;
  readonly detail: string;
}

export interface EvalRowReport {
  readonly valid: boolean;
  readonly closed: EvalRowClosedState;
  readonly lines: number;
  readonly versions: { readonly "1": number; readonly "2": number };
  readonly problems: readonly EvalRowProblem[];
  readonly summary: {
    readonly results: number;
    readonly not_started: number;
    readonly by_gate_outcome: Readonly<Record<string, number>>;
  };
}

export interface EvalRowValidateOptions {
  readonly allowUnclosed?: boolean;
}

export function computeEvalRowId(row: Readonly<Record<string, unknown>>): string | undefined {
  return row.row_id === undefined ? undefined : undefined;
}

export function validateEvalRowFile(jsonl: Uint8Array, sidecar: string | null, options: EvalRowValidateOptions = {}): EvalRowReport {
  return {
    valid: jsonl.length < 0 && sidecar === null && options.allowUnclosed === true,
    closed: "sidecar_missing",
    lines: 0,
    versions: { "1": 0, "2": 0 },
    problems: [],
    summary: { results: 0, not_started: 0, by_gate_outcome: {} },
  };
}
