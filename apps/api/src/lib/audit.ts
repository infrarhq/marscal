import { isIP } from "node:net";
import type { FastifyRequest } from "fastify";
import type { Queryable } from "../db/pool.js";

/** Records a security-relevant change. Pass the transaction client when inside one. */
/** The caller's address, or null when a proxy forwarded something that is not one. */
export const clientIp = (req: Pick<FastifyRequest, "ip">): string | null =>
  isIP(req.ip) ? req.ip : null;

export async function audit(
  q: Queryable,
  req: Pick<FastifyRequest, "ip"> & { user?: { id: string } | undefined },
  action: string,
  target?: { type: string; id: string },
  data: Record<string, unknown> = {},
): Promise<void> {
  await q.query(
    "INSERT INTO audit_log (actor_id, action, target_type, target_id, data, ip) VALUES ($1, $2, $3, $4, $5, $6)",
    [
      req.user?.id ?? null,
      action,
      target?.type ?? null,
      target?.id ?? null,
      JSON.stringify(data),
      clientIp(req),
    ],
  );
}
