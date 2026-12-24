import { migrate } from "./migrate.js";
import { createPool } from "./pool.js";
import { convertShared, installShared } from "./shared.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const db = createPool(url);
try {
  if (process.argv[2] === "--init-shared") {
    await installShared(db, process.argv[3] ?? "");
    console.log("Created the shared database");
  } else if (process.argv[2] === "--convert-shared") {
    const id = await convertShared(db, process.argv[3] ?? "");
    console.log(`Converted this organisation into workspace ${id}`);
  } else {
    const applied = await migrate(db);
    console.log(applied.length ? `applied: ${applied.join(", ")}` : "database is up to date");
  }
} finally {
  await db.end();
}
