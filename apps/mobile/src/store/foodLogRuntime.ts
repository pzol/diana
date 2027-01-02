export type LoadedStateResult<S> =
  { status: "ok"; state: S; photosLoadFailed?: boolean } | { status: "empty" } | { status: "corrupt" };

export type FoodLogRuntimeDeps<S, R> = {
  readRaw: () => Promise<string | null>;
  writeRaw: (payload: string) => Promise<void>;
  parsePersistedState: (rawJson: unknown) => S | null;
  loadState?: () => Promise<LoadedStateResult<S>>;
  persistState?: (nextState: S) => Promise<void>;
  wipeState?: () => Promise<void>;
  createInitialState: () => S;
  applyServerSyncRecords: (
    state: S,
    records: readonly R[],
    pendingKeys: ReadonlySet<string>,
  ) => { state: S; appliedCount: number };
  syncWidget: (state: S) => void;
  shouldSyncWidget?: (prev: S, next: S) => boolean;
  enqueueStateDiff: (prev: S, next: S) => void;
  getState: () => S;
  setState: (state: S, options?: { loading?: boolean; photosLoadedCleanly?: boolean }) => void;
};

type PendingPreHydrationMutation<S, R> =
  | {
      kind: "commit";
      replayUpdater: (prev: S) => S;
      optimisticPrev: S;
      optimisticNext: S;
    }
  | {
      kind: "syncPull";
      records: R[];
      pendingKeys: Set<string>;
    };

export function createFoodLogRuntime<S, R>(deps: FoodLogRuntimeDeps<S, R>) {
  let hydratePromise: Promise<void> | null = null;
  let hydrated = false;
  let hydratedCleanly = false;
  let resetGeneration = 0;
  let resetting = false;
  let pendingPreHydrationMutations: PendingPreHydrationMutation<S, R>[] = [];
  let persistChain: Promise<void> = Promise.resolve();

  function persist(nextState: S) {
    if (deps.persistState) {
      const write = deps.persistState;
      persistChain = persistChain
        .then(() => write(nextState))
        .catch(() => {
          // Non-fatal storage error.
        });
      return;
    }
    const payload = JSON.stringify(nextState);
    persistChain = persistChain
      .then(() => deps.writeRaw(payload))
      .catch(() => {
        // Non-fatal storage error.
      });
  }

  function replayPendingPreHydrationMutations(baseState: S): {
    nextState: S;
    commitDiffs: { prev: S; next: S }[];
    hadMutations: boolean;
  } {
    if (pendingPreHydrationMutations.length === 0) {
      return { nextState: baseState, commitDiffs: [], hadMutations: false };
    }
    const queued = pendingPreHydrationMutations;
    pendingPreHydrationMutations = [];
    let nextState = baseState;
    const commitDiffs: { prev: S; next: S }[] = [];
    for (const mutation of queued) {
      if (mutation.kind === "commit") {
        const prev = nextState;
        nextState = mutation.replayUpdater(prev);
        commitDiffs.push({ prev, next: nextState });
      } else {
        const res = deps.applyServerSyncRecords(nextState, mutation.records, mutation.pendingKeys);
        if (res.appliedCount > 0 && res.state !== nextState) {
          nextState = res.state;
        }
      }
    }
    return { nextState, commitDiffs, hadMutations: true };
  }

  function finalizeFallbackHydration() {
    const queued = pendingPreHydrationMutations;
    pendingPreHydrationMutations = [];
    hydrated = true;
    hydratedCleanly = false;
    const currentState = deps.getState();
    deps.setState(currentState, { loading: false, photosLoadedCleanly: false });
    // Leave corrupted/unreadable disk storage untouched, but still push optimistic
    // pre-hydration edits to widgets and the outbound sync queue.
    deps.syncWidget(currentState);
    for (const mutation of queued) {
      if (mutation.kind === "commit") {
        deps.enqueueStateDiff(mutation.optimisticPrev, mutation.optimisticNext);
      }
    }
  }

  function hydrate(): Promise<void> {
    if (hydratePromise) return hydratePromise;
    const gen = resetGeneration;
    hydratePromise = (async () => {
      try {
        if (deps.loadState) {
          const loaded = await deps.loadState();
          if (gen !== resetGeneration) return;
          if (loaded.status === "ok") {
            const replayed = replayPendingPreHydrationMutations(loaded.state);
            hydrated = true;
            hydratedCleanly = true;
            deps.setState(replayed.nextState, {
              loading: false,
              photosLoadedCleanly: loaded.photosLoadFailed !== true,
            });
            if (replayed.hadMutations) {
              persist(replayed.nextState);
            }
            deps.syncWidget(replayed.nextState);
            for (const diff of replayed.commitDiffs) {
              deps.enqueueStateDiff(diff.prev, diff.next);
            }
            return;
          }
          if (loaded.status === "corrupt") {
            finalizeFallbackHydration();
            return;
          }
          const initial = deps.createInitialState();
          const replayed = replayPendingPreHydrationMutations(initial);
          hydrated = true;
          hydratedCleanly = true;
          deps.setState(replayed.nextState, { loading: false, photosLoadedCleanly: true });
          persist(replayed.nextState);
          deps.syncWidget(replayed.nextState);
          for (const diff of replayed.commitDiffs) {
            deps.enqueueStateDiff(diff.prev, diff.next);
          }
          return;
        }
        const raw = await deps.readRaw();
        if (gen !== resetGeneration) return;
        if (raw) {
          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(raw);
          } catch {
            // Corrupted JSON on disk: never overwrite raw storage with an empty state.
            finalizeFallbackHydration();
            return;
          }
          const recovered = deps.parsePersistedState(parsedJson);
          if (recovered) {
            const replayed = replayPendingPreHydrationMutations(recovered);
            hydrated = true;
            hydratedCleanly = true;
            deps.setState(replayed.nextState, { loading: false, photosLoadedCleanly: true });
            if (replayed.hadMutations) {
              persist(replayed.nextState);
            }
            deps.syncWidget(replayed.nextState);
            for (const diff of replayed.commitDiffs) {
              deps.enqueueStateDiff(diff.prev, diff.next);
            }
            return;
          }
          // Unrecognized non-object payload: leave storage untouched instead of wiping.
          finalizeFallbackHydration();
          return;
        }
        // Genuine first launch (no stored key): start completely empty.
        const initial = deps.createInitialState();
        const replayed = replayPendingPreHydrationMutations(initial);
        hydrated = true;
        hydratedCleanly = true;
        deps.setState(replayed.nextState, { loading: false, photosLoadedCleanly: true });
        persist(replayed.nextState);
        deps.syncWidget(replayed.nextState);
        for (const diff of replayed.commitDiffs) {
          deps.enqueueStateDiff(diff.prev, diff.next);
        }
      } catch {
        if (gen !== resetGeneration) return;
        finalizeFallbackHydration();
      }
    })();
    return hydratePromise;
  }

  function commit(updater: (prev: S) => S, replayUpdater: (prev: S) => S = updater): void {
    if (resetting) return;
    const prevState = deps.getState();
    const nextState = updater(prevState);
    if (nextState === prevState) return;
    if (!hydrated) {
      pendingPreHydrationMutations.push({
        kind: "commit",
        replayUpdater,
        optimisticPrev: prevState,
        optimisticNext: nextState,
      });
      deps.setState(nextState);
      void hydrate();
      return;
    }
    deps.setState(nextState, { loading: false });
    persist(nextState);
    if (!deps.shouldSyncWidget || deps.shouldSyncWidget(prevState, nextState)) {
      deps.syncWidget(nextState);
    }
    deps.enqueueStateDiff(prevState, nextState);
  }

  function applyPulledSyncRecords(records: readonly R[], pendingKeys: ReadonlySet<string>): number {
    if (resetting) return 0;
    if (!hydrated) {
      pendingPreHydrationMutations.push({
        kind: "syncPull",
        records: [...records],
        pendingKeys: new Set(pendingKeys),
      });
      void hydrate();
      const prevState = deps.getState();
      const { state: nextState, appliedCount } = deps.applyServerSyncRecords(prevState, records, pendingKeys);
      if (appliedCount === 0 || nextState === prevState) return 0;
      deps.setState(nextState);
      return appliedCount;
    }
    const prevState = deps.getState();
    const { state: nextState, appliedCount } = deps.applyServerSyncRecords(prevState, records, pendingKeys);
    if (appliedCount === 0 || nextState === prevState) return 0;
    deps.setState(nextState, { loading: false });
    persist(nextState);
    deps.syncWidget(nextState);
    return appliedCount;
  }

  async function resetStateWithoutSync(initialOverride?: S): Promise<void> {
    resetGeneration += 1;
    resetting = true;
    pendingPreHydrationMutations = [];
    const initial = initialOverride ?? deps.createInitialState();
    const wipeOp = persistChain.then(async () => {
      if (deps.wipeState) {
        await deps.wipeState();
        if (initialOverride && deps.persistState) {
          await deps.persistState(initial);
        }
      } else {
        await deps.writeRaw(JSON.stringify(initial));
      }
    });
    persistChain = wipeOp.catch(() => {
      // Keep persistChain resolved for future writes; wipeOp propagates to caller.
    });
    try {
      await wipeOp;
      hydrated = true;
      hydratedCleanly = true;
      hydratePromise = Promise.resolve();
      deps.setState(initial, { loading: false });
      deps.syncWidget(initial);
    } finally {
      resetting = false;
    }
  }

  return {
    hydrate,
    commit,
    applyPulledSyncRecords,
    resetStateWithoutSync,
    didHydrateCleanly: () => hydratedCleanly,
    waitForPersist: () => persistChain,
  };
}
