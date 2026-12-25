import { MAX_IMAGE_BYTES } from "@marscal/contracts";

/**
 * Photos and logos are drawn again here before they are sent. That fits any file into the
 * limits, turns an SVG into pixels and leaves out what the camera wrote in the file, such as
 * the place.
 */

/** Pixels on a side of a saved photo: sharp at the largest size on a dense screen. */
const PHOTO_SIDE = 512;
const LOGO = { width: 800, height: 240 };
/** Large photos are scaled down once, so moving them stays smooth. */
const WORKING_SIDE = 2048;

export type Picture = HTMLImageElement | HTMLCanvasElement;
/** The square of a picture that is kept, in its own pixels. */
export interface Crop {
  x: number;
  y: number;
  side: number;
}

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas");
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

/** Runs `use` while the file can be drawn. Fails for a file that the browser cannot show. */
async function withImage<T>(file: Blob, use: (image: HTMLImageElement) => T | Promise<T>) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Unreadable picture"));
      image.src = url;
    });
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("Picture without a size");
    return await use(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No picture"))), type, quality),
  );
}

/** Opens a photo to choose the part to keep. */
export function openPhoto(file: Blob): Promise<HTMLCanvasElement> {
  return withImage(file, (image) => {
    const { naturalWidth: w, naturalHeight: h } = image;
    const scale = Math.min(1, WORKING_SIDE / Math.max(w, h));
    const canvas = canvasOf(w * scale, h * scale);
    const ctx = context(canvas);
    // Photos are saved without transparency.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  });
}

export function drawCrop(target: HTMLCanvasElement, picture: Picture, { x, y, side }: Crop) {
  context(target).drawImage(picture, x, y, side, side, 0, 0, target.width, target.height);
}

export function photoFile(picture: Picture, crop: Crop): Promise<Blob> {
  const canvas = canvasOf(PHOTO_SIDE, PHOTO_SIDE);
  drawCrop(canvas, picture, crop);
  return toBlob(canvas, "image/jpeg", 0.9);
}

/** The whole logo with its transparency, as large as the pages can show it. */
export function logoFile(file: Blob): Promise<Blob> {
  return withImage(file, async (image) => {
    const { naturalWidth: w, naturalHeight: h } = image;
    let scale = Math.min(LOGO.width / w, LOGO.height / h);
    // A drawing has no pixels of its own and can grow. A picture would only blur.
    if (file.type !== "image/svg+xml") scale = Math.min(1, scale);
    for (;;) {
      const canvas = canvasOf(w * scale, h * scale);
      context(canvas).drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await toBlob(canvas, "image/png");
      if (blob.size <= MAX_IMAGE_BYTES) return blob;
      scale *= 0.8;
    }
  });
}
