// Image autopilot (capability C04): fetch a public image, resize to at most 1600 px wide and convert to WebP.
import sharp from "sharp";

export interface OptimisedImage {
  webp: Uint8Array;
  width: number;
  height: number;
  before: number; // bytes before
}

export async function optimiseImage(url: string, signal?: AbortSignal): Promise<OptimisedImage> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`The image answered ${res.status}`);
  return optimiseBuffer(Buffer.from(await res.arrayBuffer()));
}

export async function optimiseBuffer(input: Buffer): Promise<OptimisedImage> {
  const out = await sharp(input)
    .rotate()
    .resize({ width: 1600, withoutEnlargement: true })
    .webp({ quality: 78 })
    .toBuffer({ resolveWithObject: true });
  return {
    webp: new Uint8Array(out.data),
    width: out.info.width,
    height: out.info.height,
    before: input.length,
  };
}
