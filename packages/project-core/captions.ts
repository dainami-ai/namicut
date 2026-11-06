import { Caption, Project } from "./index";
const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
export function captionSVG(text: string, width: number, height: number) {
  const size = Math.round(Math.min(width * 0.055, height * 0.065));
  const max = Math.max(12, Math.floor((width * 0.82) / (size * 0.62)));
  const lines: string[] = [];
  for (const word of text.split(/\s+/)) {
    if (!lines.length || lines.at(-1)!.length + word.length + 1 > max)
      lines.push(word);
    else lines[lines.length - 1] += " " + word;
  }
  const y = height * 0.86 - (lines.length - 1) * size * 1.25;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><g font-family="Arial, sans-serif" font-size="${size}" font-weight="700" text-anchor="middle" fill="white" stroke="#121212" stroke-width="${Math.max(2, size * 0.08)}" paint-order="stroke" stroke-linejoin="round">${lines.map((line, i) => `<text x="${width / 2}" y="${y + i * size * 1.25}">${escape(line)}</text>`).join("")}</g></svg>`;
}
export function activeCaption(p: Project, time: number): Caption | undefined {
  return p.captionsEnabled === false
    ? undefined
    : p.captions?.findLast(
        (c) => time >= c.start && time < c.start + c.duration,
      );
}
