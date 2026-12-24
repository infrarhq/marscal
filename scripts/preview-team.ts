import { migrate } from "../apps/api/src/db/migrate.js";
import { createPool } from "../apps/api/src/db/pool.js";
import { seedPreviewTeam } from "../apps/api/src/test/preview-team.js";

const env = process.env;
if (
  !env.INFRAR_APPLICATION_DATA_DIR ||
  !env.INFRAR_PREVIEW_TEST_EMAIL_1 ||
  !env.INFRAR_PREVIEW_TEST_EMAIL_2 ||
  env.DATABASE_URL !== "postgres://marscal:marscal@127.0.0.1:55432/marscal" ||
  env.SMTP_HOST !== "127.0.0.1" ||
  env.SMTP_PORT !== "1025" ||
  (env.MARSCAL_DEPLOYMENT && env.MARSCAL_DEPLOYMENT !== "self_hosted")
)
  throw new Error("The test team requires the local Preview services");

const db = createPool(env.DATABASE_URL);
try {
  await migrate(db);
  await seedPreviewTeam(db, [env.INFRAR_PREVIEW_TEST_EMAIL_1, env.INFRAR_PREVIEW_TEST_EMAIL_2]);
} finally {
  await db.end();
}
