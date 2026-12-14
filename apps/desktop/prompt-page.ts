import { cellAt, type Block, type Page } from "../../packages/project-core/page";

/** A column is identified by position. Never infer a script from a label or an attachment. */
export function columnText(block: Block, column: number) {
  const lines: string[] = [];
  for (const [r,row] of (block.rows ?? []).entries()) {
    if (r === 0 && block.header !== false) continue;
    const cell = cellAt(block, r, column);
    if (cell.r === r && row[cell.c]?.trim()) lines.push(row[cell.c].trim());
  }
  return lines.join("\n\n");
}

export function insertExcerpt(text: string, excerpt: string, caret = text.length) {
  const before = text.slice(0, caret), after = text.slice(caret);
  const gap = (n: number) => "\n".repeat(Math.max(0, 2 - n));
  const prefix = before + (before ? gap(before.match(/\n*$/)![0].length) : "") + excerpt;
  return { text: prefix + (after ? gap(after.match(/^\n*/)![0].length) : "") + after, caret: prefix.length };
}

const escape = (v = "") => v.replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
/** Shared read-only snapshot. Only plain text goes into markup. No links, attachment URLs or editable fields. */
export function promptPage(page: Page, pick = false) {
  return page.blocks.map((b, index) => {
    const text = escape(b.text);
    let body: string;
    switch (b.type) {
      case "table": {
        const rows = b.rows ?? [];
        const heading = b.header !== false;
        const header = !heading && pick ? '<tr data-meta>' + (rows[0] ?? []).map((_,c) =>
          `<th tabindex="0" data-col="${c}">Column ${c+1}</th>`).join("") + '</tr>' : "";
        body = '<div class="page-grid"><table>' + header + rows.map((row,r) =>
          `<tr data-row="${r}">` + row.map((value,c) => {
            const m = cellAt(b,r,c);
            if (m.r !== r || m.c !== c) return "";
            const tag = heading && r === 0 ? "th" : "td";
            const action = pick ? `tabindex="0" data-col="${c}"` : "";
            const span = `colspan="${Number(m.cols)}" rowspan="${Number(m.rows)}"`;
            const files = b.files?.find(f => f.r === r && f.c === c);
            return `<${tag} ${span} ${action}>${escape(value)}${files ? '<small data-meta>Attachment</small>' : ''}</${tag}>`;
          }).join("") + "</tr>").join("") + "</table></div>";
        break;
      }
      case "checklist": body = (b.checks ?? []).map(c => `<div class="check ${c.done ? "done" : ""}">${escape(c.text)}</div>`).join(""); break;
      case "list": body = (b.items ?? []).map((s,i) => `<div><span data-meta>${b.ordered ? (i+1)+"." : "•"}</span> ${escape(s)}</div>`).join(""); break;
      case "heading": body = `<strong>${text}</strong>`; break;
      case "callout": body = `<aside>${text}</aside>`; break;
      case "divider": body = "<hr>"; break;
      case "toggle": body = `<b>${escape(b.title)}</b><div>${text}</div>`; break;
      case "link": body = escape(b.title || b.url); break;
      case "text": body = text; break;
      default: body = `<span data-meta>${escape(b.name || b.type)}</span> ${escape(b.caption)}`;
    }
    return `<section data-block="${index}">${body}</section>`;
  }).join("");
}
export const pageStyles = `
.prompt-doc{scrollbar-color:#515154 transparent;scrollbar-width:thin;line-height:1.55;color:#ddd;overflow:auto;user-select:text;-webkit-user-select:text;white-space:pre-wrap;overflow-wrap:anywhere}
.prompt-doc section+section{margin-top:12px}.prompt-doc strong{font-size:1.22em}
.prompt-doc .page-grid{overflow:auto}.prompt-doc table{border-collapse:collapse;width:100%;font-size:.95em}
.prompt-doc td,.prompt-doc th{min-width:84px;text-align:left;padding:6px 8px;border:1px solid #ffffff1c;vertical-align:top}
.prompt-doc th,.prompt-doc aside{background:#ffffff0b}.prompt-doc aside{border-radius:8px;padding:12px}
.prompt-doc .check:before{content:"☐ ";color:#aaa}.prompt-doc .done:before{content:"☑ "}.prompt-doc .done{color:#999;text-decoration:line-through}
.prompt-doc [data-meta]{user-select:none;color:#aaa}.prompt-doc small{display:block}
.prompt-doc [data-col]{cursor:pointer}.prompt-doc [data-col]:hover{background:#ffffff14}
.prompt-doc .chosen,.prompt-doc ::selection{background:#ef64614d;color:white}
`;
