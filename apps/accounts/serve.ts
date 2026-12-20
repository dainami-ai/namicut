import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { accountServer, type Provider } from "./service";

function required(key: string) {
  const value = process.env[key];
  if (!value) throw Error("Missing " + key);
  return value;
}

// Hosted login handles Google and email. Only the server sees provider credentials.
function hostedLogin(origin: string): Provider {
  const issuer = required("NAMI_AUTH_ISSUER");
  if (!/^https:\/\/[a-z0-9.-]+$/.test(issuer)) throw Error("Expected an HTTPS issuer origin");
  const client_id = required("NAMI_AUTH_CLIENT_ID");
  const client_secret = required("NAMI_AUTH_CLIENT_SECRET");
  const redirect_uri = origin + "/callback";
  return {
    authorize(state, challenge) {
      return issuer + "/authorize?" + new URLSearchParams({
        client_id, redirect_uri, response_type: "code", scope: "openid email", state,
        code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account",
      });
    },
    async exchange(code, verifier) {
      const options = {signal: AbortSignal.timeout(10000), redirect: "error" as const};
      const response = await fetch(issuer + "/oauth/token", {
        ...options, method: "POST", body: new URLSearchParams({
          client_id, client_secret, redirect_uri, code, code_verifier: verifier, grant_type: "authorization_code",
        }),
      });
      if (!response.ok) throw Error();
      const {access_token} = await response.json();
      if (typeof access_token !== "string" || !access_token) throw Error();
      const info = await fetch(issuer + "/userinfo", {...options, headers: {Authorization: "Bearer " + access_token}});
      if (!info.ok) throw Error();
      const {sub, email, email_verified} = await info.json();
      if (!sub || typeof sub !== "string" || typeof email !== "string" || !email || email_verified !== true) throw Error();
      return {id: issuer + "/" + sub, email};
    },
  };
}

const preview = process.argv.includes("--preview");
const origin = preview ? undefined : required("NAMI_ACCOUNT_ORIGIN");
const port = preview ? 48765 : Number(process.env.PORT || 48765);
process.umask(0o077);
const db = new DatabaseSync(preview ? ":memory:" : required("NAMI_ACCOUNT_DB"));
const server = accountServer(db, origin, origin ? hostedLogin(origin) : undefined);
server.listen(port, "127.0.0.1", () => {
  console.log(origin || "Local test accounts at http://127.0.0.1:" + port);
  if (!preview || !process.argv.includes("--desktop")) return;
  const root = mkdtempSync(join(tmpdir(), "namicut-account-preview-"));
  const workspace = join(root, "Workspace"), profile = join(root, "Profile");
  mkdirSync(profile);
  mkdirSync(workspace);
  console.log("Isolated preview folder", root);
  const electron = createRequire(import.meta.url)("electron");
  const child = spawn(electron, [".", "--workspace", workspace, "--user-data-dir=" + profile], {
    stdio: "inherit",
    env: {...process.env, NAMI_ACCOUNT_PREVIEW: "1", NAMI_USER_DATA: profile, NAMI_AGENT_HOME: join(root, "Agents")},
  });
  child.on("exit", code => { process.exitCode = code ?? 1; server.close(); });
});
