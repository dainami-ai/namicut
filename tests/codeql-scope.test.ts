import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";

const load = createRequire(path.resolve("package.json"));
const { unrelated, languages } = load("./scripts/codeql-scope.cjs");
const all = ["actions", "c-cpp", "csharp", "javascript-typescript", "python", "swift"];

test("the shorter CodeQL matrix only covers ordinary, known non-native files", () => {
  const row = (name: string, mode = "100644") => ":100644 " + mode + " abc def M\0" + name + "\0";
  const ui = row("apps/desktop/renderer/settings.tsx");
  for (const file of ["README.md", "docs/updates.md", "packages/project-core/posting.ts",
    "apps/desktop/renderer/app.css", "tests/portable.test.ts", "scripts/test-windows-update.cjs", "scripts/test-desktop.cjs"]) {
    assert.ok(unrelated(ui + row(file)), file);
  }
  for (const file of ["native/capture-macos/Capture.swift", "native/clone-macos/Clone.swift", "tests/capture-start.swift",
    "Package.swift", "Package.resolved", ".github/workflows/security.yml", "scripts/build-native.mjs",
    "scripts/test-native.cjs", "scripts/test-desktop.cjs.bak", "scripts/codeql-scope.cjs",
    "package-lock.json", "package.json", "apps/desktop/a.ts\nb.ts", "unknown"]) {
    assert.equal(unrelated(ui + row(file)), false, file);
  }
  for (const raw of ["", ui.slice(0, -1), row("README.md", "120000"), row("README.md", "100755"),
    ":100644 000000 abc 000 D\0Package.swift\0:000000 100644 000 abc A\0README.md\0"]) {
    assert.equal(unrelated(raw), false);
  }
  for (const event of ["schedule", "push", "workflow_dispatch", "pull_request"]) {
    assert.deepEqual(languages(event, "", ""), all);
  }
});

test("CodeQL keeps main and scheduled scans, scoped permissions and pinned actions", () => {
  const yaml = createRequire(load.resolve("electron-updater"))("js-yaml");
  const source = readFileSync(".github/workflows/security.yml", "utf8");
  const workflow = yaml.load(source);
  assert.deepEqual(workflow.on.push.branches, ["main"]);
  assert.deepEqual(workflow.on.pull_request.branches, ["main"]);
  assert.equal(workflow.on.schedule.length, 1);
  assert.doesNotMatch(source, /pull_request_target|secrets\.|id-token|contents: write/);
  assert.deepEqual(workflow.permissions, { contents: "read" });
  const { scope, analyze } = workflow.jobs;
  assert.equal(analyze.needs, "scope");
  assert.equal(analyze.strategy["fail-fast"], false);
  assert.match(analyze.strategy.matrix.language, /NAMICUT_CODEQL_MODE == 'advanced'/);
  assert.deepEqual(analyze.permissions, { contents: "read", "security-events": "write" });
  for (const step of [...scope.steps, ...analyze.steps]) {
    if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/);
    if (step.uses?.startsWith("actions/checkout")) assert.equal(step.with["persist-credentials"], false);
  }
  assert.match(analyze["runs-on"], /'swift' && 'macos-latest'/);
  assert.match(analyze.steps[2].with["build-mode"], /'swift' && 'autobuild'/);
  assert.equal(analyze.steps[3].with["wait-for-processing"], true);
});
