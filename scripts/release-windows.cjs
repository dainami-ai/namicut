// Finds the signed Windows installer GitHub built and tested from this exact commit, downloads it and checks it.
// Publishes nothing. scripts/release.cjs uploads the returned files together with the Mac ones.
const { checkAsset } = require("./release-assets.cjs");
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
  const bytes = checkAsset(files[2], files[0], version);
  if (!hasSignature(bytes)) throw Error(`${setup} is not signed`);
  return files;
}

/** gh(args) returns { status, stdout, stderr }. */
function windowsFiles({ gh, repo, head, version, dir }) {
  const listed = gh(["api", `repos/${repo}/actions/workflows/${WORKFLOW}/runs?branch=main&event=workflow_dispatch&head_sha=${head}`]);
  if (listed.status !== 0) throw Error("GitHub could not list the Windows builds");
  const runs = JSON.parse(listed.stdout).workflow_runs.filter(run =>
    run.path === `.github/workflows/${WORKFLOW}` && run.event === "workflow_dispatch" &&
    run.head_branch === "main" && run.head_sha === head && run.head_repository?.id === 1488683800 &&
    run.actor?.id === 167511299 && run.triggering_actor?.id === 167511299 && run.run_attempt === 1);
  const passed = runs.find(run => run.status === "completed" && run.conclusion === "success");
  if (!passed) {
    if (runs.some(run => run.status !== "completed")) throw Error("the Windows build for this commit is still running");
    throw Error(`${runs.length ? "the Windows build for this commit failed" : "there is no Windows build for this commit"}. ` +
      `Run: gh workflow run ${WORKFLOW} --repo ${repo} --ref main`);
  }
  const run = String(passed.id);
  // A workflow whose guarded jobs were all skipped can still report success.
  const result = gh(["api", `repos/${repo}/actions/runs/${run}/attempts/1/jobs`]);
  const jobs = result.status === 0 ? JSON.parse(result.stdout).jobs : [];
  if (!["package", "mac", "install", "return"].every(name =>
    jobs.some(job => job.name === name && job.conclusion === "success")))
    throw Error("Missing or unsuccessful Windows signing, installation or project exchange job");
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
