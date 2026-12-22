import { ToolFailure, refusal } from "./failures";
import { readFile } from "node:fs/promises";

export const NOT_RUNNING =
  "NamiCut isn't running, or agent access is off. Open NamiCut and turn on agent access in Agents. Once it is on, it stays on after NamiCut restarts.";

/**
 * One short request to the local editor. The connection file is re-read on every
 * call, so a NamiCut restart (new port and key) is picked up without new setup.
 */
export async function callEditor(
  connectionFile: string,
  name: string,
  args: unknown,
  headers: Record<string, string> = {},
  request: typeof fetch = fetch,
): Promise<any> {
  // A broken response does not mean the server did nothing. Only repeat
  // explicitly safe reads. A 401 is different: the call never reached dispatch.
  const readOnly = ["editor_discover", "editor_guide", "editor_state", "editor_projects", "editor_transcript_range",
    "editor_export_list", "editor_export_status", "agent_loaded", "agent_release"].includes(name);
  const unknown = () => new ToolFailure("unknown_result", "Connection interrupted. Check the result before trying again.");
  for (let attempt = 0; ; attempt++) {
    let c: { url: string; token: string };
    try {
      c = JSON.parse(await readFile(connectionFile, "utf8"));
    } catch (e: any) {
      if (e?.code === "ENOENT") throw new ToolFailure("offline", NOT_RUNNING);
      throw new ToolFailure("offline", "NamiCut's connection file is unreadable. Turn agent access off and on again in NamiCut.");
    }
    let u: URL;
    try { u = new URL(c.url); } catch { throw new ToolFailure("offline", NOT_RUNNING); }
    if (u.protocol !== "http:" || u.hostname !== "127.0.0.1" || u.username || u.password)
      throw new ToolFailure("denied", "Connection must be local");
    let response: Response;
    try {
      response = await request(c.url, {
        method: "POST", redirect: "error",
        headers: {
          ...headers,
          authorization: `Bearer ${c.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ name, args }),
      });
    } catch {
      // NamiCut may be restarting and about to write a new connection file.
      if (!readOnly) throw unknown();
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        continue;
      }
      throw new ToolFailure("offline", NOT_RUNNING);
    }
    // Only refresh a safe read against a new bridge. A write needs a fresh target check.
    if (readOnly && response.status === 401 && attempt === 0) continue;
    if (response.status === 401 || response.status === 403)
      throw new ToolFailure("denied", "NamiCut rejected this connection. Turn agent access off and on again in NamiCut.");
    let value;
    try { value = await response.json(); }
    catch { throw readOnly ? new ToolFailure("offline", NOT_RUNNING) : unknown(); }
    if (!response.ok) throw refusal(value);
    return value;
  }
}
