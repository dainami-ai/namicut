import test from "node:test";
import assert from "node:assert/strict";
import { applyPageOps, emptyPage } from "../packages/project-core/page";
import { promptSections } from "../apps/desktop/renderer/prompt-sections";

test("the whole prompt and sections include free text and arbitrary table rows in Page order", () => {
  const long = "First line. ".repeat(200) + "Final line.";
  const page = applyPageOps(
    emptyPage(),
    [
      { op: "add", block: { type: "heading", text: "Opening" } },
      { op: "add", block: { type: "text", text: long } },
      {
        op: "add",
        block: {
          type: "table",
          rows: [
            ["Topic", "Details"],
            ["Audio", "Read this aloud"],
          ],
        },
      },
      { op: "add", block: { type: "heading", text: "End" } },
      { op: "add", block: { type: "callout", text: "Last words" } },
    ],
    { by: "user" },
  );
  const sections = promptSections(page);
  assert.equal(sections[0].text, ["Opening", long, "Audio · Read this aloud", "End", "Last words"].join("\n\n"));
  assert.equal(
    sections.find((s) => s.label === "Opening")?.text,
    ["Opening", long, "Audio · Read this aloud"].join("\n"),
  );
  assert.equal(sections.find((s) => s.label === "Audio")?.text, "Audio · Read this aloud");
});
