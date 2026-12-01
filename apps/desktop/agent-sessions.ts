/**
 * Agent sessions: which agent is connected, which project it is pinned to, and who may edit
 * each project. Pure logic so it can be tested without Electron.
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
};

export type AgentRow = Omit<AgentSession, "lastWrite">;

const STOPPED = "Stopped by the user in NamiCut. Ask the user before continuing.";

export class AgentSessions {
  private sessions = new Map<string, AgentSession>();
  /** projectId → sessionId of the one agent allowed to edit it. */
  private writers = new Map<string, string>();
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
    if (s.projectId && s.projectId !== projectId) this.releaseWrite(s);
    s.projectId = projectId;
    this.onChange();
  }

  /** One agent edits a project at a time. The user's own edits are never blocked. */
  claimWrite(s: AgentSession, projectId: string, name = projectId) {
    const holder = this.writers.get(projectId);
    const other = holder && holder !== s.id ? this.sessions.get(holder) : undefined;
    if (other && !other.stopped && !other.closed && this.now() - other.lastWrite < this.idleMs) {
      const since = new Date(other.lastWrite).toTimeString().slice(0, 5);
      throw new Error(
        `${name} is being edited by ${other.client} (last change ${since}). Wait, or ask the user to Stop it in NamiCut.`,
      );
    }
    if (other) this.finishWork(other);
    this.writers.set(projectId, s.id);
    s.lastWrite = this.now();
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
  private finishWork(s: AgentSession) {
    this.releaseWrite(s);
    if (s.state === "editing" || s.state === "checking") s.state = "idle";
  }

  /** The agent read a review packet: its notes show as Working until it answers them. */
  takeTask(s: AgentSession, projectId: string, packetId: string, noteIds: string[]) {
    if (s.stopped) return;
    s.task = { projectId, packetId, noteIds: [...new Set(noteIds)], since: this.now() };
    this.onChange();
  }

  /** Notes the agent answered leave its task; when none are left, results wait for the user. */
  answer(s: AgentSession, noteIds: string[], addressed: number) {
    if (s.task) {
      s.task.noteIds = s.task.noteIds.filter((id) => !noteIds.includes(id));
      if (!s.task.noteIds.length) s.task = undefined;
    }
    if (addressed > 0 && !s.task) {
      s.state = "ready";
      s.activity = `${addressed} result${addressed === 1 ? "" : "s"} to check`;
    }
    this.onChange();
  }

  /** The user pressed Stop: refuse further calls and free the project for others. */
  stop(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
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
      .map(({ lastWrite: _lw, ...row }) => row);
  }

  /** The connector process ended. Keep the row only if it is waiting for the user. */
  close(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    s.closed = true;
    s.task = undefined;
    this.releaseWrite(s);
    if (s.state !== "ready" && s.state !== "stopped") this.sessions.delete(id);
    this.onChange();
  }

  /** The user dismissed a row. A stopped session stays refused even when its row is gone. */
  clear(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    if (s.stopped) s.closed = true;
    else this.sessions.delete(id);
    this.onChange();
  }

  /** Rows for the Agents list: active, waiting for the user, or recently in contact. */
  rows(): AgentRow[] {
    const now = this.now();
    return [...this.sessions.values()]
      .filter((s) => !(s.stopped && s.closed))
      .filter((s) => s.state === "ready" || s.state === "stopped" || now - s.lastContact < 30 * 60_000)
      .map(({ lastWrite, ...row }) => {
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
