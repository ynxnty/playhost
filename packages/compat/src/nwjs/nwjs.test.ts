import { describe, expect, test } from "bun:test";
import { applyNwjsPatch } from "./index";

type VirtualRequire = (name: string) => Record<string, unknown>;

describe("compat/nwjs MV replacements", () => {
  test("provides process, nw.gui, path, os, and read-only HTTP virtual fs", () => {
    const requests: Array<{ method: string; url: string }> = [];
    const assets = new Map<string, string>([
      ["/games/mv_01/data/System.json", '{"gameTitle":"Demo MV"}'],
      ["/games/mv_01/bin/raw.bin", "\x00\x01\xfe\xff"],
    ]);

    class MockXhr {
      method = "";
      url = "";
      status = 404;
      responseText = "";
      open(method: string, url: string) {
        this.method = method;
        this.url = url;
        requests.push({ method, url });
      }
      overrideMimeType() {}
      getResponseHeader(name: string) {
        if (name === "Content-Length") {
          const data = assets.get(this.url);
          return data !== undefined ? String(data.length) : null;
        }
        return null;
      }
      send() {
        const data = assets.get(this.url);
        if (data === undefined) {
          this.status = 404;
          this.responseText = "";
          return;
        }
        this.status = 200;
        this.responseText = this.method === "HEAD" ? "" : data;
      }
    }

    const targetGlobal: Record<string, unknown> = {
      XMLHttpRequest: MockXhr,
      innerWidth: 816,
      innerHeight: 624,
    };

    applyNwjsPatch({ gameId: "mv_01", engine: "mv" }, targetGlobal);

    const vRequire = targetGlobal.require as VirtualRequire;
    interface TestProcessStub {
      platform: string;
      version: string;
      argv0: string;
      execArgv: string[];
      release: { name: string };
      config: { variables: Record<string, unknown> };
      features: Record<string, boolean>;
      allowedNodeEnvironmentFlags: Set<string>;
      mainModule: {
        id: string;
        filename: string;
        loaded: boolean;
        exports: Record<string, unknown>;
        children: unknown[];
        paths: string[];
        require?: VirtualRequire;
      };
      cwd: () => string;
      uptime: () => number;
      hrtime: {
        (previous?: [number, number]): [number, number];
        bigint: () => bigint;
      };
      cpuUsage: () => { user: number; system: number };
      resourceUsage: () => { maxRSS: number };
      emitWarning: (msg: string) => void;
      abort: () => void;
      kill: (pid: number) => boolean;
      stdin: {
        isTTY: boolean;
        on: (event: string, fn: (...args: unknown[]) => void) => unknown;
      };
      stdout: {
        write: (s: string) => boolean;
        isTTY: boolean;
        columns: number;
        rows: number;
      };
      stderr: {
        write: (s: string) => boolean;
        isTTY: boolean;
        columns: number;
        rows: number;
      };
      on: (event: string, fn: (...args: unknown[]) => void) => TestProcessStub;
      once: (
        event: string,
        fn: (...args: unknown[]) => void,
      ) => TestProcessStub;
      off: (event: string, fn: (...args: unknown[]) => void) => TestProcessStub;
      removeAllListeners: (event?: string) => TestProcessStub;
      emit: (event: string, ...args: unknown[]) => boolean;
      listenerCount: (event: string) => number;
      memoryUsage: () => { rss: number };
    }
    const proc = targetGlobal.process as TestProcessStub;
    expect(proc.platform).toBe("browser");
    expect(proc.version).toBe("v16.0.0");
    expect(proc.argv0).toBe("playhost");
    expect(proc.execArgv).toEqual([]);
    expect(proc.release.name).toBe("node");
    expect(proc.allowedNodeEnvironmentFlags).toBeInstanceOf(Set);
    expect(proc.mainModule.filename).toBe("/game/index.html");
    expect(proc.mainModule.loaded).toBe(true);
    expect(proc.mainModule.require).toBe(vRequire);
    expect(proc.mainModule.require?.("fs")).toBe(vRequire("fs"));
    expect(proc.cwd()).toBe("/game");
    expect(proc.uptime()).toBeGreaterThanOrEqual(0);
    expect(proc.cpuUsage()).toEqual({ user: 0, system: 0 });
    expect(proc.resourceUsage().maxRSS).toBe(0);
    expect(proc.kill(1)).toBe(true);
    expect(proc.stdin.isTTY).toBe(false);
    expect(typeof proc.stdin.on).toBe("function");
    expect(proc.stdout.columns).toBe(80);
    expect(proc.stderr.rows).toBe(24);
    expect(proc.memoryUsage().rss).toBe(0);

    // High-resolution timer (prevents "process.hrtime is not a function").
    const t0 = proc.hrtime();
    expect(t0).toHaveLength(2);
    expect(t0[1]).toBeGreaterThanOrEqual(0);
    expect(t0[1]).toBeLessThan(1_000_000_000);
    const delta = proc.hrtime(t0);
    expect(delta).toHaveLength(2);
    expect(delta[0]).toBeGreaterThanOrEqual(0);
    expect(delta[1]).toBeGreaterThanOrEqual(0);
    expect(delta[1]).toBeLessThan(1_000_000_000);
    const ns0 = proc.hrtime.bigint();
    expect(typeof ns0).toBe("bigint");
    expect(proc.hrtime.bigint() >= ns0).toBe(true);
    // Borrow case when previous nanosecond component exceeds current.
    const borrowDelta = proc.hrtime([t0[0] - 1, 999_999_999]);
    expect(borrowDelta[1]).toBeGreaterThanOrEqual(0);
    expect(borrowDelta[1]).toBeLessThan(1_000_000_000);

    // process, nw.process, nw.require, global, Buffer, and setImmediate wiring.
    expect(vRequire("process") as unknown).toBe(proc);
    expect(vRequire("node:process") as unknown).toBe(proc);
    const mvNw = targetGlobal.nw as {
      process?: unknown;
      require?: VirtualRequire;
    };
    expect(mvNw.process).toBe(proc);
    expect(mvNw.require).toBe(vRequire);
    expect(targetGlobal.global).toBe(targetGlobal);
    expect(typeof targetGlobal.setImmediate).toBe("function");
    expect(typeof targetGlobal.clearImmediate).toBe("function");

    // CompatBuffer via globalThis.Buffer and require("buffer").
    interface TestBufferCtor {
      from: (
        input: string | Uint8Array | ArrayBuffer | ArrayLike<number>,
        enc?: string,
      ) => Uint8Array & {
        toString: (enc?: string, start?: number, end?: number) => string;
        equals: (other: Uint8Array) => boolean;
        write: (
          str: string,
          offset?: number,
          length?: number,
          enc?: string,
        ) => number;
      };
      alloc: (
        size: number,
        fill?: string | number | Uint8Array,
        enc?: string,
      ) => Uint8Array & { toString: (enc?: string) => string };
      allocUnsafe: (size: number) => Uint8Array;
      isBuffer: (v: unknown) => boolean;
      concat: (list: readonly Uint8Array[], totalLength?: number) => Uint8Array;
      byteLength: (str: string, enc?: string) => number;
    }
    const bufMod = vRequire("buffer") as { Buffer: TestBufferCtor };
    expect(vRequire("node:buffer")).toBe(bufMod);
    expect(targetGlobal.Buffer as unknown).toBe(bufMod.Buffer);
    const B = bufMod.Buffer;
    const helloBuf = B.from("hello", "utf8");
    expect(B.isBuffer(helloBuf)).toBe(true);
    expect(B.isBuffer(new Uint8Array(1))).toBe(false);
    expect(helloBuf.toString("base64")).toBe("aGVsbG8=");
    expect(B.from("aGVsbG8=", "base64").toString("utf8")).toBe("hello");
    expect(B.from("4869", "hex").toString("utf8")).toBe("Hi");
    expect(helloBuf.toString("hex")).toBe("68656c6c6f");
    expect(helloBuf.toString("utf8", 1, 4)).toBe("ell");
    expect(B.from([0x41, 0x42]).toString("latin1")).toBe("AB");
    expect(helloBuf.equals(B.from("hello"))).toBe(true);
    expect(helloBuf.equals(B.from("world"))).toBe(false);
    const filled = B.alloc(4, "ab");
    expect(filled.toString("utf8")).toBe("abab");
    expect(B.allocUnsafe(3).byteLength).toBe(3);
    expect(B.concat([B.from("a"), B.from("bc")]).length).toBe(3);
    expect(B.byteLength("あ", "utf8")).toBe(3);
    expect(helloBuf.write("X", 0, 1, "utf8")).toBe(1);
    expect(helloBuf.toString("utf8")).toBe("Xello");

    // util and url module stubs.
    const utilMod = vRequire("util") as {
      format: (fmt: string, ...args: unknown[]) => string;
      inspect: (v: unknown) => string;
      types: { isUint8Array: (v: unknown) => boolean };
    };
    expect(vRequire("node:util")).toBe(utilMod);
    expect(utilMod.format("%s=%d%%", "x", 42.9)).toBe("x=42%");
    expect(utilMod.inspect(123)).toBe("123");
    expect(utilMod.types.isUint8Array(helloBuf)).toBe(true);

    const urlMod = vRequire("url") as {
      parse: (s: string) => { pathname: string; query: string };
      format: (o: {
        href?: string;
        protocol?: string;
        host?: string;
        pathname?: string;
      }) => string;
      fileURLToPath: (u: string) => string;
      pathToFileURL: (p: string) => URL;
    };
    expect(vRequire("node:url")).toBe(urlMod);
    expect(urlMod.parse("/a/b?c=1").pathname).toBe("/a/b");
    expect(urlMod.parse("/a/b?c=1").query).toBe("c=1");
    expect(
      urlMod.format({ protocol: "http:", host: "example.com", pathname: "/x" }),
    ).toBe("http://example.com/x");
    expect(urlMod.fileURLToPath("file:///game/data/a%20b.json")).toBe(
      "/game/data/a b.json",
    );
    expect(urlMod.pathToFileURL("/game/index.html").href).toBe(
      "file:///game/index.html",
    );

    // EventEmitter behavior on process (prevents "process.on is not a function").
    const seen: unknown[] = [];
    const onMsg = (v: unknown) => seen.push(`on:${String(v)}`);
    const onceMsg = (v: unknown) => seen.push(`once:${String(v)}`);
    expect(proc.on("test", onMsg)).toBe(proc);
    expect(proc.once("test", onceMsg)).toBe(proc);
    expect(proc.listenerCount("test")).toBe(2);
    expect(proc.emit("test", 1)).toBe(true);
    expect(proc.emit("test", 2)).toBe(true);
    expect(seen).toEqual(["on:1", "once:1", "on:2"]);
    expect(proc.off("test", onMsg)).toBe(proc);
    expect(proc.emit("test", 3)).toBe(false);
    proc.on("a", onMsg).on("b", onMsg);
    proc.removeAllListeners();
    expect(proc.listenerCount("a")).toBe(0);
    expect(proc.listenerCount("b")).toBe(0);

    // require("events") and require("node:events") return EventEmitter constructor.
    const eventsMod = vRequire("events") as unknown as {
      new (): {
        on: (e: string, fn: (v: unknown) => void) => unknown;
        emit: (e: string, v: unknown) => boolean;
      };
      EventEmitter: unknown;
    };
    expect(vRequire("node:events") as unknown).toBe(eventsMod);
    expect(eventsMod.EventEmitter).toBe(eventsMod);
    const customEmitter = new eventsMod();
    let customVal: unknown = null;
    customEmitter.on("ping", (v) => {
      customVal = v;
    });
    expect(customEmitter.emit("ping", "pong")).toBe(true);
    expect(customVal).toBe("pong");

    const fs = vRequire("fs") as {
      existsSync: (p: string) => boolean;
      readFileSync: (p: string, enc?: string) => string | Uint8Array;
      statSync: (p: string) => { isFile: () => boolean; size: number };
      mkdirSync: (p: string, opts?: { recursive?: boolean }) => void;
      writeFileSync: (p: string, d: string) => void;
      appendFileSync: (p: string, d: string) => void;
      readdirSync: (p: string) => string[];
      renameSync: (a: string, b: string) => void;
      unlinkSync: (p: string) => void;
      rmdirSync: (p: string) => void;
    };
    expect(vRequire("node:fs")).toBe(fs);

    // Read-only HTTP bridge with Windows backslash normalization.
    expect(fs.existsSync("data\\System.json")).toBe(true);
    expect(fs.readFileSync("/game/data/System.json", "utf8")).toBe(
      '{"gameTitle":"Demo MV"}',
    );
    expect(fs.readFileSync("bin/raw.bin")).toEqual(
      new Uint8Array([0x00, 0x01, 0xfe, 0xff]),
    );
    expect(fs.statSync("data/System.json").isFile()).toBe(true);
    expect(fs.statSync("data/System.json").size).toBe(23);
    expect(fs.existsSync("data/Missing.json")).toBe(false);
    expect(() => fs.readFileSync("data/Missing.json", "utf8")).toThrow(
      /ENOENT/,
    );

    // Paths outside /game never issue HTTP requests.
    const countBefore = requests.length;
    expect(fs.existsSync("/etc/passwd")).toBe(false);
    expect(requests.length).toBe(countBefore);

    // Ephemeral in-memory overlay supports write/append/readdir/rename/unlink/rmdir.
    fs.mkdirSync("/game/tmp/sub", { recursive: true });
    fs.writeFileSync("/game/tmp/sub/note.txt", "hello");
    fs.appendFileSync("/game/tmp/sub/note.txt", " world");
    expect(fs.readFileSync("/game/tmp/sub/note.txt", "utf8")).toBe(
      "hello world",
    );
    expect(fs.readdirSync("/game/tmp/sub")).toEqual(["note.txt"]);
    fs.renameSync("/game/tmp/sub/note.txt", "/game/tmp/sub/renamed.txt");
    expect(fs.existsSync("/game/tmp/sub/note.txt")).toBe(false);
    expect(fs.existsSync("/game/tmp/sub/renamed.txt")).toBe(true);
    fs.unlinkSync("/game/tmp/sub/renamed.txt");
    fs.rmdirSync("/game/tmp/sub");
    expect(fs.existsSync("/game/tmp/sub")).toBe(false);

    // path, os, and nw.gui replacements.
    const p = vRequire("node:path") as {
      join: (...parts: string[]) => string;
      dirname: (s: string) => string;
      extname: (s: string) => string;
    };
    expect(p.join("a\\b", "c.js")).toBe("a/b/c.js");
    expect(p.dirname("/game/data/System.json")).toBe("/game/data");
    expect(p.extname("/game/data/System.json")).toBe(".json");

    const os = vRequire("node:os") as {
      platform: () => string;
      arch: () => string;
      endianness: () => string;
      hostname: () => string;
      freemem: () => number;
      totalmem: () => number;
      cpus: () => unknown[];
      networkInterfaces: () => Record<string, unknown[]>;
      userInfo: () => { username: string; homedir: string };
      EOL: string;
    };
    expect(os.platform()).toBe("browser");
    expect(os.arch()).toBe("x64");
    expect(os.endianness()).toBe("LE");
    expect(os.hostname()).toBe("browser");
    expect(os.freemem()).toBe(0);
    expect(os.totalmem()).toBe(0);
    expect(os.cpus()).toEqual([]);
    expect(os.networkInterfaces()).toEqual({});
    expect(os.userInfo().username).toBe("player");
    expect(os.EOL).toBe("\n");

    const gui = vRequire("nw.gui") as {
      Window: {
        get: () => {
          width: number;
          resizeTo: (w: number, h: number) => void;
          toggleFullscreen: () => void;
          isFullscreen: boolean;
        };
      };
      Menu: new () => {
        items: unknown[];
        append: (item: unknown) => void;
        createMacBuiltin: (name?: string) => void;
      };
    };
    const win = gui.Window.get();
    expect(win.width).toBe(816);
    win.resizeTo(1024, 768);
    expect(win.width).toBe(1024);
    win.toggleFullscreen();
    expect(win.isFullscreen).toBe(true);
    const menu = new gui.Menu();
    menu.createMacBuiltin("Test");
    menu.append({ label: "File" });
    expect(menu.items.length).toBe(1);

    // Unsupported modules throw explicit guidance for Game Patch.
    expect(() => vRequire("child_process")).toThrow(/Game Patch/);
    expect(() => vRequire("crypto")).toThrow(/Unsupported module/);

    // MV does not expose fs.promises or fs/promises.
    expect((fs as Record<string, unknown>).promises).toBeUndefined();
    expect(() => vRequire("fs/promises")).toThrow(/Unsupported module/);
  });

  test("enforces path containment, POSIX errors, encodings, copy-on-write append, and nested directory rename", () => {
    const requests: string[] = [];
    const assets = new Map<string, { status: number; body: string }>([
      ["/games/mv_02/data/base.txt", { status: 200, body: "AB" }],
      ["/games/mv_02/data/err500.txt", { status: 500, body: "boom" }],
    ]);

    class MockXhr {
      method = "";
      url = "";
      status = 404;
      responseText = "";
      open(method: string, url: string) {
        this.method = method;
        this.url = url;
        requests.push(`${method} ${url}`);
      }
      overrideMimeType() {}
      getResponseHeader() {
        return null;
      }
      send() {
        const entry = assets.get(this.url);
        if (!entry) {
          this.status = 404;
          this.responseText = "";
          return;
        }
        this.status = entry.status;
        this.responseText = this.method === "HEAD" ? "" : entry.body;
      }
    }

    const targetGlobal: Record<string, unknown> = { XMLHttpRequest: MockXhr };
    applyNwjsPatch({ gameId: "mv_02", engine: "mv" }, targetGlobal);
    const vRequire = targetGlobal.require as VirtualRequire;
    const fs = vRequire("fs") as {
      constants: { F_OK: number; R_OK: number };
      existsSync: (p: string) => boolean;
      accessSync: (p: string) => void;
      readFileSync: (
        p: string,
        enc?: string | { encoding: string },
      ) => string | Uint8Array;
      writeFileSync: (p: string, d: string) => void;
      appendFileSync: (p: string, d: string) => void;
      mkdirSync: (p: string, opts?: { recursive?: boolean }) => void;
      readdirSync: (p: string) => string[];
      renameSync: (a: string, b: string) => void;
      unlinkSync: (p: string) => void;
      rmdirSync: (p: string) => void;
      statSync: (p: string) => unknown;
    };
    const p = vRequire("path") as {
      basename: (s: string, suf?: string) => string;
    };

    expect(p.basename("foo", "foo")).toBe("foo");
    expect(fs.constants.F_OK).toBe(0);
    expect(fs.constants.R_OK).toBe(4);

    // Traversal and prefix bypasses never hit HTTP.
    expect(fs.existsSync("/game/../../etc/passwd")).toBe(false);
    expect(fs.existsSync("..\\..\\etc\\passwd")).toBe(false);
    expect(fs.existsSync("/game2/secret")).toBe(false);
    expect(requests.length).toBe(0);
    expect(() => fs.writeFileSync("/etc/passwd", "x")).toThrow(/EACCES/);

    // Non-UTF-8 encodings return accurate decoded strings.
    expect(fs.readFileSync("data/base.txt", { encoding: "base64" })).toBe(
      "QUI=",
    );
    expect(fs.readFileSync("data/base.txt", "hex")).toBe("4142");
    expect(fs.readFileSync("data/base.txt", "latin1")).toBe("AB");
    expect(() => fs.accessSync("data/err500.txt")).toThrow(/EIO/);
    expect(() => fs.statSync("data/err500.txt")).toThrow(/EIO/);

    // Copy-on-write append preserves original HTTP asset bytes.
    fs.appendFileSync("data/base.txt", "CD");
    expect(fs.readFileSync("data/base.txt", "utf8")).toBe("ABCD");

    // Nested directory rename moves children; non-empty rmdir throws ENOTEMPTY.
    fs.mkdirSync("/game/dirA/sub", { recursive: true });
    fs.writeFileSync("/game/dirA/sub/file.txt", "nested");
    expect(() => fs.rmdirSync("/game/dirA")).toThrow(/ENOTEMPTY/);
    expect(() => fs.renameSync("/game/dirA", "/game/dirA/child")).toThrow(
      /EINVAL/,
    );
    fs.renameSync("/game/dirA", "/game/dirB");
    expect(fs.existsSync("/game/dirA/sub/file.txt")).toBe(false);
    expect(fs.readFileSync("/game/dirB/sub/file.txt", "utf8")).toBe("nested");
    expect(fs.readdirSync("/game/dirB/sub")).toEqual(["file.txt"]);

    // POSIX file/dir error codes.
    expect(() => fs.mkdirSync("/game/dirB/sub/file.txt")).toThrow(/EEXIST/);
    expect(() => fs.readFileSync("/game/dirB")).toThrow(/EISDIR/);
    expect(() => fs.unlinkSync("/game/dirB")).toThrow(/EISDIR/);
    expect(() => fs.rmdirSync("/game/dirB/sub/file.txt")).toThrow(/ENOTDIR/);
    expect(() => fs.rmdirSync("/game")).toThrow(/EPERM/);
  });
});

describe("compat/nwjs MZ replacements", () => {
  test("exposes nw.process, fs.promises, and fs/promises backed by fetch", async () => {
    const mockFetch = async (url: string, _init?: { method?: string }) => {
      if (url === "/games/mz_01/data/System.json") {
        return {
          ok: true,
          status: 200,
          text: async () => '{"gameTitle":"Demo MZ"}',
          arrayBuffer: async () =>
            new TextEncoder().encode('{"gameTitle":"Demo MZ"}').buffer,
          headers: {
            get: (n: string) => (n === "Content-Length" ? "23" : null),
          },
        };
      }
      return {
        ok: false,
        status: 404,
        text: async () => "",
        arrayBuffer: async () => new ArrayBuffer(0),
        headers: { get: () => null },
      };
    };

    const targetGlobal: Record<string, unknown> = { fetch: mockFetch };
    applyNwjsPatch({ gameId: "mz_01", engine: "mz" }, targetGlobal);

    const nw = targetGlobal.nw as {
      process?: {
        on?: (e: string, fn: () => void) => unknown;
        emit?: (e: string) => boolean;
      };
      App?: { on?: (e: string, fn: () => void) => unknown };
      Window?: {
        get: () => {
          on: (e: string, fn: () => void) => unknown;
          isDevToolsOpen: () => boolean;
          window: unknown;
        };
      };
    };
    expect(nw.process as unknown).toBe(targetGlobal.process);
    expect(typeof nw.process?.on).toBe("function");
    expect(typeof nw.App?.on).toBe("function");
    const mzWin = nw.Window?.get();
    expect(typeof mzWin?.on).toBe("function");
    expect(mzWin?.isDevToolsOpen()).toBe(false);
    expect(mzWin?.window).toBe(targetGlobal);

    const vRequire = targetGlobal.require as VirtualRequire;
    const fsp = vRequire("fs/promises") as {
      readFile: (p: string, enc?: string) => Promise<string | Uint8Array>;
      access: (p: string) => Promise<void>;
      stat: (p: string) => Promise<{ isFile: () => boolean; size: number }>;
      writeFile: (p: string, d: string) => Promise<void>;
    };
    const fsMod = vRequire("fs") as { promises: unknown };
    expect(fsMod.promises).toBe(fsp);

    await expect(fsp.access("data/System.json")).resolves.toBeUndefined();
    expect(await fsp.readFile("data/System.json", "utf8")).toBe(
      '{"gameTitle":"Demo MZ"}',
    );
    expect((await fsp.stat("data/System.json")).size).toBe(23);
    await expect(fsp.readFile("data/Missing.json", "utf8")).rejects.toThrow(
      /ENOENT/,
    );

    await fsp.writeFile("/game/mem.txt", "cached");
    expect(await fsp.readFile("/game/mem.txt", "utf8")).toBe("cached");
  });
});
