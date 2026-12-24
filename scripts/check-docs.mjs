// Fails on broken links between documents and on settings missing from docs/configuration.md.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const tracked = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8" })
  .split("\n")
  .filter((file) => file && existsSync(file));
const problems = [];

const slug = (heading) =>
  heading
    .toLowerCase()
    .replace(/[`*]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
const prose = (file) => readFileSync(file, "utf8").replace(/^```[\s\S]*?^```/gm, "");
const anchors = (file) => [...prose(file).matchAll(/^#+ (.+)$/gm)].map((m) => slug(m[1]));

for (const file of tracked.filter((name) => name.endsWith(".md"))) {
  for (const [, target] of prose(file).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z]+:/.test(target)) continue;
    const [path, anchor] = target.split("#");
    const destination = path ? join(dirname(file), path) : file;
    if (!existsSync(destination)) problems.push(`${file}: ${target} does not exist`);
    else if (anchor && !anchors(destination).includes(anchor))
      problems.push(`${file}: ${target} has no such heading`);
  }
}

const reference = readFileSync("docs/configuration.md", "utf8");
const settings = new Set();
for (const file of tracked.filter((name) => /^apps\/api\/src\/.*(?<!\.test)\.ts$/.test(name))) {
  const source = readFileSync(file, "utf8");
  if (file.includes("/test/")) continue;
  for (const [, name] of source.matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)) settings.add(name);
  for (const [, name] of source.matchAll(/"((?:MARSCAL|OIDC|SMTP)_[A-Z0-9_]+)"/g))
    settings.add(name);
}
for (const name of [...settings].sort())
  if (!reference.includes(`\`${name}\``))
    problems.push(`docs/configuration.md: ${name} is missing`);

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`documents and ${settings.size} settings checked`);
