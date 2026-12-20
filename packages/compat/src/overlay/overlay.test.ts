import { describe, expect, test } from "bun:test";
import {
  applyOverlayPatch,
  LIBRARY_URL,
  OVERLAY_HOST_ID,
  OVERLAY_PANEL_ID,
  type OverlayDocumentLike,
  type OverlayElementLike,
  type OverlayEventLike,
  type OverlayShadowRootLike,
  type OverlayTargetGlobal,
} from "./index";

type ListenerEntry = {
  type: string;
  listener: (event: OverlayEventLike) => void;
  options?: boolean | { once?: boolean; capture?: boolean };
};

interface FakeNode extends OverlayElementLike {
  tagName: string;
  id: string;
  className: string;
  textContent: string | null;
  hidden: boolean;
  style: { cssText: string };
  attributes: Record<string, string>;
  children: FakeNode[];
  listeners: ListenerEntry[];
  shadowRoot: FakeShadowRoot | null;
  blurredCount: number;
  findByAttr(key: string, value: string): FakeNode | undefined;
  dispatch(
    type: string,
    extra?: { key?: string },
  ): {
    propagationStopped: boolean;
    defaultPrevented: boolean;
  };
}

interface FakeShadowRoot extends OverlayShadowRootLike {
  mode: "open";
  children: FakeNode[];
  findByAttr(key: string, value: string): FakeNode | undefined;
}

function createFakeElement(
  tagName: string,
  options?: { supportShadowDom?: boolean },
): FakeNode {
  const attributes: Record<string, string> = {};
  const children: FakeNode[] = [];
  const listeners: ListenerEntry[] = [];
  let shadowRoot: FakeShadowRoot | null = null;
  const supportShadowDom = options?.supportShadowDom ?? true;

  const findInList = (
    nodes: FakeNode[],
    key: string,
    value: string,
  ): FakeNode | undefined => {
    for (const node of nodes) {
      if (node.attributes[key] === value) {
        return node;
      }
      const nested = findInList(node.children, key, value);
      if (nested) {
        return nested;
      }
    }
    return undefined;
  };

  const el: FakeNode = {
    tagName: tagName.toUpperCase(),
    id: "",
    className: "",
    textContent: null,
    hidden: false,
    style: { cssText: "" },
    attributes,
    children,
    listeners,
    get shadowRoot() {
      return shadowRoot;
    },
    blurredCount: 0,
    setAttribute(name: string, value: string): void {
      attributes[name] = value;
      if (name === "id") {
        el.id = value;
      }
    },
    getAttribute(name: string): string | null {
      return name in attributes ? (attributes[name] ?? null) : null;
    },
    appendChild<T>(child: T): T {
      children.push(child as unknown as FakeNode);
      return child;
    },
    addEventListener(
      type: string,
      listener: (event: OverlayEventLike) => void,
      opts?: boolean | { once?: boolean; capture?: boolean },
    ): void {
      listeners.push({ type, listener, options: opts });
    },
    blur(): void {
      el.blurredCount += 1;
    },
    ...(supportShadowDom
      ? {
          attachShadow(init: {
            mode: "open" | "closed";
          }): OverlayShadowRootLike {
            if (init.mode !== "open") {
              throw new Error(`Expected open shadow mode, got ${init.mode}`);
            }
            const rootChildren: FakeNode[] = [];
            shadowRoot = {
              mode: "open",
              children: rootChildren,
              appendChild<T>(child: T): T {
                rootChildren.push(child as unknown as FakeNode);
                return child;
              },
              findByAttr(key: string, value: string): FakeNode | undefined {
                return findInList(rootChildren, key, value);
              },
            };
            return shadowRoot;
          },
        }
      : {}),
    findByAttr(key: string, value: string): FakeNode | undefined {
      if (attributes[key] === value) {
        return el;
      }
      return findInList(children, key, value);
    },
    dispatch(type: string, extra?: { key?: string }) {
      let propagationStopped = false;
      let defaultPrevented = false;
      const event: OverlayEventLike = {
        type,
        key: extra?.key,
        stopPropagation(): void {
          propagationStopped = true;
        },
        preventDefault(): void {
          defaultPrevented = true;
        },
      };
      for (const entry of listeners) {
        if (entry.type === type) {
          entry.listener(event);
        }
      }
      return { propagationStopped, defaultPrevented };
    },
  };

  return el;
}

function createFakeEnv(options?: {
  readyState?: "loading" | "interactive" | "complete";
  hasBody?: boolean;
  supportShadowDom?: boolean;
  hasLocationAssign?: boolean;
}) {
  const readyState = options?.readyState ?? "complete";
  const supportShadowDom = options?.supportShadowDom ?? true;
  const body =
    options?.hasBody === false
      ? null
      : createFakeElement("body", { supportShadowDom });
  const documentElement = createFakeElement("html", { supportShadowDom });
  const docListeners: ListenerEntry[] = [];
  const winListeners: ListenerEntry[] = [];
  const assignedUrls: string[] = [];

  const findById = (nodes: FakeNode[], id: string): FakeNode | undefined => {
    for (const node of nodes) {
      if (node.id === id) {
        return node;
      }
      const nested = findById(node.children, id);
      if (nested) {
        return nested;
      }
    }
    return undefined;
  };

  const doc: OverlayDocumentLike & {
    body: FakeNode | null;
    documentElement: FakeNode;
    readyState: "loading" | "interactive" | "complete";
    getElementById(id: string): OverlayElementLike | null;
  } = {
    body,
    documentElement,
    readyState,
    createElement(tagName: string): OverlayElementLike {
      return createFakeElement(tagName, { supportShadowDom });
    },
    getElementById(id: string): OverlayElementLike | null {
      return (
        (doc.body ? findById(doc.body.children, id) : undefined) ??
        findById(doc.documentElement.children, id) ??
        null
      );
    },
    addEventListener(
      type: string,
      listener: (event: OverlayEventLike) => void,
      opts?: boolean | { once?: boolean; capture?: boolean },
    ): void {
      docListeners.push({ type, listener, options: opts });
    },
  };

  const location =
    options?.hasLocationAssign === false
      ? { href: "http://127.0.0.1:4123/games/game-1/" }
      : {
          href: "http://127.0.0.1:4123/games/game-1/",
          assign(url: string): void {
            assignedUrls.push(url);
            this.href = url;
          },
        };

  const targetGlobal: OverlayTargetGlobal = {
    document: doc,
    location,
    addEventListener(
      type: string,
      listener: (event: OverlayEventLike) => void,
      opts?: boolean | { once?: boolean; capture?: boolean },
    ): void {
      winListeners.push({ type, listener, options: opts });
    },
  };

  const fireDomContentLoaded = (): void => {
    doc.readyState = "interactive";
    if (!doc.body) {
      doc.body = createFakeElement("body", { supportShadowDom });
    }
    const matching = docListeners.filter((e) => e.type === "DOMContentLoaded");
    for (const entry of matching) {
      if (typeof entry.options === "object" && entry.options?.once) {
        const idx = docListeners.indexOf(entry);
        if (idx !== -1) {
          docListeners.splice(idx, 1);
        }
      }
      entry.listener({
        type: "DOMContentLoaded",
        stopPropagation() {},
        preventDefault() {},
      });
    }
  };

  return {
    targetGlobal,
    doc,
    docListeners,
    winListeners,
    location,
    assignedUrls,
    fireDomContentLoaded,
  };
}

describe("compat/overlay", () => {
  test("mounts shadow DOM overlay lazily on DOMContentLoaded without attaching any global input listeners", () => {
    const env = createFakeEnv({ readyState: "loading", hasBody: false });

    applyOverlayPatch({ gameId: "g1", engine: "mv" }, env.targetGlobal);

    expect(env.winListeners).toEqual([]);
    expect(env.docListeners.map((entry) => entry.type)).toEqual([
      "DOMContentLoaded",
    ]);
    expect(env.docListeners[0]?.options).toEqual({ once: true });

    env.fireDomContentLoaded();

    const host = env.doc.getElementById(OVERLAY_HOST_ID) as FakeNode | null;
    expect(host).not.toBeNull();
    // Must not rely on inline z-index because MV/MZ Graphics._modifyExistingElements() zeroes it.
    expect(host?.style.cssText).toBe("");
    expect(host?.shadowRoot?.mode).toBe("open");

    const styleNode = host?.shadowRoot?.children.find(
      (child) => child.tagName === "STYLE",
    );
    expect(styleNode?.textContent).toContain(":host { all: initial;");
    expect(styleNode?.textContent).toContain("top: 0 !important;");
    expect(styleNode?.textContent).toContain(
      "pointer-events: none !important;",
    );
    expect(styleNode?.textContent).toContain("z-index: 2147483647 !important;");
    expect(styleNode?.textContent).toContain("min-width: 44px;");
    expect(styleNode?.textContent).toContain("min-height: 44px;");
    expect(styleNode?.textContent).toContain("env(safe-area-inset-top)");
    expect(styleNode?.textContent).toContain("env(safe-area-inset-right)");

    const toggle = host?.shadowRoot?.findByAttr(
      "data-playhost-action",
      "toggle",
    );
    const panel = host?.shadowRoot?.findByAttr("data-playhost-panel", "true");
    expect(toggle).toBeDefined();
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(toggle?.getAttribute("aria-controls")).toBe(OVERLAY_PANEL_ID);
    expect(panel?.id).toBe(OVERLAY_PANEL_ID);
    expect(panel?.getAttribute("aria-label")).not.toBe(
      toggle?.getAttribute("aria-label"),
    );
    expect(panel).toBeDefined();
    expect(panel?.hidden).toBe(true);

    // No global input listeners were attached after mounting either.
    expect(env.winListeners).toEqual([]);
    expect(env.docListeners).toEqual([]);
  });

  test("is idempotent across repeated applyOverlayPatch invocations", () => {
    const loadingEnv = createFakeEnv({ readyState: "loading", hasBody: false });
    applyOverlayPatch({ gameId: "g1", engine: "mv" }, loadingEnv.targetGlobal);
    applyOverlayPatch({ gameId: "g1", engine: "mv" }, loadingEnv.targetGlobal);
    expect(loadingEnv.docListeners).toHaveLength(1);

    loadingEnv.fireDomContentLoaded();
    applyOverlayPatch({ gameId: "g1", engine: "mv" }, loadingEnv.targetGlobal);
    expect(loadingEnv.doc.body?.children).toHaveLength(1);

    const readyEnv = createFakeEnv({ readyState: "complete", hasBody: true });
    applyOverlayPatch({ gameId: "g2", engine: "mz" }, readyEnv.targetGlobal);
    applyOverlayPatch({ gameId: "g2", engine: "mz" }, readyEnv.targetGlobal);
    expect(readyEnv.doc.body?.children).toHaveLength(1);
    expect(readyEnv.docListeners).toHaveLength(0);

    // When document is already ready without body, falls back cleanly to documentElement.
    const noBodyEnv = createFakeEnv({
      readyState: "complete",
      hasBody: false,
    });
    applyOverlayPatch({ gameId: "g3", engine: "mv" }, noBodyEnv.targetGlobal);
    expect(noBodyEnv.doc.documentElement.children).toHaveLength(1);
    expect(noBodyEnv.docListeners).toHaveLength(0);
  });

  test("isolates pointer, touch, and key events on overlay controls without calling preventDefault", () => {
    const env = createFakeEnv({ readyState: "complete", hasBody: true });
    applyOverlayPatch({ gameId: "g1", engine: "mv" }, env.targetGlobal);

    const host = env.doc.getElementById(OVERLAY_HOST_ID) as FakeNode;
    const toggle = host.shadowRoot?.findByAttr(
      "data-playhost-action",
      "toggle",
    ) as FakeNode;
    const panel = host.shadowRoot?.findByAttr(
      "data-playhost-panel",
      "true",
    ) as FakeNode;

    const eventTypes = [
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
      "keydown",
      "keypress",
      "keyup",
    ];

    for (const type of eventTypes) {
      const toggleResult = toggle.dispatch(type);
      expect(toggleResult.propagationStopped).toBe(true);
      expect(toggleResult.defaultPrevented).toBe(false);

      const panelResult = panel.dispatch(type);
      expect(panelResult.propagationStopped).toBe(true);
      expect(panelResult.defaultPrevented).toBe(false);
    }

    // Shadow DOM fallback scopes every selector under #playhost-overlay-root and sets all: initial.
    const fallbackEnv = createFakeEnv({
      readyState: "complete",
      hasBody: true,
      supportShadowDom: false,
    });
    applyOverlayPatch({ gameId: "g1", engine: "mv" }, fallbackEnv.targetGlobal);
    const fallbackHost = fallbackEnv.doc.getElementById(
      OVERLAY_HOST_ID,
    ) as FakeNode;
    expect(fallbackHost.shadowRoot).toBeNull();
    const fallbackStyle = fallbackHost.children.find(
      (child) => child.tagName === "STYLE",
    );
    expect(fallbackStyle?.textContent).toContain(
      `#${OVERLAY_HOST_ID} { all: initial;`,
    );
    const ruleLines = (fallbackStyle?.textContent ?? "")
      .split("\n")
      .filter((line) => line.includes(".ph-"));
    expect(ruleLines.length).toBeGreaterThan(0);
    for (const line of ruleLines) {
      expect(line).toContain(`#${OVERLAY_HOST_ID} .ph-`);
    }

    // Headless environment without document is a safe no-op.
    expect(() =>
      applyOverlayPatch({ gameId: "g1", engine: "mv" }, {}),
    ).not.toThrow();
  });

  test("opens menu on toggle, blurs on close, and navigates to library root on return click", () => {
    const env = createFakeEnv({ readyState: "complete", hasBody: true });
    applyOverlayPatch({ gameId: "g1", engine: "mz" }, env.targetGlobal);

    const host = env.doc.getElementById(OVERLAY_HOST_ID) as FakeNode;
    const toggle = host.shadowRoot?.findByAttr(
      "data-playhost-action",
      "toggle",
    ) as FakeNode;
    const panel = host.shadowRoot?.findByAttr(
      "data-playhost-panel",
      "true",
    ) as FakeNode;
    const returnButton = host.shadowRoot?.findByAttr(
      "data-playhost-action",
      "return-library",
    ) as FakeNode;
    const closeButton = host.shadowRoot?.findByAttr(
      "data-playhost-action",
      "close",
    ) as FakeNode;

    // Opening keeps focus on toggle so Escape/Tab work immediately.
    toggle.dispatch("click");
    expect(panel.hidden).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.blurredCount).toBe(0);

    // Re-tapping toggle closes and blurs.
    toggle.dispatch("click");
    expect(panel.hidden).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.blurredCount).toBe(1);

    toggle.dispatch("click");
    const closeBlurredBefore = closeButton.blurredCount;
    const toggleBlurredBefore = toggle.blurredCount;
    closeButton.dispatch("click");
    expect(panel.hidden).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(closeButton.blurredCount).toBe(closeBlurredBefore + 1);
    expect(toggle.blurredCount).toBe(toggleBlurredBefore + 1);

    toggle.dispatch("click");
    expect(panel.hidden).toBe(false);
    const returnBlurredBeforeEscape = returnButton.blurredCount;
    const escapeResult = panel.dispatch("keydown", { key: "Escape" });
    expect(escapeResult.propagationStopped).toBe(true);
    expect(panel.hidden).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(returnButton.blurredCount).toBe(returnBlurredBeforeEscape + 1);

    toggle.dispatch("click");
    returnButton.dispatch("click");
    expect(env.assignedUrls).toEqual([LIBRARY_URL]);

    // Falls back to setting location.href when location.assign is unavailable.
    const hrefEnv = createFakeEnv({
      readyState: "complete",
      hasBody: true,
      hasLocationAssign: false,
    });
    applyOverlayPatch({ gameId: "g2", engine: "mv" }, hrefEnv.targetGlobal);
    const hrefHost = hrefEnv.doc.getElementById(OVERLAY_HOST_ID) as FakeNode;
    const hrefToggle = hrefHost.shadowRoot?.findByAttr(
      "data-playhost-action",
      "toggle",
    ) as FakeNode;
    const hrefReturn = hrefHost.shadowRoot?.findByAttr(
      "data-playhost-action",
      "return-library",
    ) as FakeNode;
    hrefToggle.dispatch("click");
    hrefReturn.dispatch("click");
    expect(hrefEnv.location.href).toBe(LIBRARY_URL);
  });
});
