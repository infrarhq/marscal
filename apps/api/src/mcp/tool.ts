import type { AppScope } from "@marscal/contracts";
import { type Static, Type as T, type TSchema } from "@sinclair/typebox";
import { DateTime } from "luxon";
import type { AppDeps } from "../app.js";
import type { Actor } from "../auth/guard.js";
import { audit } from "../lib/audit.js";
import { badRequest, HttpError } from "../lib/errors.js";

/** Changes one connected app may make in an hour, whatever it is told to do. */
export const WRITES_PER_HOUR = 60;

export interface ToolContext extends Pick<AppDeps, "db" | "bookings" | "config">, Actor {}

export interface Tool {
  name: string;
  title: string;
  description: string;
  scope: AppScope;
  input: TSchema;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  run(ctx: ToolContext, args: unknown): Promise<unknown>;
}

export const READ = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export function tool<S extends TSchema>(
  def: Omit<Tool, "input" | "run"> & {
    input: S;
    run(ctx: ToolContext, args: Static<S>): Promise<unknown>;
  },
): Tool {
  return def as unknown as Tool;
}

export const input = <P extends Record<string, TSchema>>(properties: P) =>
  T.Object(properties, { additionalProperties: false });

export const Timezone = T.Optional(
  T.String({
    maxLength: 64,
    description: "IANA time zone, such as Europe/Rome. Defaults to the person's own.",
  }),
);

export function zoneFor(ctx: ToolContext, zone: string | undefined): string {
  const name = zone ?? ctx.user.timezone;
  if (!DateTime.local().setZone(name).isValid)
    throw badRequest("invalid_timezone", `Unknown time zone ${name}`);
  return name;
}

/** The start of `from` and the end of `to`, both days included. */
export function dayRange(from: string, to: string, zone: string) {
  const start = DateTime.fromISO(from, { zone }).startOf("day");
  const end = DateTime.fromISO(to, { zone }).startOf("day").plus({ days: 1 });
  if (!start.isValid || !end.isValid || end <= start)
    throw badRequest("invalid_range", "The last day must not be before the first");
  return { start, end };
}

/** The queries give Date objects; REST responses would turn them into UTC text. */
export const local = (value: string | Date, zone: string) =>
  DateTime.fromJSDate(new Date(value), { zone }).toISO({ suppressMilliseconds: true });

/** Counts a change against the hourly limit of this connection, across all replicas. */
export async function countWrite({ db, user }: ToolContext): Promise<void> {
  const { rowCount } = await db.query(
    `UPDATE oauth_grants
        SET writes = CASE WHEN writes_since < now() - interval '1 hour' THEN 1 ELSE writes + 1 END,
            writes_since = CASE WHEN writes_since < now() - interval '1 hour' THEN now() ELSE writes_since END
      WHERE id = $1 AND (writes_since < now() - interval '1 hour' OR writes < $2)`,
    [user.app?.grantId, WRITES_PER_HOUR],
  );
  if (!rowCount)
    throw new HttpError(
      429,
      "too_many_changes",
      `An app can make ${WRITES_PER_HOUR} changes in an hour. Use Marscal directly or try later`,
    );
}

export async function recordWrite(
  ctx: ToolContext,
  action: string,
  target: { type: string; id: string },
): Promise<void> {
  await audit(ctx.db, ctx, `connected_app.${action}`, target, { name: ctx.user.app?.name });
}
