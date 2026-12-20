import { describe, expect, test } from "bun:test";
import { GamePatchConfigSchema, SafePluginNameSchema } from "./patches";

describe("GamePatchConfigSchema (R0006-4)", () => {
  test("accepts all 4 documented Game Patch operations", () => {
    const parsed = GamePatchConfigSchema.parse({
      version: 1,
      operations: [
        { type: "disable_plugin", pluginName: "BrokenPlugin" },
        {
          type: "set_plugin_params",
          pluginName: "TargetPlugin",
          parameters: { mode: "safe", retries: "0" },
        },
        {
          type: "replace_plugin_file",
          pluginName: "OldNwPlugin",
          code: "/* replacement */",
        },
        {
          type: "inject_script",
          label: "Hotfix",
          code: "window.__FIXED__ = true;",
        },
      ],
    });
    expect(parsed.operations).toHaveLength(4);
  });

  test("rejects unknown operations, extra fields, unsupported version, and traversal plugin names", () => {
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

    for (const badName of ["../evil", "a/b", "a\\b", "..", ".", "foo..bar"]) {
      expect(SafePluginNameSchema.safeParse(badName).success).toBe(false);
    }
  });
});
