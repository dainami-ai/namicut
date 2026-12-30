# Desktop component sources

Desktop packages include a versioned npm notice list in `npm.txt`. The source
repository records package download locations and integrity values in
`package-lock.json`. Software from third parties retains its own terms.

## Images, media and inference

- [Mediabunny 1.66.7 source](https://github.com/Vanilagy/mediabunny/tree/58f25e184a75d9a83406c5d2e5c20d385aee325f)
  is also included under `src` in the [published package](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.7.tgz).
- [sharp 0.35.5](https://github.com/lovell/sharp/tree/51a990faa26ade5586a4934ac9673c98d8893326)
  uses shared libvips libraries. See `libvips-versions.json` and
  `libvips-package.md` for the versions and terms of the installed platform.
  The [Mac package source](https://github.com/lovell/sharp-libvips/tree/ebb95f8add54eee8bed840e3fb587e4cbec857d7)
  includes the dependency recipes and macOS build scripts. Windows uses
  [build-win64-mxe](https://github.com/libvips/build-win64-mxe).
  [libvips 8.18.7 source](https://github.com/libvips/libvips/tree/v8.18.7).
  The bundled [libffi 3.8.0](https://github.com/libffi/libffi/tree/v3.8.0)
  [licence](https://github.com/libffi/libffi/blob/12ffd1f9dc56fcea79d2f742f424301ae668d663/LICENSE)
  is included in `libffi-MIT.txt`.
- The Windows media tools come from the
  [Gyan 9.1 essentials ZIP](https://github.com/GyanD/codexffmpeg/releases/tag/9.1).
  The distributor identifies [this FFmpeg revision](https://github.com/FFmpeg/FFmpeg/tree/74e4393595cf2b5857f0da925c4e0dd74ea306e5).
  Its [library list](https://www.gyan.dev/ffmpeg/builds/#libraries) describes the
  additional components. The upstream FFmpeg tree alone does not reproduce
  this static build.
- [ONNX Runtime 1.31.1](https://github.com/microsoft/onnxruntime/tree/v1.31.1)
  supplies the [licence](https://github.com/microsoft/onnxruntime/blob/v1.31.1/LICENSE)
  and [third-party notices](https://github.com/microsoft/onnxruntime/blob/v1.31.1/ThirdPartyNotices.txt).
  The source tree splits this notice at existing separators under `licenses/onnx-notices`
  so reviewers can see the complete text. Packaging joins parts 1 through 4 in
  order with LF line endings. The portable tests check the resulting file against
  the upstream SHA-256 digest.
- The Windows speech tools use [whisper.cpp 1.8.6](https://github.com/ggml-org/whisper.cpp/tree/v1.8.6).
  Mac speech libraries are collected from the build machine by
  `scripts/bundle-whisper.mjs`. [Silero VAD](https://github.com/snakers4/silero-vad)
  supplies the speech detection model.

## Additional notices

- [Electron](https://github.com/electron/electron/tree/v44.13.3) and Chromium
  notices are in the Mac licences directory and alongside the Windows executable.
  Each export browser includes its own licence.
- [Puppeteer](https://github.com/puppeteer/puppeteer) and its browser tools
  use Apache 2.0. See `LICENSE` for the text.
- [lazy-val](https://github.com/develar/lazy-val) declares MIT in its npm
  manifest. The accompanying file pairs the declared author with the MIT terms.
- The [sharp-libvips notices](https://github.com/lovell/sharp-libvips/blob/v1.3.4/THIRD-PARTY-NOTICES.md)
  describe the library stack. The [GPL](https://www.gnu.org/licenses/gpl-3.0.txt)
  and [LGPL](https://www.gnu.org/licenses/lgpl-3.0.txt) texts accompany them.
