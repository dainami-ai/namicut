import { randomUUID } from "node:crypto";
import { ToolFailure } from "../../packages/mcp/failures";
/**
 * Agent sessions: which agent is connected, which project it is pinned to, and who is editing
 * each project. Many agents may edit one project at once; stale writes are checked per change by
 * the store. Pure logic so it can be tested without Electron.
 */
export type AgentState = "idle" | "editing" | "checking" | "ready" | "stopped";

export type AgentSession = {
  id: string;
  client: string;
  projectId: string;
  state: AgentState;
  activity: string;
  lastContact: number;
  lastWrite: number;
  /** Set when the user presses Stop; every later call is refused. */
  stopped: boolean;
  /** The connector process ended; the row stays only while it has something to show. */
  closed: boolean;
  /** Review notes this agent picked up from a packet and has not answered yet ("Working"). */
  task?: { projectId: string; packetId: string; noteIds: string[]; since: number };
  /** The agent's connector process; walking up from it finds the app the chat is in. */
  pid?: number;
  /** That app's name, e.g. "Terminal", "Codex", "Cloudroom" ("Claude Code in Terminal"). */
  host?: string;
  /** Team code this session made or joined (editor_team / editor_focus {team}). */
  teamCode?: string;
  /** Sub-agent name inside one chat ("Hook"), from editor_focus {name}. */
  helperName?: string;
  /** Where it said it works (editor_focus); `at` = when it said so. Timeline microseconds. */
  focus?: AgentArea & { at: number };
};

/** Where an agent works: timeline microseconds, with the section's name or Part. */
export type AgentArea = { start: number; end: number; name?: string; partId?: string };
export type AgentTeam = { code: string; name: string; lead: string; projectId: string; grantId?: string; ownerId?: string };

export type AgentRow = Omit<AgentSession, "lastWrite" | "focus"> & {
  area?: AgentArea;
  team?: { code: string; name: string; lead: boolean };
};

/** Agent colours repeat after this many sessions on one video; the numbered name still tells them apart. */
export const AGENT_COLORS = 8;

const STOPPED = "Stopped by the user in NamiCut. Ask the user before continuing.";
const clock = (us: number) => {
  const s = Math.max(0, Math.round(us / 1e6)), m = Math.floor(s / 60);
  return `${m}:${String(s - m * 60).padStart(2, "0")}`;
};

export class AgentSessions {
  private sessions = new Map<string, AgentSession>();
  /** projectId → sessionId of the agent that wrote last (shown as "editing" in lists). */
  private writers = new Map<string, string>();
  /** projectId → sessions in the order they joined that video; gives "Codex 2" and the colour index. */
  private joined = new Map<string, { id: string; client: string }[]>();
  /** Team code → team (made by a lead with editor_team; helpers join with the code). */
  private teams = new Map<string, AgentTeam>();
  onChange = () => {};
  constructor(
    private readonly now = () => Date.now(),
    readonly idleMs = 10 * 60_000,
  ) {}

  /** Remembers where a session's chat lives; shown on its row and used by Pull beside. */
  setHost(s: AgentSession, host: string) {
    if (s.host === host) return;
    s.host = host;
    this.onChange();
  }

  /** Registers or refreshes a session for a call. Refuses stopped sessions. */
  touch(id: string, client: string) {
    let s = this.sessions.get(id);
    if (!s) {
      s = { id, client: client || "Agent", projectId: "", state: "idle", activity: "", lastContact: 0, lastWrite: 0, stopped: false, closed: false };
      this.sessions.set(id, s);
    }
    if (s.stopped) throw new Error(STOPPED);
    if (client) s.client = client;
    s.closed = false;
    s.lastContact = this.now();
    return s;
  }

  // Cleanup must include idle sessions that have disappeared from the panel.
  ids() {
    return [...this.sessions.keys()];
  }

  get(id: string) {
    return this.sessions.get(id);
  }

  /**
   * The project a call targets: an explicit projectId, else the pinned project, else (for older
   * agents that never name one) the project on screen, pinned once and kept from then on.
   */
  resolve(s: AgentSession, explicit: string | undefined, displayed: string, names: (id: string) => string = (id) => id) {
    if (explicit) {
      if (s.projectId && s.projectId !== explicit)
        throw new Error(
          `This session is pinned to ${names(s.projectId)}. Call editor_open with projectId "${explicit}" first to switch.`,
        );
      this.pin(s, explicit);
      return { projectId: explicit, pinnedNow: false };
    }
    if (s.projectId) return { projectId: s.projectId, pinnedNow: false };
    if (!displayed)
      throw new Error("Choose a project first: call editor_projects, then editor_open with its id.");
    this.pin(s, displayed);
    return { projectId: displayed, pinnedNow: true };
  }

  /** Pin (or move) a session to a project; leaving a project gives up editing it. */
  pin(s: AgentSession, projectId: string) {
    if (s.projectId && s.projectId !== projectId) {
      this.releaseWrite(s);
      this.leaveTeam(s);
    }
    s.projectId = projectId;
    this.join(s, projectId);
    this.onChange();
  }

  private join(s: AgentSession, projectId: string) {
    const list = this.joined.get(projectId) ?? [];
    const mine = list.find((j) => j.id === s.id);
    if (mine) mine.client = s.client;
    else list.push({ id: s.id, client: s.client });
    this.joined.set(projectId, list);
  }

  /**
   * How a session is named on one video: the app name, numbered when the same app joined earlier
   * ("Codex", "Codex 2"), and a colour index (0–7) by join order. Stays the same after the session ends.
   */
  identity(s: AgentSession, projectId = s.projectId) {
    if (!projectId) return { label: s.client, color: 0 };
    this.join(s, projectId);
    const list = this.joined.get(projectId)!;
    const index = list.findIndex((j) => j.id === s.id);
    const same = list.slice(0, index + 1).filter((j) => j.client === s.client).length;
    return { label: same > 1 ? `${s.client} ${same}` : s.client, color: index % AGENT_COLORS };
  }

  /**
   * Records that a session is writing to a project. Never refuses: many agents (and the user) edit at
   * once, and the store refuses only writes that clash with changes made since the writer last read.
   */
  noteWrite(s: AgentSession, projectId: string) {
    this.join(s, projectId);
    this.writers.set(projectId, s.id);
    s.lastWrite = this.now();
  }

  /** Sessions that wrote to a project recently and are still connected, newest first. */
  editors(projectId: string) {
    const now = this.now();
    return [...this.sessions.values()]
      .filter((s) => s.projectId === projectId && !s.stopped && !s.closed && s.lastWrite && now - s.lastWrite < this.idleMs)
      .sort((a, b) => b.lastWrite - a.lastWrite);
  }

  writer(projectId: string) {
    const id = this.writers.get(projectId);
    const s = id ? this.sessions.get(id) : undefined;
    return s && !s.stopped && !s.closed && this.now() - s.lastWrite < this.idleMs ? s : undefined;
  }

  /** Marks what a session is doing right now, for the Agents list. */
  activity(s: AgentSession, state: AgentState, activity: string) {
    if (s.stopped) return;
    s.state = state;
    s.activity = activity;
    this.onChange();
  }

  private releaseWrite(s: AgentSession) {
    for (const [project, holder] of this.writers) if (holder === s.id) this.writers.delete(project);
  }

  /** The agent read a review packet: its notes show as Working until it answers them. */
  takeTask(s: AgentSession, projectId: string, packetId: string, noteIds: string[]) {
    if (s.stopped) return;
    s.task = { projectId, packetId, noteIds: [...new Set(noteIds)], since: this.now() };
    this.onChange();
  }

  /** Completing a note ends every reader's assignment on that project.
   * Only the agent providing the result is marked ready. */
  answer(projectId: string, noteIds: string[], author?: AgentSession, addressed = 0) {
    const completed = new Set(noteIds);
    let changed = false;
    for (const session of this.sessions.values()) {
      const task = session.task;
      if (task?.projectId !== projectId || !task.noteIds.some(id => completed.has(id))) continue;
      task.noteIds = task.noteIds.filter(id => !completed.has(id));
      if (!task.noteIds.length) session.task = undefined;
      changed = true;
    }
    if (author && addressed > 0 && !author.task && !author.stopped && !author.closed) {
      author.state = "ready";
      author.activity = `${addressed} result${addressed === 1 ? "" : "s"} to check`;
      changed = true;
    }
    if (changed) this.onChange();
  }

  /** editor_team: the lead makes a team on its video and gets a short code to put in each helper's brief. */
  makeTeam(s: AgentSession, name: string, grantId?: string) {
    const current = this.team(s.teamCode);
    if (grantId && current) {
      if (current.grantId !== grantId || current.lead !== s.id) throw new Error("Already on a team");
      return current;
    }
    if (!s.projectId) throw new Error("Open a video first (editor_open), then make the team.");
    const clean = String(name || "").replace(/\s+/g, " ").trim().slice(0, 40) || "Team";
    let code = "";
    do code = grantId ? randomUUID().toUpperCase()
      : "T-" + Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)]).join("");
    while (this.teams.has(code));
    const team: AgentTeam = { code, name: clean, lead: s.id, projectId: s.projectId,
      ...(grantId ? { grantId, ownerId: randomUUID() } : {}) };
    this.teams.set(code, team);
    s.teamCode = code;
    this.onChange();
    return team;
  }

  team(code: string | undefined) {
    return code ? this.teams.get(code) : undefined;
  }

  // The public join reference is never an undo credential for a paired team.
  ownerTeam(s: AgentSession) {
    const team = this.team(s.teamCode);
    return team?.ownerId ?? team?.code;
  }

  private leaveTeam(s: AgentSession) {
    const team = this.team(s.teamCode);
    const clear = (member: AgentSession) => {
      delete member.teamCode;
      delete member.focus;
      delete member.helperName;
    };
    if (team?.grantId && team.lead === s.id) {
      this.teams.delete(team.code);
      for (const member of this.sessions.values()) if (member.teamCode === team.code) clear(member);
    }
    clear(s);
  }

  stopTeam(leadId: string) {
    const lead = this.get(leadId);
    const team = this.team(lead?.teamCode);
    if (!team?.grantId || team.lead !== leadId) return [];
    const ids = [...this.sessions.values()].filter(s => s.teamCode === team.code).map(s => s.id);
    for (const id of ids) this.stop(id);
    return ids;
  }

  /** The team a session is in, as rows show it. */
  teamOf(s: AgentSession) {
    const t = this.team(s.teamCode);
    return t ? { code: t.code, name: t.name, lead: t.lead === s.id, ...(t.grantId ? { paired: true } : {}) } : undefined;
  }

  /**
   * editor_focus: join a team (optional) and say where you work. No start/end clears the area.
   * Areas are hints for everyone (warnings, the agent light), never locks.
   */
  focus(s: AgentSession, a: { team?: unknown; start?: unknown; end?: unknown; name?: unknown; partId?: unknown }, grantId?: string) {
    if ((a.start !== undefined || a.end !== undefined) &&
        (!Number.isSafeInteger(a.start) || !Number.isSafeInteger(a.end) ||
         Number(a.start) < 0 || Number(a.end) <= Number(a.start))) throw new Error("Invalid area");
    if (a.team !== undefined && a.team !== null && a.team !== "") {
      const code = String(a.team).trim().toUpperCase();
      const t = this.teams.get(code);
      if (!t || t.grantId !== grantId || (grantId && (t.projectId !== s.projectId || (s.teamCode && s.teamCode !== code))))
        throw new Error(`Unknown team code "${code}". Ask your lead for the code from editor_team.`);
      if (s.projectId && t.projectId !== s.projectId) throw new Error(`Team ${code} works on another video. Open that video first (editor_open).`);
      // Some hosts route helper calls through the lead's only connector.
      // A task label cannot create a second identity or replace the lead's area.
      if (grantId && t.lead === s.id)
        return { area: this.area(s) ?? null, team: this.teamOf(s), sharedSession: true,
          next: "Use distinct part IDs for proposals. The lead coordinates placement on this connection." };
      s.teamCode = code;
    }
    if (typeof a.name === "string" && a.name.trim()) s.helperName = a.name.replace(/\s+/g, " ").trim().slice(0, 40);
    if (a.start === undefined && a.end === undefined) s.focus = undefined;
    else {
      const start = Number(a.start), end = Number(a.end);
      s.focus = {
        start, end, at: this.now(),
        ...(s.helperName ? { name: s.helperName } : {}),
        ...(typeof a.partId === "string" && a.partId ? { partId: a.partId.slice(0, 80) } : {}),
      };
    }
    this.onChange();
    return { area: this.area(s) ?? null, team: this.teamOf(s) ?? null };
  }

  /** A session's area while it is live: cleared by Stop, the chat ending, or 10 minutes without writes. */
  area(s: AgentSession): AgentArea | undefined {
    const f = s.focus;
    if (!f || s.stopped || s.closed || this.now() - Math.max(f.at, s.lastWrite) >= this.idleMs) return undefined;
    const { at: _at, ...area } = f;
    return area;
  }

  /** Other live sessions on a project that have an area, with their names. */
  areas(projectId: string) {
    return [...this.sessions.values()]
      .filter((s) => s.projectId === projectId && this.area(s))
      .map((s) => ({ session: s, area: this.area(s)!, label: this.identity(s, projectId).label }));
  }

  /**
   * Soft warnings for a write that landed: outside your own area, inside another agent's area, or a whole-video
   * setting changed by a helper. Never blocks. `range` = the seconds the write touched.
   */
  warnings(s: AgentSession, projectId: string, range: { start: number; end: number } | undefined, wholeVideo: boolean, ownTeamOnly = false) {
    const out: string[] = [];
    const mine = this.area(s);
    const span = (a: AgentArea) => `${clock(a.start)}–${clock(a.end)}`;
    const overlaps = (a: AgentArea) => !!range && range.start < a.end && range.end > a.start;
    const lead = this.team(s.teamCode)?.lead === s.id;
    // A whole-video setting covers every area; only the helper note below applies to it.
    if (range && !wholeVideo) {
      const others = this.areas(projectId).filter((x) => x.session.id !== s.id && (!ownTeamOnly || (s.teamCode && s.teamCode === x.session.teamCode)) && overlaps(x.area));
      for (const o of others) {
        const named = o.area.name ? `${o.area.name} (${o.label})` : `${o.label}'s area ${span(o.area)}`;
        out.push(s.teamCode && o.session.teamCode === s.teamCode
          ? `This is in ${named}.${lead ? ` Tell ${o.label}.` : " Tell your lead."}`
          : `${o.label} is working on ${span(o.area)}${o.area.name ? ` (${o.area.name})` : ""}.`);
      }
      if (mine && !overlaps(mine) && !others.length) out.push(`This is outside your area (${span(mine)}${mine.name ? `, ${mine.name}` : ""}).`);
    }
    if (wholeVideo && mine && !lead) out.push("Changes the whole video. Usually the lead's job.");
    return out;
  }

  /** The user pressed Stop: refuse further calls and free the project for others. */
  stop(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    if (this.team(s.teamCode)?.grantId) this.leaveTeam(s);
    s.stopped = true;
    s.state = "stopped";
    s.activity = "Stopped by you. Its edits stay; Undo works.";
    s.task = undefined;
    this.releaseWrite(s);
    this.onChange();
  }

  /** Stop every session pinned to one project (Page Stop button). Returns stopped session IDs. */
  stopProject(projectId: string): string[] {
    const ids: string[] = [];
    for (const s of this.sessions.values()) {
      if (s.projectId !== projectId || s.stopped) continue;
      if (this.team(s.teamCode)?.grantId) this.leaveTeam(s);
      s.stopped = true;
      s.state = "stopped";
      s.activity = "Stopped by you. Its edits stay; Undo works.";
      s.task = undefined;
      this.releaseWrite(s);
      ids.push(s.id);
    }
    if (ids.length) this.onChange();
    return ids;
  }

  /** Active non-stopped sessions pinned to one project (for progress display). */
  projectSessions(projectId: string): AgentRow[] {
    const now = this.now();
    return [...this.sessions.values()]
      .filter((s) => s.projectId === projectId && !s.stopped && !s.closed && now - s.lastContact < 30 * 60_000)
      .map(({ lastWrite: _lw, focus: _f, ...row }) => row);
  }

  /** The connector process ended. Keep the row only if it is waiting for the user. */
  close(id: string, keepPin = false) {
    const s = this.sessions.get(id);
    if (!s) return;
    if (this.team(s.teamCode)?.grantId) this.leaveTeam(s);
    s.closed = true;
    s.task = undefined;
    this.releaseWrite(s);
    if (keepPin && !s.stopped) {
      // A role change ends pending work and team membership. Only keep the
      // approved target so a fresh call can use the new role immediately.
      this.sessions.set(id, { id, client:s.client, projectId:s.projectId, state:"idle",
        activity:"", lastContact:0, lastWrite:0, stopped:false, closed:true });
    } else if (s.state !== "ready" && s.state !== "stopped") this.sessions.delete(id);
    this.onChange();
  }

  /** The user dismissed a row. A stopped session stays refused even when its row is gone. */
  clear(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    if (this.team(s.teamCode)?.grantId) this.leaveTeam(s);
    if (s.stopped) s.closed = true;
    else this.sessions.delete(id);
    this.onChange();
  }

  /** Rows for the Agents list: active, waiting for the user, or recently in contact. */
  rows(): AgentRow[] {
    const now = this.now();
    return [...this.sessions.values()]
      .filter((s) => !(s.stopped && s.closed))
      .filter((s) => s.state === "ready" || s.state === "stopped" ||
        this.team(s.teamCode)?.grantId || now - s.lastContact < 30 * 60_000)
      .map((session) => {
        const { lastWrite, focus: _f, ...rest } = session;
        const area = this.area(session), team = this.teamOf(session);
        const row: AgentRow = { ...rest, ...(area ? { area } : {}), ...(team ? { team } : {}) };
        if ((row.state === "editing" || row.state === "checking") && now - lastWrite > this.idleMs && now - row.lastContact > 60_000)
          return { ...row, state: "idle" as AgentState };
        return row;
      })
      .sort((a, b) => b.lastContact - a.lastContact);
  }

  /** Projects that agents are pinned to; their sessions stay loaded in memory. */
  pinnedProjects() {
    return new Set([...this.sessions.values()].filter((s) => !s.closed && s.projectId).map((s) => s.projectId));
  }
}

/**
 * Write results kept by requestId for a while (10 minutes): an agent that retries a write after a timeout
 * gets the first result back instead of a second edit. A failed write is forgotten, so a retry tries again.
 */
export class RequestResults {
  private results = new Map<string, { at: number; result: Promise<any>; signature: string }>();
  clear() { this.results.clear(); }
  constructor(
    private readonly now = () => Date.now(),
    readonly ttlMs = 10 * 60_000,
  ) {}

  /** The first result for this key, marked `repeatedRequest`, while it is still kept. */
  repeat(key: string, signature = ""): Promise<any> | undefined {
    const now = this.now();
    for (const [k, v] of this.results) if (now - v.at > this.ttlMs) this.results.delete(k);
    const first = this.results.get(key);
    if (first && first.signature !== signature)
      throw new ToolFailure("request_conflict", "This requestId was already used for a different operation or input.");
    return first?.result.then((r) => (r && typeof r === "object" && !Array.isArray(r) ? { ...r, repeatedRequest: true } : r));
  }

  remember<T>(key: string, result: Promise<T>, signature = ""): Promise<T> {
    // A slow operation must not expire while its first call is still in flight.
    const row = { at: Infinity, result, signature };
    this.results.set(key, row);
    result.then(() => { row.at = this.now(); }, () => {
      if (this.results.get(key) === row) this.results.delete(key);
    });
    return result;
  }
}
