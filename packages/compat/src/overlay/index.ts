import type { CompatRuntimeConfig } from "@playhost/contract";

export const OVERLAY_HOST_ID = "playhost-overlay-root";
export const OVERLAY_PANEL_ID = "playhost-overlay-panel";
export const LIBRARY_URL = "/";

const POINTER_AND_CLICK_EVENTS = [
  "mousedown",
  "mousemove",
  "mouseup",
  "wheel",
  "touchstart",
  "touchmove",
  "touchend",
  "touchcancel",
  "pointerdown",
  "pointermove",
  "pointerup",
  "pointercancel",
  "click",
  "dblclick",
  "contextmenu",
] as const;

export interface OverlayEventLike {
  type?: string;
  key?: string;
  stopPropagation(): void;
  preventDefault(): void;
}

export interface OverlayShadowRootLike {
  appendChild<T>(child: T): T;
}

export interface OverlayElementLike {
  id: string;
  className: string;
  textContent: string | null;
  hidden: boolean;
  style: { cssText: string };
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  appendChild<T>(child: T): T;
  addEventListener(
    type: string,
    listener: (event: OverlayEventLike) => void,
    options?: boolean | { once?: boolean; capture?: boolean },
  ): void;
  blur?(): void;
  attachShadow?(init: { mode: "open" | "closed" }): OverlayShadowRootLike;
}

export interface OverlayDocumentLike {
  body: OverlayElementLike | null;
  documentElement: OverlayElementLike | null;
  readyState?: string;
  createElement(tagName: string): OverlayElementLike;
  getElementById?(id: string): OverlayElementLike | null;
  addEventListener?(
    type: string,
    listener: (event: OverlayEventLike) => void,
    options?: boolean | { once?: boolean; capture?: boolean },
  ): void;
}

export interface OverlayLocationLike {
  href: string;
  assign?(url: string): void;
}

export interface OverlayTargetGlobal {
  document?: OverlayDocumentLike;
  location?: OverlayLocationLike;
  addEventListener?(
    type: string,
    listener: (event: OverlayEventLike) => void,
    options?: boolean | { once?: boolean; capture?: boolean },
  ): void;
  [key: string]: unknown;
}

interface OverlayState {
  scheduled: boolean;
  mounted: boolean;
}

const overlayStates = new WeakMap<OverlayDocumentLike, OverlayState>();

const HOST_LAYOUT_DECLARATIONS = [
  "all: initial;",
  "position: fixed !important;",
  "top: 0 !important;",
  "right: 0 !important;",
  "bottom: 0 !important;",
  "left: 0 !important;",
  "width: 100% !important;",
  "height: 100% !important;",
  "pointer-events: none !important;",
  "z-index: 2147483647 !important;",
  "margin: 0 !important;",
  "padding: 0 !important;",
  "border: 0 !important;",
  "background: transparent !important;",
].join(" ");

function buildComponentCss(scopePrefix: string): string {
  const s = (selector: string): string =>
    scopePrefix ? `${scopePrefix} ${selector}` : selector;

  return [
    `${s(".ph-anchor")} {`,
    "  position: fixed;",
    "  top: max(12px, env(safe-area-inset-top));",
    "  right: max(12px, env(safe-area-inset-right));",
    "  z-index: 2147483647;",
    "  pointer-events: none;",
    "  display: flex;",
    "  flex-direction: column;",
    "  align-items: flex-end;",
    "  gap: 8px;",
    '  font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Hiragino Kaku Gothic ProN", sans-serif;',
    "  box-sizing: border-box;",
    "}",
    `${s(".ph-toggle")} {`,
    "  pointer-events: auto;",
    "  min-width: 44px;",
    "  min-height: 44px;",
    "  padding: 0 12px;",
    "  border-radius: 9999px;",
    "  border: 1px solid rgba(255,255,255,0.22);",
    "  background: rgba(18,18,22,0.72);",
    "  color: #f4f4f5;",
    "  font-size: 18px;",
    "  line-height: 1;",
    "  display: inline-flex;",
    "  align-items: center;",
    "  justify-content: center;",
    "  cursor: pointer;",
    "  opacity: 0.45;",
    "  transition: opacity 150ms ease, background 150ms ease;",
    "  touch-action: manipulation;",
    "  -webkit-tap-highlight-color: transparent;",
    "  user-select: none;",
    "  -webkit-user-select: none;",
    "}",
    `${s(".ph-toggle:hover")}, ${s(".ph-toggle:focus-visible")}, ${s('.ph-toggle[aria-expanded="true"]')} {`,
    "  opacity: 0.96;",
    "  background: rgba(18,18,22,0.92);",
    "}",
    `${s(".ph-panel")} {`,
    "  pointer-events: auto;",
    "  display: flex;",
    "  flex-direction: column;",
    "  gap: 6px;",
    "  min-width: 180px;",
    "  padding: 8px;",
    "  border-radius: 12px;",
    "  border: 1px solid rgba(255,255,255,0.18);",
    "  background: rgba(18,18,22,0.94);",
    "  color: #f4f4f5;",
    "  box-shadow: 0 8px 24px rgba(0,0,0,0.45);",
    "  touch-action: manipulation;",
    "}",
    `${s(".ph-panel[hidden]")} { display: none; }`,
    `${s(".ph-btn")} {`,
    "  min-height: 44px;",
    "  width: 100%;",
    "  padding: 8px 14px;",
    "  border-radius: 8px;",
    "  border: 1px solid rgba(255,255,255,0.14);",
    "  background: rgba(255,255,255,0.08);",
    "  color: #f4f4f5;",
    "  font-size: 14px;",
    "  font-weight: 600;",
    "  text-align: center;",
    "  cursor: pointer;",
    "  touch-action: manipulation;",
    "  -webkit-tap-highlight-color: transparent;",
    "  user-select: none;",
    "  -webkit-user-select: none;",
    "}",
    `${s(".ph-btn-primary")} {`,
    "  background: rgba(59,130,246,0.9);",
    "  border-color: rgba(147,197,253,0.4);",
    "  color: #ffffff;",
    "}",
    `${s(".ph-btn:active")} { transform: scale(0.98); }`,
  ].join("\n");
}

// Declare host positioning/z-index inside CSS with !important rather than inline
// style.zIndex so RPG Maker MV/MZ's Graphics._modifyExistingElements() cannot zero it.
const SHADOW_OVERLAY_CSS = [
  `:host { ${HOST_LAYOUT_DECLARATIONS} }`,
  buildComponentCss(""),
].join("\n");

const FALLBACK_OVERLAY_CSS = [
  `#${OVERLAY_HOST_ID} { ${HOST_LAYOUT_DECLARATIONS} }`,
  buildComponentCss(`#${OVERLAY_HOST_ID}`),
].join("\n");

function isolateControlEvents(
  el: OverlayElementLike,
  onEscape: () => void,
): void {
  const stopOnly = (event: OverlayEventLike): void => {
    event.stopPropagation();
  };

  for (const eventType of POINTER_AND_CLICK_EVENTS) {
    // Bubble-phase stopPropagation only; never call preventDefault so iPad Safari still emits click.
    el.addEventListener(eventType, stopOnly);
  }

  el.addEventListener("keydown", (event: OverlayEventLike): void => {
    event.stopPropagation();
    if (event.key === "Escape") {
      onEscape();
    }
  });
  el.addEventListener("keypress", stopOnly);
  el.addEventListener("keyup", stopOnly);
}

function mountOverlay(
  doc: OverlayDocumentLike,
  targetGlobal: OverlayTargetGlobal,
  state: OverlayState,
): void {
  if (state.mounted || doc.getElementById?.(OVERLAY_HOST_ID)) {
    state.mounted = true;
    return;
  }

  const mountTarget = doc.body ?? doc.documentElement;
  if (!mountTarget) {
    return;
  }

  const host = doc.createElement("div");
  host.id = OVERLAY_HOST_ID;
  host.setAttribute("data-playhost-overlay", "true");

  const hasShadowDom = typeof host.attachShadow === "function";
  const root: OverlayShadowRootLike | OverlayElementLike = hasShadowDom
    ? (host.attachShadow?.({ mode: "open" }) ?? host)
    : host;

  const styleEl = doc.createElement("style");
  styleEl.textContent = hasShadowDom
    ? SHADOW_OVERLAY_CSS
    : FALLBACK_OVERLAY_CSS;

  const anchor = doc.createElement("div");
  anchor.className = "ph-anchor";

  const toggleButton = doc.createElement("button");
  toggleButton.setAttribute("type", "button");
  toggleButton.className = "ph-toggle";
  toggleButton.setAttribute("data-playhost-action", "toggle");
  toggleButton.setAttribute("aria-label", "PlayHost メニュー");
  toggleButton.setAttribute("aria-expanded", "false");
  toggleButton.setAttribute("aria-controls", OVERLAY_PANEL_ID);
  toggleButton.textContent = "≡";

  const panel = doc.createElement("div");
  panel.id = OVERLAY_PANEL_ID;
  panel.className = "ph-panel";
  panel.setAttribute("data-playhost-panel", "true");
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-label", "PlayHost メニュー項目");
  panel.hidden = true;

  const returnButton = doc.createElement("button");
  returnButton.setAttribute("type", "button");
  returnButton.className = "ph-btn ph-btn-primary";
  returnButton.setAttribute("data-playhost-action", "return-library");
  returnButton.textContent = "ライブラリへ戻る";

  const closeButton = doc.createElement("button");
  closeButton.setAttribute("type", "button");
  closeButton.className = "ph-btn";
  closeButton.setAttribute("data-playhost-action", "close");
  closeButton.textContent = "閉じる";

  let isOpen = false;
  const setOpen = (open: boolean): void => {
    isOpen = open;
    panel.hidden = !open;
    toggleButton.setAttribute("aria-expanded", String(open));
  };

  const closeAndBlur = (): void => {
    setOpen(false);
    returnButton.blur?.();
    closeButton.blur?.();
    toggleButton.blur?.();
  };

  isolateControlEvents(toggleButton, closeAndBlur);
  isolateControlEvents(panel, closeAndBlur);

  toggleButton.addEventListener("click", (): void => {
    if (isOpen) {
      closeAndBlur();
    } else {
      setOpen(true);
    }
  });

  closeButton.addEventListener("click", (): void => {
    closeAndBlur();
  });

  returnButton.addEventListener("click", (): void => {
    const loc = targetGlobal.location;
    if (typeof loc?.assign === "function") {
      loc.assign(LIBRARY_URL);
    } else if (loc) {
      loc.href = LIBRARY_URL;
    }
  });

  panel.appendChild(returnButton);
  panel.appendChild(closeButton);
  anchor.appendChild(toggleButton);
  anchor.appendChild(panel);
  root.appendChild(styleEl);
  root.appendChild(anchor);
  mountTarget.appendChild(host);
  state.mounted = true;
}

/**
 * Mounts a minimal, non-React return-to-library overlay inside Shadow DOM.
 * Never registers input listeners on window or document so game controls are untouched.
 */
export function applyOverlayPatch(
  _config: CompatRuntimeConfig,
  targetGlobal: OverlayTargetGlobal = globalThis as unknown as OverlayTargetGlobal,
): void {
  const doc = targetGlobal?.document;
  if (!doc || typeof doc.createElement !== "function") {
    return;
  }

  let state = overlayStates.get(doc);
  if (!state) {
    state = { scheduled: false, mounted: false };
    overlayStates.set(doc, state);
  }

  if (state.mounted || doc.getElementById?.(OVERLAY_HOST_ID)) {
    state.mounted = true;
    return;
  }

  if (doc.body && doc.readyState !== "loading") {
    mountOverlay(doc, targetGlobal, state);
    return;
  }

  if (doc.readyState !== "loading" && doc.documentElement) {
    mountOverlay(doc, targetGlobal, state);
    return;
  }

  if (state.scheduled || typeof doc.addEventListener !== "function") {
    return;
  }

  state.scheduled = true;
  const activeState = state;
  doc.addEventListener(
    "DOMContentLoaded",
    (): void => {
      activeState.scheduled = false;
      mountOverlay(doc, targetGlobal, activeState);
    },
    { once: true },
  );
}
