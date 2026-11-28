// Renders assets/stats.svg from GitHub GraphQL and tokens.ci; run daily by .github/workflows/stats.yml.
import { mkdir, writeFile } from "node:fs/promises";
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
const PANEL_H = 190;
const SHARE_H = 108;
const ASN_H = 112;
const PILL_NAME_MAX = 22;
const MAX_BARS = 6;
const LABEL_W = 70;
const CELL_GAP = 2.5;
const LANG_LIMIT = 6;
const RECENT_DAYS = 30;
const DAY_MS = 864e5;
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans TC','PingFang TC','Microsoft JhengHei',Helvetica,Arial,sans-serif";
const C = {
  bg: "#0d1117", panel: "#161b22", border: "#30363d", line: "#21262d",
  fg: "#e6edf3", muted: "#8b949e", dim: "#6e7681",
  empty: "#1c2128",
  gh: ["#0c2d6b", "#1158c7", "#388bfd", "#79c0ff"],
  ai: ["#271052", "#553098", "#8957e5", "#d2a8ff"],
};
// First matching pattern names the family; order matters (opus before generic claude).
const MODEL_FAMILIES = [
  [/deepseek/i, "DeepSeek", "#4d6bfe", "deepseek"],
  [/opus/i, "Opus", "#d97757", "claude"],
  [/sonnet/i, "Sonnet", "#e8a87c", "claude"],
  [/haiku|claude/i, "Claude", "#f0c9a8", "claude"],
  [/gpt|codex|^o\d/i, "GPT", "#10a37f", "openai"],
  [/gemini/i, "Gemini", "#8e75f7", "googlegemini"],
];
const OTHER_MODEL = ["其他", "#6e7681", null];
// simple-icons slugs where they differ from the lowercased language name.
const LANG_ICONS = {
  Java: "openjdk", HTML: "html5", SCSS: "sass", Vue: "vuedotjs", "C++": "cplusplus", Shell: "gnubash", Dockerfile: "docker",
};
const ICON_CDN = "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons";

const REPOS_QUERY = `query($login: String!, $after: String) {
  user(login: $login) {
    repositories(ownerAffiliations: OWNER, isFork: false, first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { stargazerCount languages(first: 10, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } } }
    }
  }
}`;
const PROFILE_QUERY = `query($login: String!) {
  user(login: $login) {
    name
    createdAt
    avatarUrl(size: 96)
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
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

// contributionsCollection spans at most one year, so all-time totals need one alias per year.
async function fetchYears(createdAt) {
  const first = new Date(createdAt).getUTCFullYear();
  const last = new Date().getUTCFullYear();
  const years = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const fields = years.map((y) => `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") {
    totalCommitContributions restrictedContributionsCount
    contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
  }`).join("\n");
  const user = await gql(`query($login: String!) { user(login: $login) { ${fields} } }`, { login: USER });
  return years.map((year) => {
    const c = user[`y${year}`];
    return {
      year,
      total: c.contributionCalendar.totalContributions,
      commits: c.totalCommitContributions + c.restrictedContributionsCount,
      days: c.contributionCalendar.weeks.flatMap((w) => w.contributionDays).map((d) => ({ date: d.date, count: d.contributionCount })),
    };
  });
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
    upstreams,
  };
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

function streaks(days) {
  let longest = 0;
  let run = 0;
  for (const d of days) {
    run = d.count > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  // No contributions yet today does not break the current streak.
  let i = days.length - 1;
  if (days[i]?.count === 0) i--;
  let current = 0;
  while (i >= 0 && days[i].count > 0) { current++; i--; }
  return { current, longest };
}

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

function sharePanel(x, y, w, title, color, items) {
  const out = [panel(x, y, w, SHARE_H, title, color)];
  const barX = x + INSET;
  const barW = w - INSET * 2;
  const barY = y + 40;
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

function asnPanel(x, y, w, asn) {
  const out = [panel(x, y, w, ASN_H, `${ASN} · ${asn.holder.split(/\s+/)[0]}`, C.gh[2])];
  out.push(`<text x="${x + w - INSET}" y="${y + 26}" class="s" text-anchor="end">RIPEstat</text>`);
  const chips = [[asn.v6, "IPv6 prefixes"], [asn.v4, "IPv4 prefixes"], [asn.upstreams.length, "Upstreams"]];
  const chipW = 82;
  chips.forEach(([value, label], i) => {
    const cx = x + INSET + i * chipW;
    if (i > 0) out.push(`<line x1="${cx - 10}" y1="${y + 48}" x2="${cx - 10}" y2="${y + 92}" stroke="${C.line}"/>`);
    out.push(`<text x="${cx}" y="${y + 70}" class="v">${value}</text><text x="${cx}" y="${y + 88}" class="s">${esc(label)}</text>`);
  });
  // Upstream pills, two columns right of the chips.
  const pillX = x + INSET + chips.length * chipW + 6;
  const pillW = (x + w - INSET - pillX - 8) / 2;
  asn.upstreams.slice(0, 6).forEach((u, i) => {
    const px = pillX + (i % 2) * (pillW + 8);
    const py = y + 44 + Math.floor(i / 2) * 22;
    const name = u.name.length > PILL_NAME_MAX ? `${u.name.slice(0, PILL_NAME_MAX - 1)}…` : u.name;
    out.push(`<rect x="${px.toFixed(1)}" y="${py}" width="${pillW.toFixed(1)}" height="18" rx="9" fill="${C.bg}" stroke="${C.line}"/><text x="${(px + 10).toFixed(1)}" y="${py + 12.5}" class="s"><tspan class="k">AS${u.asn}</tspan> ${esc(name)}</text>`);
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

// Panel body: hero number on the left, mini bar chart on the right, a row of chips below a divider.
function statPanel(x, y, w, { title, color, aside, hero, heroLabel, bars, chips }) {
  const out = [panel(x, y, w, PANEL_H, title, color)];
  if (aside) out.push(`<text x="${x + w - INSET}" y="${y + 26}" class="s" text-anchor="end">${esc(aside)}</text>`);
  out.push(`<text x="${x + INSET}" y="${y + 84}" class="hero" style="fill:${color}">${esc(hero)}</text>`);
  out.push(`<text x="${x + INSET}" y="${y + 104}" class="l">${esc(heroLabel)}</text>`);

  const chartX = x + w * 0.48;
  const chartW = x + w - INSET - chartX;
  const chartTop = y + 46;
  const chartH = 56;
  const max = Math.max(...bars.map((b) => b.value), 1);
  const slot = chartW / bars.length;
  const barW = Math.min(slot * 0.62, 22);
  bars.forEach((b, i) => {
    const h = Math.max((b.value / max) * chartH, 2);
    const bx = chartX + i * slot + (slot - barW) / 2;
    const opacity = (0.45 + 0.55 * (b.value / max)).toFixed(2);
    out.push(`<rect x="${bx.toFixed(1)}" y="${(chartTop + chartH - h).toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${color}" fill-opacity="${opacity}"><title>${esc(b.label)} · ${esc(b.tip)}</title></rect>`);
    out.push(`<text x="${(bx + barW / 2).toFixed(1)}" y="${chartTop + chartH + 14}" class="s" text-anchor="middle">${esc(b.label)}</text>`);
  });

  const lineY = y + 124;
  out.push(`<line x1="${x + INSET}" y1="${lineY}" x2="${x + w - INSET}" y2="${lineY}" stroke="${C.line}"/>`);
  const chipW = (w - INSET * 2) / chips.length;
  chips.forEach(([value, label], i) => {
    const cx = x + INSET + i * chipW;
    if (i > 0) out.push(`<line x1="${cx - 8}" y1="${lineY + 16}" x2="${cx - 8}" y2="${lineY + 50}" stroke="${C.line}"/>`);
    out.push(`<text x="${cx}" y="${lineY + 32}" class="v">${esc(value)}</text><text x="${cx}" y="${lineY + 48}" class="s">${esc(label)}</text>`);
  });
  return out.join("\n");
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

function render({ profile, repos, tokens, years, asn, avatar, icons }) {
  const cc = profile.contributionsCollection;
  const weeks = cc.contributionCalendar.weeks.map((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })));
  const today = new Date().toISOString().slice(0, 10);
  const allDays = [...new Map(years.flatMap((y) => y.days).filter((d) => d.date <= today).map((d) => [d.date, d])).values()]
    .sort((a, b) => a.date.localeCompare(b.date));
  const { current, longest } = streaks(allDays);
  const totalContrib = years.reduce((s, y) => s + y.total, 0);
  const totalCommits = years.reduce((s, y) => s + y.commits, 0);
  const stars = repos.reduce((sum, r) => sum + r.stargazerCount, 0);
  const withPath = (it) => ({ ...it, path: it.icon && icons.get(it.icon) });
  const langs = topLanguages(repos).map(withPath);
  const daily = new Map(tokens.contributions.map((c) => [c.date, c.totals]));
  const recentFrom = new Date(Date.now() - RECENT_DAYS * DAY_MS).toISOString().slice(0, 10);
  const recent = tokens.contributions
    .filter((c) => c.date > recentFrom)
    .reduce((s, c) => ({ tokens: s.tokens + c.totals.tokens, cost: s.cost + c.totals.cost }), { tokens: 0, cost: 0 });
  const st = tokens.stats;
  const monthly = [...tokens.contributions.reduce((m, c) => {
    const key = c.date.slice(0, 7);
    const prev = m.get(key) ?? { month: key, tokens: 0, cost: 0 };
    return m.set(key, { month: key, tokens: prev.tokens + c.totals.tokens, cost: prev.cost + c.totals.cost });
  }, new Map()).values()].sort((a, b) => a.month.localeCompare(b.month));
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

  const halfW = (inner - GUTTER) / 2;
  parts.push(statPanel(PAD, y, halfW, {
    title: "GitHub",
    color: C.gh[3],
    aside: `since ${years[0].year}`,
    hero: compact(totalContrib),
    heroLabel: `總貢獻 · ${compact(totalCommits)} commits`,
    bars: years.slice(-MAX_BARS).map((y) => ({ label: `'${String(y.year).slice(2)}`, value: y.total, tip: `${y.total} contributions` })),
    chips: [
      [compact(stars), "Stars"],
      [compact(profile.pullRequests.totalCount), "PRs"],
      [compact(profile.issues.totalCount), "Issues"],
      [`${current}/${longest}`, "連續 目前/最長"],
    ],
  }));
  const ax = PAD + halfW + GUTTER;
  parts.push(statPanel(ax, y, halfW, {
    title: "AI Tokens",
    color: C.ai[3],
    aside: `tokens.ci · #${tokens.user.rank}`,
    hero: compact(st.totalTokens),
    heroLabel: `總 tokens · since ${tokens.dateRange.start.slice(0, 7)}`,
    bars: monthly.slice(-MAX_BARS).map((m) => ({ label: `${Number(m.month.slice(5))}月`, value: m.tokens, tip: `${compact(m.tokens)} tokens · $${compact(m.cost)}` })),
    chips: [
      [`$${compact(st.totalCost)}`, "總花費"],
      [`${st.activeDays}`, "活躍天數"],
      [compact(st.sessionCount), "Sessions"],
      [compact(recent.tokens), `近 ${RECENT_DAYS} 天`],
    ],
  }));
  y += PANEL_H + GUTTER;

  parts.push(sharePanel(PAD, y, halfW, "語言", C.gh[3], langs));
  parts.push(sharePanel(ax, y, halfW, "AI 模型 · tokens 占比", C.ai[3], modelShares(tokens.modelUsage).map(withPath)));
  y += SHARE_H + GUTTER;

  parts.push(asnPanel(PAD, y, inner, asn));
  y += ASN_H + GUTTER;

  const gridX = PAD + INSET + LABEL_W;
  const step = (inner - INSET * 2 - LABEL_W) / weeks.length;
  const mapH = 7 * step;
  const actH = 54 + mapH * 2 + 14 + 18;
  parts.push(panel(PAD, y, inner, actH, "活動 · 過去一年", C.muted));
  parts.push(monthLabels(gridX, y + 50, step, weeks));
  const mapY = y + 58;
  parts.push(heatmap(gridX, mapY, step, "GitHub", `${compact(cc.contributionCalendar.totalContributions)} 次貢獻`, weeks, (d) => d.count, C.gh, (v) => `${v} contributions`));
  parts.push(heatmap(gridX, mapY + mapH + 14, step, "AI", `${compact(st.totalTokens)} tokens`, weeks, (d) => daily.get(d.date)?.tokens ?? 0, C.ai, (v) => `${compact(v)} tokens`));
  y += actH + PAD;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${y}" viewBox="0 0 ${WIDTH} ${y}" role="img" aria-label="${esc(USER)} stats">
<style>text{font-family:${FONT};fill:${C.muted}}.n{font-size:17px;font-weight:600;fill:${C.fg}}.t{font-size:13px;font-weight:600;fill:${C.fg}}.hero{font-size:34px;font-weight:700;letter-spacing:-0.5px}.v{font-size:16px;font-weight:600;fill:${C.fg};font-variant-numeric:tabular-nums}.m{font-size:12px;font-weight:600;fill:${C.fg}}.l{font-size:11px}.s{font-size:10.5px;fill:${C.dim}}.k{fill:${C.fg}}</style>
<rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${y - 1}" rx="14" fill="${C.bg}" stroke="${C.line}"/>
${parts.join("\n")}
</svg>
`;
}

const [profile, repos, tokens, asn] = await Promise.all([gql(PROFILE_QUERY, { login: USER }), fetchRepos(), fetchTokens(), fetchAsn()]);
const iconSlugs = [...topLanguages(repos), ...modelShares(tokens.modelUsage)].map((it) => it.icon).filter(Boolean);
const [years, avatar, icons] = await Promise.all([fetchYears(profile.createdAt), fetchDataUri(profile.avatarUrl), fetchIcons(iconSlugs)]);
await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, render({ profile, repos, tokens, years, asn, avatar, icons }));
console.log(`wrote ${OUT}`);
