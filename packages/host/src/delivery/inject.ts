import { type GameEngine, PLAYHOST_GLOBAL_KEY } from "@playhost/contract";

export interface GamePatchScript {
  src?: string;
  inlineCode?: string;
}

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
    if (script.src) {
      tags.push(`<script src="${escapeHtmlAttribute(script.src)}"></script>`);
    } else if (script.inlineCode) {
      tags.push(`<script>${escapeInlineScript(script.inlineCode)}</script>`);
    }
  }

  const block = `${tags.join("\n")}\n`;

  const firstScriptMatch = html.match(/<script\b/i);
  if (firstScriptMatch?.index !== undefined) {
    return `${html.slice(0, firstScriptMatch.index)}${block}${html.slice(firstScriptMatch.index)}`;
  }

  const headCloseMatch = html.match(/<\/head>/i);
  if (headCloseMatch?.index !== undefined) {
    return `${html.slice(0, headCloseMatch.index)}${block}${html.slice(headCloseMatch.index)}`;
  }

  const bodyOpenMatch = html.match(/<body\b[^>]*>/i);
  if (bodyOpenMatch?.index !== undefined) {
    const insertAt = bodyOpenMatch.index + bodyOpenMatch[0].length;
    return `${html.slice(0, insertAt)}\n${block}${html.slice(insertAt)}`;
  }

  return `${block}${html}`;
}
