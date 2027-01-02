// Per-connection policy. Every new catalogue method needs a deliberate entry.
// Visibility never replaces validation of the requested action and its target.
export const roles = ["viewer", "editor", "full"] as const;
export type AgentRole = typeof roles[number];
export const isRole = (role: unknown): role is AgentRole => roles.some(r => r === role);
export type ProjectRule = { id: string; role: AgentRole | "none"; created?: boolean };
export type AccessOptions = {
  createProjects?: boolean;
  rules?: readonly ProjectRule[];
  policyVersion?: number;
  folder?: string; library?: boolean; posting?: boolean;
};

export const methodRoles = {
  requestAccess: "viewer", handoffUpdate: "full",
  discover: "viewer", guide: "viewer", projects: "viewer", folders: "viewer", organizeHome: "full", open: "viewer", state: "viewer",
  transcriptRange: "viewer", inspectFrame: "viewer", agentPreview: "viewer", history: "viewer",
  edit: "editor", team: "editor", focus: "editor", pageRead: "editor", partsRead: "editor",
  partsWrite: "editor", partPlace: "editor",
  agentTranscription: "full", processAudio: "full", reference: "full", quality: "full", visualCheck: "full",
  create: "workspace", import: "full", materialsImport: "full", transcriptImport: "full", replaceMedia: "full",
  showStyles: "library", privatePack: "library", libraryGraphicAdd: "library", graphicMatches: "full",
  libraryList: "library", libraryItem: "library", libraryEdit: "library", libraryManage: "library", libraryAddMedia: "library", projectContext: "full", selectGuidance: "library", stylePrefs: "library",
  reviewPacket: "full", reviewImage: "full", reviewResult: "full", reviewReport: "full",
  sourceFrames: "full", sourceSearch: "full", firstCut: "full", pageWrite: "full",
  motion: "full", motionProject: "full", motionSource: "full", motionRefresh: "full", cutout: "full",
  export: "full", exportSubmit: "full", exportJobStatus: "full", exportList: "full", exportCancel: "full", exportRetry: "full",
  pointer: "full", show: "full", takeover: "full",
  publishRead: "full", publishWrite: "full", publishSend: "posting", publishReviewStatus: "posting",
  postRecord: "posting", posts: "posting", postManage: "posting",
} as const;

export type ToolAccess = { role: AgentRole; projects: readonly string[] | "workspace" } & AccessOptions;
export function permitsMethod(access: ToolAccess, method: string) {
  if (!isRole(access.role) || !Object.hasOwn(methodRoles, method)) return false;
  switch (methodRoles[method as keyof typeof methodRoles]) {
    case "viewer": return true;
    case "editor": return access.role !== "viewer";
    case "workspace": return canCreate(access);
    case "library": return access.role === "full" && access.library === true;
    case "posting": return access.role === "full" && access.posting === true;
    case "full": return access.role === "full";
  }
}

// Per-project exceptions override both the default role and workspace-wide access.
export function projectRole(access: ToolAccess, id: string): AgentRole | undefined {
  if (!id) return;
  const rule = access.rules?.find(r => r.id === id);
  if (rule) return rule.role === "none" ? undefined : rule.role;
  if (access.projects === "workspace" || access.projects.includes(id)) return access.role;
}

export function canCreate(access: ToolAccess) {
  return access.role === "full" && (access.createProjects ?? access.projects === "workspace");
}

export function resolvedAccess<T extends ToolAccess>(access: T, id?: string): T {
  let role = id ? projectRole(access, id) ?? "viewer" : access.role;
  if (!id && access.rules) {
    for (const rule of access.rules) {
      if (rule.role === "full" || (role === "viewer" && rule.role === "editor")) role = rule.role;
    }
  }
  return { ...access, role, createProjects: canCreate(access) };
}
