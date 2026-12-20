import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  RELEASE_ATTESTATION_FILE,
  createReleaseAttestation,
  bindRuntimeAttestation,
  generateAttestedPackageManifest,
  releaseAttestationBytes,
} from "./attestation.js";
import { canonicalJson } from "./canonical-json.js";
import { type CliIO, isDirectInvocation, runCli } from "./cli.js";
import { createOpenGuardValidationFixture } from "./closeout/guard-authority.test-fixture.js";
import { discoverSemanticProbeCandidates } from "./closeout/semantic.js";
import { buildScenario, type Json } from "./customer-test.fixtures/scenario.js";
import { validateDecisionEvidenceFile } from "./decision-evidence.js";
import {
  atlasBytes,
  makeItems,
  policyObject,
  writeEvidence,
  type AtlasSpec,
  type GroupSpec,
} from "./drift-canary.fixtures/evidence-builder.test-fixture.js";
import { applyHermeticHookPolicy } from "./test-support/fixture-repo.js";

const roots: string[] = [];

function fixture(name: string): string {
  const root = mkdtempSync(join(tmpdir(), `mister-clean-cli-${name}-`));
  roots.push(root);
  return root;
}

function capture(): { io: CliIO; stderr: string[]; stdout: string[] } {
  const stderr: string[] = [];
  const stdout: string[] = [];
  return {
    io: { stderr: (line) => stderr.push(line), stdout: (line) => stdout.push(line) },
    stderr,
    stdout,
  };
}

async function attestedFixture(name: string): Promise<string> {
  const root = fixture(name);
  mkdirSync(join(root, "bin"), { recursive: true });
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, ".gitignore"), `${RELEASE_ATTESTATION_FILE}\n`);
  writeFileSync(join(root, "package.json"), `${JSON.stringify({
    name: "@example/mister-clean-fixture",
    version: "1.2.3",
    files: [
      RELEASE_ATTESTATION_FILE,
      "MANIFEST.sha256",
      "SKILL.md",
      "bin/*.js",
      "dist/*.js",
    ],
  }, null, 2)}\n`);
  writeFileSync(join(root, "SKILL.md"), "skill\n");
  writeFileSync(join(root, "bin", "mister-clean.js"), "cli\n");
  writeFileSync(join(root, "dist", "public.js"), "public server\n");
  writeFileSync(join(root, "dist", "stdio.js"), "stdio\n");
  const manifest = await generateAttestedPackageManifest(root);
  writeFileSync(join(root, "MANIFEST.sha256"), manifest.content);
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", ["-C", root, "config", "user.name", "Fixture"]);
  execFileSync("git", ["-C", root, "config", "user.email", "fixture.invalid"]);
  applyHermeticHookPolicy(root);
  execFileSync("git", ["-C", root, "add", "."]);
  execFileSync("git", ["-C", root, "commit", "-qm", "release"]);
  execFileSync("git", ["-C", root, "tag", "v1.2.3"]);
  const gitCommit = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const attestation = await createReleaseAttestation(root, {
    git_commit: gitCommit,
    git_tag: "v1.2.3",
  });
  writeFileSync(join(root, RELEASE_ATTESTATION_FILE), releaseAttestationBytes(attestation));
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

describe("unified Mister Clean CLI", () => {
  it("executes the canonical successor RepositoryObject projection command", async () => {
    const root = fixture("repository-object-inspection");
    writeFileSync(join(root, "README.md"), "fixture\n");
    execFileSync("git", ["init", "-q", "-b", "main", root]);
    execFileSync("git", ["-C", root, "config", "user.name", "Fixture"]);
    execFileSync("git", ["-C", root, "config", "user.email", "fixture.invalid"]);
    applyHermeticHookPolicy(root);
    execFileSync("git", ["-C", root, "add", "."]);
    execFileSync("git", ["-C", root, "commit", "-qm", "fixture"]);
    const output = capture();

    expect(await runCli(["inspect", "repository-object", root, "--json"], output.io)).toBe(0);
    expect(JSON.parse(output.stdout.join("\n"))).toMatchObject({
      record_type: "mister-clean.repository-object",
      surface: "tracked_and_nonignored",
      entry_count: 1,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it("captures, validates, and compares one canonical file census", async () => {
    const root = fixture("census");
    mkdirSync(join(root, "records", "nested"), { recursive: true });
    writeFileSync(join(root, "records", "direct.txt"), "direct\n");
    writeFileSync(join(root, "records", "nested", "receipt.txt"), "receipt\n");
    const before = join(root, "before.json");
    const after = join(root, "after.json");
    const captureBefore = capture();
    expect(await runCli(["census", "capture", "--repo", root, "--root", "records", "--output", before], captureBefore.io)).toBe(0);
    expect(captureBefore.stdout[0]).toContain("file_count=2 direct=1 nested=1");
    expect(readFileSync(before, "utf8")).not.toContain("\n");

    const validation = capture();
    expect(await runCli(["census", "validate", before], validation.io)).toBe(0);
    expect(validation.stdout[0]).toContain("PASS kind=file-census");

    writeFileSync(join(root, "records", "direct.txt"), "changed\n");
    expect(await runCli(["census", "capture", "--repo", root, "--root", "records", "--output", after], capture().io)).toBe(0);
    const comparison = capture();
    expect(await runCli(["census", "compare", before, after], comparison.io)).toBe(1);
    expect(comparison.stdout).toEqual(["CENSUS_DELTA status=present"]);
  });

  it("keeps an unknown stack exit-relevant", async () => {
    const output = capture();
    const code = await runCli(["detect", "stack", fixture("unknown")], output.io);
    expect(code).toBe(3);
    expect(output.stdout).toEqual([
      "NO KNOWN ECOSYSTEM DETECTED -- inspect manually; adapter checks may not be silently skipped",
    ]);
  });

  it("reports stack detection as JSON, naming the resolved root and each manifest", async () => {
    const root = fixture("stack-json");
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "Cargo.toml"), "[package]\nname='app'\nversion='0.1.0'\n", "utf8");
    const output = capture();
    expect(await runCli(["detect", "stack", root, "--json"], output.io)).toBe(0);
    const parsed = JSON.parse(output.stdout.join("\n")) as Record<string, unknown>;
    expect(parsed.resolved_root).toBe(resolve(root));
    expect(parsed.status).toBe("detected");
    expect(parsed.stacks).toContainEqual({ ecosystem: "rust", manifest_path: "Cargo.toml" });
  });

  it("reports public-safety locations without source contents", async () => {
    const root = fixture("safety");
    const secret = `${"person"}@${"example.org"}`;
    writeFileSync(join(root, "source.txt"), `contact=${secret}\n`);
    const output = capture();
    const code = await runCli(["audit", "public-safety", root], output.io);
    expect(code).toBe(1);
    expect(output.stdout).toEqual(["source.txt:1: email-address"]);
    expect(output.stderr).toEqual(["public-safety: FAIL (1 finding(s))"]);
    expect(JSON.stringify(output)).not.toContain(secret);
  });

  it("emits redacted public-safety fingerprints in machine-readable mode", async () => {
    const root = fixture("safety-json");
    const secret = `${"person"}@${"example.org"}`;
    writeFileSync(join(root, "source.txt"), `contact=${secret}\n`);
    const output = capture();
    const code = await runCli(["audit", "public-safety", root, "--json"], output.io);
    const audit = JSON.parse(output.stdout.join("\n")) as { findings: Array<{ fingerprint: string }> };
    expect(code).toBe(1);
    expect(audit.findings[0]?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(audit)).not.toContain(secret);
  });

  it("limits the explicit tracked public-safety mode to Git-tracked files", async () => {
    const root = fixture("tracked-safety");
    mkdirSync(join(root, ".crush", "logs"), { recursive: true });
    writeFileSync(join(root, ".gitignore"), ".crush/\n");
    writeFileSync(join(root, "public.txt"), "safe public text\n");
    writeFileSync(join(root, "retired.txt"), "deleted candidate bytes\n");
    writeFileSync(join(root, ".crush", "logs", "crush.log"), `local=/${"Users"}/operator/private\n`);
    execFileSync("git", ["init", "-q", root]);
    execFileSync("git", ["-C", root, "add", "."]);
    rmSync(join(root, "retired.txt"));
    const output = capture();
    const code = await runCli(["audit", "public-safety", root, "--tracked", "--json"], output.io);
    const audit = JSON.parse(output.stdout.join("\n")) as { findings: unknown[]; scope: string };
    expect(code).toBe(0);
    expect(audit).toMatchObject({
      findings: [],
      scope: "tracked_shippable",
      tracked_path_count: 2,
      unassessed: [],
    });
  });

  it("makes effectful GitHub Actions authority gaps exit-relevant", async () => {
    const root = fixture("github-actions-audit");
    mkdirSync(join(root, ".github", "workflows"), { recursive: true });
    writeFileSync(join(root, ".github", "workflows", "cd.yml"), `name: CD
on:
  workflow_dispatch: {}
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: flyctl deploy --app production
`);
    execFileSync("git", ["init", "-q", "-b", "main", root]);
    execFileSync("git", ["-C", root, "config", "user.name", "Fixture"]);
    execFileSync("git", ["-C", root, "config", "user.email", "fixture.invalid"]);
    applyHermeticHookPolicy(root);
    execFileSync("git", ["-C", root, "add", "."]);
    execFileSync("git", ["-C", root, "commit", "-qm", "fixture"]);
    const output = capture();
    const code = await runCli(["audit", "github-actions", root, "--json"], output.io);
    const audit = JSON.parse(output.stdout.join("\n")) as { findings: Array<{ rule: string }> };

    expect(code).toBe(1);
    expect(audit.findings).toContainEqual(expect.objectContaining({ rule: "manual_sensitive_ref_unbound" }));
    expect(audit.findings).toContainEqual(expect.objectContaining({ rule: "permissions_implicit" }));
  });

  it("makes child-established planning cascade debt exit-relevant", async () => {
    const root = fixture("planning-audit");
    mkdirSync(join(root, "planning", "stories"), { recursive: true });
    mkdirSync(join(root, "planning", "done"), { recursive: true });
    mkdirSync(join(root, "planning", "holdouts"), { recursive: true });
    writeFileSync(join(root, "planning", "stories", "WORK.md"), "---\nartifact_type: story\nstory_id: WORK\nstatus: IN_PROGRESS\nholdout_status: NOT_RUN\n---\n");
    writeFileSync(join(root, "planning", "done", "TASK.md"), "---\nartifact_type: slice\nslice_id: TASK\nparent_id: WORK\nstatus: Done\n---\n");
    writeFileSync(join(root, "planning", "holdouts", "HOLDOUT.md"), "---\nartifact_type: holdout\nstory_id: WORK\nresult: NOT_RUN\n---\n");
    const output = capture();
    const code = await runCli(["audit", "planning", root, "--json"], output.io);
    expect(code).toBe(1);
    const audit = JSON.parse(output.stdout.join("\n")) as { findings: Array<{ code: string; subject: string }> };
    expect(audit.findings).toContainEqual(expect.objectContaining({ code: "acceptance_cascade_unexecuted", subject: "WORK" }));
  });

  it("returns an input failure when the planning root does not exist", async () => {
    const root = join(fixture("missing-planning-root"), "not-there");
    const output = capture();
    const code = await runCli(["audit", "planning", root, "--json"], output.io);
    expect(code).toBe(2);
    expect(output.stderr).toEqual([`ERROR: not a directory: ${root}`]);
  });

  it("discovers common todo-doing-complete planning lanes", async () => {
    const root = fixture("planning-lane-aliases");
    mkdirSync(join(root, "coordination", "todo"), { recursive: true });
    mkdirSync(join(root, "coordination", "doing"), { recursive: true });
    mkdirSync(join(root, "coordination", "complete"), { recursive: true });
    writeFileSync(join(root, "coordination", "todo", "next.md"), "---\nartifact_type: story\nstatus: todo\n---\n");
    writeFileSync(join(root, "coordination", "doing", "current.md"), "---\nartifact_type: story\nstatus: doing\n---\n");
    writeFileSync(join(root, "coordination", "complete", "past.md"), "---\nartifact_type: story\nstatus: complete\n---\n");
    const output = capture();
    const code = await runCli(["audit", "planning", root, "--json"], output.io);
    expect(code).toBe(0);
    const audit = JSON.parse(output.stdout.join("\n")) as { artifactCount: number; planningRootCount: number; status: string };
    expect(audit).toEqual(expect.objectContaining({ artifactCount: 3, planningRootCount: 1, status: "pass" }));
  });

  it("makes unproved critical-boundary claims exit-relevant", async () => {
    const root = fixture("semantic-audit");
    mkdirSync(join(root, "planning"));
    writeFileSync(join(root, "planning", "SECURITY.md"), `---
artifact_type: product_contract
status: active
---
The credential validator is a security choke point and must be safe by construction.
`);
    execFileSync("git", ["init", "-q", root]);
    execFileSync("git", ["-C", root, "config", "user.name", "Fixture"]);
    execFileSync("git", ["-C", root, "config", "user.email", "fixture.invalid"]);
    applyHermeticHookPolicy(root);
    execFileSync("git", ["-C", root, "add", "."]);
    execFileSync("git", ["-C", root, "commit", "-qm", "fixture"]);
    const output = capture();
    const code = await runCli(["audit", "semantic", root, "--json"], output.io);
    expect(code).toBe(1);
    const audit = JSON.parse(output.stdout.join("\n")) as { candidate_probe_count: number; findings: Array<{ code: string }> };
    expect(audit.candidate_probe_count).toBe(1);
    expect(audit.findings).toContainEqual(expect.objectContaining({ code: "semantic_probe_unassigned" }));
  });

  it("requires a bound manifest before semantic execution", async () => {
    const output = capture();
    const code = await runCli(["audit", "semantic", fixture("semantic-execute"), "--execute"], output.io);
    expect(code).toBe(2);
    expect(output.stderr).toContain("ERROR: audit semantic --execute requires --manifest");
  });

  it("generates a v2 semantic plan outside the audited RepositoryObject and verifies direct candidates internally", async () => {
    const root = fixture("semantic-v2-plan-subject");
    mkdirSync(join(root, "planning", "todo"), { recursive: true });
    writeFileSync(join(root, "planning", "STORY.md"), `---
artifact_type: product_contract
status: active
---
The credential validator is a security choke point and must be safe by construction.
`);
    writeFileSync(join(root, "planning", "todo", "DEV.yaml"), "artifact_type: slice\nslice_type: DEV\nstatus: To Do\n");
    execFileSync("git", ["init", "-q", root]);
    execFileSync("git", ["-C", root, "config", "user.name", "Fixture"]);
    execFileSync("git", ["-C", root, "config", "user.email", "fixture.invalid"]);
    applyHermeticHookPolicy(root);
    execFileSync("git", ["-C", root, "add", "."]);
    execFileSync("git", ["-C", root, "commit", "-qm", "fixture"]);
    const candidates = discoverSemanticProbeCandidates(root);
    const construction = candidates.find((item) => item.kind === "construction_boundary")!;
    const external = fixture("semantic-v2-plan-output");
    const proposals = join(external, "case-proposals.json");
    const planPath = join(external, "semantic-plan.json");
    writeFileSync(proposals, `${JSON.stringify({
      record_type: "mister-clean.semantic-case-proposals",
      schema_version: "1.0",
      cases: {
        [construction.id]: [{ case_id: "forged-credential", intent: "reject a forged credential", required_observations: ["decision"] }],
      },
    })}\n`);
    const generated = capture();
    expect(await runCli([
      "semantic", "plan", root,
      "--case-proposals", proposals,
      "--run-id", "run-001",
      "--nonce", "nonce-001",
      "--output", planPath,
      "--json",
    ], generated.io)).toBe(0);
    const plan = JSON.parse(readFileSync(planPath, "utf8")) as {
      candidates: Array<{ candidate_id: string; kind: string; resolution_mode: string }>;
      record_type: string;
    };
    expect(plan.record_type).toBe("mister-clean.semantic-plan");
    const identity = plan.candidates.find((item) => item.kind === "execution_identity_coverage")!;
    const verified = capture();
    expect(await runCli([
      "semantic", "verify", root,
      "--plan", planPath,
      "--candidate", identity.candidate_id,
      "--json",
    ], verified.io)).toBe(1);
    expect(JSON.parse(verified.stdout.join("\n"))).toMatchObject({ errors: [], verdict: "confirmed_failure" });
  });

  it("writes and then verifies a deterministic manifest", async () => {
    const root = fixture("manifest");
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "index.ts"), "export {};\n");
    const first = capture();
    expect(await runCli(["manifest", root], first.io)).toBe(0);
    expect(first.stdout[0]).toMatch(/^manifest: wrote 1 entries$/);
    const second = capture();
    expect(await runCli(["manifest", root, "--check"], second.io)).toBe(0);
    expect(second.stdout).toEqual(["manifest: PASS (1 entries)"]);
  });

  it("diagnoses a valid strict release attestation through the CLI", async () => {
    const root = await attestedFixture("attest-valid");
    const output = capture();
    const code = await runCli(["attest", root, "--json", "--strict"], output.io);
    expect(code).toBe(0);
    expect(output.stderr).toEqual([]);
    expect(JSON.parse(output.stdout.join("\n"))).toMatchObject({
      record_type: "mister-clean.release-attestation-result",
      status: "pass",
      package: { name: "@example/mister-clean-fixture", version: "1.2.3" },
    });
  });

  it("returns an attestation failure with exact diagnostics for an unattested root", async () => {
    const root = fixture("attest-missing");
    const output = capture();
    const code = await runCli(["attest", root, "--json"], output.io);
    const result = JSON.parse(output.stdout.join("\n")) as { errors: string[]; status: string };
    expect(code).toBe(1);
    expect(output.stderr).toEqual([]);
    expect(result.status).toBe("fail");
    expect(result.errors.some((error) => error.startsWith(`${RELEASE_ATTESTATION_FILE}:`))).toBe(true);
  });

  it("returns usage failure for an incomplete validation command", async () => {
    const output = capture();
    expect(await runCli(["validate", "bundle"], output.io)).toBe(2);
    expect(output.stderr).toContain("ERROR: validate bundle requires a path");
  });

  it("accepts --accepted-evaluator only as an absolute live bundle option", async () => {
    const reportPath = join(fixture("accepted-flag-report"), "report.json");
    writeFileSync(reportPath, "{}\n");
    const elsewhere = capture();
    expect(await runCli(["validate", "report", reportPath, "--accepted-evaluator", "/external/accepted.json"], elsewhere.io)).toBe(2);
    expect(elsewhere.stderr).toContain(
      "ERROR: --structural, --repo, and --accepted-evaluator are only valid for bundle validation",
    );

    const relative = capture();
    expect(await runCli(["validate", "bundle", reportPath, "--accepted-evaluator", "accepted.json"], relative.io)).toBe(2);
    expect(relative.stderr).toContain("ERROR: --accepted-evaluator requires an absolute path");

    const structural = capture();
    expect(await runCli(["validate", "bundle", reportPath, "--structural", "--accepted-evaluator", "/external/accepted.json"], structural.io)).toBe(2);
    expect(structural.stderr).toContain("ERROR: --accepted-evaluator is only valid for live bundle validation");

    const guardReport = capture();
    expect(await runCli(["validate", "report", reportPath, "--guard-authority", "/external/guard.json"], guardReport.io)).toBe(2);
    expect(guardReport.stderr).toContain("ERROR: --guard-authority is only valid for bundle validation");
    const guardRelative = capture();
    expect(await runCli(["validate", "bundle", reportPath, "--guard-authority", "guard.json"], guardRelative.io)).toBe(2);
    expect(guardRelative.stderr).toContain("ERROR: --guard-authority requires an absolute path");
    const guardStructural = capture();
    expect(await runCli(["validate", "bundle", reportPath, "--structural", "--guard-authority", "/external/guard.json"], guardStructural.io)).toBe(2);
    expect(guardStructural.stderr).toContain("ERROR: --guard-authority is only valid for live bundle validation");
  });

  it("validates a live passed/open GUARD through both absolute CLI authority options", { timeout: 15_000 }, async () => {
    const packageRoot = process.cwd();
    const runtimeAttestation = await bindRuntimeAttestation(packageRoot, {
      moduleUrl: pathToFileURL(join(packageRoot, "src", "cli.ts")).href,
      expectedEntrypoint: "./bin/mister-clean.js",
      allowSourceDevelopment: true,
      sourceDevelopmentReason: "explicit source-development CLI execution",
    });
    const value = await createOpenGuardValidationFixture({
      root: fixture("guard-cli-success"),
      runtimeAttestation,
    });
    const output = capture();
    const code = await runCli([
      "validate", "bundle", value.bundlePath,
      "--repo", value.repo,
      "--accepted-evaluator", value.acceptedEvaluatorPath,
      "--guard-authority", value.authority.precommitPath,
    ], output.io);

    expect(code).toBe(0);
    expect(output.stderr).toEqual([]);
    expect(output.stdout).toEqual([`PASS kind=bundle path=${value.bundlePath} live=true`]);
  });

  it("prints exact help for each public action lifecycle subcommand", async () => {
    const begin = capture();
    expect(await runCli(["action", "begin", "--help"], begin.io)).toBe(0);
    expect(begin.stdout).toEqual([]);
    expect(begin.stderr).toEqual([
      "usage: mister-clean action begin <bundle-dir> --id <id> --debt-key <sha256> --kind <kind> --target <path-or-resource> --purpose <text>",
    ]);

    const finish = capture();
    expect(await runCli(["action", "finish", "--help"], finish.io)).toBe(0);
    expect(finish.stdout).toEqual([]);
    expect(finish.stderr).toEqual([
      "usage: mister-clean action finish <bundle-dir> --id <id> --status <closed|interrupted>",
    ]);
  });

  it("returns an input failure for an unreadable bundle without double-prefixing", async () => {
    const output = capture();
    const code = await runCli(["validate", "bundle", join(fixture("missing-bundle"), "missing.json")], output.io);
    expect(code).toBe(2);
    expect(output.stderr).toHaveLength(1);
    expect(output.stderr[0]).toMatch(/^ERROR: /);
    expect(output.stderr[0]).not.toMatch(/^ERROR: ERROR:/);
  });

  it("recognizes a package-bin symlink as a direct invocation", () => {
    const root = fixture("bin-link");
    const target = new URL("./cli.ts", import.meta.url);
    const link = join(root, "mister-clean");
    symlinkSync(target, link);
    expect(isDirectInvocation(link, target.href)).toBe(true);
  });
});

describe("validate eval-rows", () => {
  const fixtureDirectory = fileURLToPath(new URL("./eval-row.fixtures/", import.meta.url));
  const fixtureFile = (name: string): string => join(fixtureDirectory, name);

  function copied(name: string, sidecar: boolean): string {
    const root = fixture("eval-rows");
    writeFileSync(join(root, name), readFileSync(fixtureFile(name)));
    if (sidecar) {
      const sidecarName = name.replace(/\.jsonl$/u, ".sha256");
      writeFileSync(join(root, sidecarName), readFileSync(fixtureFile(sidecarName)));
    }
    return join(root, name);
  }

  it("exits 0 for a valid file and reads the sidecar beside it", async () => {
    for (const name of ["valid-1.jsonl", "valid-2.jsonl"]) {
      const output = capture();
      expect(await runCli(["validate", "eval-rows", fixtureFile(name)], output.io)).toBe(0);
      expect(output.stderr).toEqual([]);
      expect(output.stdout).toHaveLength(1);
      expect(output.stdout[0]).toContain("PASS kind=eval-rows");
      expect(output.stdout[0]).toContain("closed=sidecar_match");
    }
  });

  it("exits 0 for the valid /3 file and counts its rows apart from /1 and /2", async () => {
    const output = capture();
    expect(await runCli(["validate", "eval-rows", fixtureFile("valid-3.jsonl")], output.io)).toBe(0);
    expect(output.stderr).toEqual([]);
    expect(output.stdout).toHaveLength(1);
    expect(output.stdout[0]).toContain("PASS kind=eval-rows");
    expect(output.stdout[0]).toContain("closed=sidecar_match");
    expect(output.stdout[0]).toContain("lines=5 results=4 not_started=1");

    const reported = capture();
    expect(await runCli(["validate", "eval-rows", fixtureFile("valid-3.jsonl"), "--json"], reported.io)).toBe(0);
    expect(JSON.parse(reported.stdout.join("\n"))).toMatchObject({ valid: true, versions: { "1": 0, "2": 0, "3": 5 }, problems: [] });
  });

  it("exits 0 for the valid /4 file and counts its rows apart from /1, /2 and /3", async () => {
    const output = capture();
    expect(await runCli(["validate", "eval-rows", fixtureFile("valid-4.jsonl")], output.io)).toBe(0);
    expect(output.stderr).toEqual([]);
    expect(output.stdout).toHaveLength(1);
    expect(output.stdout[0]).toContain("PASS kind=eval-rows");
    expect(output.stdout[0]).toContain("closed=sidecar_match");
    expect(output.stdout[0]).toContain("lines=4 results=3 not_started=1");

    const reported = capture();
    expect(await runCli(["validate", "eval-rows", fixtureFile("valid-4.jsonl"), "--json"], reported.io)).toBe(0);
    expect(JSON.parse(reported.stdout.join("\n"))).toMatchObject({ valid: true, versions: { "1": 0, "2": 0, "3": 0, "4": 4 }, problems: [] });
  });

  it("exits 1 for a /4 server_log row whose output is null and prints R13_measured_output_tokens_null", async () => {
    const root = fixture("eval-rows-server-log-null");
    const text = readFileSync(fixtureFile("valid-4.jsonl"), "utf8");
    const changed = text.replace('"tokens":{"cached_input":0,"input":12000,"output":3400,"reasoning":800}', '"tokens":{"cached_input":0,"input":12000,"output":null,"reasoning":800}');
    expect(changed).not.toBe(text);
    writeFileSync(join(root, "rows.jsonl"), changed);
    writeFileSync(join(root, "rows.sha256"), `${createHash("sha256").update(changed).digest("hex")}  rows.jsonl\n`);
    const output = capture();
    expect(await runCli(["validate", "eval-rows", join(root, "rows.jsonl")], output.io)).toBe(1);
    expect(output.stdout).toEqual([]);
    expect(output.stderr).toHaveLength(2);
    expect(output.stderr[0]).toContain("line 1 $.tokens.output R13_measured_output_tokens_null");
    expect(output.stderr[1]).toBe("FAIL errors=1");
  });

  it("exits 1 for a /3 file that carries server_log and prints R5_not_in_set", async () => {
    const root = fixture("eval-rows-server-log-v3");
    const text = readFileSync(fixtureFile("valid-3.jsonl"), "utf8");
    const changed = text.replace('"tokens_source":"route_usage"', '"tokens_source":"server_log"');
    expect(changed).not.toBe(text);
    writeFileSync(join(root, "rows.jsonl"), changed);
    writeFileSync(join(root, "rows.sha256"), `${createHash("sha256").update(changed).digest("hex")}  rows.jsonl\n`);
    const output = capture();
    expect(await runCli(["validate", "eval-rows", join(root, "rows.jsonl")], output.io)).toBe(1);
    expect(output.stdout).toEqual([]);
    expect(output.stderr).toHaveLength(2);
    expect(output.stderr[0]).toContain("$.tokens_source R5_not_in_set");
  });

  it("exits 1 for a /3 file whose only problem is an accepted row with exit code 1 and prints R11_nonzero_exit_accepted", async () => {
    const root = fixture("eval-rows-nonzero-exit");
    const text = readFileSync(fixtureFile("valid-3.jsonl"), "utf8");
    const changed = text.replace('"execution":{"exit_code":0}', '"execution":{"exit_code":1}');
    expect(changed).not.toBe(text);
    writeFileSync(join(root, "rows.jsonl"), changed);
    writeFileSync(join(root, "rows.sha256"), `${createHash("sha256").update(changed).digest("hex")}  rows.jsonl\n`);
    const output = capture();
    expect(await runCli(["validate", "eval-rows", join(root, "rows.jsonl")], output.io)).toBe(1);
    expect(output.stdout).toEqual([]);
    expect(output.stderr).toEqual([
      "ERROR: line 1 $.execution.exit_code R11_nonzero_exit_accepted: a run that exited 1 is never accepted",
      "FAIL errors=1",
    ]);
  });

  it("exits 1 and prints R11_exhausted_accepted for an accepted /2 row whose run hit a limit", async () => {
    const root = fixture("eval-rows-exhausted");
    const text = readFileSync(fixtureFile("valid-2.jsonl"), "utf8");
    const changed = text.replace('"exhaustion":{"detail":null,"exhausted":false,"kind":"none"}', '"exhaustion":{"detail":null,"exhausted":true,"kind":"time"}');
    expect(changed).not.toBe(text);
    writeFileSync(join(root, "rows.jsonl"), changed);
    writeFileSync(join(root, "rows.sha256"), `${createHash("sha256").update(changed).digest("hex")}  rows.jsonl\n`);
    const output = capture();
    expect(await runCli(["validate", "eval-rows", join(root, "rows.jsonl")], output.io)).toBe(1);
    expect(output.stderr).toHaveLength(2);
    expect(output.stderr[0]).toContain("line 1 $.gate_outcome R11_exhausted_accepted");
    expect(output.stderr[1]).toBe("FAIL errors=1");
  });

  it("exits 1 for a file with a problem and prints the problem's code and line", async () => {
    const output = capture();
    expect(await runCli(["validate", "eval-rows", fixtureFile("negative-unknown-key.jsonl")], output.io)).toBe(1);
    expect(output.stdout).toEqual([]);
    expect(output.stderr).toEqual([
      "ERROR: line 2 $.extra_field R2_unknown_key: key is not declared for this version",
      "FAIL errors=1",
    ]);
  });

  it("prints every problem of a file and exits 1 for a wrong sidecar", async () => {
    const root = fixture("eval-rows-wrong-sidecar");
    writeFileSync(join(root, "rows.jsonl"), readFileSync(fixtureFile("negative-crlf.jsonl")));
    writeFileSync(join(root, "rows.sha256"), `${"0".repeat(64)}  rows.jsonl\n`);
    const output = capture();
    expect(await runCli(["validate", "eval-rows", join(root, "rows.jsonl")], output.io)).toBe(1);
    expect(output.stderr.filter((line) => line.includes("R9_crlf"))).toHaveLength(3);
    expect(output.stderr.some((line) => line.includes("file sidecar R10_sidecar_mismatch"))).toBe(true);
    expect(output.stderr.at(-1)).toBe("FAIL errors=4");
  });

  it("exits 2 for a missing argument, an unknown flag, a missing file and conflicting sidecar flags", async () => {
    const missing = capture();
    expect(await runCli(["validate", "eval-rows"], missing.io)).toBe(2);
    expect(missing.stderr).toContain("ERROR: validate eval-rows requires a path");

    const flag = capture();
    expect(await runCli(["validate", "eval-rows", fixtureFile("valid-1.jsonl"), "--bogus"], flag.io)).toBe(2);
    expect(flag.stderr).toContain("ERROR: unexpected argument(s): --bogus");

    const noValue = capture();
    expect(await runCli(["validate", "eval-rows", fixtureFile("valid-1.jsonl"), "--sidecar"], noValue.io)).toBe(2);
    expect(noValue.stderr).toContain("ERROR: --sidecar requires a value");

    const both = capture();
    expect(await runCli(["validate", "eval-rows", fixtureFile("valid-1.jsonl"), "--sidecar", fixtureFile("valid-1.sha256"), "--no-sidecar"], both.io)).toBe(2);
    expect(both.stderr).toContain("ERROR: --sidecar and --no-sidecar cannot be combined");

    const absent = capture();
    expect(await runCli(["validate", "eval-rows", join(fixture("eval-rows-absent"), "none.jsonl")], absent.io)).toBe(2);
    expect(absent.stderr).toHaveLength(1);
    expect(absent.stderr[0]).toMatch(/^ERROR: /u);
  });

  it("refuses a missing sidecar unless --no-sidecar is given, which marks the report unclosed", async () => {
    const path = copied("valid-1.jsonl", false);
    const refused = capture();
    expect(await runCli(["validate", "eval-rows", path], refused.io)).toBe(1);
    expect(refused.stderr[0]).toContain("file sidecar R10_sidecar_missing");

    const unclosed = capture();
    expect(await runCli(["validate", "eval-rows", path, "--no-sidecar"], unclosed.io)).toBe(0);
    expect(unclosed.stdout[0]).toContain("closed=unclosed");

    const reported = capture();
    expect(await runCli(["validate", "eval-rows", path, "--no-sidecar", "--json"], reported.io)).toBe(0);
    expect(JSON.parse(reported.stdout.join("\n"))).toMatchObject({ valid: true, closed: "unclosed", problems: [] });
  });

  it("reads an explicit --sidecar from another place", async () => {
    const path = copied("valid-2.jsonl", false);
    const output = capture();
    expect(await runCli(["validate", "eval-rows", path, "--sidecar", fixtureFile("valid-2.sha256")], output.io)).toBe(0);
    expect(output.stdout[0]).toContain("closed=sidecar_match");
    const wrong = capture();
    expect(await runCli(["validate", "eval-rows", path, "--sidecar", fixtureFile("valid-1.sha256")], wrong.io)).toBe(1);
    expect(wrong.stderr[0]).toContain("R10_sidecar_mismatch");
  });

  it("prints a report that parses with --json and exits by validity", async () => {
    const valid = capture();
    expect(await runCli(["validate", "eval-rows", fixtureFile("valid-2.jsonl"), "--json"], valid.io)).toBe(0);
    expect(valid.stderr).toEqual([]);
    expect(JSON.parse(valid.stdout.join("\n"))).toMatchObject({
      valid: true,
      closed: "sidecar_match",
      lines: 4,
      versions: { "1": 0, "2": 4 },
      summary: { results: 3, not_started: 1 },
    });

    const invalid = capture();
    expect(await runCli(["validate", "eval-rows", fixtureFile("negative-duplicate-row-id.jsonl"), "--json"], invalid.io)).toBe(1);
    expect(invalid.stderr).toEqual([]);
    expect(JSON.parse(invalid.stdout.join("\n"))).toMatchObject({
      valid: false,
      problems: [{ line: 3, path: "$.row_id", code: "R9_duplicate_row_id" }],
    });
  });
});

describe("validate decision-evidence", () => {
  const fixtureDirectory = fileURLToPath(new URL("./decision-evidence.fixtures/", import.meta.url));
  const fixtureFile = (name: string): string => join(fixtureDirectory, name);

  function sha256(value: string | Uint8Array): string {
    return createHash("sha256").update(value).digest("hex");
  }

  function written(name: string, text: string): string {
    const root = fixture("decision-evidence");
    writeFileSync(join(root, name), text);
    writeFileSync(join(root, name.replace(/\.jsonl$/u, ".sha256")), `${sha256(text)}  ${name}\n`);
    return join(root, name);
  }

  it("exits 0 for the valid fixture, reads the sidecar beside it and prints one PASS line", async () => {
    const output = capture();
    expect(await runCli(["validate", "decision-evidence", fixtureFile("valid-1.jsonl")], output.io)).toBe(0);
    expect(output.stderr).toEqual([]);
    expect(output.stdout).toHaveLength(1);
    expect(output.stdout[0]).toContain("PASS kind=decision-evidence");
    expect(output.stdout[0]).toContain("closed=sidecar_match");
    expect(output.stdout[0]).toContain("lines=27 decisions=21 aggregates=6");
  });

  it("prints with --json the report validateDecisionEvidenceFile returns for the same bytes", async () => {
    const output = capture();
    expect(await runCli(["validate", "decision-evidence", fixtureFile("valid-1.jsonl"), "--json"], output.io)).toBe(0);
    const expected = validateDecisionEvidenceFile(new Uint8Array(readFileSync(fixtureFile("valid-1.jsonl"))), readFileSync(fixtureFile("valid-1.sha256"), "utf8"));
    expect(JSON.parse(output.stdout.join("\n"))).toEqual(JSON.parse(JSON.stringify(expected)));
    expect(expected.valid).toBe(true);
  });

  it("exits 1 and names D6_aggregate_mismatch on stderr for an aggregate that disagrees with its decisions", async () => {
    const lines = readFileSync(fixtureFile("valid-1.jsonl"), "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    (lines[21] as Record<string, unknown>).n_answered = 4;
    const path = written("mismatch.jsonl", lines.map((line) => `${canonicalJson(line)}\n`).join(""));
    const output = capture();
    expect(await runCli(["validate", "decision-evidence", path], output.io)).toBe(1);
    expect(output.stdout).toEqual([]);
    expect(output.stderr.some((line) => line.includes("line 22 $.n_answered D6_aggregate_mismatch"))).toBe(true);
    expect(output.stderr.at(-1)).toBe("FAIL errors=1");
  });

  it("exits 2 for a missing file, a missing path, an unknown flag and conflicting sidecar flags", async () => {
    const absent = capture();
    expect(await runCli(["validate", "decision-evidence", join(fixture("decision-evidence-absent"), "none.jsonl")], absent.io)).toBe(2);
    expect(absent.stderr).toHaveLength(1);
    expect(absent.stderr[0]).toMatch(/^ERROR: /u);

    const missing = capture();
    expect(await runCli(["validate", "decision-evidence"], missing.io)).toBe(2);
    expect(missing.stderr).toContain("ERROR: validate decision-evidence requires a path");

    const flag = capture();
    expect(await runCli(["validate", "decision-evidence", fixtureFile("valid-1.jsonl"), "--bogus"], flag.io)).toBe(2);
    expect(flag.stderr).toContain("ERROR: unexpected argument(s): --bogus");

    const both = capture();
    expect(await runCli(["validate", "decision-evidence", fixtureFile("valid-1.jsonl"), "--sidecar", fixtureFile("valid-1.sha256"), "--no-sidecar"], both.io)).toBe(2);
    expect(both.stderr).toContain("ERROR: --sidecar and --no-sidecar cannot be combined");
  });

  it("refuses a missing sidecar unless --no-sidecar is given, which marks the report unclosed", async () => {
    const root = fixture("decision-evidence-bare");
    const path = join(root, "evidence.jsonl");
    writeFileSync(path, readFileSync(fixtureFile("valid-1.jsonl")));
    const refused = capture();
    expect(await runCli(["validate", "decision-evidence", path], refused.io)).toBe(1);
    expect(refused.stderr[0]).toContain("file sidecar D9_sidecar_missing");
    const unclosed = capture();
    expect(await runCli(["validate", "decision-evidence", path, "--no-sidecar"], unclosed.io)).toBe(0);
    expect(unclosed.stdout[0]).toContain("closed=unclosed");
  });

  it("lists the kind in the usage error for an unknown validate kind", async () => {
    const output = capture();
    expect(await runCli(["validate", "nonsense", "x"], output.io)).toBe(2);
    expect(output.stderr).toContain("ERROR: validate requires report, manifest, bundle, eval-rows, or decision-evidence");
  });
});

describe("customer-test command", () => {
  const realManifest = fileURLToPath(new URL("../customer-tests/model-atlas/registry-join.json", import.meta.url));

  function customerScenario(options: Parameters<typeof buildScenario>[0] = {}) {
    const built = buildScenario(options);
    roots.push(built.root);
    return built;
  }

  function runArguments(setup: ReturnType<typeof buildScenario>, out: string, extra: string[] = []): string[] {
    return ["customer-test", "run", "--consumer", setup.consumer, "--upstream", setup.upstream, "--focus", "demo", "--out", out, ...extra];
  }

  it("customer-test validate accepts the real model-atlas manifest and exits 0", async () => {
    const output = capture();
    expect(await runCli(["customer-test", "validate", realManifest], output.io)).toBe(0);
    expect(output.stderr).toEqual([]);
    expect(output.stdout[0]).toContain("PASS kind=customer-test");
  });

  it("customer-test validate --json prints one canonical line per manifest", async () => {
    const output = capture();
    expect(await runCli(["customer-test", "validate", realManifest, "--json"], output.io)).toBe(0);
    expect(output.stdout).toEqual([canonicalJson({ manifest: realManifest, problems: [], valid: true })]);
  });

  it("customer-test validate exits 1 on an invalid manifest and names the code and path", async () => {
    const setup = customerScenario();
    const bad = join(setup.consumer, "customer-tests", "demo", "bad.json");
    writeFileSync(bad, JSON.stringify({ ...setup.manifest, writes: "repo", extra: 1 }));
    const output = capture();
    expect(await runCli(["customer-test", "validate", bad], output.io)).toBe(1);
    expect(output.stderr.join("\n")).toContain("$.writes not_in_set");
    expect(output.stderr.join("\n")).toContain("$.extra unknown_key");
    expect(output.stdout).toEqual([]);
  });

  it("customer-test validate exits 2 when a manifest cannot be read", async () => {
    const output = capture();
    expect(await runCli(["customer-test", "validate", join(fixture("customer-test-missing"), "absent.json")], output.io)).toBe(2);
    expect(output.stderr[0]).toContain("ERROR:");
  });

  it("customer-test run exits 0 on the temporary consumer and upstream and writes one result line and one summary line", async () => {
    const setup = customerScenario();
    const out = join(fixture("customer-test-out"), "result.jsonl");
    const output = capture();
    expect(await runCli(runArguments(setup, out), output.io)).toBe(0);
    const lines = readFileSync(out, "utf8").split("\n");
    expect(lines.pop()).toBe("");
    expect(lines).toHaveLength(2);
    const result = JSON.parse(lines[0] as string) as Json;
    expect(result).toMatchObject({ schema: "mister-clean.customer-test-result/1", id: "consumer.demo.1", pass: true, refusal: null, neutral_control_pass: true });
    expect(lines[0]).toBe(canonicalJson(result));
    expect(JSON.parse(lines[1] as string)).toEqual({ schema: "mister-clean.customer-test-summary/1", tests: 1, passed: 1, failed: 0, refused: 0 });
    expect(output.stdout[0]).toBe("PASS consumer.demo.1");
    expect(output.stdout[1]).toContain("customer-test: tests=1 passed=1 failed=0 refused=0");
  });

  it("customer-test run --json prints the same lines to stdout as it writes to --out", async () => {
    const setup = customerScenario();
    const out = join(fixture("customer-test-json"), "result.jsonl");
    const output = capture();
    expect(await runCli(runArguments(setup, out, ["--json"]), output.io)).toBe(0);
    expect(`${output.stdout.join("\n")}\n`).toBe(readFileSync(out, "utf8"));
  });

  it("customer-test run --manifest runs one manifest and --current-path names the upstream file", async () => {
    const setup = customerScenario({ upstreamExtra: { "other/broken.json": "demo.export-2-broken.json" } });
    const out = join(fixture("customer-test-manifest"), "result.jsonl");
    const output = capture();
    const argv = ["customer-test", "run", "--consumer", setup.consumer, "--upstream", setup.upstream, "--manifest", setup.manifestPath, "--current-path", "other/broken.json", "--out", out];
    expect(await runCli(argv, output.io)).toBe(1);
    const result = JSON.parse(readFileSync(out, "utf8").split("\n")[0] as string) as Json;
    expect(result).toMatchObject({ current_path: "other/broken.json", pass_current: false, pass: false });
    expect(output.stdout[0]).toContain("FAIL consumer.demo.1 pinned=true current=false");
  });

  it("customer-test run exits 1 and prints REFUSED when a test is refused", async () => {
    const setup = customerScenario();
    writeFileSync(join(setup.consumer, "untracked.txt"), "x\n");
    const out = join(fixture("customer-test-refused"), "result.jsonl");
    const output = capture();
    expect(await runCli(runArguments(setup, out), output.io)).toBe(1);
    expect(output.stdout[0]).toBe("REFUSED consumer.demo.1 consumer_dirty");
    const lines = readFileSync(out, "utf8").split("\n");
    expect(JSON.parse(lines[0] as string)).toMatchObject({ refusal: "consumer_dirty", pass: false });
    expect(JSON.parse(lines[1] as string)).toMatchObject({ tests: 1, passed: 0, failed: 0, refused: 1 });
  });

  it("customer-test run exits 2 and reports the problems when a manifest is invalid", async () => {
    const setup = customerScenario();
    writeFileSync(setup.manifestPath, JSON.stringify({ ...setup.manifest, writes: "repo" }));
    execFileSync("git", ["-C", setup.consumer, "commit", "-aqm", "invalid manifest"]);
    const out = join(fixture("customer-test-invalid"), "result.jsonl");
    const output = capture();
    expect(await runCli(runArguments(setup, out), output.io)).toBe(2);
    expect(output.stderr.join("\n")).toContain("$.writes not_in_set");
  });

  it("customer-test run exits 2 without --out, and prints the usage", async () => {
    const setup = customerScenario();
    const output = capture();
    expect(await runCli(["customer-test", "run", "--consumer", setup.consumer, "--upstream", setup.upstream, "--focus", "demo"], output.io)).toBe(2);
    expect(output.stderr).toContain("ERROR: --out is required");
    expect(output.stderr.at(-1)).toContain("customer-test run --consumer");
  });

  it("customer-test run exits 2 unless exactly one of --focus and --manifest is given", async () => {
    const setup = customerScenario();
    const out = join(fixture("customer-test-selector"), "result.jsonl");
    const neither = capture();
    expect(await runCli(["customer-test", "run", "--consumer", setup.consumer, "--upstream", setup.upstream, "--out", out], neither.io)).toBe(2);
    expect(neither.stderr).toContain("ERROR: customer-test run requires exactly one of --focus or --manifest");
    const both = capture();
    expect(await runCli(runArguments(setup, out, ["--manifest", setup.manifestPath]), both.io)).toBe(2);
  });

  it("customer-test with no or an unknown subcommand prints its own usage and leaves the top-level usage alone", async () => {
    for (const argv of [["customer-test"], ["customer-test", "nonsense"]]) {
      const output = capture();
      expect(await runCli(argv, output.io)).toBe(2);
      expect(output.stderr[0]).toBe("ERROR: customer-test requires validate or run");
      expect(output.stderr[1]).toMatch(/^usage: mister-clean customer-test validate /u);
      expect(output.stderr).toHaveLength(3);
    }
    const top = capture();
    expect(await runCli(["not-a-command"], top.io)).toBe(2);
    expect(top.stderr[0]).not.toContain("customer-test");
  });
});

describe("canary command", () => {
  const NOW_1 = "2026-12-16T12:00:00Z";
  const NOW_2 = "2026-12-16T12:05:00Z";

  interface World {
    readonly ledger: string;
    readonly baseline: string;
    readonly candidate: string;
    check(now: string | undefined, extra?: readonly string[]): string[];
  }

  function world(options: { readonly requalifyAfter?: number; readonly candidate?: readonly GroupSpec[]; readonly atlas?: AtlasSpec } = {}): World {
    const root = fixture("canary");
    const groups: readonly GroupSpec[] = [{ items: makeItems(10) }];
    const baseline = writeEvidence(root, "baseline", groups);
    const candidate = writeEvidence(root, "candidate", options.candidate ?? groups);
    const policy = join(root, "policy.json");
    writeFileSync(policy, JSON.stringify(policyObject({ requalify_after: options.requalifyAfter ?? 1 })));
    const atlas = join(root, "atlas.json");
    writeFileSync(
      atlas,
      atlasBytes(options.atlas ?? { routes: [{ id: "route.provider-a.wire-a", provider: "provider.provider-a", wire: "wire-a", last_verified: "2026-12-16", freshness_days: 7 }] }),
    );
    const ledger = join(root, "ledger.jsonl");
    return {
      ledger,
      baseline,
      candidate,
      check: (now, extra = []) => [
        "canary", "check", "--policy", policy, "--baseline", baseline, "--candidate", candidate, "--atlas", atlas, "--ledger", ledger,
        ...(now === undefined ? [] : ["--now", now]),
        ...extra,
      ],
    };
  }

  const ledgerLines = (path: string): string[] => readFileSync(path, "utf8").split("\n").filter((line) => line.length > 0);

  it("canary check exits 0 when every route is qualified after the check and appends one event per route", async () => {
    const subject = world({ requalifyAfter: 1 });
    const output = capture();
    expect(await runCli(subject.check(NOW_1), output.io)).toBe(0);
    expect(output.stderr).toEqual([]);
    expect(output.stdout[0]).toBe("pass quarantined->qualified streak=1 provider-a/wire-a#question-a cache=cold");
    expect(output.stdout.at(-1)).toBe("canary: routes=1 qualified=1 quarantined=0");
    expect(ledgerLines(subject.ledger)).toHaveLength(1);
  });

  it("canary check exits 1 when a route is quarantined and names the breach", async () => {
    const drifted: readonly GroupSpec[] = [{ items: makeItems(10, (index) => (index < 5 ? { kind: "wrong" } : {})) }];
    const subject = world({ requalifyAfter: 1, candidate: drifted });
    const output = capture();
    expect(await runCli(subject.check(NOW_1), output.io)).toBe(1);
    expect(output.stdout[0]).toBe("drift quarantined->quarantined streak=0 provider-a/wire-a#question-a cache=cold");
    expect(output.stdout.some((line) => line.includes("accuracy_drop baseline=1 candidate=0.5 limit=0.2"))).toBe(true);
    expect(ledgerLines(subject.ledger)).toHaveLength(1);
  });

  it("canary check exits 1 for a route that has not passed requalify_after times yet", async () => {
    const subject = world({ requalifyAfter: 2 });
    const first = capture();
    expect(await runCli(subject.check(NOW_1), first.io)).toBe(1);
    expect(first.stdout[0]).toBe("pass quarantined->quarantined streak=1 provider-a/wire-a#question-a cache=cold");
    const second = capture();
    expect(await runCli(subject.check(NOW_2), second.io)).toBe(0);
    expect(second.stdout[0]).toBe("pass quarantined->qualified streak=2 provider-a/wire-a#question-a cache=cold");
    const lines = ledgerLines(subject.ledger);
    expect(lines).toHaveLength(2);
    expect((JSON.parse(lines[1] as string) as { prev_sha256: string }).prev_sha256).toBe(createHash("sha256").update(lines[0] as string).digest("hex"));
  });

  it("canary check without --now exits 2 and writes nothing", async () => {
    const subject = world();
    const output = capture();
    expect(await runCli(subject.check(undefined), output.io)).toBe(2);
    expect(output.stderr).toContain("ERROR: --now is required");
    expect(output.stdout).toEqual([]);
    expect(existsSync(subject.ledger)).toBe(false);
  });

  it("canary check refuses a now without Z, a now before the last event and an invalid candidate, leaving the ledger byte-identical", async () => {
    const subject = world({ requalifyAfter: 2 });
    expect(await runCli(subject.check(NOW_2), capture().io)).toBe(1);
    const before = readFileSync(subject.ledger, "utf8");

    const zone = capture();
    expect(await runCli(subject.check("2026-12-16T12:10:00+00:00"), zone.io)).toBe(2);
    expect(zone.stderr.join("\n")).toContain("C5_now_invalid");

    const earlier = capture();
    expect(await runCli(subject.check(NOW_1), earlier.io)).toBe(2);
    expect(earlier.stderr.join("\n")).toContain("C5_now_regressed");

    writeFileSync(subject.candidate, readFileSync(subject.candidate, "utf8").replace('"n":10', '"n":11'));
    const invalid = capture();
    expect(await runCli(subject.check("2026-12-16T12:20:00Z"), invalid.io)).toBe(2);
    expect(invalid.stderr.join("\n")).toContain("C2_evidence_invalid");

    expect(readFileSync(subject.ledger, "utf8")).toBe(before);
  });

  it("canary check refuses a missing option, a missing file and an unexpected argument with exit 2 and its own usage", async () => {
    const subject = world();
    const missingOption = capture();
    expect(await runCli(["canary", "check", "--policy", "p.json"], missingOption.io)).toBe(2);
    expect(missingOption.stderr[0]).toBe("ERROR: --baseline is required");
    expect(missingOption.stderr.some((line) => line.startsWith("usage: mister-clean canary check"))).toBe(true);

    const missingFile = capture();
    expect(await runCli(subject.check(NOW_1).map((entry) => (entry === subject.baseline ? `${subject.baseline}.absent` : entry)), missingFile.io)).toBe(2);
    expect(missingFile.stderr[0]).toMatch(/^ERROR: /u);
    expect(existsSync(subject.ledger)).toBe(false);

    const extra = capture();
    expect(await runCli(subject.check(NOW_1, ["surplus"]), extra.io)).toBe(2);
    expect(extra.stderr[0]).toBe("ERROR: unexpected argument(s): surplus");
  });

  it("canary check --json prints the appended events", async () => {
    const subject = world({ requalifyAfter: 1 });
    const output = capture();
    expect(await runCli(subject.check(NOW_1, ["--json"]), output.io)).toBe(0);
    const printed = JSON.parse(output.stdout.join("\n")) as Array<Record<string, unknown>>;
    expect(printed).toHaveLength(1);
    expect(canonicalJson(printed[0])).toBe(ledgerLines(subject.ledger)[0]);
  });

  it("canary status exits 0 when every route is qualified and 1 when one is quarantined", async () => {
    const qualified = world({ requalifyAfter: 1 });
    await runCli(qualified.check(NOW_1), capture().io);
    const zero = capture();
    expect(await runCli(["canary", "status", "--ledger", qualified.ledger], zero.io)).toBe(0);
    expect(zero.stdout).toEqual([`qualified streak=1 reason=none last=pass at=${NOW_1} provider-a/wire-a#question-a cache=cold`]);

    const quarantined = world({ requalifyAfter: 2 });
    await runCli(quarantined.check(NOW_1), capture().io);
    const one = capture();
    expect(await runCli(["canary", "status", "--ledger", quarantined.ledger, "--json"], one.io)).toBe(1);
    const rows = JSON.parse(one.stdout.join("\n")) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: "quarantined", streak: 1, quarantine_reason: "never_qualified", outcome: "pass", now: NOW_1 });
  });

  it("canary status exits 2 on an edited ledger, an unreadable ledger and an empty ledger", async () => {
    const subject = world({ requalifyAfter: 3 });
    await runCli(subject.check(NOW_1), capture().io);
    await runCli(subject.check(NOW_2), capture().io);
    const lines = ledgerLines(subject.ledger);
    const first = { ...(JSON.parse(lines[0] as string) as Record<string, unknown>), outcome: "drift" };
    writeFileSync(subject.ledger, `${canonicalJson(first)}\n${lines[1]}\n`);
    const broken = capture();
    expect(await runCli(["canary", "status", "--ledger", subject.ledger], broken.io)).toBe(2);
    expect(broken.stderr.join("\n")).toContain("C4_ledger_chain");
    expect(broken.stdout).toEqual([]);

    const afterBroken = capture();
    expect(await runCli(subject.check("2026-12-16T12:30:00Z"), afterBroken.io)).toBe(2);
    expect(readFileSync(subject.ledger, "utf8")).toBe(`${canonicalJson(first)}\n${lines[1]}\n`);

    const absent = capture();
    expect(await runCli(["canary", "status", "--ledger", `${subject.ledger}.absent`], absent.io)).toBe(2);
    expect(absent.stderr[0]).toMatch(/^ERROR: /u);

    const empty = join(fixture("canary-empty"), "ledger.jsonl");
    writeFileSync(empty, "");
    const none = capture();
    expect(await runCli(["canary", "status", "--ledger", empty], none.io)).toBe(2);
    expect(none.stderr[0]).toContain("no events");
  });

  it("canary with no subcommand or an unknown one prints its own usage and exits 2", async () => {
    for (const argv of [["canary"], ["canary", "nonsense"]]) {
      const output = capture();
      expect(await runCli(argv, output.io)).toBe(2);
      expect(output.stderr[0]).toMatch(/^usage: mister-clean canary check /u);
      expect(output.stderr.some((line) => line.startsWith("usage: mister-clean <prepare"))).toBe(false);
    }
  });
});
