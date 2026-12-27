// Finds the signed Windows installer GitHub built and tested from this exact commit, downloads it and checks it.
// Publishes nothing. scripts/release.cjs uploads the returned files together with the Mac ones.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const WORKFLOW = "private-desktop.yml";

/** True when a Windows program carries a signature. Who signed it was checked on Windows by the build itself. */
function hasSignature(bytes) {
  try {
    const pe = bytes.readUInt32LE(0x3c);
    if (bytes.toString("latin1", pe, pe + 4) !== "PE\0\0") return false;
    const directories = pe + 24 + (bytes.readUInt16LE(pe + 24) === 0x20b ? 112 : 96);
    return bytes.readUInt32LE(directories + 32) > 0 && bytes.readUInt32LE(directories + 36) > 0;
  } catch {
    return false;
  }
}

function checkWindowsFiles(dir, version) {
  const setup = `NamiCut-${version}-windows-x64-setup.exe`;
  const files = [setup, `${setup}.blockmap`, "latest.yml"].map(name => path.join(dir, name));
  for (const file of files) if (!fs.existsSync(file)) throw Error(`the Windows build has no ${path.basename(file)}`);
  const yml = fs.readFileSync(files[2], "utf8");
  const value = name => yml.match(new RegExp(`^${name}: ['"]?([^'"\\n]+)['"]?$`, "m"))?.[1].trim();
  if (value("version") !== version) throw Error(`latest.yml is for version ${value("version")}, not ${version}`);
  if (value("path") !== setup) throw Error(`latest.yml does not point at ${setup}`);
  const bytes = fs.readFileSync(files[0]);
  if (value("sha512") !== createHash("sha512").update(bytes).digest("base64")) throw Error(`${setup} does not match latest.yml`);
  if (!hasSignature(bytes)) throw Error(`${setup} is not signed`);
  return files;
}

/** gh(args) returns { status, stdout, stderr }. */
function windowsFiles({ gh, repo, head, version, dir }) {
  const listed = gh(["run", "list", "--repo", repo, "--workflow", WORKFLOW, "--branch", "main", "--event", "workflow_dispatch",
    "--commit", head, "--json", "databaseId,headSha,status,conclusion"]);
  if (listed.status !== 0) throw Error("GitHub could not list the Windows builds");
  const runs = JSON.parse(listed.stdout).filter(run => run.headSha === head);
  const passed = runs.find(run => run.conclusion === "success");
  if (!passed) {
    if (runs.some(run => run.status !== "completed")) throw Error("the Windows build for this commit is still running");
    throw Error(`${runs.length ? "the Windows build for this commit failed" : "there is no Windows build for this commit"}. ` +
      `Run: gh workflow run ${WORKFLOW} --repo ${repo} --ref main`);
  }
  const run = String(passed.databaseId);
  // Only the CI copy has been verified by the signing and installation jobs.
  fs.mkdirSync(dir, { recursive: true });
  const fresh = fs.mkdtempSync(path.join(dir, `${run}-`));
  try {
    const got = gh(["run", "download", run, "--repo", repo, "--name", "private-windows-x64", "--dir", fresh]);
    if (got.status !== 0) throw Error("the Windows build could not be downloaded. GitHub keeps it for one day; run the build again");
    return { run, files: checkWindowsFiles(fresh, version), dir: fresh };
  } catch (error) {
    fs.rmSync(fresh, { recursive: true, force: true });
    throw error;
  }
}

module.exports = { windowsFiles, checkWindowsFiles, hasSignature };
