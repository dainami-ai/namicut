// Finds the signed Windows installer GitHub built and tested from this exact commit, downloads it and checks it.
// Publishes nothing. scripts/release.cjs uploads the returned files together with the Mac ones.
const { checkAsset } = require("./release-assets.cjs");
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const AdmZip = require("adm-zip");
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

function names(version) {
  const setup = `NamiCut-${version}-windows-x64-setup.exe`;
  return [setup, `${setup}.blockmap`, "latest.yml"];
}

function checkWindowsFiles(dir, version) {
  const files = names(version).map(name => path.join(dir, name));
  for (const file of files) if (!fs.existsSync(file)) throw Error(`the Windows build has no ${path.basename(file)}`);
  const bytes = checkAsset(files[2], files[0], version);
  if (!hasSignature(bytes)) throw Error(`${path.basename(files[0])} is not signed`);
  return files;
}

function findArtifact(gh, repo, head) {
  const listed = gh(["api", `repos/${repo}/actions/workflows/${WORKFLOW}/runs?branch=main&event=workflow_dispatch&head_sha=${head}`]);
  if (listed.status !== 0) throw Error("GitHub could not list the Windows builds");
  // Select the newest dispatch before checking eligibility. A rerun, failed or
  // otherwise untrusted replacement must never expose an older success.
  const { workflow_runs: runs, total_count: runCount } = JSON.parse(listed.stdout);
  if (runCount !== runs.length || !runs.every(run => Number.isSafeInteger(run.id)))
    throw Error("Incomplete Windows build listing");
  const passed = runs.sort((a, b) => b.id - a.id)[0];
  if (!passed || passed.path !== `.github/workflows/${WORKFLOW}` || passed.event !== "workflow_dispatch" ||
      passed.head_branch !== "main" || passed.head_sha !== head || passed.head_repository?.id !== 1488683800 ||
      passed.actor?.id !== 167511299 || passed.triggering_actor?.id !== 167511299 || passed.run_attempt !== 1)
    throw Error(`there is no Windows build for this commit eligible for release. Run: gh workflow run ${WORKFLOW} --repo ${repo} --ref main`);
  if (passed.status !== "completed") throw Error("the Windows build for this commit is still running");
  if (passed.conclusion !== "success") throw Error("the Windows build for this commit failed");
  const run = String(passed.id);
  // QA may run without a prior installer, but a skipped upgrade cannot authorize a release.
  const result = gh(["api", `repos/${repo}/actions/runs/${run}/attempts/1/jobs`]);
  const { jobs = [], total_count: jobCount } = result.status === 0 ? JSON.parse(result.stdout) : {};
  if (jobCount !== jobs.length || jobs.length !== 5 || !["package", "mac", "install", "return", "upgrade"].every(name =>
    jobs.some(job => job.name === name && job.conclusion === "success" && job.head_sha === head && job.run_id === passed.id)))
    throw Error("Missing or unsuccessful Windows signing, installation or project exchange job");
  const signing = jobs.find(job => job.name === "package").steps;
  if (!signing?.some(step => step.name === "Check every program is signed by us" && step.conclusion === "success"))
    throw Error("Missing Windows signer verification");
  const upgrade = jobs.find(job => job.name === "upgrade").steps;
  if (!upgrade?.some(step => step.name === "Test previous public release upgrading to this candidate" &&
      step.conclusion === "success")) throw Error("Missing previous release upgrade verification");
  const response = gh(["api", `repos/${repo}/actions/runs/${run}/artifacts`]);
  if (response.status !== 0) throw Error("Cannot check the Windows artifact");
  const { artifacts, total_count } = JSON.parse(response.stdout);
  const matches = artifacts.filter(item => item.name === "private-windows-x64");
  const artifact = matches[0];
  if (total_count !== artifacts.length || matches.length !== 1 ||
      !Number.isSafeInteger(artifact.id) || artifact.workflow_run?.id !== passed.id ||
      artifact.workflow_run.head_sha !== head || artifact.workflow_run.repository_id !== 1488683800 ||
      artifact.expired !== false || !(Date.parse(artifact.expires_at) > Date.now()) ||
      !/^sha256:[a-f0-9]{64}$/.test(artifact.digest))
    throw Error("Missing, expired or unverified Windows artifact. Preview a fresh signed build");
  return { run, id: artifact.id, digest: artifact.digest, expires: artifact.expires_at };
}

const digest = bytes => "sha256:" + createHash("sha256").update(bytes).digest("hex");

function hashFiles(files) {
  return files.map(file => {
    if (!fs.lstatSync(file).isFile()) throw Error("Expected a regular release file");
    return digest(fs.readFileSync(file));
  });
}

// Keep only the original ZIP between invocations. The local receipt never establishes trust.
// Re-read GitHub's digest and check the exact bytes before parsing on both paths.
function windowsFiles({ gh, repo, head, version, dir, publish = false, preview }) {
  if (!/^\d+\.\d+\.\d+$/.test(version) || !preview) throw Error("Missing release preview details");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(dir).isDirectory()) throw Error("Unsafe Windows staging directory");
  const archive = path.join(dir, `preview-${version}.zip`);
  const receipt = path.join(dir, `preview-${version}.json`);
  const fresh = fs.mkdtempSync(path.join(dir, "verified-"));
  try {
    const approved = fs.lstatSync(receipt, { throwIfNoEntry: false })?.isFile()
      ? fs.readFileSync(receipt, "utf8") : null;
    if (publish && !approved) throw Error("Run the release preview first");
    const artifact = findArtifact(gh, repo, head);
    // An interrupted upload must not consume its verified input. Check GitHub again
    // before using any local bytes, even on a repeated preview.
    const cached = !publish && approved && fs.lstatSync(archive, { throwIfNoEntry: false })?.isFile() &&
      digest(fs.readFileSync(archive)) === artifact.digest;
    if (!publish && !cached) {
      fs.rmSync(archive, { force: true });
      const fd = fs.openSync(archive, "wx", 0o600);
      try {
        const download = gh(["api", `repos/${repo}/actions/artifacts/${artifact.id}/zip`], { stdio: ["ignore", fd, "pipe"] });
        if (download.status !== 0) throw Error("Cannot download the signed Windows artifact");
      } finally { fs.closeSync(fd); }
    }
    if (!fs.lstatSync(archive, { throwIfNoEntry: false })?.isFile()) throw Error("Unsafe Windows archive");
    const bytes = fs.readFileSync(archive);
    if (digest(bytes) !== artifact.digest) throw Error("Windows archive differs from the GitHub digest");
    const entries = new AdmZip(bytes).getEntries();
    const expected = names(version);
    if (entries.length !== expected.length) throw Error("Unexpected Windows archive contents");
    for (const name of expected) {
      const entry = entries.find(item => item.entryName === name);
      const type = (entry?.attr >>> 16) & 0o170000;
      if (!entry || entry.isDirectory || (type && type !== 0o100000)) throw Error("Unsafe Windows archive entry");
      // Never use an archive-provided path or restore a link.
      fs.writeFileSync(path.join(fresh, name), entry.getData(), { flag: "wx", mode: 0o600 });
    }
    const files = checkWindowsFiles(fresh, version);
    const hashes = hashFiles(files);
    const record = JSON.stringify({ repo, head, version, artifact, hashes, preview });
    if (publish) {
      if (record !== approved) throw Error("Release changed since preview. Preview again");
    } else {
      fs.rmSync(receipt, { force: true });
      fs.writeFileSync(receipt, record, { flag: "wx", mode: 0o600 });
    }
    return { artifact, run: artifact.run, files, dir: fresh, hashes, digest: artifact.digest };
  } catch (error) {
    fs.rmSync(fresh, { recursive: true, force: true });
    throw error;
  }
}

// Read-only resume check. Do not download, dispatch, or select an older attempt.
if (require.main === module) {
  try {
    const head = require("./release-assets.cjs").cleanRevision();
    const gh = args => require("node:child_process").spawnSync("gh", args, { encoding: "utf8" });
    const repo = "dainami-ai/namicut";
    const live = gh(["api", "repos/" + repo + "/git/ref/heads/main", "--jq", ".object.sha"]);
    if (live.status !== 0 || live.stdout.trim() !== head) throw Error("Expected current main");
    const artifact = findArtifact(gh, repo, head);
    console.log("Windows QA verified for", head, "run", artifact.run, "expires", artifact.expires);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
module.exports = { findArtifact, windowsFiles, checkWindowsFiles, hasSignature, hashFiles };
