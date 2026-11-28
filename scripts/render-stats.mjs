// Renders assets/stats.svg from GitHub GraphQL and tokens.ci; run daily by .github/workflows/stats.yml.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const USER = process.env.GH_USER ?? "LangYa466";
const ASN = process.env.ASN ?? "AS213876";
const TOKEN = process.env.GITHUB_TOKEN;
const OUT = process.env.OUT ?? "assets/stats.svg";
if (!TOKEN) throw new Error("GITHUB_TOKEN is required");

const WIDTH = 800;
const PAD = 24;
const GUTTER = 16;
const INSET = 18;
const AVATAR = 44;
const SHARE_H = 90;
const NODE_H = 30;
const NODE_GAP = 6;
const NODE_W = 210;
const NODE_ROWS = 5;
const ASN_H = NODE_ROWS * NODE_H + (NODE_ROWS - 1) * NODE_GAP + 40;
const LOGO_H = 16;
const LOGO_MAX_W = 110;
const UPSTREAM_NAME_MAX = 20;
// Upstream logos stored in assets/logos; ASNs without one fall back to their RIPE holder name.
const ASN_LOGOS = { 17433: "hytron.png", 44324: "moedove.png", 137409: "gsl.svg", 62748: "cathrix.svg" };
const LABEL_W = 70;
const CELL_GAP = 2.5;
const LANG_LIMIT = 6;
// Latin glyphs resolve to the platform UI face first; CJK falls through to the Traditional Chinese faces.
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI Variable Text','Segoe UI','Noto Sans',Helvetica,Arial,'PingFang TC','Hiragino Sans TC','Microsoft JhengHei UI','Microsoft JhengHei','Noto Sans CJK TC','Noto Sans TC',sans-serif";
const MONO = "ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace";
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
const OTHER_MODEL = ["其他", "#6e7681", null];
// simple-icons slugs where they differ from the lowercased language name.
const LANG_ICONS = {
  Java: "openjdk", HTML: "html5", SCSS: "sass", Vue: "vuedotjs", "C++": "cplusplus", Shell: "gnubash", Dockerfile: "docker",
};
const ICON_CDN = "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons";
const SKILL_ICONS = "https://skillicons.dev/icons?i=java,kotlin,ts,js,nextjs,linux,git,postgres,redis,supabase,cloudflare,vercel&theme=dark&perline=12";
const OMP_ICON = "https://raw.githubusercontent.com/can1357/oh-my-pi/main/assets/icon.svg";
// Header chips, each rendered to its own SVG so README links stay clickable; `icon` is a simple-icons slug, `image` a fetched logo.
const CHIPS = [
  { id: "site", text: "langya.io", color: "#58a6ff", href: "https://langya.io/" },
  { id: "asn", text: "AS213876", sub: "BGP", color: "#58a6ff", href: "https://bgp.tools/as/213876" },
  { id: "omp", text: "oh-my-pi", image: "omp", href: "https://github.com/can1357/oh-my-pi" },
  { id: "claude", text: "Claude", icon: "claude", color: "#d97757", href: "https://claude.ai/" },
  { id: "deepseek", text: "DeepSeek", icon: "deepseek", color: "#4d6bfe", href: "https://www.deepseek.com/" },
];
const CHIP_H = 24;
const CHIP_GAP = 8;
const CHAR_W = 6.3;
const TECH_H = 54;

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

async function ripe(endpoint) {
  const res = await fetch(`https://stat.ripe.net/data/${endpoint}/data.json?resource=${ASN}&sourceapp=${USER}-readme`);
  if (!res.ok) throw new Error(`RIPEstat ${endpoint} failed: ${res.status}`);
  return (await res.json()).data;
}

async function fetchAsn() {
  const [overview, prefixes, neighbours] = await Promise.all([ripe("as-overview"), ripe("announced-prefixes"), ripe("asn-neighbours")]);
  // "left" neighbours sit upstream of the ASN in observed AS paths.
  const upstreamAsns = neighbours.neighbours.filter((n) => n.type === "left").sort((a, b) => b.power - a.power).map((n) => n.asn);
  const upstreams = await Promise.all(upstreamAsns.map(async (asn) => {
    const res = await fetch(`https://stat.ripe.net/data/as-overview/data.json?resource=AS${asn}&sourceapp=${USER}-readme`);
    const holder = res.ok ? (await res.json()).data.holder : "";
    return { asn, name: holder.split(/\s+-\s+|,/)[0].trim() };
  }));
  const list = prefixes.prefixes.map((p) => p.prefix);
  return {
    holder: overview.holder,
    v4: list.filter((p) => !p.includes(":")).length,
    v6: list.filter((p) => p.includes(":")).length,
    // Aggregates first, then by address.
    prefixes: list.sort((a, b) => Number(a.split("/")[1]) - Number(b.split("/")[1]) || a.localeCompare(b)),
    upstreams,
  };
}

// Reads a logo from assets/logos as a data URI plus its width/height ratio.
async function loadLogo(file) {
  const buf = await readFile(new URL(`../assets/logos/${file}`, import.meta.url));
  if (file.endsWith(".png")) {
    return { uri: `data:image/png;base64,${buf.toString("base64")}`, ratio: buf.readUInt32BE(16) / buf.readUInt32BE(20) };
  }
  const [, , w, h] = buf.toString().match(/viewBox="([^"]+)"/)[1].trim().split(/[\s,]+/).map(Number);
  return { uri: `data:image/svg+xml;base64,${buf.toString("base64")}`, ratio: w / h };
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

// Upstreams on the left, the ASN in the middle, announced prefixes on the right, joined by curves.
function asnPanel(x, y, w, asn, logos) {
  const out = [`<rect x="${x}" y="${y}" width="${w}" height="${ASN_H}" rx="10" fill="${C.panel}" stroke="${C.line}"/>`];
  const top = y + 20;
  const rowY = (i) => top + i * (NODE_H + NODE_GAP);
  const midY = top + (NODE_ROWS * NODE_H + (NODE_ROWS - 1) * NODE_GAP) / 2;
  const leftX = x + INSET;
  const rightX = x + w - INSET - NODE_W;
  const hubW = 190;
  const hubH = 96;
  const hubX = x + (w - hubW) / 2;
  const curve = (x1, y1, x2, y2) => {
    const dx = (x2 - x1) * 0.5;
    return `<path d="M${x1} ${y1.toFixed(1)}C${x1 + dx} ${y1.toFixed(1)} ${x2 - dx} ${y2.toFixed(1)} ${x2} ${y2.toFixed(1)}" stroke="${C.gh[2]}" stroke-opacity=".45" stroke-width="1.5" fill="none"/>`;
  };
  const node = (nx, ny) => `<rect x="${nx}" y="${ny}" width="${NODE_W}" height="${NODE_H}" rx="8" fill="${C.bg}" stroke="${C.line}"/>`;

  asn.upstreams.slice(0, NODE_ROWS).forEach((u, i) => {
    const ny = rowY(i);
    const cy = ny + NODE_H / 2;
    out.push(curve(leftX + NODE_W, cy, hubX, midY), node(leftX, ny));
    const logo = logos.get(u.asn);
    if (logo) {
      // Fit wide wordmarks into LOGO_MAX_W x LOGO_H without distortion.
      const lw = Math.min(LOGO_H * logo.ratio, LOGO_MAX_W);
      const lh = lw / logo.ratio;
      out.push(`<image href="${logo.uri}" x="${leftX + 10}" y="${(cy - lh / 2).toFixed(1)}" height="${lh.toFixed(1)}" width="${lw.toFixed(1)}"/>`);
    } else {
      const name = u.name.length > UPSTREAM_NAME_MAX ? `${u.name.slice(0, UPSTREAM_NAME_MAX - 1)}…` : u.name;
      out.push(`<text x="${leftX + 10}" y="${cy + 4}" class="chip">${esc(name)}</text>`);
    }
    out.push(`<text x="${leftX + NODE_W - 10}" y="${cy + 4}" class="mono" text-anchor="end">AS${u.asn}</text>`);
  });

  const shown = asn.prefixes.length > NODE_ROWS ? NODE_ROWS - 1 : NODE_ROWS;
  const rows = asn.prefixes.slice(0, shown).map((p) => [p, "k mono"]);
  if (asn.prefixes.length > shown) rows.push([`+${asn.prefixes.length - shown} prefixes`, "s"]);
  rows.forEach(([label, cls], i) => {
    const ny = rowY(i);
    const cy = ny + NODE_H / 2;
    out.push(curve(hubX + hubW, midY, rightX, cy), node(rightX, ny));
    out.push(`<text x="${rightX + 12}" y="${cy + 4}" class="${cls}">${esc(label)}</text>`);
  });

  const hy = midY - hubH / 2;
  const hc = hubX + hubW / 2;
  out.push(`<rect x="${hubX}" y="${hy}" width="${hubW}" height="${hubH}" rx="14" fill="${C.bg}" stroke="${C.gh[2]}" stroke-width="1.5"/>`);
  out.push(`<text x="${hc}" y="${hy + 34}" class="hub" text-anchor="middle">${ASN}</text>`);
  out.push(`<text x="${hc}" y="${hy + 52}" class="l" text-anchor="middle">${esc(asn.holder.split(/\s+/)[0])}</text>`);
  out.push(`<line x1="${hubX + 24}" y1="${hy + 64}" x2="${hubX + hubW - 24}" y2="${hy + 64}" stroke="${C.line}"/>`);
  out.push(`<text x="${hc}" y="${hy + 82}" class="s" text-anchor="middle">IPv6 <tspan class="k">${asn.v6}</tspan>  ·  IPv4 <tspan class="k">${asn.v4}</tspan>  ·  上游 <tspan class="k">${asn.upstreams.length}</tspan></text>`);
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
    if (m !== last && wi < weeks.length - 2) out.push(`<text x="${(x + wi * step).toFixed(1)}" y="${y}" class="s">${m + 1}月</text>`);
    last = m;
  });
  return out.join("\n");
}

function chipSvg(c, icons, images) {
  const path = c.icon && icons.get(c.icon);
  const mark = path || c.image;
  const w = 20 + (c.text.length + (c.sub ? c.sub.length + 1 : 0)) * CHAR_W + (mark ? 18 : 0);
  const cy = 1 + CHIP_H / 2;
  const out = [`<rect x="1" y="1" width="${w.toFixed(1)}" height="${CHIP_H}" rx="${CHIP_H / 2}" fill="${C.panel}" stroke="${C.border}"/>`];
  let tx = 11;
  if (path) out.push(`<svg x="${tx}" y="${cy - 6}" width="12" height="12" viewBox="0 0 24 24"><path d="${path}" fill="${c.color}"/></svg>`);
  else if (c.image) out.push(`<image href="${images.get(c.image)}" x="${tx}" y="${cy - 6}" width="12" height="12"/>`);
  if (mark) tx += 18;
  const sub = c.sub ? ` <tspan style="fill:${C.muted}">${esc(c.sub)}</tspan>` : "";
  out.push(`<text x="${tx}" y="${cy + 4}"${c.color && !path ? ` style="fill:${c.color}"` : ""}>${esc(c.text)}${sub}</text>`);
  const W = Math.ceil(w + 2);
  const H = CHIP_H + 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.text)}">
<style>text{font-family:${FONT};font-size:11.5px;font-weight:500;fill:${C.fg}}</style>
${out.join("\n")}
</svg>
`;
}

function readme() {
  const chips = CHIPS.map((c) => `<a href="${c.href}"><img src="./assets/chips/${c.id}.svg" alt="${esc(c.text)}" /></a>`).join("\n");
  return `<!-- Generated by scripts/render-stats.mjs; edit the script, not this file. -->
<div align="center">

${chips}

<a href="https://langya.io/"><img width="100%" src="./assets/stats.svg" alt="${USER}" /></a>

</div>
`;
}

function render({ profile, repos, tokens, asn, avatar, icons, images, logos }) {
  const cc = profile.contributionsCollection;
  const weeks = cc.contributionCalendar.weeks.map((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })));
  const withPath = (it) => ({ ...it, path: it.icon && icons.get(it.icon) });
  const langs = topLanguages(repos).map(withPath);
  const daily = new Map(tokens.contributions.map((c) => [c.date, c.totals]));
  const inner = WIDTH - PAD * 2;
  const parts = [];

  let y = PAD;
  const cx = PAD + AVATAR / 2;
  const cy = y + AVATAR / 2;
  parts.push(`<clipPath id="av"><circle cx="${cx}" cy="${cy}" r="${AVATAR / 2}"/></clipPath>
<image href="${avatar}" x="${PAD}" y="${y}" width="${AVATAR}" height="${AVATAR}" clip-path="url(#av)"/>
<circle cx="${cx}" cy="${cy}" r="${AVATAR / 2}" fill="none" stroke="${C.border}"/>
<text x="${PAD + AVATAR + 14}" y="${y + 20}" class="n">${esc(profile.name ?? USER)}</text>
<text x="${PAD + AVATAR + 14}" y="${y + 38}" class="l">@${esc(USER)}</text>
<text x="${WIDTH - PAD}" y="${y + 20}" class="s" text-anchor="end">每日自動更新</text>
<text x="${WIDTH - PAD}" y="${y + 38}" class="s" text-anchor="end">${new Date().toISOString().slice(0, 10)} UTC</text>`);
  y += AVATAR + 20;

  parts.push(`<image href="${images.get("skills")}" x="${PAD}" y="${y}" width="${inner}" height="${TECH_H}"/>`);
  y += TECH_H + 20;

  const halfW = (inner - GUTTER) / 2;
  const ax = PAD + halfW + GUTTER;
  parts.push(sharePanel(PAD, y, halfW, langs));
  parts.push(sharePanel(ax, y, halfW, modelShares(tokens.modelUsage).map(withPath)));
  y += SHARE_H + GUTTER;

  parts.push(asnPanel(PAD, y, inner, asn, logos));
  y += ASN_H + GUTTER;

  const gridX = PAD + INSET + LABEL_W;
  const step = (inner - INSET * 2 - LABEL_W) / weeks.length;
  const mapH = 7 * step;
  const actH = 54 + mapH * 2 + 14 + 18;
  parts.push(panel(PAD, y, inner, actH, "活動 · 過去一年", C.muted));
  parts.push(monthLabels(gridX, y + 50, step, weeks));
  const mapY = y + 58;
  parts.push(heatmap(gridX, mapY, step, "GitHub", `${compact(cc.contributionCalendar.totalContributions)} 次貢獻`, weeks, (d) => d.count, C.gh, (v) => `${v} contributions`));
  parts.push(heatmap(gridX, mapY + mapH + 14, step, "AI", `${compact(tokens.stats.totalTokens)} tokens`, weeks, (d) => daily.get(d.date)?.tokens ?? 0, C.ai, (v) => `${compact(v)} tokens`));
  y += actH + PAD;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${y}" viewBox="0 0 ${WIDTH} ${y}" role="img" aria-label="${esc(USER)} stats">
<style>text{font-family:${FONT};fill:${C.muted};font-variant-numeric:tabular-nums;text-rendering:geometricPrecision}.hub{font-family:${MONO};font-size:17px;font-weight:700;fill:${C.fg}}.chip{font-size:11.5px;font-weight:500;fill:${C.fg}}.n{font-size:17px;font-weight:600;fill:${C.fg};letter-spacing:.2px}.t{font-size:13px;font-weight:600;fill:${C.fg}}.v{font-size:18px;font-weight:600;fill:${C.fg};letter-spacing:-.2px}.m{font-size:12px;font-weight:600;fill:${C.fg}}.l{font-size:11px}.s{font-size:11px;fill:${C.muted}}.k{fill:${C.fg};font-weight:500}.mono{font-family:${MONO};font-size:10.5px}</style>
<rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${y - 1}" rx="14" fill="${C.bg}" stroke="${C.line}"/>
${parts.join("\n")}
</svg>
`;
}

// Everything starts at once; only the icon fetch waits, since its slugs come from repos and tokens.
const reposP = fetchRepos();
const tokensP = fetchTokens();
const iconsP = Promise.all([reposP, tokensP]).then(([repos, tokens]) =>
  fetchIcons([...topLanguages(repos), ...modelShares(tokens.modelUsage), ...CHIPS].map((it) => it.icon).filter(Boolean)));
const [profile, repos, tokens, asn, avatar, icons, omp, skills, logos] = await Promise.all([
  gql(PROFILE_QUERY, { login: USER }), reposP, tokensP, fetchAsn(),
  fetchDataUri(`https://github.com/${USER}.png?size=96`), iconsP, fetchDataUri(OMP_ICON), fetchDataUri(SKILL_ICONS),
  Promise.all(Object.entries(ASN_LOGOS).map(async ([asn, file]) => [Number(asn), await loadLogo(file)])).then((e) => new Map(e)),
]);
const images = new Map([["omp", omp], ["skills", skills]]);
const chipsDir = `${dirname(OUT)}/chips`;
await mkdir(chipsDir, { recursive: true });
await Promise.all([
  writeFile(OUT, render({ profile, repos, tokens, asn, avatar, icons, images, logos })),
  writeFile("README.md", readme()),
  ...CHIPS.map((c) => writeFile(`${chipsDir}/${c.id}.svg`, chipSvg(c, icons, images))),
]);
console.log(`wrote ${OUT}`);
