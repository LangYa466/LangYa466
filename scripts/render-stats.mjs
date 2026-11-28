// Renders README.md and its SVG tiles from GitHub GraphQL and tokens.ci; run daily by .github/workflows/stats.yml.
import { mkdir, rm, writeFile } from "node:fs/promises";

const USER = process.env.GH_USER ?? "LangYa466";
const TOKEN = process.env.GITHUB_TOKEN;
const TILE_DIR = "assets/tiles";
if (!TOKEN) throw new Error("GITHUB_TOKEN is required");

const WIDTH = 800;
const PAD = 24;
const ROW_GAP = 12;
const GUTTER = 16;
const INSET = 18;
const SHARE_H = 90;
const LABEL_W = 78;
const CELL_GAP = 2.5;
const LANG_LIMIT = 6;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI Variable Text','Segoe UI','Noto Sans',Helvetica,Arial,sans-serif";
const C = {
  bg: "#0d1117", panel: "#161b22", border: "#30363d", line: "#21262d",
  fg: "#e6edf3", muted: "#8b949e", dim: "#6e7681",
  empty: "#1c2128",
  gh: ["#0c2d6b", "#1158c7", "#388bfd", "#79c0ff"],
  ai: ["#271052", "#553098", "#8957e5", "#d2a8ff"],
};
// First matching pattern names the family.
const MODEL_FAMILIES = [
  [/deepseek/i, "DeepSeek", "#4d6bfe", "deepseek"],
  [/claude|opus|sonnet|haiku/i, "Claude", "#d97757", "claude"],
  [/gpt|codex|^o\d/i, "GPT", "#10a37f", "openai"],
  [/gemini/i, "Gemini", "#8e75f7", "googlegemini"],
];
const OTHER_MODEL = ["Other", "#6e7681", null];
// simple-icons slugs where they differ from the lowercased language name.
const LANG_ICONS = {
  Java: "openjdk", HTML: "html5", SCSS: "sass", Vue: "vuedotjs", "C++": "cplusplus", Shell: "gnubash", Dockerfile: "docker",
};
const ICON_CDN = "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons";
const SKILL_ICONS = "https://skillicons.dev/icons?i=";
const TECH = [
  ["java", "https://dev.java/"], ["kotlin", "https://kotlinlang.org/"], ["ts", "https://www.typescriptlang.org/"],
  ["js", "https://developer.mozilla.org/docs/Web/JavaScript"], ["nextjs", "https://nextjs.org/"], ["linux", "https://kernel.org/"],
  ["git", "https://git-scm.com/"], ["postgres", "https://www.postgresql.org/"], ["redis", "https://redis.io/"],
  ["supabase", "https://supabase.com/"], ["cloudflare", "https://www.cloudflare.com/"], ["vercel", "https://vercel.com/"],
];
const TECH_ICON = 48;
const OMP_ICON = "https://raw.githubusercontent.com/can1357/oh-my-pi/main/assets/icon.svg";

const REPOS_QUERY = `query($login: String!, $after: String) {
  user(login: $login) {
    repositories(ownerAffiliations: OWNER, isFork: false, first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { languages(first: 10, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } } }
    }
  }
}`;
const PROFILE_QUERY = `query($login: String!) {
  user(login: $login) {
    contributionsCollection {
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
    }
  }
}`;

async function gql(query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${TOKEN}`, "Content-Type": "application/json", "User-Agent": USER },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(`GitHub GraphQL failed: ${res.status} ${JSON.stringify(body.errors ?? body)}`);
  return body.data.user;
}

async function fetchRepos() {
  const repos = [];
  let after = null;
  do {
    const page = (await gql(REPOS_QUERY, { login: USER, after })).repositories;
    repos.push(...page.nodes);
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);
  return repos;
}

async function fetchTokens() {
  const res = await fetch(`https://tokens.ci/api/users/${USER}`, { headers: { "User-Agent": USER } });
  if (!res.ok) throw new Error(`tokens.ci failed: ${res.status}`);
  return res.json();
}

function modelShares(modelUsage) {
  const sums = new Map();
  for (const m of modelUsage) {
    const [, name, color, icon] = MODEL_FAMILIES.find(([re]) => re.test(m.model)) ?? [null, ...OTHER_MODEL];
    const prev = sums.get(name) ?? { name, color, icon, size: 0 };
    sums.set(name, { ...prev, size: prev.size + m.tokens });
  }
  const total = [...sums.values()].reduce((s, f) => s + f.size, 0);
  return [...sums.values()].sort((a, b) => b.size - a.size).map((f) => ({ ...f, pct: (f.size / total) * 100 }));
}

// Maps simple-icons slugs to their 24x24 path; a missing icon renders as a dot instead.
async function fetchIcons(slugs) {
  const entries = await Promise.all([...new Set(slugs)].map(async (slug) => {
    const res = await fetch(`${ICON_CDN}/${slug}.svg`);
    return [slug, res.ok ? (await res.text()).match(/<path d="([^"]+)"/)?.[1] : undefined];
  }));
  return new Map(entries);
}

// GitHub serves README images through camo, which blocks external URLs inside SVGs, so icons are inlined.
async function fetchDataUri(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`asset fetch failed: ${res.status}`);
  const type = res.headers.get("content-type") ?? "image/png";
  return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const compact = (n) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const utc = (date) => new Date(`${date}T00:00:00Z`);

function topLanguages(repos) {
  const sizes = new Map();
  for (const repo of repos) {
    for (const { size, node } of repo.languages.edges) {
      const prev = sizes.get(node.name);
      const icon = LANG_ICONS[node.name] ?? node.name.toLowerCase().replace(/[^a-z0-9]/g, "");
      sizes.set(node.name, { name: node.name, color: node.color ?? C.muted, icon, size: (prev?.size ?? 0) + size });
    }
  }
  const top = [...sizes.values()].sort((a, b) => b.size - a.size).slice(0, LANG_LIMIT);
  const total = top.reduce((sum, l) => sum + l.size, 0);
  return top.map((l) => ({ ...l, pct: (l.size / total) * 100 }));
}

function sharePanel(x, y, w, items, badge) {
  const out = [`<rect x="${x}" y="${y}" width="${w}" height="${SHARE_H}" rx="10" fill="${C.panel}" stroke="${C.line}"/>`];
  const barX = x + INSET;
  const barW = w - INSET * 2;
  const barY = y + 20;
  const segGap = 3;
  const minSeg = 4;
  // Tiny shares get a visible minimum; the rest scale so the bar never overflows.
  const raw = items.map((it) => Math.max((it.pct / 100) * barW, minSeg));
  const scale = (barW - segGap * (items.length - 1)) / raw.reduce((s, v) => s + v, 0);
  let bx = barX;
  items.forEach((it, i) => {
    const segW = raw[i] * scale;
    out.push(`<rect x="${bx.toFixed(1)}" y="${barY}" width="${segW.toFixed(1)}" height="8" rx="4" fill="${it.color}"><title>${esc(it.name)} ${it.pct.toFixed(1)}%</title></rect>`);
    bx += segW + segGap;
  });
  const cols = 3;
  const colW = barW / cols;
  const maxItems = badge ? cols * 2 - 1 : cols * 2;
  items.slice(0, maxItems).forEach((it, i) => {
    const lx = barX + (i % cols) * colW;
    const ly = barY + 30 + Math.floor(i / cols) * 20;
    const mark = it.path
      ? `<svg x="${lx - 1}" y="${ly - 10}" width="12" height="12" viewBox="0 0 24 24"><path d="${it.path}" fill="${it.color}"/></svg>`
      : `<circle cx="${lx + 4}" cy="${ly - 4}" r="4" fill="${it.color}"/>`;
    out.push(`${mark}<text x="${lx + 16}" y="${ly}" class="s"><tspan class="k">${esc(it.name)}</tspan>  ${it.pct.toFixed(1)}%</text>`);
  });
  if (badge) {
    // Sit the harness badge in the bottom-right slot directly beside "Other".
    const slot = Math.min(items.length, cols * 2 - 1);
    const lx = barX + (slot % cols) * colW;
    const ly = barY + 30 + Math.floor(slot / cols) * 20;
    const pillH = 20;
    const pillW = 78;
    const cy = ly - 4;
    out.push(
      `<rect x="${(lx - 2).toFixed(1)}" y="${(cy - pillH / 2).toFixed(1)}" width="${pillW}" height="${pillH}" rx="${pillH / 2}" fill="${C.bg}" stroke="${C.border}"/>` +
      `<image href="${badge.image}" x="${(lx + 6).toFixed(1)}" y="${(cy - 5.5).toFixed(1)}" width="11" height="11"/>` +
      `<text x="${(lx + 22).toFixed(1)}" y="${ly}" class="chip">${esc(badge.text)}</text>`
    );
  }
  return out.join("\n");
}

// Maps values onto 4 color levels by quartile of the non-zero values.
function leveler(values) {
  const nz = values.filter((v) => v > 0).sort((a, b) => a - b);
  const q = [0.25, 0.5, 0.75].map((p) => nz[Math.floor(p * (nz.length - 1))] ?? 0);
  return (v) => (v <= 0 ? -1 : v <= q[0] ? 0 : v <= q[1] ? 1 : v <= q[2] ? 2 : 3);
}

function panel(x, y, w, h, title, color) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${C.panel}" stroke="${C.line}"/>
<circle cx="${x + INSET + 4}" cy="${y + 22}" r="4" fill="${color}"/>
<text x="${x + INSET + 14}" y="${y + 26}" class="t">${esc(title)}</text>`;
}

function swatches(x, y, palette) {
  return [C.empty, ...palette].map((fill, i) => `<rect x="${x + i * 12}" y="${y}" width="9" height="9" rx="2" fill="${fill}"/>`).join("");
}

function heatmap(x, y, step, label, sub, weeks, valueOf, palette, tooltip) {
  const level = leveler(weeks.flat().map(valueOf));
  const cell = step - CELL_GAP;
  const mid = y + 3.5 * step;
  const out = [`<text x="${x - LABEL_W}" y="${mid - 10}" class="m">${esc(label)}</text><text x="${x - LABEL_W}" y="${mid + 5}" class="l">${esc(sub)}</text>${swatches(x - LABEL_W, mid + 14, palette)}`];
  weeks.forEach((week, wi) => {
    for (const day of week) {
      const v = valueOf(day);
      const lv = level(v);
      out.push(`<rect x="${(x + wi * step).toFixed(1)}" y="${(y + utc(day.date).getUTCDay() * step).toFixed(1)}" width="${cell.toFixed(1)}" height="${cell.toFixed(1)}" rx="2" fill="${lv < 0 ? C.empty : palette[lv]}"><title>${day.date} · ${esc(tooltip(v))}</title></rect>`);
    }
  });
  return out.join("\n");
}

function monthLabels(x, y, step, weeks) {
  const out = [];
  let last = utc(weeks[0][0].date).getUTCMonth();
  weeks.forEach((week, wi) => {
    const m = utc(week[0].date).getUTCMonth();
    // Skip the partial first month and labels that would overflow the right edge.
    if (m !== last && wi < weeks.length - 2) out.push(`<text x="${(x + wi * step).toFixed(1)}" y="${y}" class="s">${MONTHS[m]}</text>`);
    last = m;
  });
  return out.join("\n");
}

// Shared by every tile so text renders identically across files.
const STYLE = `<style>text{font-family:${FONT};fill:${C.muted};font-variant-numeric:tabular-nums;text-rendering:geometricPrecision}.chip{font-size:11px;font-weight:500;fill:${C.fg}}.t{font-size:13px;font-weight:600;fill:${C.fg}}.m{font-size:12px;font-weight:600;fill:${C.fg}}.l{font-size:11px}.s{font-size:11px;fill:${C.muted}}.k{fill:${C.fg};font-weight:500}</style>`;

const svgDoc = (w, h, body, label) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">
${STYLE}
${body}
</svg>
`;

// GitHub shows README SVGs as <img>, so links inside an SVG never work; each clickable element is its own tile instead.
// Returns rows of { id, href, w, h, svg } whose widths sum to WIDTH, laid out edge to edge by the README.
function tiles({ profile, repos, tokens, icons, omp, techIcons }) {
  const cc = profile.contributionsCollection;
  const weeks = cc.contributionCalendar.weeks.map((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })));
  const withPath = (it) => ({ ...it, path: it.icon && icons.get(it.icon) });
  const daily = new Map(tokens.contributions.map((c) => [c.date, c.totals]));
  const inner = WIDTH - PAD * 2;
  const half = ROW_GAP / 2;
  const rows = [];

  const slot = inner / TECH.length;
  const techH = TECH_ICON + ROW_GAP;
  rows.push(TECH.map(([id, href], i) => {
    const lead = i === 0 ? PAD : 0;
    const w = slot + lead + (i === TECH.length - 1 ? PAD : 0);
    const body = `<image href="${techIcons.get(id)}" x="${(lead + (slot - TECH_ICON) / 2).toFixed(1)}" y="${half}" width="${TECH_ICON}" height="${TECH_ICON}"/>`;
    return { id: `tech-${id}`, href, w, h: techH, svg: svgDoc(w.toFixed(2), techH, body, id) };
  }));

  const halfW = (inner - GUTTER) / 2;
  const shareH = SHARE_H + ROW_GAP;
  rows.push([
    { id: "languages", href: `https://github.com/${USER}?tab=repositories`, w: WIDTH / 2, h: shareH,
      svg: svgDoc(WIDTH / 2, shareH, sharePanel(PAD, half, halfW, topLanguages(repos).map(withPath)), "languages") },
    { id: "models", href: `https://tokens.ci/u/${USER}`, w: WIDTH / 2, h: shareH,
      svg: svgDoc(WIDTH / 2, shareH, sharePanel(GUTTER / 2, half, halfW, modelShares(tokens.modelUsage).map(withPath), { text: "oh-my-pi", image: omp }), "models") },
  ]);

  const gridX = PAD + INSET + LABEL_W;
  const step = (inner - INSET * 2 - LABEL_W) / weeks.length;
  const mapH = 7 * step;
  const actH = 54 + mapH * 2 + 14 + 18;
  const y = half;
  const activity = [
    panel(PAD, y, inner, actH, "Activity · Past Year", C.muted),
    `<text x="${WIDTH - PAD - INSET}" y="${y + 26}" class="s" text-anchor="end">Updated daily · ${new Date().toISOString().slice(0, 10)} UTC</text>`,
    monthLabels(gridX, y + 50, step, weeks),
    heatmap(gridX, y + 58, step, "GitHub", `${compact(cc.contributionCalendar.totalContributions)} contribs`, weeks, (d) => d.count, C.gh, (v) => `${v} contributions`),
    heatmap(gridX, y + 58 + mapH + 14, step, "AI", `${compact(tokens.stats.totalTokens)} tokens`, weeks, (d) => daily.get(d.date)?.tokens ?? 0, C.ai, (v) => `${compact(v)} tokens`),
  ].join("\n");
  const activityH = Math.ceil(actH + ROW_GAP);
  rows.push([{ id: "activity", href: `https://github.com/${USER}`, w: WIDTH, h: activityH, svg: svgDoc(WIDTH, activityH, activity, "activity") }]);
  return rows;
}

// Tiles in a row sit edge to edge (no whitespace between tags) and scale together via percentage widths.
function readme(rows) {
  const row = (r) => r.map((t) => `<a href="${t.href}"><img width="${((t.w / WIDTH) * 100).toFixed(3)}%" src="./${TILE_DIR}/${t.id}.svg" alt="${esc(t.id)}" /></a>`).join("");
  return `<!-- Generated by scripts/render-stats.mjs; edit the script, not this file. -->
<div align="center">
${rows.map(row).join("<br>\n")}
</div>
`;
}

// Everything starts at once; only the icon fetch waits, since its slugs come from repos and tokens.
const reposP = fetchRepos();
const tokensP = fetchTokens();
const iconsP = Promise.all([reposP, tokensP]).then(([repos, tokens]) =>
  fetchIcons([...topLanguages(repos), ...modelShares(tokens.modelUsage)].map((it) => it.icon).filter(Boolean)));
const techP = Promise.all(TECH.map(async ([id]) => [id, await fetchDataUri(`${SKILL_ICONS}${id}&theme=dark`)])).then((e) => new Map(e));
const [profile, repos, tokens, icons, omp, techIcons] = await Promise.all([
  gql(PROFILE_QUERY, { login: USER }), reposP, tokensP, iconsP, fetchDataUri(OMP_ICON), techP,
]);
const rows = tiles({ profile, repos, tokens, icons, omp, techIcons });
await rm(TILE_DIR, { recursive: true, force: true });
await mkdir(TILE_DIR, { recursive: true });
await Promise.all([
  writeFile("README.md", readme(rows)),
  ...rows.flat().map((t) => writeFile(`${TILE_DIR}/${t.id}.svg`, t.svg)),
]);
console.log(`wrote ${rows.flat().length} tiles to ${TILE_DIR}`);
