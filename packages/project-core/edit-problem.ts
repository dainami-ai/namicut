/** An edit the project refuses, with a message that is safe and useful to show to whoever sent it. */
export class EditProblem extends Error {}
export function problem(message: string): never { throw new EditProblem(message); }
