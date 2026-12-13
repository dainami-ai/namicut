/**
 * One recording at a time. `take` claims the recorder before the first await (it throws when one is already running
 * or starting), so a double Start can't launch two; when preparing fails the claim is given back.
 */
export async function startExclusive<T>(take: () => void, giveBack: () => void, prepare: () => Promise<T>): Promise<T> {
  take();
  try {
    return await prepare();
  } catch (e) {
    giveBack();
    throw e;
  }
}
