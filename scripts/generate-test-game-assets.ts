import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

export const REPO_ROOT = resolve(import.meta.dir, "..");
export const TEST_GAME_DIR = join(REPO_ROOT, "fixtures", "mv-test-game");

const MEDIA_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".svg",
  ".avif",
  ".ico",
  ".ogg",
  ".m4a",
  ".mp3",
  ".wav",
  ".flac",
  ".aac",
  ".opus",
  ".mid",
  ".midi",
  ".webm",
  ".mp4",
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
  ".rpgmvp",
  ".rpgmvo",
  ".rpgmvm",
  ".png_",
  ".ogg_",
  ".m4a_",
]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

const OGG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let r = i << 24;
    for (let k = 0; k < 8; k += 1) {
      r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    }
    table[i] = r >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = (CRC32_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function oggCrc32(bytes: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    crc =
      ((crc << 8) ^
        (OGG_CRC_TABLE[((crc >>> 24) ^ (bytes[i] ?? 0)) & 0xff] ?? 0)) >>>
      0;
  }
  return crc >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + (bytes[i] ?? 0)) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = (value >>> 24) & 0xff;
  buf[offset + 1] = (value >>> 16) & 0xff;
  buf[offset + 2] = (value >>> 8) & 0xff;
  buf[offset + 3] = value & 0xff;
}

function writeU32LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
  buf[offset + 2] = (value >>> 16) & 0xff;
  buf[offset + 3] = (value >>> 24) & 0xff;
}

function writeU64LE(buf: Uint8Array, offset: number, value: bigint): void {
  const lo = Number(value & 0xffffffffn);
  const hi = Number((value >> 32n) & 0xffffffffn);
  writeU32LE(buf, offset, lo);
  writeU32LE(buf, offset + 4, hi);
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function makeZlibStored(raw: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  const maxBlock = 65535;
  let pos = 0;
  while (pos < raw.length || raw.length === 0) {
    const len = Math.min(maxBlock, raw.length - pos);
    const isFinal = pos + len >= raw.length ? 1 : 0;
    const nlen = ~len & 0xffff;
    const header = new Uint8Array(5);
    header[0] = isFinal;
    header[1] = len & 0xff;
    header[2] = (len >>> 8) & 0xff;
    header[3] = nlen & 0xff;
    header[4] = (nlen >>> 8) & 0xff;
    chunks.push(header, raw.subarray(pos, pos + len));
    pos += len;
    if (raw.length === 0) {
      break;
    }
  }
  const checksum = new Uint8Array(4);
  writeU32BE(checksum, 0, adler32(raw));
  chunks.push(checksum);
  return concatBytes(chunks);
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeU32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i += 1) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  writeU32BE(chunk, 8 + data.length, crc);
  return chunk;
}

/**
 * Deterministic 1-bit indexed-color solid PNG encoder.
 * Uses uncompressed DEFLATE stored blocks so output is byte-identical across OSes.
 */
function createSolidIndexedPng(
  width: number,
  height: number,
  rgb: readonly [number, number, number],
): Uint8Array {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = 1; // bit depth: 1
  ihdr[9] = 3; // color type: indexed palette
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter: adaptive
  ihdr[12] = 0; // interlace: none

  const plte = new Uint8Array([rgb[0], rgb[1], rgb[2], 0, 0, 0]);
  const rowBytes = Math.ceil(width / 8);
  const rawScanlines = new Uint8Array((1 + rowBytes) * height); // filter byte 0, pixel index 0
  const idat = makeZlibStored(rawScanlines);

  return concatBytes([
    signature,
    makePngChunk("IHDR", ihdr),
    makePngChunk("PLTE", plte),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", new Uint8Array(0)),
  ]);
}

function makeOggPage(params: {
  headerType: number;
  granulePos: bigint;
  serial: number;
  sequence: number;
  packet: Uint8Array;
}): Uint8Array {
  const { headerType, granulePos, serial, sequence, packet } = params;
  const lacing: number[] = [];
  let remaining = packet.length;
  while (remaining >= 255) {
    lacing.push(255);
    remaining -= 255;
  }
  lacing.push(remaining);

  const page = new Uint8Array(27 + lacing.length + packet.length);
  page[0] = 0x4f; // 'O'
  page[1] = 0x67; // 'g'
  page[2] = 0x67; // 'g'
  page[3] = 0x53; // 'S'
  page[4] = 0; // version
  page[5] = headerType;
  writeU64LE(page, 6, granulePos);
  writeU32LE(page, 14, serial);
  writeU32LE(page, 18, sequence);
  writeU32LE(page, 22, 0); // CRC placeholder
  page[26] = lacing.length;
  for (let i = 0; i < lacing.length; i += 1) {
    page[27 + i] = lacing[i] ?? 0;
  }
  page.set(packet, 27 + lacing.length);
  writeU32LE(page, 22, oggCrc32(page));
  return page;
}

/**
 * Deterministic minimal silent Ogg Opus stream (OpusHead + OpusTags + silent frame).
 */
function createSilentOggOpus(): Uint8Array {
  const serial = 0x504c4159; // "PLAY"
  const encoder = new TextEncoder();

  const opusHead = new Uint8Array(19);
  opusHead.set(encoder.encode("OpusHead"), 0);
  opusHead[8] = 1; // version
  opusHead[9] = 1; // channel count (mono)
  opusHead[10] = 0; // pre-skip lo
  opusHead[11] = 0; // pre-skip hi
  writeU32LE(opusHead, 12, 48000); // input sample rate
  opusHead[16] = 0; // output gain
  opusHead[17] = 0;
  opusHead[18] = 0; // channel mapping family

  const vendor = encoder.encode("playhost");
  const opusTags = new Uint8Array(8 + 4 + vendor.length + 4);
  opusTags.set(encoder.encode("OpusTags"), 0);
  writeU32LE(opusTags, 8, vendor.length);
  opusTags.set(vendor, 12);
  writeU32LE(opusTags, 12 + vendor.length, 0); // 0 user comments

  // Minimal valid silent Opus packet (TOC=0xF8: 20ms CELT/FB mono, silence frame)
  const silentPacket = new Uint8Array([0xf8, 0xff, 0xfe]);

  return concatBytes([
    makeOggPage({
      headerType: 0x02, // BOS
      granulePos: 0n,
      serial,
      sequence: 0,
      packet: opusHead,
    }),
    makeOggPage({
      headerType: 0x00,
      granulePos: 0n,
      serial,
      sequence: 1,
      packet: opusTags,
    }),
    makeOggPage({
      headerType: 0x04, // EOS
      granulePos: 960n,
      serial,
      sequence: 2,
      packet: silentPacket,
    }),
  ]);
}

const PNG_SPECS: ReadonlyArray<{
  path: string;
  width: number;
  height: number;
  rgb: readonly [number, number, number];
}> = [
  { path: "icon/icon.png", width: 32, height: 32, rgb: [32, 64, 128] },
  { path: "img/system/Window.png", width: 192, height: 192, rgb: [24, 32, 64] },
  { path: "img/system/IconSet.png", width: 512, height: 32, rgb: [64, 64, 64] },
  { path: "img/system/Balloon.png", width: 384, height: 32, rgb: [80, 80, 80] },
  { path: "img/system/Shadow1.png", width: 48, height: 48, rgb: [0, 0, 0] },
  { path: "img/system/Shadow2.png", width: 64, height: 48, rgb: [0, 0, 0] },
  { path: "img/system/Loading.png", width: 193, height: 53, rgb: [32, 48, 80] },
  {
    path: "img/system/Damage.png",
    width: 160,
    height: 120,
    rgb: [200, 200, 200],
  },
  { path: "img/system/States.png", width: 96, height: 96, rgb: [96, 32, 96] },
  {
    path: "img/system/Weapons1.png",
    width: 576,
    height: 384,
    rgb: [96, 96, 96],
  },
  {
    path: "img/system/Weapons2.png",
    width: 576,
    height: 384,
    rgb: [96, 96, 96],
  },
  {
    path: "img/system/Weapons3.png",
    width: 576,
    height: 384,
    rgb: [96, 96, 96],
  },
  {
    path: "img/system/ButtonSet.png",
    width: 480,
    height: 96,
    rgb: [48, 48, 48],
  },
  { path: "img/titles1/Title.png", width: 816, height: 624, rgb: [16, 24, 48] },
];

export function buildExpectedTestGameAssets(): Map<string, Uint8Array> {
  const assets = new Map<string, Uint8Array>();
  for (const spec of PNG_SPECS) {
    assets.set(
      spec.path,
      createSolidIndexedPng(spec.width, spec.height, spec.rgb),
    );
  }
  assets.set("audio/se/Silent.ogg", createSilentOggOpus());
  return assets;
}

function collectMediaFiles(rootDir: string): string[] {
  if (!existsSync(rootDir)) {
    return [];
  }
  const results: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      const lower = entry.name.toLowerCase();
      const dotIdx = lower.lastIndexOf(".");
      if (
        entry.isSymbolicLink() ||
        (dotIdx !== -1 && MEDIA_EXTENSIONS.has(lower.slice(dotIdx)))
      ) {
        results.push(relative(rootDir, fullPath).replace(/\\/g, "/"));
      }
    }
  };
  walk(rootDir);
  return results.sort();
}

export function generateTestGameAssets(
  targetDir: string = TEST_GAME_DIR,
): string[] {
  const assets = buildExpectedTestGameAssets();
  const written: string[] = [];
  for (const [relPath, bytes] of assets.entries()) {
    const outPath = join(targetDir, relPath);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, bytes);
    written.push(relPath);
  }
  return written.sort();
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

export function verifyTestGameAssets(targetDir: string = TEST_GAME_DIR): {
  errors: string[];
} {
  const errors: string[] = [];
  const expected = buildExpectedTestGameAssets();
  const actualFiles = collectMediaFiles(targetDir);
  const actualSet = new Set(actualFiles);

  for (const [relPath, expectedBytes] of expected.entries()) {
    const fullPath = join(targetDir, relPath);
    if (!actualSet.has(relPath) || !existsSync(fullPath)) {
      errors.push(`[R0009-4] Missing generated test asset: ${relPath}`);
      continue;
    }
    const actualBytes = new Uint8Array(readFileSync(fullPath));
    if (!bytesEqual(actualBytes, expectedBytes)) {
      errors.push(
        `[R0009-4] Test asset does not match deterministic generator output: ${relPath}`,
      );
    }
  }

  for (const relPath of actualFiles) {
    if (!expected.has(relPath)) {
      errors.push(
        `[R0009-4] Unexpected media file inside test game fixture (possible RTP leak): ${relPath}`,
      );
    }
  }

  return { errors };
}

if (import.meta.main) {
  const checkOnly = process.argv.includes("--check");
  if (checkOnly) {
    const result = verifyTestGameAssets(TEST_GAME_DIR);
    if (result.errors.length > 0) {
      for (const error of result.errors) {
        console.error(error);
      }
      process.exit(1);
    }
    console.log(
      `Test game assets verified (${buildExpectedTestGameAssets().size} files match generator output).`,
    );
  } else {
    const written = generateTestGameAssets(TEST_GAME_DIR);
    console.log(`Generated ${written.length} deterministic test game assets.`);
  }
}
