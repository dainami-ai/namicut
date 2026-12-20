const { mkdtemp, rename, rm } = require("node:fs/promises");
const path = require("node:path");

async function replaceWindowsTools(output, target) {
  // A failed rollback must survive cleanup of the download directory.
  const backup = await mkdtemp(path.join(path.dirname(target), ".windows-backup-"));
  const previous = path.join(backup, "previous");
  let saved = false;
  try {
    try {
      await rename(target, previous);
      saved = true;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    try {
      await rename(output, target);
    } catch (replacementError) {
      if (saved) {
        try {
          await rename(previous, target);
          saved = false;
        } catch (restoreError) {
          throw new AggregateError([replacementError, restoreError],
            "Windows tools could not be restored. Previous tools retained at " + previous);
        }
      }
      throw replacementError;
    }
    saved = false;
  } finally {
    if (!saved) await rm(backup, { recursive: true, force: true, maxRetries: 3 });
  }
}

module.exports = { replaceWindowsTools };
