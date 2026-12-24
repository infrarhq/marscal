// Bundles the API with its workspace packages (@marscal/*, shipped as TS source)
// while leaving npm dependencies external, resolved from node_modules at runtime.
import { build } from "esbuild";

await build({
  entryPoints: {
    main: "src/main.ts",
    "db/migrate-cli": "src/db/migrate-cli.ts",
    // Loaded as a thread by calendars/ical-busy.ts, which looks for it next to main.js.
    "ical-worker": "src/calendars/ical-worker.ts",
  },
  outdir: "dist",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: true,
  plugins: [
    {
      name: "external-npm",
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) =>
          args.path.startsWith("@marscal/") ? undefined : { path: args.path, external: true },
        );
      },
    },
  ],
});
