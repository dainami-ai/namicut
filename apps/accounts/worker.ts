import { routes } from "./routes";
import { hostedLogin, mailSender } from "./provider";
import { css } from "./dashboard";

declare const NAMI_ACCOUNT_TOKENS: string;
declare const NAMI_ACCOUNT_MARK: string;
declare const NAMI_GOOGLE_MARK: string;
const origin = "https://app.namicut.tech";
type Environment = {
  ACCOUNTS: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(request: Request): Promise<Response> };
  };
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  RESEND_API_KEY?: string;
  TRIAL_EMAIL_HASH?: string;
};
type State = {
  storage: { sql: { exec(query: string, ...params: (string | number)[]): Iterable<Record<string, unknown>> } };
};

// One serialized SQLite store for the initial account service. Only this Worker can call it.
export class AccountSessions {
  private readonly handle: ReturnType<typeof routes>;
  constructor(state: State, env: Environment) {
    const provider = env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? hostedLogin({
      origin, issuer: "https://accounts.google.com",
      client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
    }) : undefined;
    const sendCode = env.RESEND_API_KEY ? mailSender(env.RESEND_API_KEY) : undefined;
    this.handle = routes((sql, ...args) => Array.from(state.storage.sql.exec(sql, ...args)), {
      origin, provider, sendCode, trialEmailHash: env.TRIAL_EMAIL_HASH || "",
      styles: NAMI_ACCOUNT_TOKENS + css, mark: NAMI_ACCOUNT_MARK,
    });
  }
  fetch(request: Request) {
    return this.handle(request, request.headers.get("CF-Connecting-IP") || "unknown");
  }
}

export default {
  async fetch(request: Request, env: Environment) {
    const url = new URL(request.url);
    if (url.origin !== origin) return new Response(null, {status: 404});
    if (!env.TRIAL_EMAIL_HASH || (!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) && !env.RESEND_API_KEY))
      return new Response("Account service is not configured.", {status: 503, headers: {"Cache-Control": "no-store"}});
    if (url.pathname === "/google.png") {
      return new Response(Uint8Array.from(atob(NAMI_GOOGLE_MARK), c => c.charCodeAt(0)), {
        headers: {"Content-Type": "image/png", "Cache-Control": "no-store"},
      });
    }
    const id = env.ACCOUNTS.idFromName("namicut-accounts-v1");
    return env.ACCOUNTS.get(id).fetch(request);
  },
};
