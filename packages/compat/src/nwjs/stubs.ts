import type { NwjsTargetGlobal } from "./vfs";

type EventListener = (...args: unknown[]) => unknown;
type EventName = string | symbol;

interface ListenerEntry {
  listener: EventListener;
  once: boolean;
}

export class StubEventEmitter {
  private readonly listenersByEvent = new Map<EventName, ListenerEntry[]>();
  private maxListeners = 10;

  on(event: EventName, listener: EventListener): this {
    return this.addEntry(event, listener, false, false);
  }

  addListener(event: EventName, listener: EventListener): this {
    return this.on(event, listener);
  }

  once(event: EventName, listener: EventListener): this {
    return this.addEntry(event, listener, true, false);
  }

  prependListener(event: EventName, listener: EventListener): this {
    return this.addEntry(event, listener, false, true);
  }

  prependOnceListener(event: EventName, listener: EventListener): this {
    return this.addEntry(event, listener, true, true);
  }

  off(event: EventName, listener: EventListener): this {
    return this.removeListener(event, listener);
  }

  removeListener(event: EventName, listener: EventListener): this {
    const list = this.listenersByEvent.get(event);
    if (!list) {
      return this;
    }
    const idx = list.findIndex((entry) => entry.listener === listener);
    if (idx !== -1) {
      list.splice(idx, 1);
    }
    if (list.length === 0) {
      this.listenersByEvent.delete(event);
    }
    return this;
  }

  removeAllListeners(event?: EventName): this {
    if (event === undefined) {
      this.listenersByEvent.clear();
    } else {
      this.listenersByEvent.delete(event);
    }
    return this;
  }

  emit(event: EventName, ...args: unknown[]): boolean {
    const list = this.listenersByEvent.get(event);
    if (!list || list.length === 0) {
      return false;
    }
    const snapshot = list.slice();
    const remaining = list.filter((entry) => !entry.once);
    if (remaining.length === 0) {
      this.listenersByEvent.delete(event);
    } else {
      this.listenersByEvent.set(event, remaining);
    }
    for (const entry of snapshot) {
      entry.listener(...args);
    }
    return true;
  }

  listeners(event: EventName): EventListener[] {
    const list = this.listenersByEvent.get(event);
    return list ? list.map((entry) => entry.listener) : [];
  }

  rawListeners(event: EventName): EventListener[] {
    return this.listeners(event);
  }

  listenerCount(event: EventName): number {
    return this.listenersByEvent.get(event)?.length ?? 0;
  }

  eventNames(): EventName[] {
    return Array.from(this.listenersByEvent.keys());
  }

  setMaxListeners(n: number): this {
    this.maxListeners = n;
    return this;
  }

  getMaxListeners(): number {
    return this.maxListeners;
  }

  private addEntry(
    event: EventName,
    listener: EventListener,
    once: boolean,
    prepend: boolean,
  ): this {
    if (typeof listener !== "function") {
      throw new TypeError("The listener argument must be of type Function");
    }
    let list = this.listenersByEvent.get(event);
    if (!list) {
      list = [];
      this.listenersByEvent.set(event, list);
    }
    const entry: ListenerEntry = { listener, once };
    if (prepend) {
      list.unshift(entry);
    } else {
      list.push(entry);
    }
    return this;
  }
}

interface AttachedEventEmitter<T> {
  on: (event: EventName, listener: EventListener) => T;
  addListener: (event: EventName, listener: EventListener) => T;
  once: (event: EventName, listener: EventListener) => T;
  prependListener: (event: EventName, listener: EventListener) => T;
  prependOnceListener: (event: EventName, listener: EventListener) => T;
  off: (event: EventName, listener: EventListener) => T;
  removeListener: (event: EventName, listener: EventListener) => T;
  removeAllListeners: (event?: EventName) => T;
  emit: (event: EventName, ...args: unknown[]) => boolean;
  listeners: (event: EventName) => EventListener[];
  rawListeners: (event: EventName) => EventListener[];
  listenerCount: (event: EventName) => number;
  eventNames: () => EventName[];
  setMaxListeners: (n: number) => T;
  getMaxListeners: () => number;
}

function attachEventEmitter<T extends Record<string, unknown>>(
  target: T,
): T & AttachedEventEmitter<T> {
  const emitter = new StubEventEmitter();
  const self = target as T & AttachedEventEmitter<T>;
  self.on = (event, listener) => {
    emitter.on(event, listener);
    return self;
  };
  self.addListener = (event, listener) => {
    emitter.addListener(event, listener);
    return self;
  };
  self.once = (event, listener) => {
    emitter.once(event, listener);
    return self;
  };
  self.prependListener = (event, listener) => {
    emitter.prependListener(event, listener);
    return self;
  };
  self.prependOnceListener = (event, listener) => {
    emitter.prependOnceListener(event, listener);
    return self;
  };
  self.off = (event, listener) => {
    emitter.off(event, listener);
    return self;
  };
  self.removeListener = (event, listener) => {
    emitter.removeListener(event, listener);
    return self;
  };
  self.removeAllListeners = (event) => {
    emitter.removeAllListeners(event);
    return self;
  };
  self.emit = (event, ...args) => emitter.emit(event, ...args);
  self.listeners = (event) => emitter.listeners(event);
  self.rawListeners = (event) => emitter.rawListeners(event);
  self.listenerCount = (event) => emitter.listenerCount(event);
  self.eventNames = () => emitter.eventNames();
  self.setMaxListeners = (n) => {
    emitter.setMaxListeners(n);
    return self;
  };
  self.getMaxListeners = () => emitter.getMaxListeners();
  return self;
}

export function createEventsModule() {
  return Object.assign(StubEventEmitter, {
    EventEmitter: StubEventEmitter,
    default: StubEventEmitter,
  });
}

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
  const proc = {
    platform: "browser",
    arch: "x64",
    pid: 1,
    ppid: 0,
    title: "playhost",
    browser: true,
    versions: {
      node: "16.0.0",
      nw: "0.48.0",
      chromium: "85.0.0",
      v8: "8.5.0",
    },
    env: {} as Record<string, string>,
    argv: ["playhost", "/game/index.html"],
    cwd: () => "/game",
    chdir: () => {},
    umask: () => 0,
    uptime: () => 0,
    execPath: "/game/playhost",
    mainModule: { filename: "/game/index.html" },
    stdout: { write: () => true, isTTY: false },
    stderr: { write: () => true, isTTY: false },
    memoryUsage: () => ({
      rss: 0,
      heapTotal: 0,
      heapUsed: 0,
      external: 0,
      arrayBuffers: 0,
    }),
    exit: () => {
      // Browser tab is not terminated by plugins calling process.exit().
    },
    nextTick: (fn: (...args: unknown[]) => void, ...args: unknown[]) => {
      Promise.resolve().then(() => fn(...args));
    },
  };
  return attachEventEmitter(proc);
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
    window: targetGlobal,
    zoomLevel: 0,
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
    maximize: noOp,
    unmaximize: noOp,
    minimize: noOp,
    restore: noOp,
    setAlwaysOnTop: noOp,
    setShowInTaskbar: noOp,
    setPosition: noOp,
    setProgressBar: noOp,
    requestAttention: noOp,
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
    closeDevTools: noOp,
    isDevToolsOpen: () => false,
    setResizable: noOp,
    setMaximumSize: noOp,
    setMinimumSize: noOp,
  };
  return attachEventEmitter(win);
}

export function createNwStub(
  targetGlobal: NwjsTargetGlobal,
  processStub?: ReturnType<typeof createProcessStub>,
) {
  const noOp = () => {};
  const mainWindow = createWindowInstance(targetGlobal);
  const appStub = attachEventEmitter({
    argv: [] as string[],
    fullArgv: [] as string[],
    manifest: {},
    dataPath: "/game",
    startPath: "/game",
    quit: noOp,
    closeAllWindows: noOp,
    clearCache: noOp,
    registerGlobalHotKey: noOp,
    unregisterGlobalHotKey: noOp,
  });
  const screenStub = attachEventEmitter({
    Init: noOp,
    screens: [] as unknown[],
  });
  const nwObj: Record<string, unknown> = {
    App: appStub,
    Window: {
      get: () => mainWindow,
      open: () => createWindowInstance(targetGlobal),
    },
    Menu: StubMenu,
    MenuItem: StubMenuItem,
    Shell: {
      openExternal: noOp,
      openItem: noOp,
      showItemInFolder: noOp,
    },
    Clipboard: {
      get: () => ({
        get: () => "",
        set: noOp,
        clear: noOp,
      }),
    },
    Screen: screenStub,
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
