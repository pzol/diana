import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { COLOR_THEME_STORAGE_KEY, STORAGE_KEY, createAppearanceStore } from "./appearanceStore";
import { DEFAULT_COLOR_THEME } from "./tokens";

function makeMemoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("appearanceStore", () => {
  test("starts with loading=true, pref='system', and default colorTheme", () => {
    const store = createAppearanceStore(makeMemoryStorage());
    assert.deepEqual(store.getSnapshot(), {
      loading: true,
      pref: "system",
      colorTheme: DEFAULT_COLOR_THEME,
    });
  });

  test("hydrates both appearance preference and color theme from storage", async () => {
    const storage = makeMemoryStorage({
      [STORAGE_KEY]: "dark",
      [COLOR_THEME_STORAGE_KEY]: "indigo-blaze",
    });
    const store = createAppearanceStore(storage);
    let notifications = 0;
    const unsubscribe = store.subscribe(() => {
      notifications += 1;
    });

    await store.hydrate();
    unsubscribe();

    assert.equal(notifications, 1);
    assert.deepEqual(store.getSnapshot(), {
      loading: false,
      pref: "dark",
      colorTheme: "indigo-blaze",
    });
  });

  test("falls back to defaults when stored values are invalid or corrupted", async () => {
    const storage = makeMemoryStorage({
      [STORAGE_KEY]: "sepia",
      [COLOR_THEME_STORAGE_KEY]: "neon-pink",
    });
    const store = createAppearanceStore(storage);

    await store.hydrate();

    assert.deepEqual(store.getSnapshot(), {
      loading: false,
      pref: "system",
      colorTheme: DEFAULT_COLOR_THEME,
    });
  });

  test("persists set and setColorTheme independently and notifies subscribers", async () => {
    const storage = makeMemoryStorage();
    const store = createAppearanceStore(storage);
    const events: string[] = [];
    store.subscribe(() => {
      const s = store.getSnapshot();
      events.push(`${s.pref}:${s.colorTheme}`);
    });

    await store.set("light");
    assert.equal(storage.data.get(STORAGE_KEY), "light");
    assert.equal(storage.data.get(COLOR_THEME_STORAGE_KEY), undefined);

    await store.setColorTheme("obsidian-koi");
    assert.equal(storage.data.get(STORAGE_KEY), "light");
    assert.equal(storage.data.get(COLOR_THEME_STORAGE_KEY), "obsidian-koi");

    assert.deepEqual(store.getSnapshot(), {
      loading: false,
      pref: "light",
      colorTheme: "obsidian-koi",
    });
    assert.deepEqual(events, ["light:default", "light:obsidian-koi"]);
  });

  test("handles storage read and write errors gracefully", async () => {
    const failingStorage = {
      getItem: async () => {
        throw new Error("read failure");
      },
      setItem: async () => {
        throw new Error("write failure");
      },
    };
    const store = createAppearanceStore(failingStorage);

    await store.hydrate();
    assert.deepEqual(store.getSnapshot(), {
      loading: false,
      pref: "system",
      colorTheme: DEFAULT_COLOR_THEME,
    });

    await store.set("dark");
    await store.setColorTheme("fir-bonfire");
    assert.deepEqual(store.getSnapshot(), {
      loading: false,
      pref: "dark",
      colorTheme: "fir-bonfire",
    });
  });

  test("mutating pref before hydration completes preserves pref while still hydrating colorTheme", async () => {
    const prefRead = deferred<string | null>();
    const themeRead = deferred<string | null>();
    const store = createAppearanceStore({
      getItem: (key) => (key === STORAGE_KEY ? prefRead.promise : themeRead.promise),
      setItem: async () => {},
    });

    const hydrating = store.hydrate();
    await store.set("light");

    prefRead.resolve("dark");
    themeRead.resolve("koiai-ake");
    await hydrating;

    assert.deepEqual(store.getSnapshot(), {
      loading: false,
      pref: "light",
      colorTheme: "koiai-ake",
    });
  });

  test("mutating colorTheme before hydration completes preserves colorTheme while still hydrating pref", async () => {
    const prefRead = deferred<string | null>();
    const themeRead = deferred<string | null>();
    const store = createAppearanceStore({
      getItem: (key) => (key === STORAGE_KEY ? prefRead.promise : themeRead.promise),
      setItem: async () => {},
    });

    const hydrating = store.hydrate();
    await store.setColorTheme("wreath-wood");

    prefRead.resolve("dark");
    themeRead.resolve("indigo-blaze");
    await hydrating;

    assert.deepEqual(store.getSnapshot(), {
      loading: false,
      pref: "dark",
      colorTheme: "wreath-wood",
    });
  });

  test("mutating both fields before hydration completes prevents hydration from overwriting either", async () => {
    const prefRead = deferred<string | null>();
    const themeRead = deferred<string | null>();
    const store = createAppearanceStore({
      getItem: (key) => (key === STORAGE_KEY ? prefRead.promise : themeRead.promise),
      setItem: async () => {},
    });

    const hydrating = store.hydrate();
    await store.set("light");
    await store.setColorTheme("fir-bonfire");

    let extraEmits = 0;
    store.subscribe(() => {
      extraEmits += 1;
    });

    prefRead.resolve("dark");
    themeRead.resolve("obsidian-koi");
    await hydrating;

    assert.equal(extraEmits, 0);
    assert.deepEqual(store.getSnapshot(), {
      loading: false,
      pref: "light",
      colorTheme: "fir-bonfire",
    });
  });
});
