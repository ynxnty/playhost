import type { CompatRuntimeConfig } from "@playhost/contract";
import {
  buildSaveSlotUrl,
  buildSavesBaseUrl,
  type CompatTargetGlobal,
  mvSavefileIdToSlot,
  registerDeferredPatch,
} from "./api";

interface SyncXhrLike {
  open: (method: string, url: string, async: boolean) => void;
  setRequestHeader: (name: string, value: string) => void;
  send: (body?: string | null) => void;
  status: number;
  responseText: string;
}

type SyncXhrCtor = new () => SyncXhrLike;

function getXhrCtor(targetGlobal: CompatTargetGlobal): SyncXhrCtor {
  const ctor =
    (targetGlobal.XMLHttpRequest as SyncXhrCtor | undefined) ??
    (globalThis as unknown as CompatTargetGlobal).XMLHttpRequest;
  if (typeof ctor !== "function") {
    throw new Error("XMLHttpRequest is required for MV host save bridge");
  }
  return ctor as SyncXhrCtor;
}

function sendSyncRequest(
  targetGlobal: CompatTargetGlobal,
  method: "GET" | "PUT",
  url: string,
  body?: string,
): SyncXhrLike {
  const Xhr = getXhrCtor(targetGlobal);
  const xhr = new Xhr();
  xhr.open(method, url, false);
  if (body !== undefined) {
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.send(body);
  } else {
    xhr.send();
  }
  return xhr;
}

function patchMvStorageManager(
  config: CompatRuntimeConfig,
  targetGlobal: CompatTargetGlobal,
): void {
  const storageManager = targetGlobal.StorageManager as
    | Record<string, unknown>
    | undefined;
  if (!storageManager) {
    return;
  }

  const baseUrl = buildSavesBaseUrl(config.gameId);
  let knownSlots: Set<string> | null = null;

  const refreshSlotCache = (): Set<string> => {
    const xhr = sendSyncRequest(targetGlobal, "GET", baseUrl);
    if (xhr.status < 200 || xhr.status >= 300) {
      throw new Error(`Failed to list host save slots (HTTP ${xhr.status})`);
    }
    const parsed = JSON.parse(xhr.responseText) as { slots?: unknown };
    const next = new Set<string>();
    if (Array.isArray(parsed.slots)) {
      for (const slot of parsed.slots) {
        if (typeof slot === "string") {
          next.add(slot);
        }
      }
    }
    knownSlots = next;
    return next;
  };

  const saveToHost = (savefileId: number | string, json: string): void => {
    const slot = mvSavefileIdToSlot(savefileId);
    const xhr = sendSyncRequest(
      targetGlobal,
      "PUT",
      buildSaveSlotUrl(config.gameId, slot),
      JSON.stringify({ data: json }),
    );
    if (xhr.status < 200 || xhr.status >= 300) {
      throw new Error(
        `Failed to save slot "${slot}" to host (HTTP ${xhr.status})`,
      );
    }
    if (knownSlots !== null) {
      knownSlots.add(slot);
    }
  };

  const loadFromHost = (savefileId: number | string): string | null => {
    const slot = mvSavefileIdToSlot(savefileId);
    if (slot === "global") {
      // Refresh slot cache during DataManager.loadGlobalInfo() so subsequent
      // exists(1..N) checks do not issue one synchronous request per slot.
      refreshSlotCache();
    }
    const xhr = sendSyncRequest(
      targetGlobal,
      "GET",
      buildSaveSlotUrl(config.gameId, slot),
    );
    if (xhr.status === 404) {
      return null;
    }
    if (xhr.status < 200 || xhr.status >= 300) {
      throw new Error(
        `Failed to load slot "${slot}" from host (HTTP ${xhr.status})`,
      );
    }
    const parsed = JSON.parse(xhr.responseText) as { data?: unknown };
    return typeof parsed.data === "string" ? parsed.data : null;
  };

  const existsOnHost = (savefileId: number | string): boolean => {
    const slot = mvSavefileIdToSlot(savefileId);
    const slots = knownSlots ?? refreshSlotCache();
    return slots.has(slot);
  };

  const noOp = (): void => {
    // Host writes are atomic temp+rename and saves are never deleted (R0003-4).
  };

  storageManager.isLocalMode = () => false;
  storageManager.save = (savefileId: number | string, json: string) => {
    saveToHost(savefileId, json);
  };
  storageManager.load = (savefileId: number | string) =>
    loadFromHost(savefileId);
  storageManager.exists = (savefileId: number | string) =>
    existsOnHost(savefileId);
  storageManager.remove = noOp;
  storageManager.backup = noOp;
  storageManager.cleanBackup = noOp;
  storageManager.restoreBackup = noOp;
  storageManager.backupExists = () => false;

  // Redirect all internal MV web/local helpers so no code path touches browser storage or fs.
  storageManager.saveToWebStorage = (
    savefileId: number | string,
    json: string,
  ) => {
    saveToHost(savefileId, json);
  };
  storageManager.loadFromWebStorage = (savefileId: number | string) =>
    loadFromHost(savefileId);
  storageManager.webStorageExists = (savefileId: number | string) =>
    existsOnHost(savefileId);
  storageManager.removeWebStorage = noOp;
  storageManager.loadFromWebStorageBackup = () => null;
  storageManager.webStorageBackupExists = () => false;

  storageManager.saveToLocalFile = (
    savefileId: number | string,
    json: string,
  ) => {
    saveToHost(savefileId, json);
  };
  storageManager.loadFromLocalFile = (savefileId: number | string) =>
    loadFromHost(savefileId);
  storageManager.loadFromLocalBackupFile = () => null;
  storageManager.localFileExists = (savefileId: number | string) =>
    existsOnHost(savefileId);
  storageManager.localFileBackupExists = () => false;
  storageManager.removeLocalFile = noOp;
}

export function applyMvStoragePatch(
  config: CompatRuntimeConfig,
  targetGlobal: CompatTargetGlobal = globalThis as unknown as CompatTargetGlobal,
): void {
  registerDeferredPatch(
    targetGlobal,
    () => {
      const sm = targetGlobal.StorageManager;
      if (typeof sm !== "function") {
        return false;
      }
      const smObj = sm as unknown as Record<string, unknown>;
      return (
        typeof smObj.save === "function" &&
        typeof smObj.load === "function" &&
        typeof smObj.webStorageKey === "function"
      );
    },
    () => patchMvStorageManager(config, targetGlobal),
  );
}
