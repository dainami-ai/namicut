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

Share the `.namicutpack` file directly or host it in your own repository. To import a file
you receive, open **Library → My Library → Connected folders → Add archive**. Review the
files and requirements, choose a writable library folder, then add it. Existing
versions are immutable; an update changes the collection index after validation.
Projects retain their existing graphic and instruction copies.

The `.namicutpack` format is gzip-compressed UTF-8 JSON:
`{schema:"namicut.archive/1",files:[{path,encoding:"base64",bytes,hash,data}]}`.
`hash` is SHA-256. Limits are 64 MB compressed, 256 MB expanded JSON, 1500 files and
128 MB decoded files. Symlink records, unsafe or duplicate paths, invalid base64,
hash mismatches and unknown envelope/file fields are rejected. ZIP, tar, Git and
package-manager installation are not supported.

## The Community shelf

The NamiCut team curates **Library → Community**. Public submissions are closed.
Importing an archive adds it to **My Library** without publishing it.

You can preview videos, images, sounds and songs before downloading them. Downloads
appear in **My Library**. Projects keep their own copy.

The shelf is a plain folder of files on a web host:

- `catalogue.json` (`namicut.shelf/1`) lists the items, their version and their files.
- `files/<sha256>.<extension>` holds every picture, film, sound and pack. A file is named
  after its own SHA-256, so the app can prove what it received. Published files never change.

The app refuses redirects, sends no credentials, and checks size and SHA-256 before it uses a
file. An unreadable list entry is skipped; the rest still shows. An entry can name the lowest
app version it needs in `app`, and older apps hide it.

### Build a local test shelf

Developers can build a separate shelf from a folder of packs.

```sh
node scripts/build-shelf.mjs /path/to/packs /path/to/output [/path/to/current/catalogue.json]
```

Styles stay whole. Graphics, sounds, songs and skills become one item each. The script checks the
six parts of each style. It adds a small silent film for each scene, graphic and transition, and the
words and notes people read before they download. Films are kept, so a second run only makes what
changed. To share a style made in the app, use its newest `versions/<version>` folder. With the current list it stops when an item
changed without a higher version. The script writes local files only. It cannot update the
NamiCut Community Library. If you host a test shelf, upload new files first and
`catalogue.json` last, so nobody sees an item whose files are missing.

A development build can read a practice shelf with `NAMI_LIBRARY_SHELF=<address>`. Packaged apps
ignore that setting. See [Make your own style](make-your-own-style.md).

Graphics run in opaque sandboxed frames without a native bridge. CSP scopes assets
to their pinned pack. Chromium's Connection-Allowlist and navigation/request guards
block network access, including WebRTC and redirects. Secure execution requires
Chromium 152 or newer; older export browsers fail closed. Host-side downloads are
separate from graphic execution. Native renderers still depend on the browser's
sandbox; these controls do not claim protection against an unknown browser exploit.

Run `npm run test:community` after `npm run build` for real Electron/Chromium hostile
fixtures, in addition to the normal test suite.
