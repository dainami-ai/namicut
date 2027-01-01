// Developer ID signed local package with the hardened runtime. Never publishes.
// The signing identity comes from the login keychain (or NAMI_SIGNING_IDENTITY); none is stored in the repo.
// Notarization runs only with --notarize and an existing notarytool Keychain profile or App Store Connect key.
const { build, Platform, Arch } = require("electron-builder");
const path = require("node:path");
const { withScratch } = require("./scratch.cjs");
const { execFileSync, spawnSync } = require("node:child_process");

const fs = require("node:fs");
const { verifyMacArchive, checkAsset, cleanRevision } = require("./release-assets.cjs");

function findIdentity() {
  const out = spawnSync("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" }).stdout || "";
  const names = [...out.matchAll(/"Developer ID Application: ([^"]+)"/g)].map((match) => match[1]);
  if (names.length !== 1)
    throw Error(`Expected one Developer ID Application identity in the keychain, found ${names.length}. Set NAMI_SIGNING_IDENTITY.`);
  return names[0];
}

/** electron-builder overrides for a signed (optionally notarized) build. Base configuration comes from package.json. */
function signedConfig({ revision, identity, notarize, notaryArgs, extra = {} }) {
  return {
    forceCodeSigning: true,
    ...extra,
    mac: {
      identity,
      extendInfo: { ...require("../package.json").build.mac.extendInfo, NamiCutBuildCommit: revision },
      hardenedRuntime: true,
      notarize: false,
      entitlements: "build/entitlements.mac.plist",
      entitlementsInherit: "build/entitlements.mac.plist",
      ...(notarize ? {} : { timestamp: "none" }),
    },
    afterSign: async (context) => {
      const bundle = path.join(context.appOutDir, "NamiCut.app");
      execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle], { stdio: "pipe" });
      const info = spawnSync("/usr/bin/codesign", ["-dv", "--verbose=2", bundle], { encoding: "utf8" });
      if (info.status !== 0 || !info.stderr.includes("Authority=Developer ID Application:") || !info.stderr.includes("runtime"))
        throw Error("Signing verification failed: not a Developer ID signature with the hardened runtime.");
      if (notarize) await notarizeBundle(bundle, notaryArgs);
    },
  };
}

function appleAccess(args, execute = execFileSync) {
  if (!args) throw Error("Configure a notarytool Keychain profile or App Store Connect API key to notarize.");
  try {
    execute("/usr/bin/xcrun", ["notarytool", "history", ...args, "--output-format", "json"],
      { stdio: "ignore", timeout: 30000 });
  } catch {
    throw Error("Apple notarization unavailable. Check Keychain access, account permissions and connectivity before resuming the Mac build.");
  }
}

function notarizeBundle(bundle, notaryArgs, execute = execFileSync) {
  return withScratch(async root => {
    const archive = path.join(root, "notary-input.zip");
    execute("/usr/bin/ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", bundle, archive], { stdio: "ignore" });
    appleAccess(notaryArgs, execute);
    let status;
    try {
      const result = execute("/usr/bin/xcrun", ["notarytool", "submit", archive, ...notaryArgs,
        "--wait", "--timeout", "30m", "--output-format", "json", "--no-progress"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      status = JSON.parse(result).status;
    } catch {
      throw Error("Apple submission failed or did not return a decision. Check notarization history before retrying.");
    }
    if (status !== "Accepted") throw Error("Apple did not accept this build.");
    execute("/usr/bin/xcrun", ["stapler", "staple", bundle], { stdio: "inherit" });
  });
}

// Only expose files produced by this invocation. Keep prior files together until the handoff succeeds.
function promote(stage, output, revision) {
  const { version } = require("../package.json");
  const name = `NamiCut-${version}-arm64-mac.zip`;
  const zip = path.join(stage, name);
  checkAsset(path.join(stage, "latest-mac.yml"), zip, version);
  verifyMacArchive(zip, version, revision);
  moveMacFiles(stage, output, ["mac-arm64", name, name + ".blockmap", "latest-mac.yml"]);
}

function moveMacFiles(stage, output, files, move = fs.renameSync) {
  const backup = fs.mkdtempSync(path.join(stage, "previous-"));
  const saved = [], moved = [];
  try {
    for (const file of files) {
      const target = path.join(output, file);
      if (fs.lstatSync(target, { throwIfNoEntry: false })) {
        move(target, path.join(backup, file));
        saved.push(file);
      }
    }
    for (const file of files) {
      move(path.join(stage, file), path.join(output, file));
      moved.push(file);
    }
  } catch (error) {
    const failures = [error];
    const stuck = new Set();
    for (const file of moved.reverse()) {
      try { move(path.join(output, file), path.join(stage, file)); }
      catch (cause) { stuck.add(file); failures.push(cause); }
    }
    for (const file of saved) {
      if (stuck.has(file)) continue;
      try { move(path.join(backup, file), path.join(output, file)); }
      catch (cause) { failures.push(cause); }
    }
    if (failures.length > 1)
      throw new AggregateError(failures, "Incomplete Mac rollback. Prior files retained at " + backup);
    throw error;
  }
}

/** Signs the app, then writes release/mac-arm64/NamiCut.app plus the zip, blockmap and latest-mac.yml in-app updates use. */
async function pack({ notarize = false, preflight = false, extra } = {}) {
  const revision = cleanRevision();
  const notaryArgs = process.env.NAMI_NOTARY_PROFILE
    ? ["--keychain-profile", process.env.NAMI_NOTARY_PROFILE]
    : process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER
      ? ["--key", process.env.APPLE_API_KEY, "--key-id", process.env.APPLE_API_KEY_ID, "--issuer", process.env.APPLE_API_ISSUER]
      : null;
  if (notarize) appleAccess(notaryArgs);
  // package.json sets identity: null for unsigned dev packs, so the identity must be named explicitly here.
  const identity = process.env.NAMI_SIGNING_IDENTITY || findIdentity();
  if (preflight) return;
  for (const task of ["build:transcription", "build:export-browser", "build:icons", "build:native", "build"])
    execFileSync("npm", ["run", task], { cwd: path.join(__dirname, ".."), stdio: "inherit" });
  if (cleanRevision() !== revision) throw Error("The source commit changed during the Mac build.");
  const config = signedConfig({ revision, identity, notarize, notaryArgs, extra });
  const output = path.resolve(__dirname, "..", config.directories?.output || "release");
  if (notarize) {
    fs.mkdirSync(output, { recursive: true });
    config.directories = { ...config.directories, output: fs.mkdtempSync(path.join(output, ".candidate-")) };
  }
  await build({ config, targets: Platform.MAC.createTarget(["zip"], Arch.arm64), publish: "never" });
  if (notarize) {
    if (cleanRevision() !== revision) throw Error("Source moved while signing.");
    promote(config.directories.output, output, revision);
  }
  console.log(notarize ? "Signed and notarized local app built. Nothing published." : "Signed local app built (not notarized). Nothing published.");
}
module.exports = { pack, notarizeBundle, signedConfig, appleAccess, promote, moveMacFiles };
if (require.main !== module) return;
pack({ notarize: process.argv.includes("--notarize"), preflight: process.argv.includes("--preflight") }).catch((error) => {
  console.error("Signed packaging failed:", error.message);
  process.exitCode = 1;
});
