/**
 * Settings → Integrations that aren't a sender: "Ask before posting" and the channel switches.
 * Kept in posting.json next to publishing.json, so saved senders and their keys stay exactly as they were.
 */
import { moveFile } from "../../packages/project-core/files";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ChannelSwitches } from "../../packages/project-core/posting";

export type PostingSettings = { askBeforePosting: boolean; channels: ChannelSwitches };

const clean = (v: any): PostingSettings => ({
  askBeforePosting: typeof v?.askBeforePosting === "boolean" ? v.askBeforePosting : true,
  channels: Object.fromEntries(Object.entries(v?.channels ?? {}).filter(([k, on]) => /^[\w-]{1,64}:[a-z]{1,16}(:\S{1,300})?$/.test(k) && typeof on === "boolean")) as ChannelSwitches,
});

export class PostingStore {
  constructor(private dir: string) {}
  private file = () => path.join(this.dir, "posting.json");
  async read(): Promise<PostingSettings> {
    try { return clean(JSON.parse(await fs.readFile(this.file(), "utf8"))); }
    catch (e: any) { if (e.code === "ENOENT") return clean({}); throw e; }
  }
  async write(patch: Partial<PostingSettings>): Promise<PostingSettings> {
    const next = clean({ ...(await this.read()), ...patch });
    await fs.mkdir(this.dir, { recursive: true });
    const tmp = this.file() + "." + randomUUID() + ".tmp";
    await fs.writeFile(tmp, JSON.stringify({ schemaVersion: 1, ...next }, null, 2), { mode: 0o600 });
    await moveFile(tmp, this.file());
    return next;
  }
}
