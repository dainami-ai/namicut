// Separate from the Mac resources and update feed. Nothing here publishes.
const { appId, productName, files, publish, beforePack, electronFuses } = require("../package.json").build;

// Signed only when the build is given a certificate. Sign-in comes from the build machine, never from here.
function signing(env) {
  const keys = ["AZURE_ENDPOINT", "AZURE_CODE_SIGNING_NAME", "AZURE_CERT_PROFILE_NAME", "WINDOWS_PUBLISHER_NAME"];
  const [endpoint, codeSigningAccountName, certificateProfileName, publisherName] = keys.map(key => (env[key] || "").trim());
  const given = [endpoint, codeSigningAccountName, certificateProfileName, publisherName].filter(Boolean).length;
  if (!given) return { signExecutable: false };
  if (given < keys.length) throw new Error("Windows signing needs all of " + keys.join(", "));
  if (!/^https:\/\/[a-z0-9-]+\.codesigning\.azure\.net\/?$/.test(endpoint)) throw new Error("Invalid Windows signing endpoint");
  return { azureSignOptions: { publisherName, endpoint, codeSigningAccountName, certificateProfileName,
    fileDigest: "SHA256", timestampDigest: "SHA256", timestampRfc3161: "http://timestamp.acs.microsoft.com" } };
}
const signed = signing(process.env);
// The same app with a higher number, only for testing updates. Never publish it.
const updateTest = process.env.WINDOWS_UPDATE_TEST === "1";

module.exports = {
  appId, productName, beforePack, electronFuses,
  files: [...files.map(pattern => pattern.replace("onnxruntime-node/bin/napi-v6/win32/", "onnxruntime-node/bin/napi-v6/darwin/")),
    "!node_modules/onnxruntime-node/bin/napi-v6/win32/arm64/**/*"],
  directories: { output: updateTest ? "release/windows-next" : "release/windows" },
  ...(updateTest && { extraMetadata: { version: "99.0.0" } }),
  // A signed build learns where updates are and who must sign them. An unsigned build never updates itself.
  publish: signed.azureSignOptions ? publish : null,
  forceCodeSigning: !!signed.azureSignOptions,
  asarUnpack: ["dist/nami-geometry.exe"],
  extraResources: [
    { from: "assets/hush-one", to: "hush-one" },
    { from: "dist/redistribution", to: "licenses" },
    { from: "dist/NamiCut.mcpb", to: "NamiCut.mcpb" },
    ...["media-tools", "transcription", "export-browser"].map(to => ({ from: "native/windows-x64/" + to, to })),
    // Cut-outs load these from beside their engine.
    { from: "native/windows-x64/cpp-runtime", to: "app.asar.unpacked/node_modules/onnxruntime-node/bin/napi-v6/win32/x64" },
    { from: "assets/bin/namicut.cmd", to: "bin/namicut.cmd" },
    { from: "dist/mcp.cjs", to: "mcp.cjs" },
    { from: "dist/cli.cjs", to: "cli.cjs" },
  ],
  win: {
    target: [{ target: "nsis", arch: ["x64"] }],
    icon: "build/icon.png",
    ...signed,
    artifactName: "NamiCut-${version}-windows-${arch}-setup.${ext}",
  },
  nsis: { perMachine: false, runAfterFinish: false },
};
