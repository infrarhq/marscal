// Builds the English marketing site and legal pages for marscal.io
// from templates and a dictionary, plus assets. No framework, no
// client-side rendering: fast, crawlable, and trivial to host.
//
//   node build.mjs          → dist/
//   node build.mjs --serve  → builds, then serves dist/ on :5190 and rebuilds on change

import { createHash } from "node:crypto";
import { createReadStream, existsSync, watch } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const out = join(root, "dist");
const brandPublic = join(root, "../web/public");
const fonts = join(root, "../web/src/fonts");
const feedbackWidget = join(src, "vendor/infrar-feedback");

/** Public origin of the site and of the hosted app. */
const SITE_URL = (process.env.LANDING_SITE_URL ?? "https://marscal.io").replace(/\/$/, "");
const APP_URL = (process.env.LANDING_APP_URL ?? "https://app.marscal.io").replace(/\/$/, "");
/** The Feedback button needs an app that can forward reports: set LANDING_FEEDBACK=true with its key. */
const FEEDBACK = process.env.LANDING_FEEDBACK === "true";
/** Public source repository. Empty until the GitHub mirror exists: the footer then has no source link. */
const SOURCE_URL = (process.env.LANDING_SOURCE_URL ?? "").replace(/\/$/, "");

const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

/** `**bold**` and `` `code` `` in dictionary strings; everything else is escaped. */
const inline = (s) =>
  esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(
      /\[([^\]]+)\]\((https:\/\/[^\s()]+|mailto:[^\s()]+|\/[a-z/]+)\)/g,
      '<a href="$2">$1</a>',
    );

function legalSections(document, dict, legalDocuments) {
  const documents = legalDocuments
    .filter((d) => d.slug !== "legal")
    .map((d) => `<li><a href="../${esc(d.slug)}/">${esc(d.title)}</a><p>${esc(d.summary)}</p></li>`)
    .join("");
  return document.sections
    .map((s, i) => {
      const paragraphs = s.paragraphs.map((p) => `<p>${inline(p)}</p>`).join("");
      const items = s.items
        ? `<ul>${s.items.map((p) => `<li>${inline(p)}</li>`).join("")}</ul>`
        : "";
      const table = s.table
        ? `<div class="legal-table" role="region" aria-label="${esc(s.table.caption)}" tabindex="0"><table>
            <caption>${esc(s.table.caption)}</caption>
            <thead><tr>${s.table.headers.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>
            <tbody>${s.table.rows.map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join("")}</tr>`).join("")}</tbody>
          </table></div>`
        : "";
      const links = s.documents
        ? `<ul class="legal-documents" aria-label="${esc(dict.footer.legal)}">${documents}</ul>`
        : "";
      return `<section id="${esc(s.id)}" aria-labelledby="${esc(s.id)}-title">
        <span class="legal-num" aria-hidden="true">${String(i + 1).padStart(2, "0")}</span>
        <div><h2 id="${esc(s.id)}-title">${esc(s.title)}</h2>${paragraphs}${items}${table}${links}</div>
      </section>`;
    })
    .join("\n");
}

/** Outline icons, 24 unit grid, 1.75 stroke, matching the app's icon set. */
const ICONS = {
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z",
  users:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  calendar:
    "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
  zap: "M13 2 3 14h9l-1 8 10-12h-9l1-8Z",
  route:
    "M6 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM9 16h4.5a3.5 3.5 0 0 0 0-7H15",
  code: "m16 18 6-6-6-6M8 6l-6 6 6 6",
  chart: "M3 3v18h18M7 16v-4M12 16V8M17 16v-7",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 6v6l4 2",
  video:
    "m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 11M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z",
  globe:
    "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20",
  repeat: "m17 2 4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3",
  layers: "m12 2 10 5-10 5L2 7l10-5ZM2 17l10 5 10-5M2 12l10 5 10-5",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM22 7l-10 6L2 7",
  chevronLeft: "m15 18-6-6 6-6",
  chevronRight: "m9 18 6-6-6-6",
  chevronDown: "m6 9 6 6 6-6",
  database:
    "M12 8c4.97 0 9-1.34 9-3s-4.03-3-9-3-9 1.34-9 3 4.03 3 9 3ZM3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5M3 12c0 1.66 4 3 9 3s9-1.34 9-3",
};
const icon = (name, cls = "ic") => {
  if (!ICONS[name]) throw new Error(`unknown icon: ${name}`);
  return `<svg class="${cls}" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${ICONS[name]}"/></svg>`;
};

/** A feature item: icon, title and text. */
const featureItem = (f) =>
  `<li class="feature"><span class="feature-icon">${icon(f.icon)}</span><div><h4>${inline(f.title)}</h4><p>${inline(f.text)}</p></div></li>`;

/** One numbered feature group: label and title on the left, its items on the right. */
const featureGroup = (g, i) => {
  const id = `group-${i + 1}-title`;
  return `<article class="group" aria-labelledby="${id}">
            <div class="group-head">
              <span class="group-num fig" aria-hidden="true">${esc(g.number)}</span>
              <p class="overline group-label">${inline(g.label)}</p>
              <h3 id="${id}">${inline(g.title)}</h3>
            </div>
            <ul class="feature-list">${g.items.map(featureItem).join("")}</ul>
          </article>`;
};

const checks = (points) => points.map((p) => `<li class="check-item">${inline(p)}</li>`).join("\n");

/** November 2026 starts on a Sunday: six blanks in a Monday-first grid. Weekdays from the 16th are open. */
function mockCalendar() {
  const firstOpen = 16;
  const selected = 18;
  const cells = Array.from({ length: 6 }, () => `<span></span>`);
  for (let day = 1; day <= 30; day++) {
    const weekday = (6 + day - 1) % 7; // 0 = Monday
    const cls = ["day"];
    if (weekday < 5 && day >= firstOpen) cls.push("open");
    if (day === selected) cls.push("selected");
    cells.push(`<span class="${cls.join(" ")}">${day}</span>`);
  }
  return cells.join("");
}

function render(template, dict, page, assetVersion, legal) {
  const { documents: legalDocuments } = legal;
  const document = legalDocuments.find((d) => d.slug === page);
  const { mock } = dict;
  const avatarClass = ["a1", "a2", "a3"];
  const blocks = {
    proof: dict.proof.map((p) => `<li>${inline(p)}</li>`).join("\n"),
    faq: dict.faq.items
      .map(
        (q) =>
          `<details class="faq-item"><summary><span>${inline(q.q)}</span>${icon("chevronDown", "ic faq-chevron")}</summary><p>${inline(q.a)}</p></details>`,
      )
      .join("\n"),
    mockHosts: mock.initials
      .map((n, i) => `<span class="avatar ${avatarClass[i % 3]}">${esc(n)}</span>`)
      .join(""),
    mockDow: mock.dow.map((d) => `<span class="dow">${esc(d)}</span>`).join(""),
    mockDays: mockCalendar(),
    mockSlots: mock.slots
      .map((t) => `<span class="slot${t === mock.picked ? " picked" : ""}">${esc(t)}</span>`)
      .join(""),
    featureGroups: dict.features.groups.map(featureGroup).join("\n"),
    whyFacts: dict.why.facts
      .map(
        (f) =>
          `<div class="fact"><dt><span class="fact-icon">${icon(f.icon)}</span>${inline(f.title)}</dt><dd>${inline(f.text)}</dd></div>`,
      )
      .join("\n"),
    selfHostPoints: checks(dict.pricing.selfHost.points),
    personalPoints: checks(dict.pricing.personal.points),
    teamPoints: checks(dict.pricing.team.points),
    // The source link appears only once a public repository exists.
    footerSource: SOURCE_URL
      ? `<a class="footer-link" href="${esc(SOURCE_URL)}" rel="noopener">${esc(dict.footer.source)}</a>`
      : "",
    footerLegal: legalDocuments
      .map(
        (d) =>
          `<a class="footer-link" href="${page === "home" ? "./" : "../"}${esc(d.slug)}/"${page === d.slug ? ' aria-current="page"' : ""}>${esc(d.title)}</a>`,
      )
      .join("\n"),
    legalSections: document ? legalSections(document, dict, legalDocuments) : "",
    legalContents: document
      ? document.sections
          .map((s) => `<li><a href="#${esc(s.id)}">${esc(s.title)}</a></li>`)
          .join("")
      : "",
  };
  const vars = {
    lang: "en",
    assetVersion,
    siteUrl: SITE_URL,
    appUrl: APP_URL,
    canonical: `${SITE_URL}/${page === "home" ? "" : `${page}/`}`,
    // Relative links work from any host and from file previews.
    base: page === "home" ? "./" : "../",
    home: page === "home" ? "./" : "../",
    privacyHref: page === "home" ? "./privacy/" : "../privacy/",
    legalHref: page === "home" ? "./legal/" : "../legal/",
    legalTitle: document?.title ?? "",
    legalSummary: document?.summary ?? "",
    legalUpdated: legal.updated,
    legalVersion: legal.version,
    year: String(new Date().getFullYear()),
  };
  return template.replace(/\{\{(\w+(?:\.\w+)*)\}\}/g, (_match, key) => {
    if (key in blocks) return blocks[key];
    if (key in vars) return esc(vars[key]);
    if (key.startsWith("icon.")) return icon(key.slice(5));
    const value = key.split(".").reduce((o, k) => (o == null ? undefined : o[k]), dict);
    if (value === undefined) throw new Error(`missing English string: ${key}`);
    return inline(value);
  });
}

async function build() {
  await rm(out, { recursive: true, force: true });
  await mkdir(join(out, "assets"), { recursive: true });
  const page = await readFile(join(src, "template.html"), "utf8");
  const template = page.replace(
    / *<!-- feedback:start -->\n([\s\S]*?) *<!-- feedback:end -->\n/,
    (_, button) => (FEEDBACK ? button : ""),
  );
  const legalTemplate = await readFile(join(src, "legal.html"), "utf8");
  const legal = JSON.parse(await readFile(join(src, "legal.json"), "utf8"));
  const legalDocuments = legal.documents;
  const dict = JSON.parse(await readFile(join(src, "i18n/en.json"), "utf8"));
  const assetVersion = createHash("sha256")
    .update(await readFile(join(src, "styles.css")))
    .update(await readFile(join(src, "main.js")))
    .update(await readFile(join(fonts, "fonts.css")))
    .update(await readFile(join(feedbackWidget, "infrar-feedback.iife.js")))
    .update(await readFile(join(feedbackWidget, "infrar-feedback.css")))
    .update(await readFile(join(brandPublic, "favicon.svg")))
    .update(await readFile(join(brandPublic, "brand/symbol.svg")))
    .digest("hex")
    .slice(0, 12);
  await writeFile(join(out, "index.html"), render(template, dict, "home", assetVersion, legal));
  for (const document of legalDocuments) {
    await mkdir(join(out, document.slug), { recursive: true });
    await writeFile(
      join(out, document.slug, "index.html"),
      render(legalTemplate, dict, document.slug, assetVersion, legal),
    );
  }
  await cp(join(src, "styles.css"), join(out, "assets/styles.css"));
  await cp(join(src, "main.js"), join(out, "assets/main.js"));
  await cp(fonts, join(out, "assets/fonts"), { recursive: true });
  // Infrar's Feedback widget, vendored as is: the script and its stylesheet (the CSP allows no
  // inline style, so the widget loads this file instead of its built-in copy).
  if (FEEDBACK) await cp(feedbackWidget, join(out, "assets/infrar-feedback"), { recursive: true });
  await cp(join(brandPublic, "favicon.svg"), join(out, "favicon.svg"));
  await cp(join(brandPublic, "brand"), join(out, "assets/brand"), { recursive: true });
  await writeFile(
    join(out, "robots.txt"),
    `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`,
  );
  await writeFile(
    join(out, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${["", ...legalDocuments.map((d) => `${d.slug}/`)].map((path) => `  <url><loc>${esc(SITE_URL)}/${path}</loc></url>`).join("\n")}\n</urlset>\n`,
  );
  console.log(`built English site and ${legalDocuments.length} legal pages into dist/`);
}

await build();

if (process.argv.includes("--serve")) {
  const types = {
    ".html": "text/html",
    ".css": "text/css",
    ".js": "text/javascript",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".woff2": "font/woff2",
    ".xml": "application/xml",
    ".txt": "text/plain",
  };
  createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? "/").split("?")[0]);
    let path = join(out, url);
    if (!extname(path)) path = join(path, "index.html");
    if (!path.startsWith(out + sep) || !existsSync(path)) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, {
      "content-type": `${types[extname(path)] ?? "application/octet-stream"}; charset=utf-8`,
    });
    createReadStream(path).pipe(res);
  }).listen(5190, () => console.log("serving http://localhost:5190"));
  let timer;
  const rebuild = () => {
    clearTimeout(timer);
    timer = setTimeout(() => build().catch((e) => console.error(e.message)), 100);
  };
  watch(src, { recursive: true }, rebuild);
  watch(brandPublic, { recursive: true }, rebuild);
}
