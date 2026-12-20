// Opt-in signed candidate only. The private Windows installer exercise stays unsigned.
const fs = require("node:fs");
const path = require("node:path");
const base = require("./windows-builder.cjs");

module.exports = function windowsConfig(url, publisher) {
  if (!/^https:\/\/[a-z0-9.-]+\/[a-zA-Z0-9/_-]*\/$/.test(url || "") || !publisher?.trim())
    throw Error("Set NAMI_WINDOWS_FEED to a dedicated HTTPS directory and NAMI_WINDOWS_PUBLISHER to the signing certificate name.");
  return {
    ...base,
    directories: { output: "release/windows-signed" },
    forceCodeSigning: true,
    win: {
      ...base.win, signAndEditExecutable: true, verifyUpdateCodeSignature: true,
      signtoolOptions: { publisherName: publisher, certificateSubjectName: publisher },
    },
    // JSON is also valid YAML. Both the app and electron-updater read this file.
    afterPack: async ({appOutDir}) => {
      const config = {provider: "generic", url, publisherName: [publisher], updaterCacheDirName: "namicut-updater"};
      fs.writeFileSync(path.join(appOutDir, "resources", "app-update.yml"), JSON.stringify(config));
    },
  };
};
