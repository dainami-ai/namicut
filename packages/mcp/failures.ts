/** Shared wire error. Keep a text message for older hosts and a stable code for callers. */
const recovery = {
  offline: "Open NamiCut and check Agent access.",
  denied: "Stop and ask the user to check access in NamiCut.",
  unsupported: "Check editor_discover or list tools. Update the connector if versions differ.",
  invalid_input: "Check the tool schema and supply the missing or corrected fields.",
  changed: "Read the latest state and review the conflicting changes before editing again.",
  blocked: "Check editor_history with action status. Resolve the blocking edits before undoing.",
  notYours: "Only undo changes you own or are authorized to manage.",
  request_conflict: "Use the original operation and arguments, or choose a new requestId for a new write.",
  unknown_result: "Check the project or job status before trying again. The operation may have completed.",
  failed: "Check the target and current state before trying again.",
};
export type FailureCode = keyof typeof recovery;

export class ToolFailure extends Error {
  constructor(readonly code: FailureCode, message: string, readonly details: { changes?: unknown[]; blockers?: unknown[]; guided?: true } = {}) {
    super(message);
  }
}

export function failure(error: unknown) {
  const message = error instanceof Error ? error.message : "NamiCut could not complete the request.";
  const code: FailureCode = error instanceof ToolFailure ? error.code
    : /^(Stopped by the user|Agent access changed|Not available to agents|Folder access required)/i.test(message) ? "denied"
    : /^(Unknown tool|Unsupported )/i.test(message) ? "unsupported"
    : /^(Project changed|Parts changed|Page changed|Pack changed)/i.test(message) ? "changed"
    : /^(Choose a project|Open a project|An explicit projectId|Transcribe |Add and transcribe )/i.test(message) ? "invalid_input"
    : "failed";
  return { code, error: message, recovery: error instanceof ToolFailure && error.details.guided ? message : recovery[code], ...(error instanceof ToolFailure ? error.details : {}) };
}

export function refusal(value: any) {
  const code = typeof value?.code === "string" && Object.hasOwn(recovery, value.code)
    ? value.code : failure(new Error(value?.error)).code;
  return new ToolFailure(code, value?.error || "NamiCut rejected the request", {
    ...(value?.guided === true ? { guided: true } : {}),
    ...(code === "changed" && Array.isArray(value?.changes) ? { changes: value.changes } : {}),
    ...(code === "blocked" && Array.isArray(value?.blockers) ? { blockers: value.blockers } : {}),
  });
}
