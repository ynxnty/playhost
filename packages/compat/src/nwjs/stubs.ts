import type { NwjsTargetGlobal } from "./vfs";

export function createOsStub() {
  return {
    platform: () => "browser",
    homedir: () => "/home/playhost",
    tmpdir: () => "/tmp",
    EOL: "\n",
    type: () => "Browser",
    release: () => "0.0.0",
  };
}

export function createProcessStub() {
  return {
    platform: "browser",
    versions: { node: "0.0.0", nw: "0.0.0" },
    env: {} as Record<string, string>,
    argv: ["playhost", "/game/index.html"],
    cwd: () => "/game",
    execPath: "/game/playhost",
    mainModule: { filename: "/game/index.html" },
    exit: () => {
      // Browser tab is not terminated by plugins calling process.exit().
    },
    nextTick: (fn: (...args: unknown[]) => void, ...args: unknown[]) => {
      Promise.resolve().then(() => fn(...args));
    },
  };
}

class StubMenuItem {
  label?: string;
  click?: () => void;
  constructor(options?: { label?: string; click?: () => void }) {
    this.label = options?.label;
    this.click = options?.click;
  }
}

class StubMenu {
  items: unknown[] = [];

  append(item: unknown): void {
    this.items.push(item);
  }

  insert(item: unknown, index: number): void {
    this.items.splice(index, 0, item);
  }

  remove(item: unknown): void {
    const idx = this.items.indexOf(item);
    if (idx !== -1) {
      this.items.splice(idx, 1);
    }
  }

  createMacBuiltin(_appname?: string, _options?: unknown): void {
    // No-op in browser environment.
  }
}

function createWindowInstance(targetGlobal: NwjsTargetGlobal) {
  const noOp = () => {};
  const win = {
    x: 0,
    y: 0,
    width:
      typeof targetGlobal.innerWidth === "number"
        ? targetGlobal.innerWidth
        : 816,
    height:
      typeof targetGlobal.innerHeight === "number"
        ? targetGlobal.innerHeight
        : 624,
    title: "",
    menu: null as StubMenu | null,
    isFullscreen: false,
    resizeTo(w: number, h: number) {
      win.width = w;
      win.height = h;
    },
    resizeBy(dw: number, dh: number) {
      win.width += dw;
      win.height += dh;
    },
    moveTo(x: number, y: number) {
      win.x = x;
      win.y = y;
    },
    moveBy(dx: number, dy: number) {
      win.x += dx;
      win.y += dy;
    },
    show: noOp,
    hide: noOp,
    focus: noOp,
    blur: noOp,
    close: noOp,
    reload: () => {
      const loc = targetGlobal.location as { reload?: () => void } | undefined;
      loc?.reload?.();
    },
    enterFullscreen: () => {
      win.isFullscreen = true;
    },
    leaveFullscreen: () => {
      win.isFullscreen = false;
    },
    toggleFullscreen: () => {
      win.isFullscreen = !win.isFullscreen;
    },
    showDevTools: noOp,
    setResizable: noOp,
    setMaximumSize: noOp,
    setMinimumSize: noOp,
    on: noOp,
    once: noOp,
    removeListener: noOp,
    removeAllListeners: noOp,
  };
  return win;
}

export function createNwStub(
  targetGlobal: NwjsTargetGlobal,
  processStub?: ReturnType<typeof createProcessStub>,
) {
  const mainWindow = createWindowInstance(targetGlobal);
  const nwObj: Record<string, unknown> = {
    App: {
      argv: [] as string[],
      fullArgv: [] as string[],
      manifest: {},
      dataPath: "/game",
      quit: () => {},
      closeAllWindows: () => {},
      clearCache: () => {},
    },
    Window: {
      get: () => mainWindow,
      open: () => createWindowInstance(targetGlobal),
    },
    Menu: StubMenu,
    MenuItem: StubMenuItem,
    Shell: {
      openExternal: () => {},
      openItem: () => {},
      showItemInFolder: () => {},
    },
    Clipboard: {
      get: () => ({
        get: () => "",
        set: () => {},
        clear: () => {},
      }),
    },
    Screen: {
      Init: () => {},
      screens: [],
      on: () => {},
    },
  };
  if (processStub) {
    nwObj.process = processStub;
  }
  return nwObj;
}

function normalizeModuleName(name: string): string {
  return name.startsWith("node:") ? name.slice(5) : name;
}

export function createVirtualRequire(
  modules: Record<string, unknown>,
): (name: string) => unknown {
  return (rawName: string): unknown => {
    const key = normalizeModuleName(rawName);
    if (Object.hasOwn(modules, key)) {
      return modules[key];
    }
    throw new Error(
      `[PlayHost] Unsupported module in Common Patch: "${rawName}" (configure a Game Patch if needed)`,
    );
  };
}
