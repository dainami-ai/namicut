// Separate from the Mac resources and update feed. For private, unsigned checks only.
const { appId, productName, files } = require("../package.json").build;
module.exports = {
  appId, productName,
  files: [...files.map(pattern => pattern.replace("onnxruntime-node/bin/napi-v6/win32/", "onnxruntime-node/bin/napi-v6/darwin/")),
    "!node_modules/onnxruntime-node/bin/napi-v6/win32/arm64/**/*"],
  directories: { output: "release/windows" },
  publish: null,
  asarUnpack: ["dist/nami-geometry.exe"],
  extraResources: [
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
    signExecutable: false,
    artifactName: "NamiCut-${version}-windows-${arch}-setup.${ext}",
  },
  nsis: { perMachine: false, runAfterFinish: false },
};
