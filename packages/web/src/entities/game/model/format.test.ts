import { describe, expect, test } from "bun:test";
import { formatLastPlayedAt, sortGamesForLibrary } from "./format";

describe("game format helpers", () => {
  test("formatLastPlayedAt returns 未プレイ for null or invalid ISO values", () => {
    expect(formatLastPlayedAt(null)).toBe("未プレイ");
    expect(formatLastPlayedAt("invalid-date")).toBe("未プレイ");
    expect(formatLastPlayedAt("2026-12-20T12:00:00.000Z")).toContain("2026");
  });

  test("sortGamesForLibrary prioritizes most recently played then registeredAt desc", () => {
    const games = [
      {
        id: "old",
        title: "Old",
        engine: "mv" as const,
        status: "available" as const,
        registeredAt: "2026-01-01T00:00:00.000Z",
        lastPlayedAt: null,
      },
      {
        id: "newer-unplayed",
        title: "Newer Unplayed",
        engine: "mz" as const,
        status: "available" as const,
        registeredAt: "2026-06-01T00:00:00.000Z",
        lastPlayedAt: null,
      },
      {
        id: "played-recent",
        title: "Played Recent",
        engine: "mv" as const,
        status: "available" as const,
        registeredAt: "2026-01-02T00:00:00.000Z",
        lastPlayedAt: "2026-12-20T10:00:00.000Z",
      },
      {
        id: "invalid-last-played",
        title: "Invalid Last Played",
        engine: "mv" as const,
        status: "available" as const,
        registeredAt: "2026-03-01T00:00:00.000Z",
        lastPlayedAt: "not-a-date",
      },
    ];
    expect(sortGamesForLibrary(games).map((g) => g.id)).toEqual([
      "played-recent",
      "newer-unplayed",
      "invalid-last-played",
      "old",
    ]);
  });
});
