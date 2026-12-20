import { describe, expect, test } from "bun:test";
import { applyStoragePatch } from "./index";

function makeStorageManagerStub(
  methods: Record<string, unknown> = {},
): Record<string, unknown> {
  const fn = function StorageManager() {} as unknown as Record<string, unknown>;
  Object.assign(fn, methods);
  return fn;
}

const MV_METHODS = { save() {}, load() {}, webStorageKey() {} };
const MZ_METHODS = { saveZip() {}, loadZip() {} };

describe("compat/storage MV bridge", () => {
  test("redirects StorageManager save/load/exists to sync XHR and caches slots on load(0)", () => {
    const store = new Map<string, string>();
    const requests: Array<{ method: string; url: string; async: boolean }> = [];

    class MockXhr {
      method = "";
      url = "";
      status = 200;
      responseText = "";
      open(method: string, url: string, async: boolean) {
        this.method = method;
        this.url = url;
        this.async = async;
        requests.push({ method, url, async });
      }
      async = false;
      setRequestHeader() {}
      send(body?: string | null) {
        if (this.method === "GET" && this.url.endsWith("/saves")) {
          this.status = 200;
          this.responseText = JSON.stringify({
            slots: Array.from(store.keys()).sort(),
          });
          return;
        }
        const slot = decodeURIComponent(this.url.split("/").pop() ?? "");
        if (this.method === "PUT") {
          const parsed = JSON.parse(body ?? "{}") as { data: string };
          store.set(slot, parsed.data);
          this.status = 200;
          this.responseText = JSON.stringify({
            slot,
            updatedAt: "2026-12-20T00:00:00.000Z",
          });
          return;
        }
        if (this.method === "GET") {
          const data = store.get(slot);
          if (data === undefined) {
            this.status = 404;
            this.responseText = JSON.stringify({ error: "save_not_found" });
            return;
          }
          this.status = 200;
          this.responseText = JSON.stringify({
            slot,
            data,
            updatedAt: "2026-12-20T00:00:00.000Z",
          });
        }
      }
    }

    const storageManager = makeStorageManagerStub(MV_METHODS);
    const targetGlobal: Record<string, unknown> = {
      XMLHttpRequest: MockXhr,
      StorageManager: storageManager,
    };

    applyStoragePatch({ gameId: "mv_game_0001", engine: "mv" }, targetGlobal);

    const sm = storageManager as Record<
      string,
      (...args: unknown[]) => unknown
    >;
    expect(sm.isLocalMode?.()).toBe(false);

    sm.save?.(1, '{"var1":42}');
    sm.save?.(0, "[null,{}]");
    expect(store.get("file1")).toBe('{"var1":42}');
    expect(store.get("global")).toBe("[null,{}]");

    // load(0) refreshes slot cache so subsequent exists(1..20) do not hit the network.
    requests.length = 0;
    expect(sm.load?.(0)).toBe("[null,{}]");
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      "GET /api/games/mv_game_0001/saves",
      "GET /api/games/mv_game_0001/saves/global",
    ]);
    expect(requests.every((r) => r.async === false)).toBe(true);

    expect(sm.exists?.(1)).toBe(true);
    expect(sm.exists?.(2)).toBe(false);
    expect(requests.length).toBe(2);

    expect(sm.load?.(1)).toBe('{"var1":42}');
    expect(sm.load?.(9)).toBeNull();

    // remove / backup do not delete host saves (R0003-4).
    sm.remove?.(1);
    sm.backup?.(1);
    sm.cleanBackup?.(1);
    expect(store.has("file1")).toBe(true);
  });

  test("throws on save failure without touching browser storage", () => {
    class FailingXhr {
      status = 503;
      responseText = "";
      open() {}
      setRequestHeader() {}
      send() {}
    }

    const storageManager = makeStorageManagerStub(MV_METHODS);
    const targetGlobal: Record<string, unknown> = {
      XMLHttpRequest: FailingXhr,
      StorageManager: storageManager,
    };

    applyStoragePatch({ gameId: "mv_game_0001", engine: "mv" }, targetGlobal);

    const sm = storageManager as Record<
      string,
      (...args: unknown[]) => unknown
    >;
    expect(() => sm.save?.(1, '{"a":1}')).toThrow();
    expect(() => sm.load?.(1)).toThrow();
  });

  test("defers patching until script load event fires", () => {
    const listeners = new Map<string, Set<() => void>>();
    const doc = {
      addEventListener(type: string, fn: () => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener(type: string, fn: () => void) {
        listeners.get(type)?.delete(fn);
      },
    };
    const targetGlobal: Record<string, unknown> = { document: doc };

    applyStoragePatch({ gameId: "mv_game_0001", engine: "mv" }, targetGlobal);
    expect(listeners.get("load")?.size).toBe(1);

    const storageManager = makeStorageManagerStub(MV_METHODS);
    targetGlobal.StorageManager = storageManager;
    for (const fn of [...(listeners.get("load") ?? [])]) {
      fn();
    }

    expect(listeners.get("load")?.size).toBe(0);
    expect(
      (storageManager as Record<string, () => unknown>).isLocalMode?.(),
    ).toBe(false);
  });

  test("ignores browser built-in StorageManager until MV StorageManager loads", () => {
    const listeners = new Map<string, Set<() => void>>();
    const doc = {
      addEventListener(type: string, fn: () => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener(type: string, fn: () => void) {
        listeners.get(type)?.delete(fn);
      },
    };
    const nativeStub = makeStorageManagerStub();
    const targetGlobal: Record<string, unknown> = {
      document: doc,
      StorageManager: nativeStub,
    };

    applyStoragePatch({ gameId: "mv_game_0001", engine: "mv" }, targetGlobal);
    // Built-in Web API constructor lacks MV static methods, so patch must stay deferred.
    expect(nativeStub.isLocalMode).toBeUndefined();
    expect(listeners.get("load")?.size).toBe(1);

    const mvStorageManager = makeStorageManagerStub(MV_METHODS);
    targetGlobal.StorageManager = mvStorageManager;
    for (const fn of [...(listeners.get("load") ?? [])]) {
      fn();
    }

    expect(listeners.get("load")?.size).toBe(0);
    expect(
      (mvStorageManager as Record<string, () => unknown>).isLocalMode?.(),
    ).toBe(false);
  });
});

describe("compat/storage MZ bridge", () => {
  test("redirects StorageManager and localforage to fetch and rejects on failure", async () => {
    const store = new Map<string, string>();
    let failMode = false;

    const mockFetch = async (
      url: string,
      init?: { method?: string; body?: string },
    ) => {
      if (failMode) {
        return { ok: false, status: 500, json: async () => ({}) };
      }
      if ((init?.method ?? "GET") === "GET" && url.endsWith("/saves")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ slots: Array.from(store.keys()).sort() }),
        };
      }
      const slot = decodeURIComponent(url.split("/").pop() ?? "");
      if (init?.method === "PUT") {
        const parsed = JSON.parse(init.body ?? "{}") as { data: string };
        store.set(slot, parsed.data);
        return { ok: true, status: 200, json: async () => ({ slot }) };
      }
      const data = store.get(slot);
      if (data === undefined) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      return { ok: true, status: 200, json: async () => ({ slot, data }) };
    };

    const storageManager = makeStorageManagerStub(MZ_METHODS);
    const localforage: Record<string, unknown> = {};
    const targetGlobal: Record<string, unknown> = {
      fetch: mockFetch,
      StorageManager: storageManager,
      localforage,
    };

    applyStoragePatch({ gameId: "mz_game_0001", engine: "mz" }, targetGlobal);

    const sm = storageManager as Record<
      string,
      (...args: unknown[]) => unknown
    >;
    const lf = localforage as Record<string, (...args: unknown[]) => unknown>;

    expect(sm.isLocalMode?.()).toBe(false);
    await sm.saveZip?.("file1", "zip-data-1");
    await lf.setItem?.("rmmzsave.99.config", "cfg-data");
    expect(store.get("file1")).toBe("zip-data-1");
    expect(store.get("config")).toBe("cfg-data");

    await sm.updateForageKeys?.();
    expect(sm.forageKeysUpdated?.()).toBe(true);
    expect(sm.forageExists?.("file1")).toBe(true);
    expect(sm.forageExists?.("file2")).toBe(false);
    expect(await sm.loadZip?.("file1")).toBe("zip-data-1");
    expect(await lf.getItem?.("rmmzsave.99.config")).toBe("cfg-data");
    expect(await lf.keys?.()).toEqual(["config", "file1"]);

    await sm.removeForage?.("file1");
    await lf.removeItem?.("file1");
    await lf.clear?.();
    await lf.dropInstance?.();
    expect(store.has("file1")).toBe(true);
    expect(await lf.length?.()).toBe(2);
    expect(await lf.key?.(0)).toBe("config");
    expect(lf.config?.({ driver: "localStorage" })).toBe(false);
    expect(lf.createInstance?.()).toBe(lf);
    expect(Array.isArray(storageManager._forageKeys)).toBe(true);

    // saveZip keeps _forageKeys synchronized without waiting for updateForageKeys().
    await sm.saveZip?.("file3", "zip-data-3");
    expect(storageManager._forageKeys).toContain("file3");

    failMode = true;
    await expect(sm.saveZip?.("file2", "fail")).rejects.toThrow();
  });

  test("ignores browser built-in StorageManager until MZ StorageManager loads", () => {
    const listeners = new Map<string, Set<() => void>>();
    const doc = {
      addEventListener(type: string, fn: () => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener(type: string, fn: () => void) {
        listeners.get(type)?.delete(fn);
      },
    };
    const nativeStub = makeStorageManagerStub();
    const targetGlobal: Record<string, unknown> = {
      document: doc,
      StorageManager: nativeStub,
      fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    };

    applyStoragePatch({ gameId: "mz_game_0001", engine: "mz" }, targetGlobal);
    expect(nativeStub.saveZip).toBeUndefined();

    const mzStub = makeStorageManagerStub(MZ_METHODS);
    targetGlobal.StorageManager = mzStub;
    for (const fn of [...(listeners.get("load") ?? [])]) {
      fn();
    }
    expect((mzStub as Record<string, () => unknown>).isLocalMode?.()).toBe(
      false,
    );
  });
});
