// Renders README.md and dual-theme (dark/light) SVG tiles from GitHub GraphQL, tokens.ci and RIPEstat.
// Run daily by .github/workflows/stats.yml.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const USER = process.env.GH_USER ?? "LangYa466";
const ASN = process.env.ASN ?? "AS213876";
const TILE_DIR = "assets/tiles";

// Layout constants — strict 840px bento grid with 2px stroke inset and 10px gutter.
const WIDTH = 840;
const PAD = 2;
const INNER = WIDTH - PAD * 2;
const V_PAD = 3;
const GUTTER = 10;
const INSET = 18;
const ROW_PCT_SCALE = 99.6; // Slight margin below 100% prevents subpixel line-wrapping in browsers.

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI Variable Text','Segoe UI','Noto Sans',Helvetica,Arial,'PingFang TC','Hiragino Sans TC','Microsoft JhengHei UI','Microsoft JhengHei','Noto Sans CJK TC','Noto Sans TC',sans-serif";
const MONO = "ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace";

const THEMES = {
  dark: {
    bg: "#0d1117",
    panel: "#161b22",
    border: "#262c36",
    borderSubtle: "#21262d",
    fg: "#e6edf3",
    muted: "#8b949e",
    dim: "#6e7681",
    accent: "#58a6ff",
    accentSoft: "#388bfd",
    empty: "#1c2128",
    gh: ["#0e305e", "#1554a6", "#3182f6", "#79c0ff"],
    ai: ["#2d1854", "#5b32a8", "#8b5cf6", "#c4b5fd"],
  },
  light: {
    bg: "#ffffff",
    panel: "#f6f8fa",
    border: "#d0d7de",
    borderSubtle: "#e1e6ec",
    fg: "#1f2328",
    muted: "#59636e",
    dim: "#8c959f",
    accent: "#0969da",
    accentSoft: "#218bff",
    empty: "#ebedf0",
    gh: ["#c8e1ff", "#79b8ff", "#2188ff", "#0366d6"],
    ai: ["#ede9fe", "#c4b5fd", "#8b5cf6", "#5b21b6"],
  },
};

// Built-in 24x24 paths where simple-icons removed a trademarked brand (e.g. Java).
const BUILTIN_ICONS = {
  java: "M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9zm12 1h2.5a3.5 3.5 0 0 1 0 7H16v-2h2.5a1.5 1.5 0 0 0 0-3H16v-2zM3 20.5a1 1 0 0 1 1-1h13a1 1 0 1 1 0 2H4a1 1 0 0 1-1-1zM7.8 7.5c-.9-1.2-.9-2.2 0-3.2.5-.6.5-1.1.1-1.8a.75.75 0 0 1 1.3-.75c.8 1.3.7 2.5-.2 3.5-.4.5-.4.9 0 1.4a.75.75 0 1 1-1.2.85zm3.8 0c-.9-1.2-.9-2.2 0-3.2.5-.6.5-1.1.1-1.8a.75.75 0 0 1 1.3-.75c.8 1.3.7 2.5-.2 3.5-.4.5-.4.9 0 1.4a.75.75 0 1 1-1.2.85z",
};

// Clean display names & subtle session dot colors for known upstream ASNs; unknown ASNs fall back to RIPE holder.
const UPSTREAM_META = {
  199310: { name: "QFLink", color: ["#58a6ff", "#0969da"] },
  44324: { name: "MoeDove", color: ["#c084fc", "#9333ea"] },
  17433: { name: "Hytron", color: ["#38bdf8", "#0284c7"] },
  137409: { name: "Global Secure Layer", color: ["#22d3ee", "#0891b2"] },
  62748: { name: "Cathrix Network", color: ["#fb923c", "#ea580c"] },
};

// First matching pattern names the AI model family. Colors are [dark, light].
const MODEL_FAMILIES = [
  [/deepseek/i, "DeepSeek", ["#4d6bfe", "#3b5bdb"], "deepseek"],
  [/claude|opus|sonnet|haiku/i, "Claude", ["#d97757", "#c65d3b"], "claude"],
  [/gpt|codex|^o\d/i, "GPT", ["#10a37f", "#0d8a6a"], "openai"],
  [/gemini/i, "Gemini", ["#8e75f7", "#6f52e8"], "googlegemini"],
];
const OTHER_MODEL = ["其他", ["#6e7681", "#8c959f"], null];

// simple-icons slugs where they differ from the lowercased language name.
const LANG_ICONS = {
  Java: "java",
  HTML: "html5",
  SCSS: "sass",
  Vue: "vuedotjs",
  "C++": "cplusplus",
  Shell: "gnubash",
  Dockerfile: "docker",
};

// Overrides for bright language colors that wash out on light surfaces.
const LIGHT_COLOR_FIX = {
  "#f1e05a": "#ca9a04",
  "#dea584": "#b86b3a",
  "#a97bff": "#7f52ff",
};

const ICON_CDN = "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons";
const OMP_ICON = "https://raw.githubusercontent.com/can1357/oh-my-pi/main/assets/icon.svg";

// Tech stack dock items: [darkColor, lightColor] tuned for balanced visual weight in both themes.
const TECH = [
  { id: "java", label: "Java", icon: "java", color: ["#f89820", "#d97706"], href: "https://dev.java/" },
  { id: "kotlin", label: "Kotlin", icon: "kotlin", color: ["#a97bff", "#7f52ff"], href: "https://kotlinlang.org/" },
  { id: "ts", label: "TypeScript", icon: "typescript", color: ["#3178c6", "#2b6cb0"], href: "https://www.typescriptlang.org/" },
  { id: "js", label: "JavaScript", icon: "javascript", color: ["#f1e05a", "#ca9a04"], href: "https://developer.mozilla.org/docs/Web/JavaScript" },
  { id: "nextjs", label: "Next.js", icon: "nextdotjs", color: ["#e6edf3", "#1f2328"], href: "https://nextjs.org/" },
  { id: "linux", label: "Linux", icon: "linux", color: ["#e6edf3", "#1f2328"], href: "https://kernel.org/" },
  { id: "git", label: "Git", icon: "git", color: ["#f05032", "#d94326"], href: "https://git-scm.com/" },
  { id: "postgres", label: "Postgres", icon: "postgresql", color: ["#699eca", "#336791"], href: "https://www.postgresql.org/" },
  { id: "redis", label: "Redis", icon: "redis", color: ["#ff5a4f", "#dc382d"], href: "https://redis.io/" },
  { id: "supabase", label: "Supabase", icon: "supabase", color: ["#3ecf8e", "#1ea86a"], href: "https://supabase.com/" },
  { id: "cloudflare", label: "Cloudflare", icon: "cloudflare", color: ["#f38020", "#d96b0b"], href: "https://www.cloudflare.com/" },
  { id: "vercel", label: "Vercel", icon: "vercel", color: ["#e6edf3", "#1f2328"], href: "https://vercel.com/" },
];

const CHIPS = [
  { id: "asn", text: ASN, sub: "BGP", dot: true, color: ["#58a6ff", "#0969da"], href: `https://bgp.tools/as/${ASN.slice(2)}` },
  { id: "omp", text: "oh-my-pi", image: "omp", href: "https://github.com/can1357/oh-my-pi" },
  { id: "claude", text: "Claude", icon: "claude", color: ["#d97757", "#c65d3b"], href: "https://claude.ai/" },
  { id: "deepseek", text: "DeepSeek", icon: "deepseek", color: ["#4d6bfe", "#3b5bdb"], href: "https://www.deepseek.com/" },
];

const LANG_LIMIT = 6;
const NODE_H = 30;
const NODE_GAP = 6;
const NODE_ROWS = 5;
const CELL_GAP = 2.5;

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

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const compact = (n) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const utc = (date) => new Date(`${date}T00:00:00Z`);
const pick = (pair, mode) => (Array.isArray(pair) ? pair[mode === "light" ? 1 : 0] : pair);

// Approximate optical glyph width in px for proportional Latin UI text at 11.5px.
function approxWidth(str, size = 11.5) {
  let units = 0;
  for (const ch of str) {
    if ("ilI1|.,:;'! ".includes(ch)) units += 0.30;
    else if ("fjrt-()[]".includes(ch)) units += 0.38;
    else if ("mwMW".includes(ch)) units += 0.80;
    else if (/[0-9]/.test(ch)) units += 0.56;
    else if (/[A-Z]/.test(ch)) units += 0.62;
    else if (ch.charCodeAt(0) > 127) units += 1.0;
    else units += 0.53;
  }
  return units * size;
}

function cleanUpstreamName(asn, rawHolder) {
  if (UPSTREAM_META[asn]) return UPSTREAM_META[asn].name;
  const cleaned = (rawHolder || `AS${asn}`)
    .replace(/\b(LLC|INC|LTD|CORP|LIMITED|NETWORKS?|TELECOM(MUNICATIONS)?)\b\.?/gi, "")
    .split(/\s+-\s+|,/)[0]
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 18 ? `${cleaned.slice(0, 17)}…` : cleaned;
}

async function gql(token, query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": USER },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(`GitHub GraphQL failed: ${res.status} ${JSON.stringify(body.errors ?? body)}`);
  return body.data.user;
}

async function fetchRepos(token) {
  const repos = [];
  let after = null;
  do {
    const page = (await gql(token, REPOS_QUERY, { login: USER, after })).repositories;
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
  const upstreamAsns = neighbours.neighbours.filter((n) => n.type === "left").sort((a, b) => b.power - a.power).map((n) => n.asn);
  const upstreams = await Promise.all(upstreamAsns.map(async (asn) => {
    const res = await fetch(`https://stat.ripe.net/data/as-overview/data.json?resource=AS${asn}&sourceapp=${USER}-readme`);
    const holder = res.ok ? (await res.json()).data.holder : "";
    return { asn, name: cleanUpstreamName(asn, holder) };
  }));
  const list = prefixes.prefixes.map((p) => p.prefix);
  return {
    holder: overview.holder,
    v4: list.filter((p) => !p.includes(":")).length,
    v6: list.filter((p) => p.includes(":")).length,
    prefixes: list.sort((a, b) => Number(a.split("/")[1]) - Number(b.split("/")[1]) || a.localeCompare(b)),
    upstreams,
  };
}

async function fetchIcons(slugs) {
  const entries = await Promise.all([...new Set(slugs)].map(async (slug) => {
    if (BUILTIN_ICONS[slug]) return [slug, BUILTIN_ICONS[slug]];
    const res = await fetch(`${ICON_CDN}/${slug}.svg`);
    return [slug, res.ok ? (await res.text()).match(/<path d="([^"]+)"/)?.[1] : undefined];
  }));
  return new Map(entries);
}

async function fetchDataUri(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch failed (${url}): ${res.status}`);
  const type = res.headers.get("content-type")?.split(";")[0] ?? "image/png";
  return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
}

async function fetchSvgText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`svg fetch failed (${url}): ${res.status}`);
  return res.text();
}

function toSvgDataUri(svgText) {
  return `data:image/svg+xml;base64,${Buffer.from(svgText).toString("base64")}`;
}

function topLanguages(repos) {
  const sizes = new Map();
  for (const repo of repos) {
    for (const { size, node } of repo.languages.edges) {
      const prev = sizes.get(node.name);
      const icon = LANG_ICONS[node.name] ?? node.name.toLowerCase().replace(/[^a-z0-9]/g, "");
      const darkCol = node.color ?? THEMES.dark.muted;
      const lightCol = LIGHT_COLOR_FIX[darkCol.toLowerCase()] ?? darkCol;
      sizes.set(node.name, { name: node.name, color: [darkCol, lightCol], icon, size: (prev?.size ?? 0) + size });
    }
  }
  const top = [...sizes.values()].sort((a, b) => b.size - a.size).slice(0, LANG_LIMIT);
  const total = top.reduce((sum, l) => sum + l.size, 0);
  return top.map((l) => ({ ...l, pct: total ? (l.size / total) * 100 : 0 }));
}

function modelShares(modelUsage) {
  const sums = new Map();
  for (const m of modelUsage) {
    const [, name, color, icon] = MODEL_FAMILIES.find(([re]) => re.test(m.model)) ?? [null, ...OTHER_MODEL];
    const prev = sums.get(name) ?? { name, color, icon, size: 0 };
    sums.set(name, { ...prev, size: prev.size + m.tokens });
  }
  const total = [...sums.values()].reduce((s, f) => s + f.size, 0);
  return [...sums.values()].sort((a, b) => b.size - a.size).map((f) => ({ ...f, pct: total ? (f.size / total) * 100 : 0 }));
}

function styleTag(C) {
  return `<style>
text{font-family:${FONT};fill:${C.muted};font-variant-numeric:tabular-nums;text-rendering:geometricPrecision}
.hero{font-size:19px;font-weight:700;fill:${C.fg};letter-spacing:.2px}
.handle{font-family:${MONO};font-size:11.5px;fill:${C.muted}}
.chip{font-size:11.5px;font-weight:500;fill:${C.fg}}
.chip-sub{font-size:10.5px;font-weight:500;fill:${C.dim}}
.tech{font-size:9.5px;font-weight:500;fill:${C.muted}}
.title{font-size:12.5px;font-weight:600;fill:${C.fg}}
.sub{font-size:11px;fill:${C.dim}}
.k{font-size:11.5px;font-weight:500;fill:${C.fg}}
.pct{font-size:11px;fill:${C.muted}}
.hub{font-family:${MONO};font-size:18px;font-weight:700;fill:${C.fg};letter-spacing:.3px}
.hub-tag{font-size:8.5px;font-weight:600;fill:${C.accent};letter-spacing:1.1px}
.col-h{font-size:10px;font-weight:500;fill:${C.dim};letter-spacing:.4px}
.mono{font-family:${MONO};font-size:10.5px;fill:${C.muted}}
.mono-k{font-family:${MONO};font-size:11px;fill:${C.fg}}
.badge{font-family:${MONO};font-size:9px;fill:${C.dim}}
.track{font-size:12px;font-weight:600;fill:${C.fg}}
.stat{font-size:11px;fill:${C.muted}}
.month{font-size:10.5px;fill:${C.dim}}
</style>`.replace(/\n/g, "");
}

const svgDoc = (w, h, C, body, label) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">\n${styleTag(C)}\n${body}\n</svg>\n`;

function chipPillWidth(c) {
  const iconW = c.icon || c.image ? 18 : c.dot ? 14 : 0;
  const textW = approxWidth(c.text, 11.5) + (c.sub ? 5 + approxWidth(c.sub, 10.5) : 0);
  return Math.ceil(24 + iconW + textW);
}

function renderChip(c, x, cy, mode, C, icons, ompUris) {
  const pillH = 28;
  const pillW = chipPillWidth(c);
  const py = cy - pillH / 2;
  const out = [`<rect x="${x}" y="${py}" width="${pillW}" height="${pillH}" rx="${pillH / 2}" fill="${C.panel}" stroke="${C.border}"/>`];
  let tx = x + 12;
  if (c.dot) {
    const col = pick(c.color, mode);
    out.push(`<circle cx="${tx + 3}" cy="${cy}" r="5.5" fill="${col}" fill-opacity=".18"/>`);
    out.push(`<circle cx="${tx + 3}" cy="${cy}" r="2.7" fill="${col}"/>`);
    tx += 14;
  } else if (c.icon && icons.get(c.icon)) {
    out.push(`<svg x="${tx}" y="${cy - 6.5}" width="13" height="13" viewBox="0 0 24 24"><path d="${icons.get(c.icon)}" fill="${pick(c.color, mode)}"/></svg>`);
    tx += 18;
  } else if (c.image === "omp") {
    out.push(`<image href="${ompUris[mode]}" x="${tx}" y="${cy - 6.5}" width="13" height="13"/>`);
    tx += 18;
  }
  const sub = c.sub ? `<tspan dx="5" class="chip-sub">${esc(c.sub)}</tspan>` : "";
  out.push(`<text x="${tx}" y="${cy + 4}" class="chip">${esc(c.text)}${sub}</text>`);
  return out.join("\n");
}

function sharePanel(x, y, w, h, title, meta, items, mode, C, clipId) {
  const barX = x + INSET;
  const barW = w - INSET * 2;
  const barY = y + 38;
  const barH = 8;
  const segGap = 1.5;
  const minSeg = 7;

  const out = [
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${C.panel}" stroke="${C.border}"/>`,
    `<text x="${barX}" y="${y + 24}" class="title">${esc(title)}</text>`,
    `<text x="${barX + barW}" y="${y + 24}" class="sub" text-anchor="end">${esc(meta)}</text>`,
    `<clipPath id="${clipId}"><rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="${barH / 2}"/></clipPath>`,
    `<g clip-path="url(#${clipId})">`,
  ];

  const raw = items.map((it) => Math.max((it.pct / 100) * barW, minSeg));
  const totalGap = segGap * Math.max(0, items.length - 1);
  const scale = raw.length ? (barW - totalGap) / raw.reduce((s, v) => s + v, 0) : 1;
  let bx = barX;
  items.forEach((it, i) => {
    const segW = i === items.length - 1 ? Math.max(barX + barW - bx, 1) : raw[i] * scale;
    out.push(`<rect x="${bx.toFixed(1)}" y="${barY}" width="${segW.toFixed(1)}" height="${barH}" fill="${pick(it.color, mode)}"><title>${esc(it.name)} ${it.pct.toFixed(1)}%</title></rect>`);
    bx += segW + segGap;
  });
  out.push(`</g>`);

  const cols = 2;
  const colGap = 24;
  const colW = (barW - colGap) / cols;
  items.slice(0, 6).forEach((it, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const lx = barX + col * (colW + colGap);
    const ly = barY + 32 + row * 22;
    const colHex = pick(it.color, mode);
    const mark = it.path
      ? `<svg x="${lx}" y="${ly - 10}" width="12" height="12" viewBox="0 0 24 24"><path d="${it.path}" fill="${colHex}"/></svg>`
      : `<circle cx="${lx + 6}" cy="${ly - 4}" r="4" fill="${colHex}"/>`;
    out.push(
      `${mark}<text x="${lx + 18}" y="${ly}" class="k">${esc(it.name)}</text>` +
      `<text x="${(lx + colW).toFixed(1)}" y="${ly}" class="pct" text-anchor="end">${it.pct.toFixed(1)}%</text>`
    );
  });
  return out.join("\n");
}

function asnPanel(x, y, w, h, asn, mode, C) {
  const headerY = y + 24;
  const colLabelY = y + 48;
  const top = y + 58;
  const nodeW = 236;
  const hubW = 200;
  const hubH = 108;
  const leftX = x + INSET;
  const rightX = x + w - INSET - nodeW;
  const hubX = x + (w - hubW) / 2;
  const stackH = NODE_ROWS * NODE_H + (NODE_ROWS - 1) * NODE_GAP;
  const midY = top + stackH / 2;
  const rowY = (i) => top + i * (NODE_H + NODE_GAP);

  const out = [
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${C.panel}" stroke="${C.border}"/>`,
    `<text x="${leftX}" y="${headerY}" class="title">網路拓撲<tspan dx="6" class="sub">·  BGP</tspan></text>`,
    `<text x="${x + w - INSET}" y="${headerY}" class="sub" text-anchor="end">RIPEstat · 即時路由</text>`,
    `<text x="${leftX + 2}" y="${colLabelY}" class="col-h">上游網路</text>`,
    `<text x="${rightX + 2}" y="${colLabelY}" class="col-h">廣播前綴</text>`,
  ];

  // Draw curves first, node & hub cards second, and port dots last so dots sit cleanly on top of borders.
  const curves = [];
  const cards = [];
  const ports = [];
  const addLink = (x1, y1, x2, y2) => {
    const dx = (x2 - x1) * 0.5;
    curves.push(`<path d="M${x1} ${y1.toFixed(1)}C${(x1 + dx).toFixed(1)} ${y1.toFixed(1)} ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)} ${x2} ${y2.toFixed(1)}" stroke="${C.accentSoft}" stroke-opacity="${mode === "dark" ? ".38" : ".42"}" stroke-width="1.35" fill="none"/>`);
    ports.push(
      `<circle cx="${x1}" cy="${y1.toFixed(1)}" r="2.3" fill="${C.panel}" stroke="${C.accentSoft}" stroke-width="1.2"/>`,
      `<circle cx="${x2}" cy="${y2.toFixed(1)}" r="2.3" fill="${C.panel}" stroke="${C.accentSoft}" stroke-width="1.2"/>`
    );
  };

  const upstreams = asn.upstreams.slice(0, NODE_ROWS);
  upstreams.forEach((u, i) => {
    const ny = rowY(i);
    const cy = ny + NODE_H / 2;
    const portY = midY + (i - (upstreams.length - 1) / 2) * 14;
    const dotCol = pick(UPSTREAM_META[u.asn]?.color ?? [C.accent, C.accent], mode);
    const name = cleanUpstreamName(u.asn, u.name);
    addLink(leftX + nodeW, cy, hubX, portY);
    cards.push(
      `<rect x="${leftX}" y="${ny}" width="${nodeW}" height="${NODE_H}" rx="8" fill="${C.bg}" stroke="${C.borderSubtle}"/>`,
      `<circle cx="${leftX + 14}" cy="${cy}" r="5" fill="${dotCol}" fill-opacity=".16"/><circle cx="${leftX + 14}" cy="${cy}" r="2.5" fill="${dotCol}"/>`,
      `<text x="${leftX + 26}" y="${cy + 4}" class="k">${esc(name)}</text>`,
      `<text x="${leftX + nodeW - 12}" y="${cy + 4}" class="mono" text-anchor="end">AS${u.asn}</text>`
    );
  });

  const hasOverflow = asn.prefixes.length > NODE_ROWS;
  const shownCount = hasOverflow ? NODE_ROWS - 1 : NODE_ROWS;
  const rightItems = asn.prefixes.slice(0, shownCount).map((p) => ({
    label: p,
    family: p.includes(":") ? "IPv6" : "IPv4",
    overflow: false,
  }));
  if (hasOverflow) {
    rightItems.push({
      label: `+${asn.prefixes.length - shownCount} 個其他前綴`,
      family: `共 ${asn.prefixes.length}`,
      overflow: true,
    });
  }

  rightItems.forEach((item, i) => {
    const ny = rowY(i);
    const cy = ny + NODE_H / 2;
    const portY = midY + (i - (rightItems.length - 1) / 2) * 14;
    addLink(hubX + hubW, portY, rightX, cy);
    if (item.overflow) {
      cards.push(
        `<rect x="${rightX}" y="${ny}" width="${nodeW}" height="${NODE_H}" rx="8" fill="none" stroke="${C.border}" stroke-dasharray="3 3"/>`,
        `<text x="${rightX + 12}" y="${cy + 4}" class="stat">${esc(item.label)}</text>`,
        `<text x="${rightX + nodeW - 12}" y="${cy + 4}" class="sub" text-anchor="end">${esc(item.family)}</text>`
      );
    } else {
      cards.push(
        `<rect x="${rightX}" y="${ny}" width="${nodeW}" height="${NODE_H}" rx="8" fill="${C.bg}" stroke="${C.borderSubtle}"/>`,
        `<text x="${rightX + 12}" y="${cy + 4}" class="mono-k">${esc(item.label)}</text>`,
        `<rect x="${rightX + nodeW - 40}" y="${cy - 8}" width="30" height="16" rx="4" fill="${C.panel}" stroke="${C.borderSubtle}"/>`,
        `<text x="${rightX + nodeW - 25}" y="${cy + 3}" class="badge" text-anchor="middle">${item.family}</text>`
      );
    }
  });

  const hy = midY - hubH / 2;
  const hc = hubX + hubW / 2;
  const hubStats = [`IPv6 <tspan class="k">${asn.v6}</tspan>`];
  if (asn.v4 > 0) hubStats.push(`IPv4 <tspan class="k">${asn.v4}</tspan>`);
  hubStats.push(`上游 <tspan class="k">${asn.upstreams.length}</tspan>`);

  cards.push(
    `<rect x="${hubX}" y="${hy}" width="${hubW}" height="${hubH}" rx="14" fill="${C.bg}" stroke="${C.accent}" stroke-opacity="${mode === "dark" ? ".55" : ".65"}" stroke-width="1.25"/>`,
    `<text x="${hc}" y="${hy + 22}" class="hub-tag" text-anchor="middle">AUTONOMOUS SYSTEM</text>`,
    `<text x="${hc}" y="${hy + 46}" class="hub" text-anchor="middle">${ASN}</text>`,
    `<text x="${hc}" y="${hy + 64}" class="stat" text-anchor="middle">${esc((asn.holder || "").split(/\s+/)[0])}</text>`,
    `<line x1="${hubX + 24}" y1="${hy + 76}" x2="${hubX + hubW - 24}" y2="${hy + 76}" stroke="${C.borderSubtle}"/>`,
    `<text x="${hc}" y="${hy + 94}" class="stat" text-anchor="middle">${hubStats.join("  ·  ")}</text>`
  );

  out.push(...curves, ...cards, ...ports);
  return out.join("\n");
}

function leveler(values) {
  const nz = values.filter((v) => v > 0).sort((a, b) => a - b);
  const q = [0.25, 0.5, 0.75].map((p) => nz[Math.floor(p * (nz.length - 1))] ?? 0);
  return (v) => (v <= 0 ? -1 : v <= q[0] ? 0 : v <= q[1] ? 1 : v <= q[2] ? 2 : 3);
}

function swatches(x, y, palette, C, mode) {
  const emptyStroke = mode === "dark" ? "#363d47" : C.border;
  return [C.empty, ...palette]
    .map((fill, i) =>
      `<rect x="${x + i * 12}" y="${y}" width="9" height="9" rx="2" fill="${fill}"${i === 0 ? ` stroke="${emptyStroke}" stroke-width=".9"` : ""}/>`
    )
    .join("");
}

function heatmap(labelX, gridX, y, step, label, sub, weeks, valueOf, palette, tooltip, C, mode) {
  const level = leveler(weeks.flat().map(valueOf));
  const cell = step - CELL_GAP;
  const mapH = 7 * step - CELL_GAP;
  const mid = y + mapH / 2;
  const out = [
    `<rect x="${labelX}" y="${(mid - 22).toFixed(1)}" width="3" height="12" rx="1.5" fill="${palette[2]}"/>`,
    `<text x="${labelX + 9}" y="${(mid - 12).toFixed(1)}" class="track">${esc(label)}</text>`,
    `<text x="${labelX}" y="${(mid + 5).toFixed(1)}" class="stat">${esc(sub)}</text>`,
    swatches(labelX, Number((mid + 14).toFixed(1)), palette, C, mode),
  ];
  weeks.forEach((week, wi) => {
    for (const day of week) {
      const v = valueOf(day);
      const lv = level(v);
      out.push(
        `<rect x="${(gridX + wi * step).toFixed(1)}" y="${(y + utc(day.date).getUTCDay() * step).toFixed(1)}" width="${cell.toFixed(1)}" height="${cell.toFixed(1)}" rx="2" fill="${lv < 0 ? C.empty : palette[lv]}"><title>${day.date} · ${esc(tooltip(v))}</title></rect>`
      );
    }
  });
  return out.join("\n");
}

function monthLabels(gridX, y, step, weeks) {
  const out = [];
  let last = utc(weeks[0][0].date).getUTCMonth();
  weeks.forEach((week, wi) => {
    const m = utc(week[0].date).getUTCMonth();
    if (m !== last && wi < weeks.length - 2) {
      out.push(`<text x="${(gridX + wi * step).toFixed(1)}" y="${y}" class="month">${m + 1}月</text>`);
    }
    last = m;
  });
  return out.join("\n");
}

export function renderTheme(mode, data) {
  const C = THEMES[mode];
  const { profile, repos, tokens, asn, avatar, icons, ompUris, updatedDate } = data;
  const cc = profile.contributionsCollection;
  const weeks = cc.contributionCalendar.weeks.map((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })));
  const daily = new Map(tokens.contributions.map((c) => [c.date, c.totals]));
  const withPath = (it) => ({ ...it, path: it.icon && icons.get(it.icon) });
  const rows = [];

  // Row 1: Open typographic hero header + 4 right-aligned action chips.
  const headerH = 60;
  const cy = headerH / 2;
  const chipGap = 8;
  const chipTiles = CHIPS.map((c, i) => {
    const pillW = chipPillWidth(c);
    const leftGap = i === 0 ? 0 : chipGap;
    const rightPad = i === CHIPS.length - 1 ? PAD : 0;
    const w = leftGap + pillW + rightPad;
    return {
      id: `chip-${c.id}`,
      href: c.href,
      w,
      h: headerH,
      svg: svgDoc(w, headerH, C, renderChip(c, leftGap, cy, mode, C, icons, ompUris), c.text),
    };
  });
  const profileW = WIDTH - chipTiles.reduce((s, t) => s + t.w, 0);
  const avSize = 44;
  const avR = avSize / 2;
  const avCx = PAD + avR;
  const profileBody = [
    `<clipPath id="av"><circle cx="${avCx}" cy="${cy}" r="${avR}"/></clipPath>`,
    `<image href="${avatar}" x="${PAD}" y="${cy - avR}" width="${avSize}" height="${avSize}" clip-path="url(#av)"/>`,
    `<circle cx="${avCx}" cy="${cy}" r="${avR - 0.5}" fill="none" stroke="${C.border}" stroke-width="1"/>`,
    `<text x="${PAD + avSize + 14}" y="${cy - 3}" class="hero">${esc(profile.name ?? USER)}</text>`,
    `<text x="${PAD + avSize + 14}" y="${cy + 14}" class="handle">@${esc(USER)}</text>`,
  ].join("\n");
  rows.push([{ id: "profile", href: `https://github.com/${USER}`, w: profileW, h: headerH, svg: svgDoc(profileW, headerH, C, profileBody, USER) }, ...chipTiles]);

  // Row 2: Precision 12-tile Tech Stack dock aligned edge-to-edge with the bento grid.
  const techGap = 8;
  const techCardW = (INNER - techGap * (TECH.length - 1)) / TECH.length;
  const techCardH = 54;
  const techH = techCardH + V_PAD * 2;
  rows.push(
    TECH.map((item, i) => {
      const leftPad = i === 0 ? PAD : techGap / 2;
      const rightPad = i === TECH.length - 1 ? PAD : techGap / 2;
      const w = leftPad + techCardW + rightPad;
      const cx = leftPad + techCardW / 2;
      const col = pick(item.color, mode);
      const path = icons.get(item.icon);
      const iconEl = path
        ? `<svg x="${(cx - 9).toFixed(1)}" y="${V_PAD + 10}" width="18" height="18" viewBox="0 0 24 24"><path d="${path}" fill="${col}"/></svg>`
        : `<circle cx="${cx.toFixed(1)}" cy="${V_PAD + 19}" r="7" fill="${col}"/>`;
      const body = [
        `<rect x="${leftPad.toFixed(2)}" y="${V_PAD}" width="${techCardW.toFixed(2)}" height="${techCardH}" rx="10" fill="${C.panel}" stroke="${C.border}"/>`,
        iconEl,
        `<text x="${cx.toFixed(1)}" y="${V_PAD + 43}" class="tech" text-anchor="middle">${esc(item.label)}</text>`,
      ].join("\n");
      return { id: `tech-${item.id}`, href: item.href, w, h: techH, svg: svgDoc(Number(w.toFixed(2)), techH, C, body, item.label) };
    })
  );

  // Row 3: Languages & AI Models — 2-column symmetric bento cards with headers and right-aligned percentages.
  const halfCardW = (INNER - GUTTER) / 2;
  const shareCardH = 136;
  const shareH = shareCardH + V_PAD * 2;
  rows.push([
    {
      id: "languages",
      href: `https://github.com/${USER}?tab=repositories`,
      w: WIDTH / 2,
      h: shareH,
      svg: svgDoc(
        WIDTH / 2,
        shareH,
        C,
        sharePanel(PAD, V_PAD, halfCardW, shareCardH, "程式語言", `${repos.length} 個儲存庫`, topLanguages(repos).map(withPath), mode, C, "lang-bar"),
        "languages"
      ),
    },
    {
      id: "models",
      href: `https://tokens.ci/u/${USER}`,
      w: WIDTH / 2,
      h: shareH,
      svg: svgDoc(
        WIDTH / 2,
        shareH,
        C,
        sharePanel(GUTTER / 2, V_PAD, halfCardW, shareCardH, "AI 模型用量", `${compact(tokens.stats.totalTokens)} tokens`, modelShares(tokens.modelUsage).map(withPath), mode, C, "model-bar"),
        "models"
      ),
    },
  ]);

  // Row 4: ASN Network Topology with fanned Bézier ports and uniform upstream typography.
  const asnCardH = 246;
  const asnH = asnCardH + V_PAD * 2;
  rows.push([
    {
      id: "asn",
      href: `https://bgp.tools/as/${ASN.slice(2)}`,
      w: WIDTH,
      h: asnH,
      svg: svgDoc(WIDTH, asnH, C, asnPanel(PAD, V_PAD, INNER, asnCardH, asn, mode, C), ASN),
    },
  ]);

  // Row 5: Activity Heatmaps (GitHub + AI) with crisp divider and pixel-aligned right edge.
  const labelW = 96;
  const labelX = PAD + INSET;
  const gridX = labelX + labelW;
  const gridW = INNER - INSET * 2 - labelW;
  const step = (gridW + CELL_GAP) / weeks.length;
  const mapH = 7 * step - CELL_GAP;
  const ghY = V_PAD + 58;
  const divY = ghY + mapH + 11;
  const aiY = divY + 11;
  const actCardH = Math.ceil(aiY + mapH + 16 - V_PAD);
  const actH = actCardH + V_PAD * 2;
  const actBody = [
    `<rect x="${PAD}" y="${V_PAD}" width="${INNER}" height="${actCardH}" rx="12" fill="${C.panel}" stroke="${C.border}"/>`,
    `<text x="${labelX}" y="${V_PAD + 24}" class="title">年度活動<tspan dx="6" class="sub">·  過去一年</tspan></text>`,
    `<text x="${WIDTH - PAD - INSET}" y="${V_PAD + 24}" class="sub" text-anchor="end">每日自動更新 · ${updatedDate} UTC</text>`,
    monthLabels(gridX, V_PAD + 49, step, weeks),
    heatmap(labelX, gridX, ghY, step, "GitHub", `${compact(cc.contributionCalendar.totalContributions)} 次貢獻`, weeks, (d) => d.count, C.gh, (v) => `${v} contributions`, C, mode),
    `<line x1="${labelX}" y1="${divY.toFixed(1)}" x2="${WIDTH - PAD - INSET}" y2="${divY.toFixed(1)}" stroke="${C.borderSubtle}"/>`,
    heatmap(labelX, gridX, aiY, step, "AI", `${compact(tokens.stats.totalTokens)} tokens`, weeks, (d) => daily.get(d.date)?.tokens ?? 0, C.ai, (v) => `${compact(v)} tokens`, C, mode),
  ].join("\n");
  rows.push([{ id: "activity", href: `https://github.com/${USER}`, w: WIDTH, h: actH, svg: svgDoc(WIDTH, actH, C, actBody, "activity") }]);

  return rows;
}

export function renderReadme(rows) {
  const tileTag = (t) => {
    const pct = ((t.w / WIDTH) * ROW_PCT_SCALE).toFixed(3);
    return `<a href="${t.href}"><picture><source media="(prefers-color-scheme: dark)" srcset="./${TILE_DIR}/dark/${t.id}.svg"><source media="(prefers-color-scheme: light)" srcset="./${TILE_DIR}/light/${t.id}.svg"><img width="${pct}%" src="./${TILE_DIR}/dark/${t.id}.svg" alt="${esc(t.id)}" /></picture></a>`;
  };
  return `<!-- Generated by scripts/render-stats.mjs; edit the script, not this file. -->\n<div align="center">\n${rows.map((r) => r.map(tileTag).join("")).join("<br>\n")}\n</div>\n`;
}

export function renderAll(data) {
  const dark = renderTheme("dark", data);
  const light = renderTheme("light", data);
  return { dark, light, readme: renderReadme(dark) };
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN is required");

  const reposP = fetchRepos(token);
  const tokensP = fetchTokens();
  const iconsP = Promise.all([reposP, tokensP]).then(([repos, tokens]) =>
    fetchIcons([
      ...topLanguages(repos).map((it) => it.icon),
      ...modelShares(tokens.modelUsage).map((it) => it.icon),
      ...CHIPS.map((c) => c.icon),
      ...TECH.map((t) => t.icon),
    ].filter(Boolean))
  );

  const [profile, repos, tokens, asn, avatar, icons, ompSvg] = await Promise.all([
    gql(token, PROFILE_QUERY, { login: USER }),
    reposP,
    tokensP,
    fetchAsn(),
    fetchDataUri(`https://github.com/${USER}.png?size=128`),
    iconsP,
    fetchSvgText(OMP_ICON),
  ]);

  const ompUris = {
    dark: toSvgDataUri(ompSvg),
    // Recolor white pi strokes for crisp contrast in light mode.
    light: toSvgDataUri(ompSvg.replace(/#fafafa/gi, "#1f2328").replace(/#0d0d0d/gi, "#ffffff")),
  };

  const { dark, light, readme } = renderAll({
    profile,
    repos,
    tokens,
    asn,
    avatar,
    icons,
    ompUris,
    updatedDate: new Date().toISOString().slice(0, 10),
  });

  await rm(TILE_DIR, { recursive: true, force: true });
  await Promise.all([
    mkdir(`${TILE_DIR}/dark`, { recursive: true }),
    mkdir(`${TILE_DIR}/light`, { recursive: true }),
  ]);
  await Promise.all([
    writeFile("README.md", readme),
    ...dark.flat().map((t) => writeFile(`${TILE_DIR}/dark/${t.id}.svg`, t.svg)),
    ...light.flat().map((t) => writeFile(`${TILE_DIR}/light/${t.id}.svg`, t.svg)),
  ]);
  console.log(`wrote ${dark.flat().length} dark + ${light.flat().length} light tiles to ${TILE_DIR}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
