import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { PLACEHOLDER_ARTIFACT, PLACEHOLDER_SHA256, type CustomerTestManifest } from "../src/customer-test.js";
import {
  CUSTOMER_TESTS_MANIFEST_PATH,
  CUSTOMER_TESTS_README_COMMAND,
  CUSTOMER_TESTS_README_PATH,
  customerTestsReadmeDifference,
  customerTestsReadmeProblems,
  generateCustomerTestsReadme,
  renderCustomerTestsReadme,
  type CustomerTestsReadmeFixture,
} from "./generate_customer_tests_readme.js";

const scratch: string[] = [];
const baseFixture = fixtureFor("2027.01.02-10");
const olderFixture = fixtureFor("2026.12.31-2");
const laterFixture = fixtureFor("2027.02.03-11");

function fixtureFor(version: string): CustomerTestsReadmeFixture {
  return {
    path: `customer-tests/model-atlas/fixtures/model-atlas.export-${version}.json`,
    schema: "model-atlas.export/2",
    exportVersion: version,
    asOf: `${version.split("-")[0]!.replaceAll(".", "-")}T00:00:00Z`,
  };
}

function day(fixture: CustomerTestsReadmeFixture): string {
  return fixture.asOf.slice(0, 10);
}

function manifestFor(fixture: CustomerTestsReadmeFixture): CustomerTestManifest {
  return {
    id: "mister-clean.model-atlas.1",
    focus: "model-atlas",
    artifact: {
      name: fixture.schema,
      version: fixture.exportVersion,
      sha256: "0".repeat(64),
      fetch: `exports/${basename(fixture.path)}`,
    },
    fixture: fixture.path,
    updated: day(fixture),
    run: {
      argv: ["bun", "customer-tests/model-atlas/registry-join.ts", PLACEHOLDER_ARTIFACT, PLACEHOLDER_SHA256],
      cwd: ".",
      timeout_s: 60,
      env: {},
    },
    mutants: [],
  };
}

function withArtifact(
  manifest: CustomerTestManifest,
  change: Partial<CustomerTestManifest["artifact"]>,
): CustomerTestManifest {
  return { ...manifest, artifact: { ...manifest.artifact, ...change } };
}

function problemsFor(
  manifest: CustomerTestManifest,
  fixtures: readonly CustomerTestsReadmeFixture[],
  notes: Readonly<Record<string, string>> = {},
): string[] {
  return [...customerTestsReadmeProblems(manifest, fixtures, notes)];
}

function expectProblem(problems: readonly string[], file: string, value: string, needed: string): void {
  expect(problems.some((problem) => problem.includes(file) && problem.includes(value) && problem.includes(needed))).toBe(true);
}

afterEach(() => {
  for (const root of scratch.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("derived readme", () => {
  it("derived readme: a later edition supplies the artifact, command and current history entry", () => {
    const manifest = manifestFor(laterFixture);
    const rendered = renderCustomerTestsReadme(manifest, [laterFixture], {});
    expect(rendered).toContain(`| \`${laterFixture.schema}\` ${laterFixture.exportVersion} |`);
    expect(rendered).toContain(`Run one: \`bun customer-tests/model-atlas/registry-join.ts ${laterFixture.path} <sha256>\`.`);
    expect(rendered).toContain(`${laterFixture.exportVersion} (${day(laterFixture)}, the pin tested here)`);
  });

  it("derived readme: history sorts version dates and sequence numbers numerically", () => {
    const sequenceTwo = fixtureFor("2027.01.02-2");
    const rendered = renderCustomerTestsReadme(manifestFor(baseFixture), [baseFixture, sequenceTwo, olderFixture], {});
    const history = rendered.slice(rendered.indexOf("Pin history:"));
    const olderIndex = history.indexOf(olderFixture.exportVersion);
    const twoIndex = history.indexOf(sequenceTwo.exportVersion);
    const tenIndex = history.indexOf(baseFixture.exportVersion);
    expect(olderIndex).toBeGreaterThanOrEqual(0);
    expect(twoIndex).toBeGreaterThan(olderIndex);
    expect(tenIndex).toBeGreaterThan(twoIndex);
  });

  it("derived readme: a schema-invalid manifest is refused without replacing the README", () => {
    const root = mkdtempSync(join(tmpdir(), "derived-readme-invalid-manifest-"));
    scratch.push(root);
    cpSync(join(import.meta.dirname, "..", "customer-tests", "model-atlas"), join(root, "customer-tests", "model-atlas"), { recursive: true });
    const manifestPath = join(root, CUSTOMER_TESTS_MANIFEST_PATH);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { artifact: { version: unknown } };
    manifest.artifact.version = [];
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const outputPath = join(root, CUSTOMER_TESTS_README_PATH);
    writeFileSync(outputPath, "keep these bytes\n");
    const problems = generateCustomerTestsReadme(root, false);
    expectProblem(problems, CUSTOMER_TESTS_MANIFEST_PATH, "$.artifact.version", "wrong_type");
    expect(problems.join("\n")).toContain("array");
    expect(readFileSync(outputPath, "utf8")).toBe("keep these bytes\n");
    expect(existsSync(outputPath)).toBe(true);
  });

  it("derived readme: a fixture missing export_version reports the field and writes nothing", () => {
    const root = mkdtempSync(join(tmpdir(), "derived-readme-invalid-fixture-"));
    scratch.push(root);
    cpSync(join(import.meta.dirname, "..", "customer-tests", "model-atlas"), join(root, "customer-tests", "model-atlas"), { recursive: true });
    const fixtureRelative = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.16-2.json";
    const fixturePath = join(root, fixtureRelative);
    const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as { export_version?: string };
    delete fixture.export_version;
    writeFileSync(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`);
    const outputPath = join(root, CUSTOMER_TESTS_README_PATH);
    writeFileSync(outputPath, "keep these bytes\n");
    const problems = generateCustomerTestsReadme(root, false);
    expectProblem(problems, fixtureRelative, "export_version is <absent>", "expected a string");
    expect(problems.join("\n")).not.toContain('"records"');
    expect(readFileSync(outputPath, "utf8")).toBe("keep these bytes\n");
  });

  it("derived readme: artifact.version must equal the pinned fixture export_version", () => {
    const manifest = withArtifact(manifestFor(baseFixture), { version: olderFixture.exportVersion });
    expectProblem(problemsFor(manifest, [baseFixture]), CUSTOMER_TESTS_MANIFEST_PATH, olderFixture.exportVersion, baseFixture.exportVersion);
  });

  it("derived readme: artifact.name must equal the pinned fixture schema", () => {
    const manifest = withArtifact(manifestFor(baseFixture), { name: "wrong.schema/1" });
    expectProblem(problemsFor(manifest, [baseFixture]), CUSTOMER_TESTS_MANIFEST_PATH, "wrong.schema/1", baseFixture.schema);
  });

  it("derived readme: artifact.fetch must name the pinned fixture export", () => {
    const manifest = withArtifact(manifestFor(baseFixture), { fetch: `exports/${basename(olderFixture.path)}` });
    expectProblem(problemsFor(manifest, [baseFixture]), CUSTOMER_TESTS_MANIFEST_PATH, basename(olderFixture.path), basename(baseFixture.path));
  });

  it("derived readme: an absent updated value is refused", () => {
    const manifest = { ...manifestFor(baseFixture), updated: null };
    expectProblem(problemsFor(manifest, [baseFixture]), CUSTOMER_TESTS_MANIFEST_PATH, "updated is <absent>", day(baseFixture));
  });

  it("derived readme: updated must equal the pinned fixture as_of day", () => {
    const manifest = { ...manifestFor(baseFixture), updated: day(olderFixture) };
    expectProblem(problemsFor(manifest, [baseFixture]), CUSTOMER_TESTS_MANIFEST_PATH, day(olderFixture), day(baseFixture));
  });

  it("derived readme: the pinned fixture must be the newest vendored fixture", () => {
    const problems = problemsFor(manifestFor(olderFixture), [olderFixture, baseFixture]);
    expectProblem(problems, CUSTOMER_TESTS_MANIFEST_PATH, `fixture is "${olderFixture.path}"`, baseFixture.path);
  });

  it("derived readme: a fixture file name must carry its export_version", () => {
    const wrong = { ...baseFixture, path: "customer-tests/model-atlas/fixtures/wrong-name.json" };
    const problems = problemsFor(manifestFor(baseFixture), [wrong, baseFixture]);
    expectProblem(problems, wrong.path, "wrong-name.json", `model-atlas.export-${baseFixture.exportVersion}.json`);
  });

  it("derived readme: a fixture export_version must have the version form", () => {
    const wrong = { ...baseFixture, exportVersion: "not-a-version" };
    expectProblem(problemsFor(manifestFor(baseFixture), [baseFixture, wrong]), wrong.path, "not-a-version", "YYYY.MM.DD-N");
  });

  it("derived readme: a note without its fixture is refused", () => {
    const notes = { "2027.03.04-1": "orphan" };
    expectProblem(problemsFor(manifestFor(baseFixture), [baseFixture], notes), "scripts/generate_customer_tests_readme.ts", "2027.03.04-1", "has no fixture");
  });

  it("derived readme: independent manifest disagreements are reported together", () => {
    const original = manifestFor(baseFixture);
    const manifest = {
      ...withArtifact(original, { version: "wrong-version", name: "wrong-name", fetch: "wrong-fetch" }),
      updated: "wrong-date",
    };
    const problems = problemsFor(manifest, [baseFixture]);
    expect(problems).toHaveLength(4);
    for (const field of ["artifact.version", "artifact.name", "artifact.fetch", "updated"]) {
      expect(problems.some((problem) => problem.includes(field))).toBe(true);
    }
  });

  it("derived readme: equal README bytes have no difference", () => {
    const rendered = renderCustomerTestsReadme(manifestFor(baseFixture), [baseFixture], {});
    expect(customerTestsReadmeDifference(rendered, rendered)).toBeUndefined();
  });
});

describe("derived readme QA refusals", () => {
  const manifest = manifestFor(baseFixture);
  const valid = renderCustomerTestsReadme(manifest, [baseFixture], {});
  const command = `bun customer-tests/model-atlas/registry-join.ts ${baseFixture.path} <sha256>`;
  const runLine = `Run one: \`${command}\`.`;
  const currentEntry = `${baseFixture.exportVersion} (${day(baseFixture)}, the pin tested here)`;
  const laterEntry = `${laterFixture.exportVersion} (${day(laterFixture)})`;
  const cases: readonly { readonly name: string; readonly edit: (text: string) => string }[] = [
    {
      name: "QA-AT-D1 command named only in later prose",
      edit: (text) => `${text}\nLater prose names \`${command.replace(baseFixture.path, laterFixture.path)}\`.\n`,
    },
    {
      name: "QA-AT-D2 empty artifact cell and a further column",
      edit: (text) => text.replace(
        `| \`${baseFixture.schema}\` ${baseFixture.exportVersion} |`,
        `|  | \`${baseFixture.schema}\` ${baseFixture.exportVersion} |`,
      ),
    },
    {
      name: "QA-AT-D3 later history entry after a soft wrap",
      edit: (text) => text.replace(currentEntry, `${currentEntry}\n→ ${laterEntry}`),
    },
    {
      name: "QA-AT-D4 mistyped jsn argument",
      edit: (text) => text.replace(runLine, runLine.replace(".json", ".jsn")),
    },
    {
      name: "QA-AT-D5 command inside a link title",
      edit: (text) => text.replace(runLine, `Run one: [command](https://example.invalid "\`${command}\`").`),
    },
    {
      name: "QA-AT-D6 one-space indented duplicate row and paragraphs",
      edit: (text) => text
        .replace(
          `| \`${baseFixture.schema}\` ${baseFixture.exportVersion} |`,
          `| \`${baseFixture.schema}\` ${baseFixture.exportVersion} |\n | \`model-atlas/registry-join\` | duplicate | duplicate | \`${olderFixture.schema}\` ${olderFixture.exportVersion} |`,
        )
        .replace(runLine, `${runLine}\n ${runLine.replace(baseFixture.path, olderFixture.path)}`)
        .replace("The publisher cleared", ` Pin history: ${olderFixture.exportVersion} (${day(olderFixture)}).\n\nThe publisher cleared`),
    },
    {
      name: "QA-AT-D7 later entry separated by an arrow entity",
      edit: (text) => text.replace(currentEntry, `${currentEntry} &rarr; ${laterEntry}`),
    },
    {
      name: "QA-AT-D8 unmatched double backtick",
      edit: (text) => text.replace(runLine, runLine.replace("Run one: `", "Run one: `` unmatched `")),
    },
  ];

  it.each(cases)("derived readme: $name", ({ edit }) => {
    const changed = edit(valid);
    expect(changed).not.toBe(valid);
    const actualLines = changed.split("\n");
    const expectedLines = valid.split("\n");
    let index = 0;
    while (actualLines[index] === expectedLines[index]) index += 1;
    const difference = customerTestsReadmeDifference(changed, valid);
    expect(difference).toContain(`${CUSTOMER_TESTS_README_PATH}:${index + 1}:`);
    expect(difference).toContain(`expected ${JSON.stringify(expectedLines[index] ?? "<missing line>")}`);
    expect(difference).toContain(`found ${JSON.stringify(actualLines[index] ?? "<missing line>")}`);
    expect(difference).toContain(CUSTOMER_TESTS_README_COMMAND);
  });
});
