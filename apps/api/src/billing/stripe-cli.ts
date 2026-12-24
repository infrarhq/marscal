import { stripeCatalog } from "./stripe-catalog.js";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--apply"))
  throw new Error(
    "Run stripe:catalog with no arguments to preview or --apply to create missing prices.",
  );
console.log(await stripeCatalog(process.env, args[0] === "--apply"));
