export type CompatTargetGlobal = Record<string, unknown>;

const SAFE_SLOT_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function buildSavesBaseUrl(gameId: string): string {
  return `/api/games/${encodeURIComponent(gameId)}/saves`;
}

export function buildSaveSlotUrl(gameId: string, slot: string): string {
  return `${buildSavesBaseUrl(gameId)}/${encodeURIComponent(slot)}`;
}

export function assertValidSlotName(slot: string): string {
  if (!SAFE_SLOT_PATTERN.test(slot)) {
    throw new Error(`Invalid save slot name: "${slot}"`);
  }
  return slot;
}

export function mvSavefileIdToSlot(savefileId: number | string): string {
  if (typeof savefileId === "string") {
    const trimmed = savefileId.trim();
    if (/^-?\d+$/.test(trimmed)) {
      return mvSavefileIdToSlot(Number(trimmed));
    }
    return assertValidSlotName(trimmed);
  }
  if (!Number.isFinite(savefileId) || !Number.isInteger(savefileId)) {
    throw new Error(`Invalid MV savefileId: ${String(savefileId)}`);
  }
  if (savefileId === -1) {
    return "config";
  }
  if (savefileId === 0) {
    return "global";
  }
  if (savefileId > 0) {
    return `file${savefileId}`;
  }
  return `neg${Math.abs(savefileId)}`;
}

export function mzSaveNameToSlot(saveName: string): string {
  const trimmed = saveName.trim();
  const prefixMatch = /^rmmzsave\.[^.]+\.(.+)$/.exec(trimmed);
  const candidate = prefixMatch?.[1] ?? trimmed;
  return assertValidSlotName(candidate);
}

interface EventTargetLike {
  addEventListener: (
    type: string,
    listener: () => void,
    options?: boolean | { capture?: boolean; once?: boolean },
  ) => void;
  removeEventListener: (
    type: string,
    listener: () => void,
    options?: boolean | { capture?: boolean },
  ) => void;
}

function getDocumentLike(
  targetGlobal: CompatTargetGlobal,
): EventTargetLike | null {
  const doc = targetGlobal.document;
  if (
    doc &&
    typeof doc === "object" &&
    typeof (doc as EventTargetLike).addEventListener === "function" &&
    typeof (doc as EventTargetLike).removeEventListener === "function"
  ) {
    return doc as EventTargetLike;
  }
  return null;
}

/**
 * Applies a patch immediately if the target runtime object is already defined,
 * otherwise listens for script `load` (capture phase) and `DOMContentLoaded`
 * events so the patch installs immediately after the core script defines it
 * and before plugins / `main.js` execute.
 */
export function registerDeferredPatch(
  targetGlobal: CompatTargetGlobal,
  isReady: () => boolean,
  apply: () => void,
): void {
  let applied = false;
  let doc: EventTargetLike | null = null;

  const tryApply = (): void => {
    if (applied || !isReady()) {
      return;
    }
    applied = true;
    if (doc) {
      doc.removeEventListener("load", tryApply, true);
      doc.removeEventListener("DOMContentLoaded", tryApply);
    }
    apply();
  };

  tryApply();
  if (applied) {
    return;
  }

  doc = getDocumentLike(targetGlobal);
  if (doc) {
    doc.addEventListener("load", tryApply, true);
    doc.addEventListener("DOMContentLoaded", tryApply);
  }
}
