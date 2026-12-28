# Verifying desktop distribution

Run these checks for the exact source commit and each platform being distributed.
Read [component sources](../licenses/SOURCES.md) and [NOTICE](../NOTICE) first.

1. Install the lock with `npm ci` on the target platform. Run `npm ls --all`
   and the portable tests. Compare the resolved dependency graph to the lock.
   Retest HTML parsing, update version checks and archive extraction when
   changing the scoped overrides in `package.json`.
2. The desktop packaging hook in `scripts/redistribution.cjs` collects the
   installed runtime package licences. It includes optional packages present
   on the build machine. It stops for an unknown missing notice or unexpected
   package version. Check the source links and separate notices when replacing
   third-party binaries. Keep a copy of any required upstream attribution.
3. In a built Mac ZIP inspect `NamiCut.app/Contents/Resources/licenses`.
   In an installed Windows build inspect `resources/licenses`. Compare the
   project licence, notice, component versions and terms to the reviewed files.
   Check the unpacked native packages as well as the application archive.
   Verify the Chromium and Electron licences, the separate headless browser,
   the speech helpers, model, agent extension and Windows C++ runtime files.
4. For the Windows media tools, compare the downloaded archive with the
   digest in `scripts/stage-windows.mjs`. Record the exact tool versions,
   configuration, library versions and any patches. Obtain the corresponding
   sources and scripts needed to build the static binaries, including the
   linked libraries. Check that the release download points users to those
   materials and that the source download works without authentication.
5. For libvips, match the actual shared libraries to the packaged versions
   file, build recipes, licences and source archives. Verify the applicable
   replacement or relinking procedure on each signed platform. Check the
   downstream terms for bundled codecs and fonts, including browser assets.
6. Confirm permission to redistribute the actual speech and inference models,
   browser, Windows runtimes, icons and artwork. Check the source records for
   each start-card photo and retain the wallpaper provenance. Review any new
   model downloaded after installation separately.

A passing build establishes that the files could be staged. Release review
also requires matching source availability, distribution rights and inspection
of the final signed artifacts.
