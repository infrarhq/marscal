import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_IMAGE_SIDE } from "@marscal/contracts";
import type { TypedApp } from "../app.js";
import type { Tx } from "../db/pool.js";
import { badRequest } from "./errors.js";

interface Picture {
  type: (typeof IMAGE_TYPES)[number];
  width: number;
  height: number;
}

/** A JPEG is a list of segments. The one that starts a frame holds the size. */
function readJpeg(b: Buffer): Picture | null {
  let at = 2;
  while (at + 9 <= b.length && b[at] === 0xff) {
    const marker = b[at + 1] as number;
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    // C4, C8 and CC hold tables, not a frame.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return {
        type: "image/jpeg",
        width: b.readUInt16BE(at + 7),
        height: b.readUInt16BE(at + 5),
      };
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

function readWebp(b: Buffer): Picture | null {
  const size = (width: number, height: number): Picture => ({ type: "image/webp", width, height });
  switch (b.toString("latin1", 12, 16)) {
    case "VP8 ":
      return size(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
    case "VP8L": {
      const bits = b.readUInt32LE(21);
      return size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    case "VP8X":
      return size(b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1);
    default:
      return null;
  }
}

/** What a file really is, from its own bytes: the sender's word does not count. */
export function readPicture(b: Buffer): Picture | null {
  if (b.length < 30) return null;
  if (b.toString("latin1", 0, 8) === "\x89PNG\r\n\x1a\n" && b.toString("latin1", 12, 16) === "IHDR")
    return { type: "image/png", width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) return readJpeg(b);
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP")
    return readWebp(b);
  return null;
}

const HOLDERS = {
  user: { table: "users", column: "image_id" },
  organisation: { table: "organisation_profile", column: "logo_id" },
} as const;

/** Puts a picture, or none, in place of the one that a person or the organisation had. */
export async function replaceImage(
  tx: Tx,
  holder: { user: string } | "organisation",
  content: unknown,
): Promise<void> {
  const { table, column } = HOLDERS[holder === "organisation" ? holder : "user"];
  const row = holder === "organisation" ? true : holder.user;
  const before = await tx.query<{ id: string | null }>(
    `SELECT ${column} AS id FROM ${table} WHERE id = $1 FOR UPDATE`,
    [row],
  );
  let id: string | null = null;
  if (content !== null) {
    const picture = Buffer.isBuffer(content) ? readPicture(content) : null;
    if (!picture) throw badRequest("invalid_image", "Send a PNG, JPEG or WebP picture");
    const sides = [picture.width, picture.height];
    if (Math.min(...sides) < 1 || Math.max(...sides) > MAX_IMAGE_SIDE)
      throw badRequest("image_size", `A picture has at most ${MAX_IMAGE_SIDE} pixels on a side`);
    const { rows } = await tx.query<{ id: string }>(
      "INSERT INTO images (content_type, content, width, height) VALUES ($1, $2, $3, $4) RETURNING id",
      [picture.type, content, picture.width, picture.height],
    );
    id = rows[0]?.id as string;
  }
  await tx.query(`UPDATE ${table} SET ${column} = $2 WHERE id = $1`, [row, id]);
  if (before.rows[0]?.id) await tx.query("DELETE FROM images WHERE id = $1", [before.rows[0].id]);
}

/**
 * Routes that take a picture as their body. Everywhere else only JSON is read. Another site's
 * form cannot send these types either, so it cannot change a picture for somebody signed in.
 */
export async function pictureRoutes(
  app: TypedApp,
  define: (scope: TypedApp) => void,
): Promise<void> {
  await app.register(async (plugin) => {
    plugin.removeAllContentTypeParsers();
    plugin.addContentTypeParser(
      [...IMAGE_TYPES],
      { parseAs: "buffer", bodyLimit: MAX_IMAGE_BYTES },
      (_req, body, done) => done(null, body),
    );
    define(plugin.withTypeProvider<TypeBoxTypeProvider>());
  });
}

/** Shared by the routes that take a picture. */
export const PICTURE_ROUTE = {
  schema: {
    consumes: [...IMAGE_TYPES],
    description: `The picture itself is the body: at most ${MAX_IMAGE_BYTES / 1024} KB and ${MAX_IMAGE_SIDE} pixels on a side.`,
  },
  config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
};
