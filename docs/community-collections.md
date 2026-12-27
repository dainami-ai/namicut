# Sharing a NamiCut collection

A collection is an ordinary folder with `collection.json` and its declared graphics,
instructions and materials. Skills are plain instructions for an external agent.
Adding a collection never installs a provider, configures an agent, or runs a build script.

Use `namicut.collection/1` with an ID, name, `major.minor.patch` version and items:

```json
{
  "schema": "namicut.collection/1",
  "id": "my-method",
  "name": "My method",
  "version": "1.0.0",
  "provenance": {"author": "Your name", "source": "Your source URL", "license": "Your licence"},
  "items": [{"id": "edit", "kind": "instruction", "version": "1.0.0", "manifest": "skills/edit/instruction.json"}]
}
```

The instruction manifest is:

```json
{"schema":"namicut.instruction/1","id":"edit","version":"1.0.0","name":"Edit method","entry":"SKILL.md"}
```

Put your text in `skills/edit/SKILL.md`. Optional `requirements` declare labels and
`file`, `font`, `runtime`, `external`, `capability` or `other` kinds. External readiness
stays unverified. Unsupported graphic runtimes remain source files; they cannot be
inserted as native graphics. Native graphics use `namicut.graphic/1`, `hyperframes/1`,
an HTML entry, dimensions, duration in microseconds, declared variables and a hashed
file list. Save an editable graphic from NamiCut to produce this format.

Only share material you have permission to distribute. Include a licence file.
Make an explicit JSON array of relative files to include, for example:

```json
["skills/edit/instruction.json", "skills/edit/SKILL.md", "LICENSE.txt"]
```

From the repository, create a portable archive:

```sh
node scripts/pack-collection.mjs /path/to/my-method /path/to/files.json /path/to/my-method.namicutpack
```

`collection.json` is always included. The tool refuses output overwrites and files
outside the chosen folder. It does not recursively collect neighboring files.

Open **Graphics → My Library → Community → Add archive** to inspect it. Review the
files and requirements, choose a writable library folder, then add it. Existing
versions are immutable; an update changes the collection index after validation.
Projects retain their existing graphic and instruction copies.

The `.namicutpack` format is gzip-compressed UTF-8 JSON:
`{schema:"namicut.archive/1",files:[{path,encoding:"base64",bytes,hash,data}]}`.
`hash` is SHA-256. Limits are 64 MB compressed, 256 MB expanded JSON, 1500 files and
128 MB decoded files. Symlink records, unsafe or duplicate paths, invalid base64,
hash mismatches and unknown envelope/file fields are rejected. ZIP, tar, Git and
package-manager installation are not supported.

The app's static catalogue points to original CC0 developer examples in
[namicut-packs](https://github.com/mrdainami/namicut-packs). Versioned GitHub Releases
hold the `.namicutpack` downloads; the app verifies their pinned SHA-256 hashes.
Only GitHub release redirects to its release-asset host are followed. Included
copies provide previews and offline first use when the network is unavailable;
HTTP, checksum and validation failures remain visible.

Starter styles and assets are not part of the app download. They appear in the Library with a
cover, a size and a **Download** button, and are saved in the workspace's private packs.
`node scripts/build-starters.mjs <packs> <output> https://base-url/` checks the six parts of each
style, then writes the archives, covers and `catalogue.json`. It uploads nothing. Without a base URL
the catalogue points at its own folder, and a development build can show it with
`NAMI_LIBRARY_CATALOGUE=<output>/catalogue.json`. Packaged apps ignore that setting.
See [Make your own style](make-your-own-style.md).

The public repository separates `examples/` from `packs/` for future polished
launch collections. Adding a pack folder does not automatically list it in the
app: its catalogue metadata and pinned artifact must also be reviewed and added.
Creator-owned packs may live in separate repositories. Public sharing is explicit;
connecting a personal folder never publishes it.

Graphics run in opaque sandboxed frames without a native bridge. CSP scopes assets
to their pinned pack. Chromium's Connection-Allowlist and navigation/request guards
block network access, including WebRTC and redirects. Secure execution requires
Chromium 152 or newer; older export browsers fail closed. Host-side downloads are
separate from graphic execution. Native renderers still depend on the browser's
sandbox; these controls do not claim protection against an unknown browser exploit.

Run `npm run test:community` after `npm run build` for real Electron/Chromium hostile
fixtures and HTTPS transport checks, in addition to the normal test suite. The HTTPS
test uses the system OpenSSL to generate an ephemeral local certificate; no private
key is checked in or retained.
