import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { readFile } from "node:fs/promises";
const index = process.argv.indexOf("--connection");
if (index < 0 || !process.argv[index + 1])
  throw new Error(
    "Pass --connection with the path shown in Nami Editor > Agents.",
  );
const connectionFile = process.argv[index + 1];
const server = new Server(
  { name: "nami-editor", version: "0.1.5" },
  { capabilities: { tools: {} } },
);
const schema = (
  properties: Record<string, unknown>,
  required: string[] = [],
) => ({
  type: "object" as const,
  properties,
  required,
  additionalProperties: false,
});
const string = { type: "string" },
  number = { type: "integer" };
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "editor_state",
      description:
        "Read the selected workspace, current project, revision and capabilities before editing.",
      inputSchema: schema({}),
    },
    {
      name: "editor_projects",
      description: "List projects in the user-selected workspace.",
      inputSchema: schema({}),
    },
    {
      name: "editor_create",
      description:
        "Create and select a new video project in the selected workspace.",
      inputSchema: schema({ name: string }, ["name"]),
    },
    {
      name: "editor_open",
      description: "Open a project from editor_projects.",
      inputSchema: schema({ id: string }, ["id"]),
    },
    {
      name: "editor_import",
      description:
        "Copy media from inside the selected workspace into the current project. Requires current revision.",
      inputSchema: schema(
        { files: { type: "array", items: string }, revision: number },
        ["files", "revision"],
      ),
    },
    {
      name: "editor_edit",
      description:
        "Apply one atomic revision-checked command. Commands: layoutAdd/layoutUpdate/layoutSplit/layoutDuplicate/layoutRemove/layoutBackgroundReset (timed non-overlapping layout sections; layoutSplit accepts {id?,at}, omitting id splits the default gap atomically; read editor_state capabilities for schema), canvas, layout (screen/camera normalized rectangles, optional background hex), rename, insert, split, duplicate, speed (id,speed 0.25–4, optional wholeTake to retime all take tracks together; preserves source range), patch (start/in/duration in microseconds; rect destination and crop source normalized), remove, cutRange, cutWords, restoreMedia (id from state.removedMedia; restores removed fragments, outer cuts before nested cuts), transcriptSpacing (key,whitespace; display-only whitespace), motionUpdate, comment, resolve, scene (name,id? to rename), useTake (takeId,start?; appends independently, never replaces), moveTake (takeId,direction:earlier|later), link (ids,linked; grouping/unlinking), track (id,value:{name?,muted?,hidden?},index?), removeTrack (id; overlay only), wordText (id,text; preserves timing), overlayTrack (name?), captions (assetId? or assetIds?,wordsPerCaption?,preserveManual?; omitted sources combine all audible timeline audio and replace captions from the edited transcript), caption (id,value:{text?,start?,duration?}), removeCaption (id), captionsEnabled (enabled). patch also accepts trackId, appearance {shape:rectangle|circle|rounded,frame:none|window|browser|macbook|iphone|ipad|android,padding:0..0.2,shadow:0..1,cornerRadius:0..0.5}, transition {kind:fade|slide-left|slide-right|slide-up|slide-down|wipe-left|wipe-right,duration} for entrances. Linked sources move/split/trim/delete together; property edits target the exact clip. Read state first. Motion source follows window.__timelines with paused seek(seconds); no network access or native APIs.",
      inputSchema: schema({ revision: number, command: { type: "object" } }, [
        "revision",
        "command",
      ]),
    },
    {
      name: "editor_add_motion",
      description:
        "Add an editable built-in or custom HyperFrames-compatible HTML composition. duration and start are microseconds. Custom source must have window.__timelines with seek(seconds).",
      inputSchema: schema(
        {
          revision: number,
          start: number,
          templateId: string,
          trackId: string,
          name: string,
          source: string,
          duration: number,
          parameters: { type: "object" },
        },
        ["revision", "start"],
      ),
    },
    {
      name: "editor_history",
      description: "Undo or redo using the same history as the human editor.",
      inputSchema: schema(
        { revision: number, direction: { enum: ["undo", "redo"] } },
        ["revision", "direction"],
      ),
    },
    {
      name: "editor_export",
      description:
        "Export the edited project to a new version inside its exports folder. Default is native-size MP4. Optional video quality/size/FPS, WAV/M4A edited audio, SRT captions or TXT transcript. Requires current revision; returns only after completion. Never writes an external delivery copy.",
      inputSchema: schema(
        {
          revision: number,
          options: schema(
            {
              kind: { enum: ["video", "audio", "subtitles", "text"] },
              preset: { enum: ["fast", "balanced", "best", "custom"] },
              size: { enum: ["original", "720", "1080", "2160", "custom"] },
              width: { type: "integer", minimum: 16, maximum: 7680 },
              fps: { type: "integer", minimum: 1, maximum: 60 },
              quality: { enum: ["standard", "high", "maximum"] },
              format: { enum: ["wav", "m4a"] },
              channels: { enum: [1, 2] },
              captions: { type: "boolean" },
            },
            ["kind"],
          ),
        },
        ["revision"],
      ),
    },
  ],
}));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    const c = JSON.parse(await readFile(connectionFile, "utf8"));
    const u = new URL(c.url);
    if (u.hostname !== "127.0.0.1") throw new Error("Connection must be local");
    const response = await fetch(c.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${c.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        name: request.params.name,
        args: request.params.arguments || {},
      }),
    });
    const value = await response.json();
    if (!response.ok)
      throw new Error(value.error || "Editor rejected the request");
    return { content: [{ type: "text", text: JSON.stringify(value) }] };
  } catch (e) {
    return {
      isError: true,
      content: [
        { type: "text", text: e instanceof Error ? e.message : String(e) },
      ],
    };
  }
});
void server.connect(new StdioServerTransport());
