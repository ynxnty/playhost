import { describe, expect, test } from "bun:test";
import { GamePatchConfigSchema, SafePluginNameSchema } from "./patches";

describe("GamePatchConfigSchema (R0006-4)", () => {
  test("accepts all 4 documented Game Patch operations including non-ASCII plugin names", () => {
    const parsed = GamePatchConfigSchema.parse({
      version: 1,
      operations: [
        { type: "disable_plugin", pluginName: "BrokenPlugin" },
        { type: "disable_plugin", pluginName: "日本語プラグイン(v2)+@fix" },
        {
          type: "set_plugin_params",
          pluginName: "TargetPlugin",
          parameters: { mode: "safe", retries: "0" },
        },
        {
          type: "replace_plugin_file",
          pluginName: "OldNwPlugin",
          code: "",
        },
        {
          type: "inject_script",
          label: "Hotfix",
          code: "window.__FIXED__ = true;",
        },
      ],
    });
    expect(parsed.operations).toHaveLength(5);
  });

  test("rejects unknown operations, extra fields, unsupported version, blank inject code, and traversal plugin names", () => {
    expect(
      GamePatchConfigSchema.safeParse({
        version: 1,
        operations: [{ type: "delete_file", path: "data/System.json" }],
      }).success,
    ).toBe(false);

    expect(
      GamePatchConfigSchema.safeParse({
        version: 1,
        operations: [],
        extra: true,
      }).success,
    ).toBe(false);

    expect(
      GamePatchConfigSchema.safeParse({
        version: 1,
        operations: [
          { type: "disable_plugin", pluginName: "Foo", unexpected: 1 },
        ],
      }).success,
    ).toBe(false);

    expect(
      GamePatchConfigSchema.safeParse({
        version: 2,
        operations: [],
      }).success,
    ).toBe(false);

    expect(
      GamePatchConfigSchema.safeParse({
        version: 1,
        operations: [{ type: "inject_script", code: "   \n  " }],
      }).success,
    ).toBe(false);

    for (const badName of [
      "../evil",
      "a/b",
      "a\\b",
      "..",
      ".",
      "foo..bar",
      "bad%20name",
      "   ",
    ]) {
      expect(SafePluginNameSchema.safeParse(badName).success).toBe(false);
    }
  });
});
