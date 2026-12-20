import type { QrCodeData } from "@playhost/contract";
import { encode } from "uqr";

const QR_BORDER_MODULES = 4;

export function encodeQrCode(text: string): QrCodeData {
  if (text.length === 0) {
    throw new Error("QR code text must not be empty");
  }

  const matrix = encode(text, { ecc: "M", border: QR_BORDER_MODULES });
  const segments: string[] = [];

  for (let y = 0; y < matrix.size; y += 1) {
    const row = matrix.data[y];
    if (!row) {
      continue;
    }
    let x = 0;
    while (x < matrix.size) {
      if (!row[x]) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < matrix.size && row[x]) {
        x += 1;
      }
      const len = x - start;
      segments.push(`M${start} ${y}h${len}v1h-${len}z`);
    }
  }

  return {
    size: matrix.size,
    path: segments.join(""),
  };
}

export function renderQrSvg(text: string): string {
  const { size, path } = encodeQrCode(text);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#ffffff"/><path d="${path}" fill="#000000"/></svg>`;
}
