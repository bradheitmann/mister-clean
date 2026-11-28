import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { type CliIO, runCli } from "../cli.js";
import { createFixtureRepository } from "../test-support/fixture-repo.js";
import { auditPlanningArtifacts, type PlanningSource } from "./planning.js";
import {
  contextualizePlangraphPlanSources,
  isPlangraphPlan,
  PLANGRAPH_PLAN_RATIONALE,
} from "./planning-analysis/plangraph-plan.js";

const roots: string[] = [];

function scratch(name: string): string {
  const base = mkdtempSync(join(tmpdir(), `mister-clean-plangraph-${name}-`));
  roots.push(base);
  return base;
}

function repo(name: string): string {
  const repository = join(scratch(name), "repo");
  createFixtureRepository(repository);
  return repository;
}

function put(repository: string, path: string, content: string): void {
  const absolute = join(repository, path);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content, "utf8");
}

async function runPlanningCli(repository: string): Promise<{
  exitCode: number;
  json: {
    artifactCount: number;
    findings: Array<{ code: string; detail: string; path: string; subject: string }>;
    status: string;
    structuredArtifactCount: number;
    suppressed_by_typed_nonartifact_count: number;
  };
}> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const io: CliIO = { stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) };
  const exitCode = await runCli(["audit", "planning", repository, "--json"], io);
  return {
    exitCode,
    json: JSON.parse(stdout.join("\n")) as {
      artifactCount: number;
      findings: Array<{ code: string; detail: string; path: string; subject: string }>;
      status: string;
      structuredArtifactCount: number;
      suppressed_by_typed_nonartifact_count: number;
    },
  };
}

const STARTER_PLAN = {
  project_policy: 1,
  graph_id: "fixture-starter",
  nodes: [],
  edges: [],
  parallel_groups: [],
};

const POPULATED_PLAN = {
  project_policy: 1,
  graph_id: "fixture-populated",
  nodes: [
    {
      id: "n.slice.1.impl",
      node_type: "t.slice",
      lifecycle: "proposed",
      contract: {
        kind: "implement",
        depends_on: [],
        checks: ["unit"],
      },
    },
    {
      id: "n.slice.1.verify",
      node_type: "t.slice",
      lifecycle: "proposed",
      contract: {
        kind: "verify",
        verifies: "n.slice.1.impl",
        depends_on: ["n.slice.1.impl"],
        checks: ["verify"],
      },
    },
    {
      id: "n.obligation.1",
      node_type: "t.obligation",
      lifecycle: "proposed",
      contract: {
        kind: "obligation",
        depends_on: ["n.slice.1.verify"],
        checks: ["audit"],
      },
    },
  ],
  edges: [
    { edge_type: "r.depends_on", from: "n.slice.1.verify", to: "n.slice.1.impl" },
    { edge_type: "r.depends_on", from: "n.obligation.1", to: "n.slice.1.verify" },
  ],
  parallel_groups: [["n.slice.1.impl"]],
  rules: {
    bootstrap: {
      acceptance: "Every slice passes its checks before closing.",
    },
    seats: {
      review: "An independent reviewer checks each verified candidate.",
    },
  },
};

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("plangraph plan contextualization", () => {
  it("plangraph plan: the empty starter graph gives no finding", async () => {
    const repository = repo("starter");
    put(repository, "plans/graph.json", `${JSON.stringify(STARTER_PLAN, null, 2)}\n`);
    const result = await runPlanningCli(repository);
    expect(result.exitCode).toBe(0);
    expect(result.json.status).toBe("pass");
    expect(result.json.findings).toEqual([]);
  });

  it("plangraph plan: a populated graph gives no finding", async () => {
    const repository = repo("populated");
    put(repository, "plans/graph.json", `${JSON.stringify(POPULATED_PLAN, null, 2)}\n`);
    const result = await runPlanningCli(repository);
    expect(result.exitCode).toBe(0);
    expect(result.json.status).toBe("pass");
    expect(result.json.findings).toEqual([]);
  });

  it("plangraph plan: recognised by structure, not by path", async () => {
    const alternateRepo = repo("alt-path");
    put(alternateRepo, "planning/anything.json", `${JSON.stringify(POPULATED_PLAN, null, 2)}\n`);
    const alternate = await runPlanningCli(alternateRepo);
    expect(alternate.exitCode).toBe(0);
    expect(alternate.json.status).toBe("pass");
    expect(alternate.json.findings).toEqual([]);

    const nonPlanRepo = repo("multi-artifact-at-graph-json");
    put(
      nonPlanRepo,
      "plans/graph.json",
      `${JSON.stringify({
        artifacts: [
          { id: "A", status: "done" },
          { id: "B", parent_id: "A", status: "done" },
        ],
      })}\n`,
    );
    const nonPlan = await runPlanningCli(nonPlanRepo);
    expect(nonPlan.exitCode).toBe(1);
    expect(nonPlan.json.status).toBe("fail");
    expect(nonPlan.json.findings.filter((finding) => finding.code === "planning_relationship_unresolved")).toHaveLength(2);
  });

  it("plangraph plan: a near-plan is not classified", () => {
    const nearA: PlanningSource = {
      path: "plans/graph.json",
      content: JSON.stringify({
        project_policy: 1,
        graph_id: "fixture-near-a",
        nodes: [{ id: "n.slice.1", lifecycle: "proposed" }],
        edges: [],
        parallel_groups: [],
      }),
    };
    const nearB: PlanningSource = {
      path: "plans/graph.json",
      content: JSON.stringify({
        project_policy: 1,
        graph_id: "fixture-near-b",
        nodes: [{ id: "n.slice.1", node_type: "slice", lifecycle: "proposed" }],
        edges: [],
        parallel_groups: [],
      }),
    };
    const nearC: PlanningSource = {
      path: "plans/graph.json",
      content: JSON.stringify({
        graph_id: "fixture-near-c",
        nodes: [],
        edges: [],
        parallel_groups: [],
      }),
    };
    const nearD: PlanningSource = {
      path: "plans/graph.json",
      content: `{"project_policy":1,"graph_id":"fixture-dup","graph_id":"fixture-dup-2","nodes":${JSON.stringify(POPULATED_PLAN.nodes)},"edges":${JSON.stringify(POPULATED_PLAN.edges)},"parallel_groups":${JSON.stringify(POPULATED_PLAN.parallel_groups)},"rules":${JSON.stringify(POPULATED_PLAN.rules)}}`,
    };

    const cases: ReadonlyArray<{
      readonly label: string;
      readonly source: PlanningSource;
      readonly expected: ReadonlyArray<{ readonly code: string; readonly detail: string; readonly path: string }>;
    }> = [
      {
        label: "node without node_type",
        source: nearA,
        expected: [{
          code: "lifecycle_state_unknown",
          detail: "planning artifact has no recognized lifecycle in its lane, metadata, or current body",
          path: "plans/graph.json",
        }],
      },
      {
        label: "node_type without t. prefix",
        source: nearB,
        expected: [{
          code: "lifecycle_state_unknown",
          detail: "planning artifact has no recognized lifecycle in its lane, metadata, or current body",
          path: "plans/graph.json",
        }],
      },
      {
        label: "empty nodes without project_policy",
        source: nearC,
        expected: [{
          code: "planning_input_unparsed",
          detail: "planning input could not be structurally interpreted: no lifecycle, relationship, or explicit non-artifact classification",
          path: "plans/graph.json",
        }],
      },
      {
        label: "duplicate key parse error",
        source: nearD,
        expected: [{
          code: "planning_input_unparsed",
          detail: "planning input could not be structurally interpreted: Map keys must be unique at line 1, column 46:",
          path: "plans/graph.json",
        }],
      },
    ];

    for (const item of cases) {
      const contextualized = contextualizePlangraphPlanSources([item.source])[0];
      expect(contextualized?.declaredClass, item.label).toBeUndefined();
      expect(contextualized?.classificationRationale, item.label).toBeUndefined();
      const audit = auditPlanningArtifacts([item.source]);
      expect(audit.suppressed_by_typed_nonartifact_count, item.label).toBe(0);
      expect(
        audit.findings.map(({ code, detail, path }) => ({ code, detail, path })),
        item.label,
      ).toEqual(item.expected);
    }
  });

  it("plangraph plan: the class and its rationale are reported", async () => {
    const content = `${JSON.stringify(POPULATED_PLAN, null, 2)}\n`;
    const contextualized = contextualizePlangraphPlanSources([{ path: "plans/graph.json", content }])[0];
    expect(contextualized?.declaredClass).toBe("reference");
    expect(contextualized?.classificationRationale).toBe(PLANGRAPH_PLAN_RATIONALE);
    expect(contextualized?.classificationRationale).toBe("plangraph plan: validated by planctl plan-check, not by this audit");
    expect(contextualized?.compoundEnvelope).toBeUndefined();

    const repository = repo("classification-visible");
    put(repository, "plans/graph.json", content);
    const result = await runPlanningCli(repository);
    expect(result.exitCode).toBe(0);
    expect(result.json.artifactCount).toBe(1);
    expect(result.json.structuredArtifactCount).toBe(1);
    expect(result.json.suppressed_by_typed_nonartifact_count).toBe(1);
    expect(result.json.findings).toEqual([]);
  });

  it("plangraph plan: a plan beside real debt hides nothing", async () => {
    const planContent = `${JSON.stringify(POPULATED_PLAN, null, 2)}\n`;
    const storyContent = "---\nartifact_type: story\nstory_id: WORK\nstatus: IN_PROGRESS\nholdout_status: NOT_RUN\n---\n";
    const planSource: PlanningSource = { path: "plans/graph.json", content: planContent };
    const debtSource: PlanningSource = { path: "planning/stories/WORK.md", content: storyContent };
    const contextualized = contextualizePlangraphPlanSources([planSource, debtSource]);
    expect(contextualized[0]).toEqual({
      ...planSource,
      classificationRationale: PLANGRAPH_PLAN_RATIONALE,
      declaredClass: "reference",
    });
    expect(contextualized[1]).toEqual(debtSource);
    expect(contextualized[1]?.declaredClass).toBeUndefined();
    expect(contextualized[1]?.classificationRationale).toBeUndefined();

    const repository = repo("beside-real-debt");
    put(repository, "plans/graph.json", planContent);
    put(
      repository,
      "planning/stories/WORK.md",
      storyContent,
    );
    put(
      repository,
      "planning/done/TASK.md",
      "---\nartifact_type: slice\nslice_id: TASK\nparent_id: WORK\nstatus: Done\n---\n",
    );
    put(
      repository,
      "planning/holdouts/HOLDOUT.md",
      "---\nartifact_type: holdout\nstory_id: WORK\nresult: NOT_RUN\n---\n",
    );
    const result = await runPlanningCli(repository);
    expect(result.exitCode).toBe(1);
    expect(result.json.findings).toContainEqual(expect.objectContaining({
      code: "acceptance_cascade_unexecuted",
      subject: "WORK",
    }));
    expect(result.json.findings.some((finding) => finding.path === "plans/graph.json")).toBe(false);
  });

  it("plangraph plan repair 2: preserves structural recognition for compatible pre-classified reference sources while leaving incompatible operator classes as supplied", () => {
    const content = `${JSON.stringify({ nodes: [{ id: "plan-node", node_type: "t.unknown", lifecycle: "proposed" }] })}\n`;
    const compatibleWithPlanRationale = {
      classificationRationale: PLANGRAPH_PLAN_RATIONALE,
      content,
      declaredClass: "reference",
      path: "plans/graph.json",
    };
    const compatibleAudit = auditPlanningArtifacts([compatibleWithPlanRationale]);
    expect(compatibleAudit.suppressed_by_typed_nonartifact_count).toBe(1);
    expect(compatibleAudit.findings).toEqual([]);

    const compatibleBundleLabel = {
      classificationRationale: "bundle reference label",
      content,
      declaredClass: "reference",
      path: "plans/graph.json",
    };
    const contextualizedCompatible = contextualizePlangraphPlanSources([compatibleBundleLabel])[0];
    expect(contextualizedCompatible?.declaredClass).toBe("reference");
    expect(contextualizedCompatible?.classificationRationale).toBe(PLANGRAPH_PLAN_RATIONALE);
    const compatibleBundleAudit = auditPlanningArtifacts([compatibleBundleLabel]);
    expect(compatibleBundleAudit.suppressed_by_typed_nonartifact_count).toBe(1);
    expect(compatibleBundleAudit.findings).toEqual([]);

    const incompatible = {
      content,
      declaredClass: "slice",
      path: "plans/graph.json",
    };
    const contextualizedIncompatible = contextualizePlangraphPlanSources([incompatible])[0];
    expect(contextualizedIncompatible?.declaredClass).toBe("slice");
    expect(contextualizedIncompatible?.classificationRationale).toBeUndefined();
    const incompatibleAudit = auditPlanningArtifacts([incompatible]);
    expect(incompatibleAudit.suppressed_by_typed_nonartifact_count).toBe(0);
    expect(incompatibleAudit.findings.length).toBeGreaterThan(0);
  });

  it("plangraph plan repair 2: recognizes exact pinned boundary fields for prefix-only node_type and whitespace-only non-empty ids", () => {
    const prefixOnly = { nodes: [{ id: "plan-node", node_type: "t.", lifecycle: "proposed" }] };
    const whitespaceNodeId = { nodes: [{ id: " ", node_type: "t.slice", lifecycle: "proposed" }] };
    const whitespaceGraphId = { nodes: [], project_policy: 1, graph_id: " " };

    for (const [label, document] of [
      ["prefixOnly", prefixOnly],
      ["whitespaceNodeId", whitespaceNodeId],
      ["whitespaceGraphId", whitespaceGraphId],
    ] as const) {
      expect(isPlangraphPlan(document), label).toBe(true);
      const audit = auditPlanningArtifacts([{
        content: `${JSON.stringify(document)}\n`,
        path: "planning/alternate.json",
      }]);
      expect(audit.suppressed_by_typed_nonartifact_count, label).toBe(1);
      expect(audit.findings, label).toEqual([]);
    }

    expect(isPlangraphPlan({ nodes: [{ id: "", node_type: "t.slice" }] })).toBe(false);
    expect(isPlangraphPlan({ nodes: [{ id: "plan-node", node_type: "t" }] })).toBe(false);
    expect(isPlangraphPlan({ nodes: [], project_policy: 1, graph_id: "" })).toBe(false);
  });

  it("plangraph plan repair 2: pass writes only declaredClass and classificationRationale without compoundEnvelope and reader honors the class", () => {
    const content = `${JSON.stringify(POPULATED_PLAN, null, 2)}\n`;
    const classified = contextualizePlangraphPlanSources([{ path: "plans/graph.json", content }])[0];
    expect(classified?.declaredClass).toBe("reference");
    expect(classified?.classificationRationale).toBe(PLANGRAPH_PLAN_RATIONALE);
    expect(classified?.compoundEnvelope).toBeUndefined();
    expect("compoundEnvelope" in (classified ?? {})).toBe(false);

    const audit = auditPlanningArtifacts([{ path: "plans/graph.json", content }]);
    expect(audit.suppressed_by_typed_nonartifact_count).toBe(1);
    expect(audit.findings).toEqual([]);

    const forgedMarkdown = auditPlanningArtifacts([{
      classificationRationale: PLANGRAPH_PLAN_RATIONALE,
      content: "---\nartifact_type: slice\nslice_id: SLICE-1\nstatus: active\ntop_level: true\n---\n# Active\n",
      declaredClass: "reference",
      path: "planning/backlog/SLICE-1.md",
    }]);
    expect(forgedMarkdown.suppressed_by_typed_nonartifact_count).toBe(0);
    expect(forgedMarkdown.findings.some((finding) => finding.detail.includes("non-artifact classification conflicts"))).toBe(true);
  });
});
