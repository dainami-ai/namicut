const { mkdtemp, rename, rm } = require("node:fs/promises");
const path = require("node:path");

async function replaceWindowsTools(output, target, move = rename) {
  // Windows can briefly hold a handle after the executable version probes.
  async function relocate(from, to) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await move(from, to);
      } catch (error) {
        if (attempt >= 3 || !["EPERM", "EBUSY"].includes(error.code)) throw error;
        await require("node:timers/promises").setTimeout(100 * 2 ** attempt);
      }
    }
  }
  // A failed rollback must survive cleanup of the download directory.
  const backup = await mkdtemp(path.join(path.dirname(target), ".windows-backup-"));
  const previous = path.join(backup, "previous");
  let saved = false;
  try {
    try {
      await relocate(target, previous);
      saved = true;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    try {
      await relocate(output, target);
    } catch (replacementError) {
      if (saved) {
        try {
          await relocate(previous, target);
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
