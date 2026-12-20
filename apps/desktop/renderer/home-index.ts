import type { ProjectRow } from "./workspace-home";

// Only the last workspace. This is a first paint hint, never a source of paths,
// permissions, project contents or thumbnail URLs. Live rows replace it on every launch.
const key = "nami.home.cards.v1";
const limit = 512 * 1024;

function summary(row: ProjectRow): ProjectRow {
  const { id, name, updatedAt, stage, clips, materials, exportCount, hasFinal, publish } = row;
  if (typeof id !== "string" || !/^[a-zA-Z0-9-]+$/.test(id) || typeof name !== "string" ||
      typeof updatedAt !== "string" || typeof stage !== "string" ||
      ![clips, materials, exportCount].every(Number.isSafeInteger)) throw Error("Invalid Home card");
  return {
    id, name, updatedAt, stage, clips, materials, exportCount, hasFinal: !!hasFinal,
    publish: publish && {
      state: publish.state === "Posted" || publish.state === "Scheduled" ? publish.state : null,
      apps: publish.apps.map(({ app, live }) => ({ app: String(app), live: !!live })),
    },
  };
}

export function rememberHome(workspace: string, projects: ProjectRow[]) {
  try {
    const rows = projects.filter(p => !p.unavailable).map(summary);
    const data = JSON.stringify({ workspace, rows });
    if (data.length <= limit) localStorage.setItem(key, data);
    else localStorage.removeItem(key);
  } catch { /* Cache unavailable or quota exceeded. The workspace remains authoritative. */ }
}

export function previousHome(workspace: string): ProjectRow[] {
  try {
    const raw = localStorage.getItem(key);
    if (workspace && raw && raw.length <= limit) {
      const data = JSON.parse(raw);
      if (data.workspace === workspace && Array.isArray(data.rows)) return data.rows.map(summary);
    }
  } catch { /* Fall through to normal listing. */ }
  return [];
}
