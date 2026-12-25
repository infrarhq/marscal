import type { TypedApp } from "../app.js";

/** The start of a real file, with the size it claims: all that the server reads. */
export function png(width: number, height: number, bytes = 64): Buffer {
  const b = Buffer.alloc(bytes);
  b.write("\x89PNG\r\n\x1a\n", 0, "latin1");
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

export function jpeg(width: number, height: number): Buffer {
  const comment = Buffer.from([0xff, 0xfe, 0x00, 0x06, 1, 2, 3, 4]);
  const tables = Buffer.from([0xff, 0xc4, 0x00, 0x04, 0, 0]);
  const frame = Buffer.from([0xff, 0xc2, 0x00, 0x0b, 8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  frame.writeUInt16BE(height, 5);
  frame.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), comment, tables, frame, Buffer.alloc(16)]);
}

export function webp(kind: "VP8 " | "VP8L" | "VP8X", width: number, height: number): Buffer {
  const b = Buffer.alloc(40);
  b.write("RIFF", 0, "latin1");
  b.write("WEBP", 8, "latin1");
  b.write(kind, 12, "latin1");
  if (kind === "VP8 ") {
    b.writeUInt16LE(width, 26);
    b.writeUInt16LE(height, 28);
  } else if (kind === "VP8L") {
    b[20] = 0x2f;
    b.writeUInt32LE(((width - 1) | ((height - 1) << 14)) >>> 0, 21);
  } else {
    b.writeUIntLE(width - 1, 24, 3);
    b.writeUIntLE(height - 1, 27, 3);
  }
  return b;
}

/** Sends a picture as the body, as the web app does. */
export async function sendPicture(
  h: { app: TypedApp },
  cookie: string | undefined,
  url: string,
  content: Buffer,
  type = "image/png",
) {
  const res = await h.app.inject({
    method: "PUT",
    url,
    payload: content,
    headers: { "content-type": type },
    ...(cookie ? { cookies: { marscal_session: cookie } } : {}),
  });
  return { status: res.statusCode, body: res.json() };
}
