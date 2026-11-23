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
  for (let attempt = 0; ; attempt++) {
    let c: { url: string; token: string };
    try {
      c = JSON.parse(await readFile(connectionFile, "utf8"));
    } catch (e: any) {
      if (e?.code === "ENOENT") throw new Error(NOT_RUNNING);
      throw new Error("NamiCut's connection file is unreadable. Turn agent access off and on again in NamiCut.");
    }
    const u = new URL(c.url);
    if (u.hostname !== "127.0.0.1") throw new Error("Connection must be local");
    let response: Response;
    try {
      response = await request(c.url, {
        method: "POST",
        headers: {
          ...headers,
          authorization: `Bearer ${c.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ name, args }),
      });
    } catch {
      // NamiCut may be restarting and about to write a new connection file.
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        continue;
      }
      throw new Error(NOT_RUNNING);
    }
    // A restarted NamiCut issues a new key; re-read the file once before giving up.
    if (response.status === 401 && attempt === 0) continue;
    const value = await response.json().catch(() => ({}));
    if (response.status === 401)
      throw new Error("NamiCut rejected this connection. Turn agent access off and on again in NamiCut.");
    if (!response.ok) throw new Error(value.error || "NamiCut rejected the request");
    return value;
  }
}
