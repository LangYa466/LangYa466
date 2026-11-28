// Renders assets/stats.svg from GitHub GraphQL and tokens.ci; run daily by .github/workflows/stats.yml.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const USER = process.env.GH_USER ?? "LangYa466";
const TOKEN = process.env.GITHUB_TOKEN;
const OUT = process.env.OUT ?? "assets/stats.svg";
if (!TOKEN) throw new Error("GITHUB_TOKEN is required");

const WIDTH = 800;
const PAD = 24;
const GUTTER = 16;
const INSET = 18;
const AVATAR = 44;
const ROW_H = 54;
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

async function fetchTokens() {
  const res = await fetch(`https://tokens.ci/api/users/${USER}`, { headers: { "User-Agent": USER } });
  if (!res.ok) throw new Error(`tokens.ci failed: ${res.status}`);
  return res.json();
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
      sizes.set(node.name, { name: node.name, color: node.color ?? C.muted, size: (prev?.size ?? 0) + size });
    }
  }
  const top = [...sizes.values()].sort((a, b) => b.size - a.size).slice(0, LANG_LIMIT);
  const total = top.reduce((sum, l) => sum + l.size, 0);
  return top.map((l) => ({ ...l, pct: (l.size / total) * 100 }));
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

function metrics(x, y, w, items, cols) {
  const colW = (w - INSET * 2) / cols;
  return items.map(([value, label], i) => {
    const mx = x + INSET + (i % cols) * colW;
    const my = y + Math.floor(i / cols) * ROW_H;
    return `<text x="${mx}" y="${my + 20}" class="v">${esc(value)}</text><text x="${mx}" y="${my + 38}" class="l">${esc(label)}</text>`;
  }).join("\n");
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

function render({ profile, repos, tokens, avatar }) {
  const cc = profile.contributionsCollection;
  const weeks = cc.contributionCalendar.weeks.map((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })));
  const { current, longest } = streaks(weeks.flat());
  const stars = repos.reduce((sum, r) => sum + r.stargazerCount, 0);
  const langs = topLanguages(repos);
  const daily = new Map(tokens.contributions.map((c) => [c.date, c.totals]));
  const recentFrom = new Date(Date.now() - RECENT_DAYS * DAY_MS).toISOString().slice(0, 10);
  const recent = tokens.contributions
    .filter((c) => c.date > recentFrom)
    .reduce((s, c) => ({ tokens: s.tokens + c.totals.tokens, cost: s.cost + c.totals.cost }), { tokens: 0, cost: 0 });
  const st = tokens.stats;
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
  const statH = 44 + ROW_H * 2 + 4;
  parts.push(panel(PAD, y, halfW, statH, "GitHub", C.gh[2]));
  parts.push(metrics(PAD, y + 44, halfW, [
    [compact(stars), "Stars"],
    [compact(cc.totalCommitContributions + cc.restrictedContributionsCount), "Commits · 近一年"],
    [`${current} 天`, "目前連續"],
    [compact(profile.pullRequests.totalCount), "Pull Requests"],
    [compact(profile.issues.totalCount), "Issues"],
    [`${longest} 天`, "最長連續"],
  ], 3));
  const ax = PAD + halfW + GUTTER;
  parts.push(panel(ax, y, halfW, statH, "AI · tokens.ci", C.ai[2]));
  parts.push(`<text x="${ax + halfW - INSET}" y="${y + 26}" class="s" text-anchor="end">排名 #${tokens.user.rank}</text>`);
  parts.push(metrics(ax, y + 44, halfW, [
    [compact(st.totalTokens), "總 Tokens"],
    [`$${compact(st.totalCost)}`, "總花費"],
    [`${st.activeDays} 天`, "活躍天數"],
    [compact(recent.tokens), `Tokens · 近 ${RECENT_DAYS} 天`],
    [`$${compact(recent.cost)}`, `花費 · 近 ${RECENT_DAYS} 天`],
    [compact(st.sessionCount), "Sessions"],
  ], 3));
  y += statH + GUTTER;

  const langH = 92;
  parts.push(panel(PAD, y, inner, langH, "語言", C.muted));
  const barX = PAD + INSET;
  const barW = inner - INSET * 2;
  const barY = y + 40;
  const segGap = 3;
  let bx = barX;
  langs.forEach((l, i) => {
    const w = Math.max((l.pct / 100) * barW - (i < langs.length - 1 ? segGap : 0), 2);
    parts.push(`<rect x="${bx.toFixed(1)}" y="${barY}" width="${w.toFixed(1)}" height="8" rx="4" fill="${l.color}"/>`);
    bx += w + segGap;
  });
  const legendW = barW / langs.length;
  langs.forEach((l, i) => {
    const lx = barX + i * legendW;
    parts.push(`<circle cx="${lx + 4}" cy="${barY + 30}" r="4" fill="${l.color}"/><text x="${lx + 14}" y="${barY + 34}" class="s"><tspan class="k">${esc(l.name)}</tspan>  ${l.pct.toFixed(1)}%</text>`);
  });
  y += langH + GUTTER;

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
<style>text{font-family:${FONT};fill:${C.muted}}.n{font-size:17px;font-weight:600;fill:${C.fg}}.t{font-size:13px;font-weight:600;fill:${C.fg}}.v{font-size:21px;font-weight:600;fill:${C.fg};font-variant-numeric:tabular-nums}.m{font-size:12px;font-weight:600;fill:${C.fg}}.l{font-size:11px}.s{font-size:10.5px;fill:${C.dim}}.k{fill:${C.fg}}</style>
<rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${y - 1}" rx="14" fill="${C.bg}" stroke="${C.line}"/>
${parts.join("\n")}
</svg>
`;
}

const [profile, repos, tokens] = await Promise.all([gql(PROFILE_QUERY, { login: USER }), fetchRepos(), fetchTokens()]);
const avatar = await fetchDataUri(profile.avatarUrl);
await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, render({ profile, repos, tokens, avatar }));
console.log(`wrote ${OUT}`);
