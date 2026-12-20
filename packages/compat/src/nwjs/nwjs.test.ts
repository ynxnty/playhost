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
    const proc = targetGlobal.process as {
      platform: string;
      mainModule: { filename: string };
      cwd: () => string;
    };
    expect(proc.platform).toBe("browser");
    expect(proc.mainModule.filename).toBe("/game/index.html");
    expect(proc.cwd()).toBe("/game");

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

    const nw = targetGlobal.nw as { process?: unknown };
    expect(nw.process).toBe(targetGlobal.process);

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
