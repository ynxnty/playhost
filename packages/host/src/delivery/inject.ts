import { type GameEngine, PLAYHOST_GLOBAL_KEY } from "@playhost/contract";

export type GamePatchScript =
  { src: string; inlineCode?: never } | { inlineCode: string; src?: never };

function escapeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeInlineScript(code: string): string {
  return code.replace(/<\/script/gi, "<\\/script");
}

function findOutsideComments(html: string, pattern: RegExp): number {
  const commentPattern = /<!--[\s\S]*?-->/g;
  const commentRanges: [number, number][] = [];
  for (const match of html.matchAll(commentPattern)) {
    if (match.index !== undefined) {
      commentRanges.push([match.index, match.index + match[0].length]);
    }
  }
  const globalPattern = new RegExp(
    pattern.source,
    pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`,
  );
  for (const match of html.matchAll(globalPattern)) {
    const idx = match.index;
    if (idx === undefined) {
      continue;
    }
    const insideComment = commentRanges.some(
      ([start, end]) => idx >= start && idx < end,
    );
    if (!insideComment) {
      return idx;
    }
  }
  return -1;
}

/**
 * Injects PlayHost runtime config, Common Patch, and Game Patch scripts into game HTML
 * in strict order: config -> Common Patch -> Game Patch -> game scripts (R0001-3, R0006-3).
 */
export function injectCompatScripts(
  html: string,
  options: {
    gameId: string;
    engine: GameEngine;
    commonPatchSrc: string;
    gamePatchScripts?: readonly GamePatchScript[];
  },
): string {
  const { gameId, engine, commonPatchSrc, gamePatchScripts = [] } = options;

  const tags: string[] = [
    `<script>window.${PLAYHOST_GLOBAL_KEY}=${escapeJsonForScript({ gameId, engine })};</script>`,
    `<script src="${escapeHtmlAttribute(commonPatchSrc)}"></script>`,
  ];

  // R0006-3: Always append Game Patch scripts strictly AFTER the Common Patch.
  for (const script of gamePatchScripts) {
    if ("src" in script && typeof script.src === "string") {
      tags.push(`<script src="${escapeHtmlAttribute(script.src)}"></script>`);
    } else if (
      "inlineCode" in script &&
      typeof script.inlineCode === "string"
    ) {
      tags.push(`<script>${escapeInlineScript(script.inlineCode)}</script>`);
    }
  }

  const block = `${tags.join("\n")}\n`;

  const firstScriptIdx = findOutsideComments(html, /<script\b/i);
  if (firstScriptIdx !== -1) {
    return `${html.slice(0, firstScriptIdx)}${block}${html.slice(firstScriptIdx)}`;
  }

  const headCloseIdx = findOutsideComments(html, /<\/head>/i);
  if (headCloseIdx !== -1) {
    return `${html.slice(0, headCloseIdx)}${block}${html.slice(headCloseIdx)}`;
  }

  const bodyOpenMatch = html.match(/<body\b[^>]*>/i);
  const bodyOpenIdx = findOutsideComments(html, /<body\b[^>]*>/i);
  if (bodyOpenIdx !== -1 && bodyOpenMatch?.[0]) {
    const insertAt = bodyOpenIdx + bodyOpenMatch[0].length;
    return `${html.slice(0, insertAt)}\n${block}${html.slice(insertAt)}`;
  }

  const doctypeMatch = html.match(/<!DOCTYPE[^>]*>\s*/i);
  if (doctypeMatch?.index === 0) {
    const insertAt = doctypeMatch[0].length;
    return `${html.slice(0, insertAt)}${block}${html.slice(insertAt)}`;
  }

  return `${block}${html}`;
}
