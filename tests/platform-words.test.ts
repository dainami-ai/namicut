import assert from "node:assert/strict";
import test from "node:test";
import { wordsFor } from "../packages/project-core/platform-words";

test("each computer uses its own names for files, trash and keys", () => {
  for (const mac of ["darwin", "MacIntel"]) assert.deepEqual([wordsFor(mac).files, wordsFor(mac).trash], ["Finder", "Trash"]);
  for (const win of ["win32", "Win32"]) {
    assert.deepEqual([wordsFor(win).files, wordsFor(win).trash], ["File Explorer", "Recycle Bin"]);
    assert.doesNotMatch(Object.values(wordsFor(win)).join(), /Mac|Finder/);
  }
});
