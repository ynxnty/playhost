import type { GamePatchOperation } from "@playhost/contract";
import type { GamePatchScript } from "./inject";

interface PluginEntryLike {
  name?: unknown;
  status?: unknown;
  parameters?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * Applies `disable_plugin` and `set_plugin_params` operations to a game's `js/plugins.js`
 * without modifying the original file on disk.
 */
export function applyPluginListPatch(
  rawPluginsJs: string,
  operations: readonly GamePatchOperation[],
): string {
  const listOps = operations.filter(
    (op) => op.type === "disable_plugin" || op.type === "set_plugin_params",
  );
  if (listOps.length === 0) {
    return rawPluginsJs;
  }

  const arrayMatch = rawPluginsJs.match(
    /var\s+\$plugins\s*=\s*(\[[\s\S]*\])\s*;?/,
  );
  if (arrayMatch?.[1] && arrayMatch.index !== undefined) {
    try {
      const parsed = JSON.parse(arrayMatch[1]) as unknown;
      if (Array.isArray(parsed)) {
        const entries = parsed.map((entry) =>
          entry && typeof entry === "object"
            ? { ...(entry as PluginEntryLike) }
            : entry,
        );
        for (const op of listOps) {
          for (const entry of entries) {
            if (!entry || typeof entry !== "object") {
              continue;
            }
            const record = entry as PluginEntryLike;
            if (record.name !== op.pluginName) {
              continue;
            }
            if (op.type === "disable_plugin") {
              record.status = false;
            } else if (op.type === "set_plugin_params") {
              const currentParams =
                record.parameters && typeof record.parameters === "object"
                  ? record.parameters
                  : {};
              record.parameters = { ...currentParams, ...op.parameters };
            }
          }
        }
        const replacement = `var $plugins =\n${JSON.stringify(entries, null, 2)};`;
        return (
          rawPluginsJs.slice(0, arrayMatch.index) +
          replacement +
          rawPluginsJs.slice(arrayMatch.index + arrayMatch[0].length)
        );
      }
    } catch {
      // Fall through to safe runtime post-processor for non-JSON plugins.js syntax.
    }
  }

  const escapedOps = JSON.stringify(listOps)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const suffix = [
    ";(function(){",
    '  var list = typeof $plugins !== "undefined" ? $plugins : globalThis.$plugins;',
    "  if (!Array.isArray(list)) return;",
    `  var ops = ${escapedOps};`,
    "  for (var i = 0; i < ops.length; i++) {",
    "    var op = ops[i];",
    "    for (var j = 0; j < list.length; j++) {",
    "      var entry = list[j];",
    "      if (!entry || entry.name !== op.pluginName) continue;",
    '      if (op.type === "disable_plugin") {',
    "        entry.status = false;",
    '      } else if (op.type === "set_plugin_params") {',
    "        var base = (entry.parameters && typeof entry.parameters === 'object') ? entry.parameters : {};",
    "        var next = Object.assign({}, base);",
    "        var keys = Object.keys(op.parameters);",
    "        for (var k = 0; k < keys.length; k++) {",
    "          var key = keys[k];",
    '          if (key === "__proto__" || key === "constructor" || key === "prototype") continue;',
    "          next[key] = op.parameters[key];",
    "        }",
    "        entry.parameters = next;",
    "      }",
    "    }",
    "  }",
    "})();",
  ].join("\n");
  return `${rawPluginsJs}\n${suffix}\n`;
}

/**
 * Returns replacement source code for a plugin if a `replace_plugin_file` operation targets it.
 * When multiple replacements target the same plugin, the last one wins.
 */
export function findReplacementPluginCode(
  pluginName: string,
  operations: readonly GamePatchOperation[],
): string | null {
  let replacement: string | null = null;
  for (const op of operations) {
    if (op.type === "replace_plugin_file" && op.pluginName === pluginName) {
      replacement = op.code;
    }
  }
  return replacement;
}

/**
 * Converts `inject_script` operations into inline Game Patch scripts applied after Common Patch.
 */
export function extractInjectedScripts(
  operations: readonly GamePatchOperation[],
): GamePatchScript[] {
  const scripts: GamePatchScript[] = [];
  for (const op of operations) {
    if (op.type === "inject_script") {
      scripts.push({ inlineCode: op.code });
    }
  }
  return scripts;
}
