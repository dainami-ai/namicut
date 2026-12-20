import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { accountServer } from "./service";
import { hostedLogin } from "./provider";

function required(key: string) {
  const value = process.env[key];
  if (!value) throw Error("Missing " + key);
  return value;
}

const preview = process.argv.includes("--preview");
const origin = preview ? undefined : required("NAMI_ACCOUNT_ORIGIN");
const port = preview ? 48765 : Number(process.env.PORT || 48765);
process.umask(0o077);
const db = new DatabaseSync(preview ? ":memory:" : required("NAMI_ACCOUNT_DB"));
const server = accountServer(db, origin, origin ? hostedLogin({
  origin, issuer: required("NAMI_AUTH_ISSUER"), client_id: required("NAMI_AUTH_CLIENT_ID"),
  client_secret: required("NAMI_AUTH_CLIENT_SECRET"),
}) : undefined);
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
