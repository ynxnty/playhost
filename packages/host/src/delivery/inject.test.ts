import { describe, expect, test } from "bun:test";
import { injectCompatScripts } from "./inject";

describe("injectCompatScripts (R0006-3)", () => {
  test("injects config, then common patch, then game patch strictly before first game script (MV)", () => {
    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Sample MV</title>
</head>
<body>
  <script type="text/javascript" src="js/libs/pixi.js"></script>
  <script type="text/javascript" src="js/main.js"></script>
</body>
</html>`;

    const injected = injectCompatScripts(html, {
      gameId: "mv-1",
      engine: "mv",
      commonPatchSrc: "/compat/compat.iife.js",
      gamePatchScripts: [
        { src: "/games/mv-1/__patches/fix.js" },
        { inlineCode: "window.__GAME_PATCH_RAN__ = true;" },
      ],
    });

    const configIdx = injected.indexOf("window.__PLAYHOST__");
    const commonIdx = injected.indexOf('/compat/compat.iife.js"');
    const gamePatchSrcIdx = injected.indexOf("/games/mv-1/__patches/fix.js");
    const gamePatchInlineIdx = injected.indexOf("window.__GAME_PATCH_RAN__");
    const firstGameScriptIdx = injected.indexOf("js/libs/pixi.js");

    expect(configIdx).toBeGreaterThan(-1);
    expect(commonIdx).toBeGreaterThan(configIdx);
    expect(gamePatchSrcIdx).toBeGreaterThan(commonIdx);
    expect(gamePatchInlineIdx).toBeGreaterThan(gamePatchSrcIdx);
    expect(firstGameScriptIdx).toBeGreaterThan(gamePatchInlineIdx);
  });

  test("handles MZ layout and empty game patch list, escaping HTML-sensitive characters", () => {
    const html = `<html><head><script src="js/main.js"></script></head><body></body></html>`;
    const injected = injectCompatScripts(html, {
      gameId: 'id"</script>',
      engine: "mz",
      commonPatchSrc: "/compat/compat.iife.js",
    });

    expect(injected).not.toContain('id"</script>');
    expect(injected).toContain("\\u003c/script\\u003e");
    expect(injected.indexOf("/compat/compat.iife.js")).toBeLessThan(
      injected.indexOf("js/main.js"),
    );
  });

  test("works on minimal HTML without head or script tags", () => {
    const html = "<html><body><canvas id='game'></canvas></body></html>";
    const injected = injectCompatScripts(html, {
      gameId: "min-1",
      engine: "mv",
      commonPatchSrc: "/compat/compat.iife.js",
    });

    expect(injected.indexOf("/compat/compat.iife.js")).toBeLessThan(
      injected.indexOf("<canvas"),
    );
  });

  test("ignores commented-out script tags and preserves leading DOCTYPE", () => {
    const commentedHtml = `<!DOCTYPE html>
<html>
<head>
  <!-- <script src="js/old.js"></script> -->
</head>
<body>
  <script src="js/real.js"></script>
</body>
</html>`;
    const injected = injectCompatScripts(commentedHtml, {
      gameId: "c1",
      engine: "mv",
      commonPatchSrc: "/compat/compat.iife.js",
    });
    const commentEnd = injected.indexOf("-->");
    expect(injected.indexOf("/compat/compat.iife.js")).toBeGreaterThan(
      commentEnd,
    );
    expect(injected.indexOf("/compat/compat.iife.js")).toBeLessThan(
      injected.indexOf("js/real.js"),
    );

    const doctypeOnly = "<!DOCTYPE html><html></html>";
    const injectedDoctype = injectCompatScripts(doctypeOnly, {
      gameId: "d1",
      engine: "mz",
      commonPatchSrc: "/compat/compat.iife.js",
    });
    expect(injectedDoctype.startsWith("<!DOCTYPE html>")).toBe(true);
  });
});
