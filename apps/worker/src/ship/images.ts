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

/**
 * Rewrites a picture no wider than the given width, keeping its format.
 *
 * The format is kept on purpose: changing a PNG to WebP would mean changing every reference to it,
 * which is a much larger change than the problem being fixed and more than anybody asked for.
 */
export async function shrinkImage(
  input: Buffer,
  maxWidth: number,
): Promise<{ bytes: Buffer; width: number } | null> {
  const image = sharp(input).rotate();
  const meta = await image.metadata();
  if (!meta.width || meta.width <= maxWidth) return null;
  const resized = image.resize({ width: maxWidth, withoutEnlargement: true });
  const out =
    meta.format === "png"
      ? await resized.png({ compressionLevel: 9, palette: true }).toBuffer({ resolveWithObject: true })
      : meta.format === "webp"
        ? await resized.webp({ quality: 82 }).toBuffer({ resolveWithObject: true })
        : await resized.jpeg({ quality: 82, mozjpeg: true }).toBuffer({ resolveWithObject: true });
  return { bytes: Buffer.from(out.data), width: out.info.width };
}
