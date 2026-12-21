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

function nowMs(): number {
  return typeof globalThis.performance?.now === "function"
    ? globalThis.performance.now()
    : Date.now();
}

function msToHrtimeTuple(ms: number): [number, number] {
  const safeMs = Number.isFinite(ms) ? ms : 0;
  const sec = Math.floor(safeMs / 1000);
  let nano = Math.floor((safeMs - sec * 1000) * 1_000_000);
  if (nano >= 1_000_000_000) {
    return [sec + 1, nano - 1_000_000_000];
  }
  if (nano < 0) {
    nano += 1_000_000_000;
    return [sec - 1, nano];
  }
  return [sec, nano];
}

function normalizeBufferEncoding(encoding?: string): string {
  if (!encoding) {
    return "utf8";
  }
  const lower = encoding.toLowerCase();
  if (lower === "utf-8" || lower === "utf8") {
    return "utf8";
  }
  if (lower === "latin1" || lower === "binary" || lower === "ascii") {
    return "latin1";
  }
  if (lower === "base64") {
    return "base64";
  }
  if (lower === "hex") {
    return "hex";
  }
  return lower;
}

function encodeStringToBytes(value: string, encoding?: string): Uint8Array {
  const enc = normalizeBufferEncoding(encoding);
  if (enc === "utf8") {
    return new TextEncoder().encode(value);
  }
  if (enc === "latin1") {
    const out = new Uint8Array(value.length);
    for (let i = 0; i < value.length; i += 1) {
      out[i] = value.charCodeAt(i) & 0xff;
    }
    return out;
  }
  if (enc === "base64") {
    const cleaned = value.replace(/\s+/g, "");
    const binary = globalThis.atob(cleaned);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i) & 0xff;
    }
    return out;
  }
  if (enc === "hex") {
    const pairCount = Math.floor(value.length / 2);
    const out = new Uint8Array(pairCount);
    for (let i = 0; i < pairCount; i += 1) {
      const byte = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
      if (Number.isNaN(byte)) {
        return out.slice(0, i);
      }
      out[i] = byte;
    }
    return out;
  }
  return new TextEncoder().encode(value);
}

function decodeBytesToString(bytes: Uint8Array, encoding?: string): string {
  const enc = normalizeBufferEncoding(encoding);
  if (enc === "utf8") {
    return new TextDecoder("utf-8").decode(bytes);
  }
  if (enc === "latin1") {
    let out = "";
    for (let i = 0; i < bytes.length; i += 1) {
      out += String.fromCharCode(bytes[i] ?? 0);
    }
    return out;
  }
  if (enc === "base64") {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i] ?? 0);
    }
    return globalThis.btoa(binary);
  }
  if (enc === "hex") {
    let out = "";
    for (let i = 0; i < bytes.length; i += 1) {
      out += (bytes[i] ?? 0).toString(16).padStart(2, "0");
    }
    return out;
  }
  return new TextDecoder("utf-8").decode(bytes);
}

/**
 * Browser-safe minimal subset of Node's `Buffer` backed by `Uint8Array`.
 */
class CompatBufferImpl extends Uint8Array {
  override toString(encoding?: string, start?: number, end?: number): string {
    const slice =
      start === undefined && end === undefined
        ? this
        : this.subarray(start ?? 0, end ?? this.length);
    return decodeBytesToString(slice, encoding);
  }

  equals(other: Uint8Array): boolean {
    if (this.length !== other.length) {
      return false;
    }
    for (let i = 0; i < this.length; i += 1) {
      if (this[i] !== other[i]) {
        return false;
      }
    }
    return true;
  }

  write(str: string, offset = 0, length?: number, encoding?: string): number {
    const bytes = encodeStringToBytes(str, encoding);
    const start = Math.max(0, Math.min(this.length, Math.floor(offset)));
    const maxLen =
      length === undefined
        ? this.length - start
        : Math.max(0, Math.min(this.length - start, Math.floor(length)));
    const count = Math.min(bytes.length, maxLen);
    if (count > 0) {
      this.set(bytes.subarray(0, count), start);
    }
    return count;
  }
}

function fromBytes(bytes: Uint8Array): CompatBufferImpl {
  const buf = new CompatBufferImpl(bytes.byteLength);
  buf.set(bytes);
  return buf;
}

export type CompatBuffer = CompatBufferImpl;

export const CompatBuffer = Object.assign(CompatBufferImpl, {
  from(
    input: string | ArrayBuffer | ArrayBufferView | ArrayLike<number>,
    encoding?: string,
  ): CompatBufferImpl {
    if (typeof input === "string") {
      return fromBytes(encodeStringToBytes(input, encoding));
    }
    if (input instanceof ArrayBuffer) {
      return fromBytes(new Uint8Array(input));
    }
    if (ArrayBuffer.isView(input)) {
      return fromBytes(
        new Uint8Array(input.buffer, input.byteOffset, input.byteLength),
      );
    }
    const buf = new CompatBufferImpl(input.length);
    for (let i = 0; i < input.length; i += 1) {
      buf[i] = (input[i] ?? 0) & 0xff;
    }
    return buf;
  },

  alloc(
    size: number,
    fill?: string | number | Uint8Array,
    encoding?: string,
  ): CompatBufferImpl {
    const safeSize = Math.max(0, Math.floor(size));
    const buf = new CompatBufferImpl(safeSize);
    if (fill === undefined || safeSize === 0) {
      return buf;
    }
    if (typeof fill === "number") {
      buf.fill(fill & 0xff);
      return buf;
    }
    const pattern =
      typeof fill === "string" ? encodeStringToBytes(fill, encoding) : fill;
    if (pattern.length === 0) {
      return buf;
    }
    for (let i = 0; i < safeSize; i += 1) {
      buf[i] = pattern[i % pattern.length] ?? 0;
    }
    return buf;
  },

  allocUnsafe(size: number): CompatBufferImpl {
    return new CompatBufferImpl(Math.max(0, Math.floor(size)));
  },

  isBuffer(value: unknown): value is CompatBufferImpl {
    return value instanceof CompatBufferImpl;
  },

  concat(list: readonly Uint8Array[], totalLength?: number): CompatBufferImpl {
    const computed =
      totalLength ?? list.reduce((sum, item) => sum + item.byteLength, 0);
    const out = new CompatBufferImpl(Math.max(0, Math.floor(computed)));
    let offset = 0;
    for (const item of list) {
      if (offset >= out.length) {
        break;
      }
      const remaining = out.length - offset;
      const chunk =
        item.byteLength > remaining ? item.subarray(0, remaining) : item;
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  },

  byteLength(
    input: string | ArrayBuffer | ArrayBufferView,
    encoding?: string,
  ): number {
    if (typeof input === "string") {
      return encodeStringToBytes(input, encoding).byteLength;
    }
    return input.byteLength;
  },
});

export function createBufferModule() {
  return {
    Buffer: CompatBuffer,
  };
}

export function createOsStub() {
  return {
    platform: () => "browser",
    arch: () => "x64",
    endianness: () => "LE",
    hostname: () => "browser",
    freemem: () => 0,
    totalmem: () => 0,
    cpus: () => [] as unknown[],
    networkInterfaces: () => ({}) as Record<string, unknown[]>,
    userInfo: () => ({
      username: "player",
      homedir: "/home/playhost",
      shell: null as string | null,
      uid: -1,
      gid: -1,
    }),
    homedir: () => "/home/playhost",
    tmpdir: () => "/tmp",
    EOL: "\n",
    type: () => "Browser",
    release: () => "0.0.0",
  };
}

export function createUtilModule() {
  return {
    inherits: (
      ctor: { prototype: object; super_?: unknown },
      superCtor: { prototype: object },
    ): void => {
      ctor.super_ = superCtor;
      ctor.prototype = Object.create(superCtor.prototype, {
        constructor: {
          value: ctor,
          enumerable: false,
          writable: true,
          configurable: true,
        },
      });
    },
    promisify:
      <TArgs extends unknown[], TResult>(
        fn: (
          ...args: [...TArgs, (err: unknown, value: TResult) => void]
        ) => void,
      ) =>
      (...args: TArgs): Promise<TResult> =>
        new Promise<TResult>((resolvePromise, rejectPromise) => {
          fn(...args, (err, value) => {
            if (err) {
              rejectPromise(err);
            } else {
              resolvePromise(value);
            }
          });
        }),
    deprecate: <T extends (...args: unknown[]) => unknown>(
      fn: T,
      _message: string,
    ): T => fn,
    format: (...args: unknown[]): string => {
      if (args.length === 0) {
        return "";
      }
      const first = args[0];
      if (typeof first !== "string") {
        return args.map((item) => String(item)).join(" ");
      }
      let idx = 1;
      const formatted = first.replace(/%[sdifjoO%]/g, (token) => {
        if (token === "%%") {
          return "%";
        }
        if (idx >= args.length) {
          return token;
        }
        const val = args[idx];
        idx += 1;
        if (token === "%s") {
          return String(val);
        }
        if (token === "%d" || token === "%i") {
          return String(Math.trunc(Number(val)));
        }
        if (token === "%f") {
          return String(Number(val));
        }
        try {
          return JSON.stringify(val);
        } catch {
          return String(val);
        }
      });
      const rest = args.slice(idx).map((item) => String(item));
      return rest.length > 0 ? `${formatted} ${rest.join(" ")}` : formatted;
    },
    inspect: (value: unknown): string => String(value),
    types: {
      isUint8Array: (value: unknown): value is Uint8Array =>
        value instanceof Uint8Array,
      isArrayBuffer: (value: unknown): value is ArrayBuffer =>
        value instanceof ArrayBuffer,
      isDate: (value: unknown): value is Date => value instanceof Date,
      isRegExp: (value: unknown): value is RegExp => value instanceof RegExp,
      isPromise: (value: unknown): value is Promise<unknown> =>
        value instanceof Promise,
    },
  };
}

export function createUrlModule() {
  const fallbackBase = "http://localhost";
  const parse = (urlStr: string) => {
    const parsed = new globalThis.URL(urlStr, fallbackBase);
    return {
      href: parsed.href,
      protocol: parsed.protocol,
      host: parsed.host,
      hostname: parsed.hostname,
      port: parsed.port,
      pathname: parsed.pathname,
      search: parsed.search,
      query: parsed.search.startsWith("?")
        ? parsed.search.slice(1)
        : parsed.search,
      hash: parsed.hash,
      path: `${parsed.pathname}${parsed.search}`,
    };
  };
  const format = (urlObject: {
    href?: string;
    protocol?: string;
    host?: string;
    hostname?: string;
    port?: string;
    pathname?: string;
    search?: string;
    hash?: string;
  }): string => {
    if (typeof urlObject.href === "string") {
      return urlObject.href;
    }
    const protocol = urlObject.protocol ?? "";
    const host =
      urlObject.host ??
      `${urlObject.hostname ?? ""}${urlObject.port ? `:${urlObject.port}` : ""}`;
    const pathname = urlObject.pathname ?? "";
    const search = urlObject.search ?? "";
    const hash = urlObject.hash ?? "";
    return `${protocol}${host ? `//${host}` : ""}${pathname}${search}${hash}`;
  };
  const fileURLToPath = (url: string | URL): string => {
    const parsed = typeof url === "string" ? new globalThis.URL(url) : url;
    return decodeURIComponent(parsed.pathname);
  };
  const pathToFileURL = (filePath: string): URL => {
    const normalized = filePath.replace(/\\/g, "/");
    const prefixed = normalized.startsWith("/") ? normalized : `/${normalized}`;
    return new globalThis.URL(
      `file://${prefixed.split("/").map(encodeURIComponent).join("/")}`,
    );
  };
  return {
    URL: globalThis.URL,
    URLSearchParams: globalThis.URLSearchParams,
    parse,
    format,
    fileURLToPath,
    pathToFileURL,
  };
}

export function createProcessStub() {
  const startMs = nowMs();
  const noOp = () => {};
  const hrtime = Object.assign(
    (previous?: [number, number]): [number, number] => {
      const [sec, nano] = msToHrtimeTuple(nowMs());
      if (!previous) {
        return [sec, nano];
      }
      let diffSec = sec - previous[0];
      let diffNano = nano - previous[1];
      if (diffNano < 0) {
        diffSec -= 1;
        diffNano += 1_000_000_000;
      }
      return [diffSec, diffNano];
    },
    {
      bigint: (): bigint => {
        const [sec, nano] = msToHrtimeTuple(nowMs());
        return BigInt(sec) * 1_000_000_000n + BigInt(nano);
      },
    },
  );
  const stdin = attachEventEmitter({
    isTTY: false,
    resume: noOp,
    pause: noOp,
    setEncoding: noOp,
  });
  const stdout = attachEventEmitter({
    write: () => true,
    isTTY: false,
    columns: 80,
    rows: 24,
  });
  const stderr = attachEventEmitter({
    write: () => true,
    isTTY: false,
    columns: 80,
    rows: 24,
  });
  const proc = {
    platform: "browser",
    arch: "x64",
    version: "v16.0.0",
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
    argv0: "playhost",
    execArgv: [] as string[],
    release: { name: "node" },
    config: { variables: {} as Record<string, unknown> },
    features: {} as Record<string, boolean>,
    allowedNodeEnvironmentFlags: new Set<string>(),
    cwd: () => "/game",
    chdir: noOp,
    umask: () => 0,
    uptime: () => Math.max(0, (nowMs() - startMs) / 1000),
    hrtime,
    cpuUsage: () => ({ user: 0, system: 0 }),
    resourceUsage: () => ({
      userCPUTime: 0,
      systemCPUTime: 0,
      maxRSS: 0,
      sharedMemorySize: 0,
      unsharedDataSize: 0,
      unsharedStackSize: 0,
      minorPageFault: 0,
      majorPageFault: 0,
      swaps: 0,
      fsRead: 0,
      fsWrite: 0,
      ipcSent: 0,
      ipcReceived: 0,
      signalsCount: 0,
      voluntaryContextSwitches: 0,
      involuntaryContextSwitches: 0,
    }),
    emitWarning: noOp,
    abort: noOp,
    kill: () => true,
    execPath: "/game/playhost",
    mainModule: {
      id: ".",
      filename: "/game/index.html",
      loaded: true,
      exports: {} as Record<string, unknown>,
      children: [] as unknown[],
      paths: [] as string[],
      require: undefined as ((name: string) => unknown) | undefined,
    },
    stdin,
    stdout,
    stderr,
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

/**
 * Installs browser-safe Node globals shared by MV and MZ (`global`, `Buffer`,
 * `setImmediate`, and `clearImmediate`).
 */
export function installCommonNodeGlobals(targetGlobal: NwjsTargetGlobal): void {
  if (targetGlobal.global === undefined) {
    targetGlobal.global = targetGlobal;
  }
  if (targetGlobal.Buffer === undefined) {
    targetGlobal.Buffer = CompatBuffer;
  }
  if (typeof targetGlobal.setImmediate !== "function") {
    targetGlobal.setImmediate = (
      fn: (...args: unknown[]) => void,
      ...args: unknown[]
    ) => globalThis.setTimeout(() => fn(...args), 0);
  }
  if (typeof targetGlobal.clearImmediate !== "function") {
    targetGlobal.clearImmediate = (handle: unknown) => {
      globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
    };
  }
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
