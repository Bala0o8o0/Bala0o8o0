// Builds all animated SVG cards in assets/, fetches real GitHub data,
// and writes README.md. Run: npm run build
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import config from "../profile.config.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const ASSETS = path.join(ROOT, "assets");
const DATA_DIR = path.join(ROOT, "data");
const { username } = config;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const round = (n) => Math.round(n * 100) / 100;

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function truncate(s, max) {
  s = String(s);
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

function wrap(text, max, lines = 2) {
  const words = String(text).split(/\s+/);
  const out = [];
  let cur = "";
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + " " + w).length <= max) cur += " " + w;
    else {
      out.push(cur);
      cur = w;
      if (out.length === lines) break;
    }
  }
  if (cur && out.length < lines) out.push(cur);
  while (out.length < lines) out.push("");
  if (out.length === lines && words.join(" ").length > out.join(" ").length + 1) {
    out[lines - 1] = truncate(out[lines - 1] + " …", max);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Themes
// ---------------------------------------------------------------------------
const THEMES = {
  dark: {
    card: "#161b22",
    card2: "#1c2128",
    border: "#30363d",
    text: "#e6edf3",
    muted: "#8b949e",
    dim: "#21262d",
    green: ["#0e4429", "#006d32", "#26a641", "#39d353"],
    accent: "#39d353",
    hash: "#d29922",
    white: "#f0f6fc",
  },
  light: {
    card: "#f6f8fa",
    card2: "#eaeef2",
    border: "#d0d7de",
    text: "#1f2328",
    muted: "#656d76",
    dim: "#e6e9ed",
    green: ["#9be9a8", "#40c463", "#30a14e", "#216e39"],
    accent: "#2da44e",
    hash: "#9a6700",
    white: "#ffffff",
  },
};

const CYCLE = 18; // seconds for one build -> hold -> clear loop

const CSS = `
*{transform-box:fill-box}
.txt{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace}
.a{animation:fade ${CYCLE}s linear infinite both}
@keyframes fade{0%{opacity:0}15%{opacity:1}85%{opacity:1}93%{opacity:0}100%{opacity:0}}
.flip{animation:flip ${CYCLE}s linear infinite both;transform-origin:50% 50%}
@keyframes flip{0%{transform:scaleX(0);opacity:0}4%{transform:scaleX(1);opacity:1}85%{transform:scaleX(1);opacity:1}93%{transform:scaleX(0);opacity:0}100%{transform:scaleX(0);opacity:0}}
.drop{animation:drop ${CYCLE}s cubic-bezier(.2,.85,.3,1.12) infinite both}
@keyframes drop{0%{transform:translateY(-130px);opacity:0}12%{transform:translateY(0);opacity:1}85%{transform:translateY(0);opacity:1}93%{opacity:0}100%{opacity:0}}
.draw{stroke-dasharray:1;animation:draw ${CYCLE}s linear infinite both}
@keyframes draw{0%{stroke-dashoffset:1}20%{stroke-dashoffset:0}85%{stroke-dashoffset:0;opacity:1}93%{stroke-dashoffset:0;opacity:0}100%{stroke-dashoffset:0;opacity:0}}
`;

function svgDoc({ w, h, dark, label, body }) {
  const t = THEMES[dark ? "dark" : "light"];
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">` +
    `<style>${CSS}</style>` +
    `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="14" fill="${t.card}" stroke="${t.border}"/>` +
    body +
    `</svg>`
  );
}

function title(t, text, x = 28, y = 32) {
  return `<text class="txt" x="${x}" y="${y}" font-size="12" fill="${t.muted}" letter-spacing=".6">${esc(text)}</text>`;
}

// ---------------------------------------------------------------------------
// Icons (logos downloaded from simpleicons into assets/logos)
// ---------------------------------------------------------------------------
const LOGOS = {};
for (const file of fs.readdirSync(path.join(ASSETS, "logos"))) {
  if (!file.endsWith(".svg")) continue;
  const svg = fs.readFileSync(path.join(ASSETS, "logos", file), "utf8");
  const paths = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => `<path d="${m[1]}"/>`).join("");
  LOGOS[file.replace(/\.svg$/, "")] = paths;
}

function icon(slug, x, y, size, color) {
  const paths = LOGOS[slug];
  if (!paths) return "";
  const s = round(size / 24);
  return `<g transform="translate(${round(x)} ${round(y)}) scale(${s})" fill="${color}">${paths}</g>`;
}

function globeIcon(cx, cy, r, color) {
  const s = r / 10;
  return (
    `<g transform="translate(${round(cx - 12 * s)} ${round(cy - 12 * s)}) scale(${round(s)})" fill="none" stroke="${color}" stroke-width="1.9">` +
    `<circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4.5" ry="10"/><path d="M2 12h20"/></g>`
  );
}

// ---------------------------------------------------------------------------
// 5x7 bitmap font, used to spell the name in squares
// ---------------------------------------------------------------------------
const FONT = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01111", "10000", "10000", "10000", "10011", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  0: ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  2: ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  3: ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  4: ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  5: ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  6: ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  7: ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  8: ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  9: ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

// ---------------------------------------------------------------------------
// Data fetching (with cache fallback so the cards never break)
// ---------------------------------------------------------------------------
async function fetchContributions() {
  const res = await fetch(`https://github.com/users/${username}/contributions`, {
    headers: { "User-Agent": "profile-cards" },
  });
  if (!res.ok) throw new Error(`contributions ${res.status}`);
  const html = await res.text();
  const tips = {};
  for (const m of html.matchAll(/<tool-tip[^>]*for="([^"]+)"[^>]*>([^<]+)<\/tool-tip>/g)) {
    tips[m[1]] = m[2].trim();
  }
  const days = [];
  for (const m of html.matchAll(/<td[^>]*data-date="([^"]+)"[^>]*id="([^"]+)"[^>]*data-level="([^"]+)"/g)) {
    const tip = tips[m[2]] || "";
    const countMatch = tip.match(/^(\d+)\s+contribution/);
    days.push({ date: m[1], level: Number(m[3]), count: countMatch ? Number(countMatch[1]) : 0 });
  }
  if (days.length < 100) throw new Error("contributions parse failed");
  days.sort((a, b) => a.date.localeCompare(b.date));
  return days;
}

async function loadGitHubData() {
  const cachePath = path.join(DATA_DIR, "data.json");
  let cache = {};
  try {
    cache = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  } catch {
    cache = {};
  }
  const out = { ...cache };
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "profile-cards" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const get = async (url, hdrs = headers) => {
    const r = await fetch(url, { headers: hdrs });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.json();
  };

  try {
    const user = await get(`https://api.github.com/users/${username}`);
    const repos = await get(`https://api.github.com/users/${username}/repos?per_page=100&sort=updated`);
    const own = repos.filter((r) => !r.fork && r.name !== username);

    out.stars = own.reduce((a, r) => a + (r.stargazers_count || 0), 0);
    out.repos = user.public_repos;

    const search = async (q) => {
      const r = await fetch(`https://api.github.com/search/issues?q=${encodeURIComponent(q)}&per_page=1`, { headers });
      if (!r.ok) throw new Error(`search ${r.status}`);
      return (await r.json()).total_count;
    };
    out.prs = await search(`is:pr author:${username}`);
    out.issues = await search(`is:issue author:${username}`);
    try {
      const cr = await fetch(`https://api.github.com/search/commits?q=author:${username}&per_page=1`, { headers });
      if (cr.ok) out.commits = (await cr.json()).total_count;
    } catch {
      // keep cached commits
    }

    const top = [...own].sort((a, b) => b.size - a.size).slice(0, 12);
    const agg = {};
    for (const r of top) {
      try {
        const langs = await get(`https://api.github.com/repos/${username}/${r.name}/languages`);
        for (const [k, v] of Object.entries(langs)) agg[k] = (agg[k] || 0) + v;
      } catch {
        // skip repo
      }
    }
    if (Object.keys(agg).length) out.languages = agg;

    out.projectMeta = {};
    for (const p of config.projects) {
      const r = repos.find((x) => x.name === p.repo);
      if (r) out.projectMeta[p.repo] = { language: r.language, stars: r.stargazers_count, description: r.description || "" };
    }
  } catch (e) {
    console.warn("GitHub API failed, using cached data:", e.message);
  }

  try {
    out.contrib = await fetchContributions();
  } catch (e) {
    console.warn("Contributions failed, using cached data:", e.message);
  }

  out.commits ??= 0;
  out.prs ??= 0;
  out.issues ??= 0;
  out.stars ??= 0;
  out.repos ??= 0;
  out.languages ??= {};
  out.projectMeta ??= {};
  out.contrib ??= [];

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(cachePath, JSON.stringify(out, null, 2));
  return out;
}

function computeStreaks(days) {
  const utc = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  const active = days.filter((d) => d.count > 0 || d.level > 0).map((d) => d.date);
  let longest = [];
  let runStart = 0;
  for (let i = 0; i < active.length; i += 1) {
    if (i > 0 && (utc(active[i]) - utc(active[i - 1])) / 86400000 === 1) {
      // continue run
    } else {
      runStart = i;
    }
    const len = i - runStart + 1;
    if (len > longest.length) longest = active.slice(runStart, i + 1);
  }

  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const yest = new Date(today.getTime() - 86400000);
  const yestStr = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, "0")}-${String(yest.getDate()).padStart(2, "0")}`;
  let current = 0;
  if (active.length) {
    const last = active[active.length - 1];
    if (last === todayStr || last === yestStr) {
      let i = active.length - 1;
      let n = 1;
      while (i > 0 && (utc(active[i]) - utc(active[i - 1])) / 86400000 === 1) {
        n += 1;
        i -= 1;
      }
      current = n;
    }
  }
  const total = days.reduce((a, d) => a + (d.count || 0), 0);
  return { longest, current, total };
}

// ---------------------------------------------------------------------------
// Card: Header
// ---------------------------------------------------------------------------
function headerCard(dark) {
  const t = THEMES[dark ? "dark" : "light"];
  const W = 880;
  const H = 412;
  const pad = 28;
  const pitch = 8.9;
  const sq = 7.3;
  const rx = 1.4;

  const photo = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "photo-grid.json"), "utf8"));
  const N = photo.size;

  let body = "";

  // Photo grid, building in a diagonal wave.
  for (let row = 0; row < N; row += 1) {
    for (let c = 0; c < N; c += 1) {
      const lvl = photo.levels[row * N + c];
      const x = round(pad + c * pitch);
      const y = round(pad + row * pitch);
      const d = round((c + row) * 0.011);
      const fill = lvl > 0 ? t.green[lvl - 1] : t.dim;
      body += `<rect class="a" style="animation-delay:${d}s" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="${rx}" fill="${fill}"/>`;
    }
  }

  // Name grid: random contribution graph, then the name lights up.
  const name = config.gridName.toUpperCase().slice(0, 8);
  const glyphs = [...name].map((ch) => FONT[ch] || FONT[" "]);
  const nameCols = glyphs.length * 6 - 1;
  const nameX = pad + N * pitch + 4 * pitch;
  const nameY = pad;
  const regionRows = 22;

  const rand = mulberry32(1337 + (dark ? 1 : 0));
  for (let row = 0; row < regionRows; row += 1) {
    for (let c = 0; c < nameCols; c += 1) {
      if (rand() < 0.32) {
        const lvl = 1 + Math.floor(rand() * 2);
        const x = round(nameX + c * pitch);
        const y = round(nameY + row * pitch);
        const d = round(0.2 + rand() * 1.1);
        body += `<rect class="a" style="animation-delay:${d}s" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="${rx}" fill="${t.green[lvl - 1]}"/>`;
      }
    }
  }

  const nameRowStart = 12;
  const rand2 = mulberry32(4242 + (dark ? 1 : 0));
  glyphs.forEach((glyph, gi) => {
    for (let gr = 0; gr < 7; gr += 1) {
      for (let gc = 0; gc < 5; gc += 1) {
        if (glyph[gr][gc] !== "1") continue;
        const col = gi * 6 + gc;
        const row = nameRowStart + gr;
        const x = round(nameX + col * pitch);
        const y = round(nameY + row * pitch);
        const d = round(1.4 + gi * 0.2 + rand2() * 0.08);
        body += `<rect class="a" style="animation-delay:${d}s" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="${rx}" fill="${t.text}"/>`;
      }
    }
  });

  // Text under the name.
  const textY = round(pad + 24.4 * pitch);
  body += `<text class="txt a" style="animation-delay:.5s" x="${round(nameX)}" y="${textY}" font-size="19" font-weight="700" fill="${t.text}">@${esc(config.handle)}</text>`;
  body += `<text class="txt a" style="animation-delay:.7s" x="${round(nameX)}" y="${round(textY + 26)}" font-size="13.5" fill="${t.muted}">${esc(config.role)} · ${esc(config.location)}</text>`;

  return svgDoc({
    w: W,
    h: H,
    dark,
    label: `${config.name} profile header: photo and name drawn in contribution squares`,
    body,
  });
}

// ---------------------------------------------------------------------------
// Card: About (git log)
// ---------------------------------------------------------------------------
function aboutCard(dark) {
  const t = THEMES[dark ? "dark" : "light"];
  const W = 880;
  const commits = config.about.slice(0, 6);
  const top = 62;
  const rowH = 44;
  const H = top + commits.length * rowH + 26;
  const lineX = 44;
  const firstY = top + 22;
  const lineBottom = firstY + (commits.length - 1) * rowH;

  let body = title(t, `$ git log --oneline --graph --author="${config.name}"`);
  body += `<path class="draw" pathLength="1" d="M ${lineX} ${top - 4} L ${lineX} ${lineBottom}" stroke="${t.accent}" stroke-width="2" fill="none"/>`;

  commits.forEach((msg, i) => {
    const y = firstY + i * rowH;
    const d = round(0.4 + i * 0.62);
    const sha = crypto.createHash("sha1").update(msg).digest("hex").slice(0, 7);
    body += `<circle class="a" style="animation-delay:${d}s" cx="${lineX}" cy="${y}" r="4.5" fill="${t.accent}"/>`;
    body +=
      `<text class="txt a" style="animation-delay:${round(d + 0.05)}s" x="${lineX + 22}" y="${y + 5}" font-size="15">` +
      `<tspan fill="${t.hash}">${sha}</tspan><tspan dx="14" fill="${t.text}">${esc(truncate(msg, 72))}</tspan></text>`;
  });

  return svgDoc({ w: W, h: H, dark, label: "About me as a git log", body });
}

// ---------------------------------------------------------------------------
// Card: Stack
// ---------------------------------------------------------------------------
function stackCard(dark) {
  const t = THEMES[dark ? "dark" : "light"];
  const W = 880;
  const items = config.stack;
  const cols = 6;
  const rows = Math.ceil(items.length / cols);
  const pad = 24;
  const gap = 12;
  const bw = (W - pad * 2 - gap * (cols - 1)) / cols;
  const bh = 92;
  const top = 54;
  const H = top + rows * bh + (rows - 1) * gap + pad;

  let body = title(t, "~/stack --installed");
  items.forEach((it, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (bw + gap);
    const y = top + row * (bh + gap);
    const d = round(0.15 + i * 0.15);
    body +=
      `<g class="flip" style="animation-delay:${d}s">` +
      `<rect x="${round(x)}" y="${round(y)}" width="${round(bw)}" height="${bh}" rx="10" fill="${t.card2}" stroke="${t.border}"/>` +
      icon(it.icon, x + bw / 2 - 13, y + 15, 26, t.text) +
      `<text class="txt" x="${round(x + bw / 2)}" y="${round(y + 69)}" font-size="12" fill="${t.muted}" text-anchor="middle">${esc(it.name)}</text>` +
      `</g>`;
  });

  return svgDoc({ w: W, h: H, dark, label: "Tech stack blocks", body });
}

// ---------------------------------------------------------------------------
// Card: Stats (towers of blocks)
// ---------------------------------------------------------------------------
function statsCard(dark, data) {
  const t = THEMES[dark ? "dark" : "light"];
  const W = 880;
  const H = 310;
  const pad = 24;
  const metrics = [
    { label: "COMMITS", value: data.commits },
    { label: "PULL REQUESTS", value: data.prs },
    { label: "ISSUES", value: data.issues },
    { label: "STARS", value: data.stars },
    { label: "REPOS", value: data.repos },
  ];
  const colW = (W - pad * 2) / 5;
  const yBase = 242;
  const bh = 11;
  const gap = 3;
  const pitch = bh + gap;
  const bw = 46;
  const maxBlocks = 10;
  const max = Math.max(...metrics.map((m) => m.value), 1);

  let body = title(t, "$ gh stats --all");
  metrics.forEach((m, i) => {
    const cx = pad + colW * i + colW / 2;
    const blocks =
      m.value <= 0 ? 0 : Math.max(1, Math.min(maxBlocks, Math.round((Math.log(m.value + 1) / Math.log(max + 1)) * maxBlocks)));

    for (let j = 0; j < blocks; j += 1) {
      const y = yBase - j * pitch - bh;
      const d = round(0.2 + j * 0.1 + i * 0.05);
      const fill = j >= blocks - 2 ? t.green[3] : j >= blocks - 4 ? t.green[2] : t.green[1];
      body += `<rect class="drop" style="animation-delay:${d}s" x="${round(cx - bw / 2)}" y="${round(y)}" width="${bw}" height="${bh}" rx="2.5" fill="${fill}"/>`;
    }
    const numY = yBase - blocks * pitch - 10;
    body += `<text class="txt a" style="animation-delay:${round(0.6 + blocks * 0.09 + i * 0.04)}s" x="${round(cx)}" y="${round(numY)}" font-size="24" font-weight="700" fill="${t.text}" text-anchor="middle">${m.value}</text>`;
    body += `<text class="txt a" style="animation-delay:${round(0.7 + i * 0.05)}s" x="${round(cx)}" y="${yBase + 30}" font-size="10.5" letter-spacing="1.2" fill="${t.muted}" text-anchor="middle">${m.label}</text>`;
  });

  return svgDoc({ w: W, h: H, dark, label: "GitHub stats as towers of blocks", body });
}

// ---------------------------------------------------------------------------
// Card: Languages (100 squares)
// ---------------------------------------------------------------------------
const LANG_COLORS = {
  JavaScript: "#f1e05a",
  TypeScript: "#3178c6",
  HTML: "#e34c26",
  CSS: "#563d7c",
  Python: "#3572a5",
  Solidity: "#aa6746",
  Java: "#b07219",
  Shell: "#89e051",
  Other: "#8b949e",
};
const FALLBACK_LANG_COLORS = ["#e05d44", "#f0883e", "#a371f7", "#39c5cf", "#db61a2"];

function buildLangList(agg) {
  const total = Object.values(agg).reduce((a, v) => a + v, 0);
  if (!total) {
    return [{ name: "TypeScript", pct: 50, count: 50, color: LANG_COLORS.TypeScript }, { name: "Other", pct: 50, count: 50, color: LANG_COLORS.Other }];
  }
  const entries = Object.entries(agg).sort((a, b) => b[1] - a[1]);
  let list = entries
    .slice(0, 5)
    .map(([name, bytes]) => ({ name, pct: Math.round((bytes / total) * 100) }))
    .filter((l) => l.pct > 0);
  const restBytes = entries.slice(5).reduce((a, [, v]) => a + v, 0);
  const used = list.reduce((a, l) => a + l.pct, 0);
  if (restBytes === 0) {
    if (list.length) list[list.length - 1].pct += 100 - used;
  } else {
    const otherPct = 100 - used;
    if (otherPct > 0) list.push({ name: "Other", pct: otherPct });
  }
  if (!list.length) list = [{ name: "Other", pct: 100 }];

  let fallback = 0;
  return list.map((l) => ({
    name: l.name,
    pct: l.pct,
    count: l.pct,
    color: LANG_COLORS[l.name] || FALLBACK_LANG_COLORS[fallback++ % FALLBACK_LANG_COLORS.length],
  }));
}

function languagesCard(dark, langs) {
  const t = THEMES[dark ? "dark" : "light"];
  const W = 880;
  const sq = 18;
  const gap = 3;
  const pitch = sq + gap;
  const x0 = 32;
  const y0 = 60;
  const H = y0 + 10 * pitch - gap + 28;

  let body = title(t, "$ tokei --languages");

  for (let r = 0; r < 10; r += 1) {
    for (let c = 0; c < 10; c += 1) {
      body += `<rect x="${x0 + c * pitch}" y="${y0 + r * pitch}" width="${sq}" height="${sq}" rx="2.5" fill="${t.dim}"/>`;
    }
  }

  const cellColors = [];
  langs.forEach((l) => {
    for (let k = 0; k < l.count; k += 1) cellColors.push(l.color);
  });
  while (cellColors.length < 100) cellColors.push(t.dim);
  cellColors.slice(0, 100).forEach((color, k) => {
    const r = Math.floor(k / 10);
    const c = k % 10;
    const d = round(0.3 + k * 0.028);
    body += `<rect class="a" style="animation-delay:${d}s" x="${x0 + c * pitch}" y="${y0 + r * pitch}" width="${sq}" height="${sq}" rx="2.5" fill="${color}"/>`;
  });

  const lx = x0 + 10 * pitch + 44;
  langs.forEach((l, i) => {
    const y = y0 + 18 + i * 30;
    const d = round(0.55 + i * 0.09);
    body +=
      `<g class="a" style="animation-delay:${d}s">` +
      `<rect x="${lx}" y="${y - 11}" width="13" height="13" rx="3" fill="${l.color}"/>` +
      `<text class="txt" x="${lx + 24}" y="${y + 1}" font-size="13.5" fill="${t.text}">${esc(l.name)}</text>` +
      `<text class="txt" x="${W - 36}" y="${y + 1}" font-size="13.5" fill="${t.muted}" text-anchor="end">${l.pct}%</text>` +
      `</g>`;
  });

  return svgDoc({ w: W, h: H, dark, label: "Languages: 100 squares, each square is 1% of my code", body });
}

// ---------------------------------------------------------------------------
// Card: Streak (one year of contributions)
// ---------------------------------------------------------------------------
function streakCard(dark, data) {
  const t = THEMES[dark ? "dark" : "light"];
  const W = 880;
  const days = data.contrib || [];
  const streak = computeStreaks(days);
  const longestSet = new Set(streak.longest);

  const utc = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  let start = days.length ? days[0].date : "2026-01-01";
  let end = days.length ? days[days.length - 1].date : "2026-12-31";
  const startDay = new Date(utc(start)).getUTCDay();
  const gridStart = utc(start) - startDay * 86400000;
  const cols = Math.floor((utc(end) - gridStart) / (86400000 * 7)) + 1;

  const sq = 11;
  const gap = 3;
  const pitch = sq + gap;
  const gridW = cols * pitch - gap;
  const x0 = round((W - gridW) / 2);
  const y0 = 134;
  const H = y0 + 7 * pitch - gap + 30;

  let body = `<text class="txt" x="28" y="32" font-size="12" fill="${t.muted}" letter-spacing=".6">$ git log --since="1 year ago" --stat</text>`;

  const stats = [
    { label: "LONGEST STREAK", value: `${streak.longest.length} ${streak.longest.length === 1 ? "day" : "days"}` },
    { label: "CURRENT STREAK", value: `${streak.current} ${streak.current === 1 ? "day" : "days"}` },
    { label: "TOTAL CONTRIBUTIONS", value: `${streak.total}` },
  ];
  stats.forEach((s, i) => {
    const x = 28 + i * 280;
    body += `<text class="txt a" style="animation-delay:${round(0.2 + i * 0.1)}s" x="${x}" y="66" font-size="10.5" letter-spacing="1.2" fill="${t.muted}">${s.label}</text>`;
    body += `<text class="txt a" style="animation-delay:${round(0.25 + i * 0.1)}s" x="${x}" y="98" font-size="24" font-weight="700" fill="${t.text}">${esc(s.value)}</text>`;
  });

  const dayMap = new Map(days.map((d) => [d.date, d]));
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  let lastMonth = -1;
  for (let c = 0; c < cols; c += 1) {
    const colStart = new Date(gridStart + c * 7 * 86400000);
    const m = colStart.getUTCMonth();
    if (m !== lastMonth && colStart.getUTCDate() <= 14) {
      lastMonth = m;
      body += `<text class="txt" x="${round(x0 + c * pitch)}" y="${y0 - 10}" font-size="10" fill="${t.muted}">${MONTHS[m]}</text>`;
    }
    for (let r = 0; r < 7; r += 1) {
      const d = new Date(gridStart + (c * 7 + r) * 86400000);
      const dateStr = d.toISOString().slice(0, 10);
      const day = dayMap.get(dateStr);
      if (!day) continue;
      const lvl = Math.min(4, Math.max(0, day.level));
      const fill = lvl === 0 ? t.dim : t.green[lvl - 1];
      body += `<rect x="${round(x0 + c * pitch)}" y="${round(y0 + r * pitch)}" width="${sq}" height="${sq}" rx="2" fill="${fill}"/>`;
    }
  }

  // Longest streak lights up day by day.
  if (streak.longest.length) {
    const step = Math.min(0.16, 2.4 / streak.longest.length);
    streak.longest.forEach((dateStr, k) => {
      const idx = Math.round((utc(dateStr) - gridStart) / 86400000);
      const c = Math.floor(idx / 7);
      const r = idx % 7;
      const d = round(0.6 + k * step);
      body += `<rect class="a" style="animation-delay:${d}s" x="${round(x0 + c * pitch)}" y="${round(y0 + r * pitch)}" width="${sq}" height="${sq}" rx="2" fill="${t.accent}" stroke="${t.text}" stroke-width="1.1"/>`;
    });
  }

  return svgDoc({ w: W, h: H, dark, label: "One year of contributions with my longest streak", body });
}

// ---------------------------------------------------------------------------
// Card: Project (small, one per repo)
// ---------------------------------------------------------------------------
function projectCard(dark, project, meta) {
  const t = THEMES[dark ? "dark" : "light"];
  const W = 211;
  const H = 150;
  const lang = meta.language || "";
  const stars = meta.stars || 0;
  const langColor = LANG_COLORS[lang] || t.accent;

  let body = "";
  body += `<rect class="flip" style="animation-delay:.15s" x="18" y="19" width="9" height="9" rx="2" fill="${t.accent}"/>`;
  body += `<text class="txt a" style="animation-delay:.25s" x="34" y="28" font-size="14.5" font-weight="700" fill="${t.text}">${esc(truncate(project.title, 18))}</text>`;

  const lines = wrap(project.description, 26, 2);
  lines.forEach((line, i) => {
    if (!line) return;
    body += `<text class="txt a" style="animation-delay:${round(0.45 + i * 0.12)}s" x="18" y="${56 + i * 17}" font-size="11.5" fill="${t.muted}">${esc(line)}</text>`;
  });

  body += `<g class="a" style="animation-delay:.75s">`;
  if (lang) {
    body += `<circle cx="22" cy="127" r="4" fill="${langColor}"/>`;
    body += `<text class="txt" x="32" y="131" font-size="11" fill="${t.muted}">${esc(truncate(lang, 12))}</text>`;
  }
  if (stars > 0) {
    body += `<text class="txt" x="${W - 16}" y="131" font-size="11" fill="${t.muted}" text-anchor="end">★ ${stars}</text>`;
  }
  body += `</g>`;

  // A thin square strip along the top edge that builds in.
  for (let k = 0; k < 5; k += 1) {
    body += `<rect class="a" style="animation-delay:${round(0.1 + k * 0.05)}s" x="${18 + k * 14}" y="${H - 14}" width="10" height="4" rx="1" fill="${k < 4 ? t.accent : t.border}"/>`;
  }

  return svgDoc({ w: W, h: H, dark, label: `Project: ${project.title}`, body });
}

// ---------------------------------------------------------------------------
// Card: Link button
// ---------------------------------------------------------------------------
function linkButton(dark, link, idx) {
  const t = THEMES[dark ? "dark" : "light"];
  const W = 168;
  const H = 52;
  const d = round(0.12 + idx * 0.14);

  let body = `<g class="flip" style="animation-delay:${d}s">`;
  if (link.icon === "globe") body += globeIcon(27, 26, 10, t.text);
  else body += icon(link.icon, 17, 16, 20, t.text);
  body += `<text class="txt" x="46" y="31" font-size="13" font-weight="600" fill="${t.text}">${esc(truncate(link.label, 12))}</text>`;
  body += `</g>`;

  return svgDoc({ w: W, h: H, dark, label: `${link.label} link`, body });
}

// ---------------------------------------------------------------------------
// Card: Footer (git push)
// ---------------------------------------------------------------------------
function footerCard(dark) {
  const t = THEMES[dark ? "dark" : "light"];
  const W = 880;
  const H = 150;

  let body = `<text class="txt" x="28" y="46" font-size="16"><tspan fill="${t.accent}">$</tspan><tspan dx="9" fill="${t.text}">git push origin main</tspan></text>`;

  const n = 44;
  const sq = 12;
  const gap = 4;
  const pitch = sq + gap;
  const x0 = 28;
  const y0 = 64;
  for (let k = 0; k < n; k += 1) {
    const x = x0 + k * pitch;
    body += `<rect x="${x}" y="${y0}" width="${sq}" height="${sq}" rx="2" fill="${t.dim}"/>`;
    body += `<rect class="a" style="animation-delay:${round(0.4 + k * 0.05)}s" x="${x}" y="${y0}" width="${sq}" height="${sq}" rx="2" fill="${t.accent}"/>`;
  }
  body += `<text class="txt a" style="animation-delay:2.85s" x="28" y="118" font-size="14" fill="${t.muted}">Everything up-to-date</text>`;

  return svgDoc({ w: W, h: H, dark, label: "git push origin main, everything up-to-date", body });
}

// ---------------------------------------------------------------------------
// Write files and README
// ---------------------------------------------------------------------------
function writeAsset(name, content) {
  fs.writeFileSync(path.join(ASSETS, name), content);
}

function picture(tag, width, alt, extraClass = "") {
  return [
    `<picture>`,
    `<source media="(prefers-color-scheme: dark)" srcset="assets/${tag}-dark.svg">`,
    `<img src="assets/${tag}-light.svg" width="${width}" alt="${esc(alt)}">`,
    `</picture>`,
  ].join("\n");
}

async function main() {
  fs.mkdirSync(ASSETS, { recursive: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const data = await loadGitHubData();
  const langs = buildLangList(data.languages);

  for (const dark of [true, false]) {
    const theme = dark ? "dark" : "light";
    writeAsset(`header-${theme}.svg`, headerCard(dark));
    writeAsset(`about-${theme}.svg`, aboutCard(dark));
    writeAsset(`stack-${theme}.svg`, stackCard(dark));
    writeAsset(`stats-${theme}.svg`, statsCard(dark, data));
    writeAsset(`languages-${theme}.svg`, languagesCard(dark, langs));
    writeAsset(`streak-${theme}.svg`, streakCard(dark, data));
    writeAsset(`footer-${theme}.svg`, footerCard(dark));
    config.projects.forEach((p, i) => {
      writeAsset(`project-${i + 1}-${theme}.svg`, projectCard(dark, p, data.projectMeta[p.repo] || {}));
    });
    config.links.forEach((l, i) => {
      writeAsset(`link-${i + 1}-${theme}.svg`, linkButton(dark, l, i));
    });
  }

  // README
  const parts = [];
  const centerCard = (tag, alt) => `<p align="center">\n${picture(tag, 880, alt)}\n</p>`;

  parts.push(centerCard("header", `${config.name} profile header`));
  parts.push(centerCard("about", "About me"));
  parts.push(centerCard("stack", "Tech stack"));
  parts.push(centerCard("stats", "GitHub stats"));
  parts.push(centerCard("languages", "Languages"));
  parts.push(centerCard("streak", "Contribution streak"));

  parts.push(
    `<p align="center">\n` +
      config.projects
        .map((p, i) => `<a href="${esc(p.url)}">\n${picture(`project-${i + 1}`, 206, p.title)}\n</a>`)
        .join("\n&nbsp;\n") +
      `\n</p>`,
  );

  parts.push(
    `<p align="center">\n` +
      config.links
        .map((l, i) => `<a href="${esc(l.url)}">\n${picture(`link-${i + 1}`, 168, l.label)}\n</a>`)
        .join("\n&nbsp;\n") +
      `\n</p>`,
  );

  parts.push(centerCard("footer", "git push origin main"));

  const readme = parts.join("\n\n") + "\n";
  fs.writeFileSync(path.join(ROOT, "README.md"), readme);

  // Summary
  const files = fs.readdirSync(ASSETS).filter((f) => f.endsWith(".svg"));
  const total = files.reduce((a, f) => a + fs.statSync(path.join(ASSETS, f)).size, 0);
  console.log(`Wrote ${files.length} SVG cards (${(total / 1024).toFixed(0)} KB) and README.md`);
  console.log(`Stats: commits=${data.commits} prs=${data.prs} issues=${data.issues} stars=${data.stars} repos=${data.repos}`);
  const st = computeStreaks(data.contrib);
  console.log(`Contributions: total=${st.total} longest=${st.longest.length} current=${st.current}`);
  console.log(`Languages: ${langs.map((l) => `${l.name} ${l.pct}%`).join(", ")}`);
}

await main();
