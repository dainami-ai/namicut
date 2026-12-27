// Separate from the Mac resources and update feed. For private, unsigned checks only.
const { appId, productName, files } = require("../package.json").build;
module.exports = {
  appId, productName,
  files: files.map(pattern => pattern.replace("onnxruntime-node/bin/napi-v6/win32/", "onnxruntime-node/bin/napi-v6/darwin/")),
  directories: { output: "release/windows" },
  publish: null,
  asarUnpack: ["dist/nami-geometry.exe"],
  extraResources: [
    { from: "dist/NamiCut.mcpb", to: "NamiCut.mcpb" },
    ...["media-tools", "transcription", "export-browser"].map(to => ({ from: "native/windows-x64/" + to, to })),
    { from: "dist/mcp.cjs", to: "mcp.cjs" },
    { from: "dist/cli.cjs", to: "cli.cjs" },
  ],
  win: {
    target: [{ target: "nsis", arch: ["x64"] }],
    signAndEditExecutable: false,
    artifactName: "NamiCut-${version}-windows-${arch}-setup.${ext}",
  },
  nsis: { perMachine: false, runAfterFinish: false },
};
