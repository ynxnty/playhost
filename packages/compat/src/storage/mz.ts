import type { CompatRuntimeConfig } from "@playhost/contract";
import {
  buildSaveSlotUrl,
  buildSavesBaseUrl,
  type CompatTargetGlobal,
  mzSaveNameToSlot,
  registerDeferredPatch,
} from "./api";

type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    credentials?: "same-origin" | "include" | "omit";
    cache?: "no-store" | "default";
  },
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

function getFetch(targetGlobal: CompatTargetGlobal): FetchLike {
  const fn =
    (targetGlobal.fetch as FetchLike | undefined) ??
    (globalThis as unknown as CompatTargetGlobal).fetch;
  if (typeof fn !== "function") {
    throw new Error("fetch is required for MZ host save bridge");
  }
  return fn as FetchLike;
}

function createMzHostBridge(
  config: CompatRuntimeConfig,
  targetGlobal: CompatTargetGlobal,
) {
  const baseUrl = buildSavesBaseUrl(config.gameId);
  let forageKeys: string[] = [];

  const listSlots = async (): Promise<string[]> => {
    const fetchFn = getFetch(targetGlobal);
    const res = await fetchFn(baseUrl, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Failed to list host save slots (HTTP ${res.status})`);
    }
    const parsed = (await res.json()) as { slots?: unknown };
    const slots = Array.isArray(parsed.slots)
      ? parsed.slots.filter((s): s is string => typeof s === "string")
      : [];
    forageKeys = [...slots];
    return slots;
  };

  const saveSlot = async (saveName: string, data: string): Promise<void> => {
    const slot = mzSaveNameToSlot(saveName);
    const fetchFn = getFetch(targetGlobal);
    const res = await fetchFn(buildSaveSlotUrl(config.gameId, slot), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data }),
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(
        `Failed to save slot "${slot}" to host (HTTP ${res.status})`,
      );
    }
    if (!forageKeys.includes(slot)) {
      forageKeys.push(slot);
    }
  };

  const loadSlot = async (saveName: string): Promise<string | null> => {
    const slot = mzSaveNameToSlot(saveName);
    const fetchFn = getFetch(targetGlobal);
    const res = await fetchFn(buildSaveSlotUrl(config.gameId, slot), {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new Error(
        `Failed to load slot "${slot}" from host (HTTP ${res.status})`,
      );
    }
    const parsed = (await res.json()) as { data?: unknown };
    return typeof parsed.data === "string" ? parsed.data : null;
  };

  const hasSlot = (saveName: string): boolean => {
    const slot = mzSaveNameToSlot(saveName);
    return forageKeys.includes(slot);
  };

  return {
    listSlots,
    saveSlot,
    loadSlot,
    hasSlot,
    getKeys: () => [...forageKeys],
  };
}

function patchMzStorageManager(
  bridge: ReturnType<typeof createMzHostBridge>,
  targetGlobal: CompatTargetGlobal,
): void {
  const storageManager = targetGlobal.StorageManager as
    | Record<string, unknown>
    | undefined;
  if (!storageManager) {
    return;
  }

  let keysUpdated = false;
  const noOp = async (): Promise<void> => {
    // Saves on host are never deleted by compat patches (R0003-4).
  };

  const syncForageKeys = (): string[] => {
    const keys = bridge.getKeys();
    storageManager._forageKeys = keys;
    return keys;
  };
  const saveAndSync = async (saveName: string, zip: string): Promise<void> => {
    await bridge.saveSlot(saveName, zip);
    syncForageKeys();
  };

  storageManager.isLocalMode = () => false;
  storageManager.saveZip = saveAndSync;
  storageManager.loadZip = (saveName: string) => bridge.loadSlot(saveName);
  storageManager.saveToForage = saveAndSync;
  storageManager.loadFromForage = (saveName: string) =>
    bridge.loadSlot(saveName);
  storageManager.removeForage = noOp;
  storageManager.remove = noOp;
  storageManager.exists = (saveName: string) => bridge.hasSlot(saveName);
  storageManager.forageExists = (saveName: string) => bridge.hasSlot(saveName);
  storageManager.updateForageKeys = async () => {
    keysUpdated = false;
    await bridge.listSlots();
    const keys = syncForageKeys();
    keysUpdated = true;
    return keys;
  };
  storageManager.forageKeysUpdated = () => keysUpdated;
  storageManager.saveToLocalFile = saveAndSync;
  storageManager.loadFromLocalFile = (saveName: string) =>
    bridge.loadSlot(saveName);
  storageManager.localFileExists = (saveName: string) =>
    bridge.hasSlot(saveName);
  storageManager.removeLocalFile = noOp;
}

function patchLocalForage(
  bridge: ReturnType<typeof createMzHostBridge>,
  targetGlobal: CompatTargetGlobal,
): void {
  const lf = targetGlobal.localforage as Record<string, unknown> | undefined;
  if (!lf) {
    return;
  }
  const noOp = async (): Promise<void> => {
    // Host saves are never deleted by compat patches (R0003-4).
  };
  lf.setItem = async (key: string, value: string) => {
    await bridge.saveSlot(key, value);
    return value;
  };
  lf.getItem = (key: string) => bridge.loadSlot(key);
  lf.keys = () => bridge.listSlots();
  lf.length = async () => (await bridge.listSlots()).length;
  lf.key = async (index: number) => {
    const keys = await bridge.listSlots();
    return keys[index] ?? null;
  };
  lf.iterate = async (
    iteratee: (
      value: string | null,
      key: string,
      iterationNumber: number,
    ) => unknown,
  ) => {
    const keys = await bridge.listSlots();
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      if (!k) continue;
      const value = await bridge.loadSlot(k);
      const result = iteratee(value, k, i + 1);
      if (result !== undefined) {
        return result;
      }
    }
    return undefined;
  };
  lf.removeItem = noOp;
  lf.clear = noOp;
  lf.dropInstance = noOp;
  lf.setDriver = async () => undefined;
  lf.config = () => false;
  lf.createInstance = () => lf;
}

export function applyMzStoragePatch(
  config: CompatRuntimeConfig,
  targetGlobal: CompatTargetGlobal = globalThis as unknown as CompatTargetGlobal,
): void {
  const bridge = createMzHostBridge(config, targetGlobal);

  registerDeferredPatch(
    targetGlobal,
    () => {
      const sm = targetGlobal.StorageManager;
      if (typeof sm !== "function") {
        return false;
      }
      const smObj = sm as unknown as Record<string, unknown>;
      return (
        typeof smObj.saveZip === "function" &&
        typeof smObj.loadZip === "function"
      );
    },
    () => patchMzStorageManager(bridge, targetGlobal),
  );
  registerDeferredPatch(
    targetGlobal,
    () =>
      Boolean(
        targetGlobal.localforage &&
          typeof targetGlobal.localforage === "object",
      ),
    () => patchLocalForage(bridge, targetGlobal),
  );
}
