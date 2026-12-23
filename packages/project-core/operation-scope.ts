import { AsyncLocalStorage } from "node:async_hooks";
import type { AssetRoot } from "./asset-roots";

// Carries a guard through asynchronous services without putting credentials,
// callbacks or paths in project history. UI and worker operations have no scope.
export const operationScope = new AsyncLocalStorage<{
  check: () => void;
  inputs?: AssetRoot[];
}>();
export function checkOperation() { operationScope.getStore()?.check(); }
