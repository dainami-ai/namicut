// Developer ID signed local package with the hardened runtime. Never publishes.
// The signing identity comes from the login keychain (or NAMI_SIGNING_IDENTITY); none is stored in the repo.
// Notarization runs only with --notarize and an existing notarytool Keychain profile or App Store Connect key.
const { build, Platform, Arch } = require("electron-builder");
const path = require("node:path");
const { withScratch } = require("./scratch.cjs");
const { execFileSync, spawnSync } = require("node:child_process");

const { cleanRevision } = require("./release-assets.cjs");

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

function notarizeBundle(bundle, notaryArgs, execute = execFileSync) {
  return withScratch(async root => {
    const archive = path.join(root, "notary-input.zip");
    execute("/usr/bin/ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", bundle, archive], { stdio: "ignore" });
    execute("/usr/bin/xcrun", ["notarytool", "submit", archive, ...notaryArgs, "--wait", "--timeout", "30m"], { stdio: "inherit" });
    execute("/usr/bin/xcrun", ["stapler", "staple", bundle], { stdio: "inherit" });
  });
}

/** Signs the app, then writes release/mac-arm64/NamiCut.app plus the zip, blockmap and latest-mac.yml in-app updates use. */
async function pack({ notarize = false, extra } = {}) {
  const revision = cleanRevision();
  for (const task of ["build:transcription", "build:export-browser", "build:icons", "build:native", "build"])
    execFileSync("npm", ["run", task], { cwd: path.join(__dirname, ".."), stdio: "inherit" });
  if (cleanRevision() !== revision) throw Error("The source commit changed during the Mac build.");
  const notaryArgs = process.env.NAMI_NOTARY_PROFILE
    ? ["--keychain-profile", process.env.NAMI_NOTARY_PROFILE]
    : process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER
      ? ["--key", process.env.APPLE_API_KEY, "--key-id", process.env.APPLE_API_KEY_ID, "--issuer", process.env.APPLE_API_ISSUER]
      : null;
  if (notarize && !notaryArgs) throw Error("Configure a notarytool Keychain profile or App Store Connect API key to notarize.");
  // package.json sets identity: null for unsigned dev packs, so the identity must be named explicitly here.
  const identity = process.env.NAMI_SIGNING_IDENTITY || findIdentity();
  console.log(`Signing with: ${identity}`);
  // The zip target also leaves the signed app in release/mac-arm64; it is zipped after afterSign, so it carries the staple.
  await build({ config: signedConfig({ revision, identity, notarize, notaryArgs, extra }), targets: Platform.MAC.createTarget(["zip"], Arch.arm64), publish: "never" });
  console.log(notarize ? "Signed and notarized local app built. Nothing published." : "Signed local app built (not notarized). Nothing published.");
}
module.exports = { pack, notarizeBundle, signedConfig };
if (require.main !== module) return;
pack({ notarize: process.argv.includes("--notarize") }).catch((error) => {
  console.error("Signed packaging failed:", error.message);
  process.exitCode = 1;
});
