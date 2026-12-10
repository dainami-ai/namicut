import type { Page } from "../../../packages/project-core/page";

export function promptSections(page: Page | null) {
  const sections: { id: string; label: string; text: string }[] = [];
  const whole: string[] = [];
  let heading: (typeof sections)[number] | undefined;
  for (const block of page?.blocks ?? []) {
    if (block.type === "heading") {
      heading = { id: block.id, label: block.text?.trim() || "Heading", text: "" };
      sections.push(heading);
    }
    let text = [block.title, block.text, ...(block.items ?? []), ...(block.checks ?? []).map((c) => c.text)]
      .filter(Boolean)
      .join("\n");
    if (block.type === "table") {
      const rows = (block.rows ?? []).slice(block.header === false ? 0 : 1);
      const lines = rows.map((row, i) => {
        const line = row.filter(Boolean).join(" · ");
        if (line)
          sections.push({
            id: block.id + "/" + (block.rowIds?.[i] ?? i),
            label: row.find(Boolean)?.slice(0, 60) || `Row ${i + 1}`,
            text: line,
          });
        return line;
      });
      text = lines.filter(Boolean).join("\n");
    }
    if (text) {
      whole.push(text);
      if (heading) heading.text += (heading.text ? "\n" : "") + text;
    }
  }
  return whole.length ? [{ id: "whole", label: "Whole script", text: whole.join("\n\n") }, ...sections] : [];
}
