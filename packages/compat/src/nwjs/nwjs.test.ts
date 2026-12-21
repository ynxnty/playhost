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
      mainModule: { filename: string };
      cwd: () => string;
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
    expect(proc.mainModule.filename).toBe("/game/index.html");
    expect(proc.cwd()).toBe("/game");
    expect(proc.memoryUsage().rss).toBe(0);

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

    const os = vRequire("node:os") as { platform: () => string; EOL: string };
    expect(os.platform()).toBe("browser");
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
