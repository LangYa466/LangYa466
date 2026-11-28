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
const AVATAR = 36;
const HEADER_CARD_H = 60;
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
// Header chips; `icon` is a simple-icons slug, `image` a fetched logo.
const CHIPS = [
  { id: "asn", text: "AS213876", sub: "BGP", color: "#58a6ff", href: "https://bgp.tools/as/213876" },
  { id: "omp", text: "oh-my-pi", image: "omp", href: "https://github.com/can1357/oh-my-pi" },
  { id: "claude", text: "Claude", icon: "claude", color: "#d97757", href: "https://claude.ai/" },
  { id: "deepseek", text: "DeepSeek", icon: "deepseek", color: "#4d6bfe", href: "https://www.deepseek.com/" },
];
const CHIP_H = 26;
const CHIP_GAP = 8;
const CHAR_W = 6.3;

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
    name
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

// GitHub serves README images through camo, which blocks external URLs inside SVGs, so the avatar is inlined.
async function fetchDataUri(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`avatar fetch failed: ${res.status}`);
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

function sharePanel(x, y, w, items) {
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
  items.slice(0, cols * 2).forEach((it, i) => {
    const lx = barX + (i % cols) * colW;
    const ly = barY + 30 + Math.floor(i / cols) * 20;
    const mark = it.path
      ? `<svg x="${lx - 1}" y="${ly - 10}" width="12" height="12" viewBox="0 0 24 24"><path d="${it.path}" fill="${it.color}"/></svg>`
      : `<circle cx="${lx + 4}" cy="${ly - 4}" r="4" fill="${it.color}"/>`;
    out.push(`${mark}<text x="${lx + 16}" y="${ly}" class="s"><tspan class="k">${esc(it.name)}</tspan>  ${it.pct.toFixed(1)}%</text>`);
  });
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
const STYLE = `<style>text{font-family:${FONT};fill:${C.muted};font-variant-numeric:tabular-nums;text-rendering:geometricPrecision}.chip{font-size:11.5px;font-weight:500;fill:${C.fg}}.n{font-size:17px;font-weight:600;fill:${C.fg};letter-spacing:.2px}.t{font-size:13px;font-weight:600;fill:${C.fg}}.m{font-size:12px;font-weight:600;fill:${C.fg}}.l{font-size:11px}.s{font-size:11px;fill:${C.muted}}.k{fill:${C.fg};font-weight:500}</style>`;

const svgDoc = (w, h, body, label) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">
${STYLE}
${body}
</svg>
`;

const chipWidth = (c) => Math.ceil(22 + (c.text.length + (c.sub ? c.sub.length + 1 : 0)) * CHAR_W + (c.icon || c.image ? 18 : 0));

// Draws a seamless slice of the unified full-width header bar (left cap, middle slice, or right cap).
function headerSlice(kind, w, y0, cardH) {
  const r = 10;
  const y1 = y0 + cardH;
  if (kind === "left") {
    const d = `M${w} ${y0}H${PAD + r}A${r} ${r} 0 0 0 ${PAD} ${y0 + r}V${y1 - r}A${r} ${r} 0 0 0 ${PAD + r} ${y1}H${w}`;
    return `<path d="${d}Z" fill="${C.panel}"/><path d="${d}" fill="none" stroke="${C.line}"/>`;
  }
  if (kind === "right") {
    const rx = w - PAD;
    const d = `M0 ${y0}H${rx - r}A${r} ${r} 0 0 1 ${rx} ${y0 + r}V${y1 - r}A${r} ${r} 0 0 1 ${rx - r} ${y1}H0`;
    return `<path d="${d}Z" fill="${C.panel}"/><path d="${d}" fill="none" stroke="${C.line}"/>`;
  }
  return `<rect x="0" y="${y0}" width="${w}" height="${cardH}" fill="${C.panel}"/><path d="M0 ${y0}H${w}M0 ${y1}H${w}" fill="none" stroke="${C.line}"/>`;
}

function chipBody(c, x, cy, icons, images) {
  const path = c.icon && icons.get(c.icon);
  const out = [`<rect x="${x}" y="${cy - CHIP_H / 2}" width="${chipWidth(c)}" height="${CHIP_H}" rx="${CHIP_H / 2}" fill="${C.bg}" stroke="${C.border}"/>`];
  let tx = x + 11;
  if (path) out.push(`<svg x="${tx}" y="${cy - 6}" width="12" height="12" viewBox="0 0 24 24"><path d="${path}" fill="${c.color}"/></svg>`);
  else if (c.image) out.push(`<image href="${images.get(c.image)}" x="${tx}" y="${cy - 6}" width="12" height="12"/>`);
  if (c.icon || c.image) tx += 18;
  const sub = c.sub ? ` <tspan style="fill:${C.muted}">${esc(c.sub)}</tspan>` : "";
  out.push(`<text x="${tx}" y="${cy + 4}" class="chip"${c.color && !path ? ` style="fill:${c.color}"` : ""}>${esc(c.text)}${sub}</text>`);
  return out.join("");
}

// GitHub shows README SVGs as <img>, so links inside an SVG never work; each clickable element is its own tile instead.
// Returns rows of { id, href, w, h, svg } whose widths sum to WIDTH, laid out edge to edge by the README.
function tiles({ profile, repos, tokens, avatar, icons, images, techIcons }) {
  const cc = profile.contributionsCollection;
  const weeks = cc.contributionCalendar.weeks.map((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })));
  const withPath = (it) => ({ ...it, path: it.icon && icons.get(it.icon) });
  const daily = new Map(tokens.contributions.map((c) => [c.date, c.totals]));
  const inner = WIDTH - PAD * 2;
  const half = ROW_GAP / 2;
  const rows = [];

  // Unified full-width header bar: profile on the left, recessed clickable chips on the right.
  const headerH = HEADER_CARD_H + ROW_GAP;
  const cy = headerH / 2;
  const chipTiles = CHIPS.map((c, i) => {
    const isLast = i === CHIPS.length - 1;
    const w = CHIP_GAP + chipWidth(c) + (isLast ? INSET + PAD : 0);
    const bg = headerSlice(isLast ? "right" : "mid", w, half, HEADER_CARD_H);
    return { id: `chip-${c.id}`, href: c.href, w, h: headerH, svg: svgDoc(w, headerH, `${bg}\n${chipBody(c, CHIP_GAP, cy, icons, images)}`, c.text) };
  });
  const profileW = WIDTH - chipTiles.reduce((s, t) => s + t.w, 0);
  const avX = PAD + INSET;
  const avY = cy - AVATAR / 2;
  const avCx = avX + AVATAR / 2;
  const displayName = /^[\x20-\x7E]+$/.test(profile.name ?? "") ? profile.name : USER;
  const subLabel = displayName === USER ? `github.com/${USER}` : `@${USER}`;
  rows.push([{
    id: "profile", href: `https://github.com/${USER}`, w: profileW, h: headerH,
    svg: svgDoc(profileW, headerH, `${headerSlice("left", profileW, half, HEADER_CARD_H)}
<clipPath id="av"><circle cx="${avCx}" cy="${cy}" r="${AVATAR / 2}"/></clipPath>
<image href="${avatar}" x="${avX}" y="${avY}" width="${AVATAR}" height="${AVATAR}" clip-path="url(#av)"/>
<circle cx="${avCx}" cy="${cy}" r="${AVATAR / 2}" fill="none" stroke="${C.border}"/>
<text x="${avX + AVATAR + 12}" y="${cy - 2}" class="n">${esc(displayName)}</text>
<text x="${avX + AVATAR + 12}" y="${cy + 14}" class="l">${esc(subLabel)}</text>`, USER),
  }, ...chipTiles]);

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
      svg: svgDoc(WIDTH / 2, shareH, sharePanel(GUTTER / 2, half, halfW, modelShares(tokens.modelUsage).map(withPath)), "models") },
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
  fetchIcons([...topLanguages(repos), ...modelShares(tokens.modelUsage), ...CHIPS].map((it) => it.icon).filter(Boolean)));
const techP = Promise.all(TECH.map(async ([id]) => [id, await fetchDataUri(`${SKILL_ICONS}${id}&theme=dark`)])).then((e) => new Map(e));
const [profile, repos, tokens, avatar, icons, omp, techIcons] = await Promise.all([
  gql(PROFILE_QUERY, { login: USER }), reposP, tokensP,
  fetchDataUri(`https://github.com/${USER}.png?size=96`), iconsP, fetchDataUri(OMP_ICON), techP,
]);
const rows = tiles({ profile, repos, tokens, avatar, icons, images: new Map([["omp", omp]]), techIcons });
await rm(TILE_DIR, { recursive: true, force: true });
await mkdir(TILE_DIR, { recursive: true });
await Promise.all([
  writeFile("README.md", readme(rows)),
  ...rows.flat().map((t) => writeFile(`${TILE_DIR}/${t.id}.svg`, t.svg)),
]);
console.log(`wrote ${rows.flat().length} tiles to ${TILE_DIR}`);
