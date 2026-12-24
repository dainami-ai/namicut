import { promises as fs } from "node:fs";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { browserSchema, demoSchema } from "../../packages/mcp/tools";
import { approvedFile, assetRoots } from "../../packages/project-core/asset-roots";
import {
  browserInfo,
  demoActions,
  demoFocus,
  planDemoPace,
  planDemoStep,
} from "../../packages/project-core/browser-demo";
import type { Project, Command } from "../../packages/project-core";
import type { ProjectStore } from "../../packages/project-core/store";

const validator = new AjvJsonSchemaValidator();
type InputSchema = Parameters<typeof validator.getValidator>[0];
const validBrowser = validator.getValidator(browserSchema as InputSchema);
const validPlan = validator.getValidator(demoSchema as InputSchema);

type Range = { start: number; end: number };
type Query = {
  revision: number;
  action: "actions" | "focus" | "pace" | "replace";
  assetId?: string;
  clipId?: string;
  index?: number;
  resultIndex?: number;
  level?: number;
  hold?: number;
  lead?: number;
  offset?: number;
  limit?: number;
  idle?: Range[];
  protect?: Range[];
  margin?: number;
  fit?: boolean;
};
export type DemoApply = { type: "demoApply"; plan: Query };

// Read from the same scoped roots as the video. No selectors, URLs or original JSON in the result.
export async function importDemo(
  view: ProjectStore,
  args: {
    browser: { id: string; insert?: boolean; eventsFile?: string };
    files: string[];
    revision: number;
    start?: number;
    trackId?: string;
    mode?: string;
  },
) {
  const { browser, files, revision } = args;
  const session = view.session;
  if (
    !session ||
    !validBrowser(browser).valid ||
    !Array.isArray(files) ||
    files.length !== 1 ||
    typeof files[0] !== "string" ||
    args.start !== undefined ||
    args.trackId !== undefined ||
    (args.mode !== undefined && args.mode !== "copy")
  )
    throw Error("Use one video with browser {id,eventsFile?,insert?}. Omit start, trackId and linked mode.");
  let interactions: string | undefined;
  if (browser.eventsFile !== undefined) {
    const file = await approvedFile(await assetRoots(view.root), browser.eventsFile);
    if (!/\.json$/i.test(file)) throw Error("Choose an approved recording events JSON file.");
    const handle = await fs.open(file, "r");
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || !stat.size || stat.size > 8_000_000) throw Error("Use up to 8 MB of recording events.");
      const buffer = Buffer.alloc(stat.size + 1);
      let n = 0;
      while (n < buffer.length) {
        const { bytesRead } = await handle.read(buffer, n, buffer.length - n);
        if (!bytesRead) break;
        n += bytesRead;
      }
      if (n !== stat.size) throw Error("Event file changed during import. Retry with a finished recording.");
      interactions = buffer.toString("utf8", 0, n);
    } finally {
      await handle.close();
    }
  }
  return session.importBrowserTake(
    {
      projectId: session.id,
      revision,
      requestId: browser.id,
      file: files[0],
      insert: browser.insert,
      interactions,
    },
    view.meta,
  );
}

const fields = {
  actions: ["assetId", "clipId", "index", "offset", "limit"],
  focus: ["assetId", "clipId", "index", "resultIndex", "level", "lead", "hold"],
  pace: ["clipId", "idle", "protect", "margin"],
  replace: ["clipId", "assetId", "fit"],
};
function plan(p: Project, q: Query) {
  if (!validPlan(q).valid || Object.keys(q).some((k) => !["action", "revision", ...fields[q.action]].includes(k)))
    throw Error("Invalid demo options. See editor_guide topic browser-demos.");
  if (p.revision !== q.revision) throw Error("Project changed. Refresh the revision and review the demo again.");
  const { assetId, clipId } = q;
  switch (q.action) {
    case "actions": {
      const info = assetId && browserInfo(p, assetId);
      if (!info || !assetId) throw Error("Choose a browser recording assetId.");
      if (clipId && !p.clips.some((c) => c.id === clipId && c.assetId === assetId))
        throw Error("Choose a clip from this recording.");
      return {
        ...demoActions(p, assetId, q),
        baked: info.baked,
        automated: info.automated,
        clicks: info.clicks,
        markerCount: info.markers.length,
        command: null,
      };
    }
    case "focus":
      if (!assetId || q.index === undefined) throw Error("Choose an assetId and marker index.");
      return demoFocus(p, assetId, q.index, q);
    case "pace":
      if (!clipId || !q.idle?.length) throw Error("Choose a clipId and reviewed source intervals.");
      return planDemoPace(p, clipId, q.idle, q.protect, q.margin);
    case "replace":
      if (!clipId || !assetId) throw Error("Choose a clipId and a spare assetId.");
      return planDemoStep(p, clipId, assetId, q.fit);
  }
}

export function inspectDemo(p: Project, q: Query) {
  const proposal = plan(p, q);
  return {
    ...proposal,
    projectId: p.id,
    revision: p.revision,
    command: "command" in proposal && proposal.command ? { type: "demoApply" as const, plan: q } : null,
  };
}

// Never accept caller-supplied zoom candidates or a batch hidden inside a plan.
export function applyDemo(p: Project, request: DemoApply): Command {
  const result = plan(p, request.plan);
  if (!("command" in result) || !result.command) throw Error("No applicable edit. Recheck the demo plan.");
  return result.command;
}
