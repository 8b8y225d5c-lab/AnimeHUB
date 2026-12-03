import express from "express";
import { fileURLToPath } from "url";
import path from "path";
import fs from "fs";

const app = express();
app.set("trust proxy", 1);
let TOKEN = process.env.KODIK_TOKEN || "";
let finding = null;
const PORT = process.env.PORT || 3000;
const PUB = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const cache = new Map();

// --- автоматический поиск рабочего токена (тот же способ, что в библиотеке AnimeParsers)
const TOKENS_URL = "https://raw.githubusercontent.com/YaNesyTortiK/AnimeParsers/refs/heads/main/kdk_tokns/tokens.json";
const decrypt = (t) => {
  const h = Math.floor(t.length / 2);
  const a = [...t.slice(0, h)].reverse().join(""), b = [...t.slice(h)].reverse().join("");
  return Buffer.from(b, "base64").toString("utf8") + Buffer.from(a, "base64").toString("utf8");
};
async function works(tok) {
  try {
    const r = await fetch("https://kodik-api.com/list?limit=1&token=" + encodeURIComponent(tok));
    const d = await r.json();
    return r.ok && !d.error;
  } catch { return false; }
}
function findToken() {
  if (!finding) finding = (async () => {
    try {
      const r = await fetch(TOKENS_URL);
      const j = await r.json();
      for (const item of [...(j.stable || []), ...(j.unstable || [])]) {
        const t = decrypt(item.tokn);
        if (await works(t)) { TOKEN = t; console.log("Kodik: найден рабочий токен"); return; }
      }
      console.log("Kodik: рабочий токен не найден");
    } catch (e) { console.log("Kodik: не удалось получить токен:", e.message); }
  })().finally(() => { finding = null; });
  return finding;
}


async function kodik(endpoint, params = {}, retry = true) {
  if (!TOKEN) await findToken();
  if (!TOKEN) throw Object.assign(new Error("Не удалось получить токен Kodik. Задай KODIK_TOKEN вручную"), { status: 503 });
  const u = new URL("https://kodik-api.com/" + endpoint);
  u.searchParams.set("with_material_data", "true");
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") u.searchParams.set(k, v);
  const key = u.toString(), hit = cache.get(key);
  if (hit && Date.now() - hit.t < 5 * 60e3) return hit.d;
  u.searchParams.set("token", TOKEN);
  const r = await fetch(u);
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) {
    // токен мог умереть — ищем новый и повторяем один раз (только если он не задан вручную)
    if (retry && !process.env.KODIK_TOKEN) { TOKEN = ""; return kodik(endpoint, params, false); }
    throw Object.assign(new Error(d.error || "Kodik ответил " + r.status), { status: 502 });
  }
  cache.set(key, { t: Date.now(), d });
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return d;
}

// Kodik отдаёт каждую озвучку отдельной записью — склеиваем в одно аниме
function group(results) {
  const map = new Map();
  for (const r of results || []) {
    const md = r.material_data || {};
    if (md.rating_mpaa === "rx" || r.camrip) continue;
    const key = String(r.shikimori_id || md.shikimori_id || r.title);
    const variant = { id: r.translation?.id, title: r.translation?.title || "Озвучка", link: r.link, seasons: r.seasons };
    if (map.has(key)) { map.get(key).variants.push(variant); continue; }
    map.set(key, {
      key, sid: r.shikimori_id || md.shikimori_id || null,
      title: md.anime_title || md.title || r.title,
      poster: md.poster_url || md.anime_poster_url || "",
      shot: md.screenshots?.[0] || r.screenshots?.[0] || "", kind: md.anime_kind, status: md.anime_status, kp: r.kinopoisk_id || md.kinopoisk_id || "", imdb: r.imdb_id || md.imdb_id || "", orig: r.title_orig || "",
      rating: md.shikimori_rating || md.kinopoisk_rating || "",
      genres: md.anime_genres || md.genres || [],
      year: r.year, quality: r.quality, description: md.anime_description || md.description || "",
      updated_at: r.updated_at, last_episode: r.last_episode, variants: [variant],
    });
  }
  return [...map.values()];
}

const wrap = (fn) => async (req, res) => {
  try { res.json({ results: await fn(req.query) }); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
};

app.get("/api/kodik/list", async (req, res) => {
  try {
    const q = req.query;
    const d = await kodik("list", {
      ...LIST, sort: q.sort || "shikimori_rating", limit: Math.min(+q.limit || 24, 100), year: q.year,
      anime_genres: q.genre, anime_status: q.status, anime_kind: q.kind, next: q.next,
    });
    let next = null;
    try { next = d.next_page ? new URL(d.next_page).searchParams.get("next") : null; } catch {}
    res.json({ results: group(d.results), next, total: d.total });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

app.get("/api/kodik/search", wrap(async (q) => {
  const p = { types: "anime,anime-serial", with_episodes: "true", limit: 50 };
  if (q.shikimori_id) p.shikimori_id = q.shikimori_id; else p.title = q.title || "";
  const d = await kodik("search", p);
  return group(d.results);
}));


// ================= SEO =================
const TPL = fs.readFileSync(path.join(PUB, "index.html"), "utf8");
const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const site = (req) => (process.env.SITE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
const verify = () => [["google-site-verification", process.env.GOOGLE_VERIFICATION], ["yandex-verification", process.env.YANDEX_VERIFICATION]]
  .filter((x) => x[1]).map(([n, v]) => `<meta name="${n}" content="${e(v)}">`).join("");
function page(req, { title, desc, path: p, img, ld, noscript }) {
  const S = site(req), r = (k, v) => (t) => t.split(k).join(v);
  return [r("{{TITLE}}", e(title)), r("{{DESC}}", e(desc)), r("{{CANON}}", e(S + p)), r("{{OGIMG}}", e(img || S + "/assets/og.png")),
    r("{{VERIFY}}", verify()), r("{{JSONLD}}", JSON.stringify(ld).replace(/</g, "\\u003c")), r("{{NOSCRIPT}}", noscript || "")]
    .reduce((t, f) => f(t), TPL);
}
const HOME_TITLE = "NoiseAnime — смотреть аниме онлайн бесплатно в хорошем качестве";
const HOME_DESC = "NoiseAnime — аниме онлайн бесплатно: сериалы и фильмы с русской озвучкой и субтитрами, топ аниме, новые серии каждый день.";
const clip = (t, n) => { t = String(t || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };
const LIST = { types: "anime,anime-serial", order: "desc", camrip: "false" };

app.get("/", async (req, res) => {
  let list = [];
  try { list = group((await kodik("list", { ...LIST, sort: "shikimori_rating", limit: 30 })).results).filter((x) => x.sid); } catch {}
  const S = site(req);
  res.type("html").send(page(req, {
    title: HOME_TITLE, desc: HOME_DESC, path: "/",
    ld: { "@context": "https://schema.org", "@type": "WebSite", name: "NoiseAnime", url: S + "/",
      potentialAction: { "@type": "SearchAction", target: S + "/?q={search_term_string}", "query-input": "required name=search_term_string" } },
    noscript: `<h1>NoiseAnime — аниме онлайн</h1><p>${e(HOME_DESC)}</p><ul>${list.map((x) => `<li><a href="/anime/${e(x.sid)}">${e(x.title)}</a></li>`).join("")}</ul>`,
  }));
});

app.get("/anime/:sid(\\d+)", async (req, res) => {
  let x = null;
  try { x = group((await kodik("search", { ...LIST, shikimori_id: req.params.sid, limit: 50 })).results)[0]; } catch {}
  if (!x) return res.status(404).type("html").send(page(req, { title: "Аниме не найдено — NoiseAnime", desc: HOME_DESC, path: "/", ld: { "@context": "https://schema.org", "@type": "WebSite", name: "NoiseAnime" }, noscript: '<h1>Аниме не найдено</h1><a href="/">На главную</a>' }));
  const g = (x.genres || []).slice(0, 4).join(", ");
  const desc = clip(`Смотреть ${x.title} онлайн бесплатно${x.year ? " (" + x.year + ")" : ""}${g ? ". Жанры: " + g : ""}. ${x.description}`, 160);
  const S = site(req), url = `${S}/anime/${x.sid}`;
  res.type("html").send(page(req, {
    title: `${x.title} — смотреть аниме онлайн | NoiseAnime`, desc, path: `/anime/${x.sid}`, img: x.poster,
    ld: { "@context": "https://schema.org", "@type": "TVSeries", name: x.title, url, image: x.poster || undefined,
      description: clip(x.description, 300) || undefined, genre: x.genres?.length ? x.genres : undefined, datePublished: x.year ? String(x.year) : undefined },
    noscript: `<article><h1>${e(x.title)}</h1>${x.poster ? `<img src="${e(x.poster)}" alt="${e(x.title)}" width="200">` : ""}<p>${e(clip(x.description, 600))}</p><p>${e(g)}</p><a href="/">На главную</a></article>`,
  }));
});

app.get("/robots.txt", (req, res) => res.type("text/plain").send(`User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${site(req)}/sitemap.xml\n`));

const sm = { t: 0, S: "", xml: "" };
app.get("/sitemap.xml", async (req, res) => {
  const S = site(req);
  if (Date.now() - sm.t > 36e5 || sm.S !== S) {
    const seen = new Map();
    for (const sort of ["shikimori_rating", "updated_at"]) {
      try { for (const x of group((await kodik("list", { ...LIST, sort, limit: 100 })).results)) if (x.sid && !seen.has(x.sid)) seen.set(x.sid, x.updated_at); } catch {}
    }
    const urls = [`<url><loc>${S}/</loc><changefreq>daily</changefreq><priority>1.0</priority></url>`,
      ...[...seen].map(([id, d]) => `<url><loc>${S}/anime/${id}</loc>${d ? `<lastmod>${String(d).slice(0, 10)}</lastmod>` : ""}<changefreq>weekly</changefreq><priority>0.7</priority></url>`)];
    sm.xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>`;
    sm.t = Date.now(); sm.S = S;
  }
  res.type("application/xml").send(sm.xml);
});

// ================= Расписание и таймеры серий (AniList; id Shikimori = id MyAnimeList) =================
const memo = new Map();
async function cached(key, ttl, fn) {
  const h = memo.get(key);
  if (h && Date.now() - h.t < ttl) return h.v;
  const v = await fn();
  memo.set(key, { t: Date.now(), v });
  if (memo.size > 500) memo.delete(memo.keys().next().value);
  return v;
}
async function anilist(query, variables) {
  const r = await fetch("https://graphql.anilist.co", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(9000),
  });
  const d = await r.json();
  if (d.errors) throw new Error(d.errors[0].message);
  return d.data;
}
app.get("/api/next", wrap(async (q) => {
  const id = parseInt(q.sid, 10);
  if (!id) return [];
  const n = await cached("next" + id, 30 * 60e3, async () => {
    try {
      const d = await anilist("query($id:Int){Media(idMal:$id,type:ANIME){episodes nextAiringEpisode{airingAt episode}}}", { id });
      const m = d.Media;
      return m?.nextAiringEpisode ? { at: m.nextAiringEpisode.airingAt * 1000, episode: m.nextAiringEpisode.episode, total: m.episodes || null } : null;
    } catch { return null; }
  });
  return n ? [n] : [];
}));
app.get("/api/schedule", wrap(() => cached("schedule", 30 * 60e3, async () => {
  const d = await anilist("query{Page(perPage:24){media(type:ANIME,status:RELEASING,sort:POPULARITY_DESC,isAdult:false,format_in:[TV,ONA]){idMal episodes nextAiringEpisode{airingAt episode}}}}");
  const list = d.Page.media.filter((m) => m.idMal && m.nextAiringEpisode);
  const out = [];
  await Promise.all(list.map(async (m) => {
    try {
      const r = await cached("sid" + m.idMal, 6 * 3600e3, async () =>
        group((await kodik("search", { types: "anime,anime-serial", shikimori_id: m.idMal, limit: 5 })).results)[0]);
      if (r) out.push({ sid: r.sid || String(m.idMal), title: r.title, poster: r.poster, rating: r.rating, genres: r.genres,
        episode: m.nextAiringEpisode.episode, total: m.episodes || null, at: m.nextAiringEpisode.airingAt * 1000 });
    } catch {}
  }));
  return out.sort((a, b) => a.at - b.at);
})));

// ================= Alloha (нужен свой токен партнёра: ALLOHA_TOKEN) =================
const arr = (v) => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : []);
function trList(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.map((t) => typeof t === "object" && t
    ? { id: t.translation ?? t.id ?? t.translation_id, name: t.name ?? t.translation_name ?? t.title ?? String(t.translation ?? t.id), iframe: t.iframe }
    : { id: t, name: String(t) });
  if (typeof v === "object") return Object.entries(v).map(([k, t]) => typeof t === "string"
    ? { id: k, name: k, iframe: t }
    : { id: t?.translation ?? t?.id ?? k, name: t?.name ?? t?.title ?? k, iframe: t?.iframe });
  return [];
}
function normAlloha(j) {
  const d = j?.data || j;
  if (!d || j?.status === "error") return null;
  const seasons = {};
  if (d.seasons && typeof d.seasons === "object") {
    for (const [sk, sv] of Object.entries(d.seasons)) {
      const eps = sv?.episodes ?? sv;
      seasons[sk] = Object.entries(eps || {}).map(([ek, e]) => ({ n: e?.episode ?? +ek, iframe: e?.iframe, tr: trList(e?.translation) })).sort((a, b) => a.n - b.n);
    }
  }
  const out = { name: d.name, year: d.year, iframe: d.iframe || "", translations: trList(d.translation_iframe || d.translation), seasons };
  return out.iframe || Object.keys(seasons).length ? out : null;
}
async function allohaFetch(key, val) {
  const T = process.env.ALLOHA_TOKEN;
  const u = new URL("https://api.alloha.tv/");
  u.searchParams.set("token", T); u.searchParams.set(key, val);
  const r = await fetch(u, { signal: AbortSignal.timeout(9000) });
  return r.json();
}
app.get("/api/alloha", wrap(async (q) => {
  if (!process.env.ALLOHA_TOKEN) return [];
  for (const [k, v] of [["kp", q.kp], ["imdb", q.imdb], ["name", q.title]]) {
    if (!v) continue;
    const r = await cached("al" + k + v, 30 * 60e3, async () => { try { return normAlloha(await allohaFetch(k, v)); } catch { return null; } });
    if (r) return [r];
  }
  return [];
}));
if (process.env.DEBUG_ALLOHA) app.get("/api/alloha/raw", async (req, res) => {
  try { const k = req.query.kp ? "kp" : req.query.imdb ? "imdb" : "name"; res.json(await allohaFetch(k, req.query[k] || req.query.title)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get("/api/health", async (req, res) => {
  let kodikOk = false, error = null;
  try { await kodik("list", { types: "anime", limit: 1 }); kodikOk = true; } catch (e) { error = e.message; }
  res.json({ kodikToken: !!TOKEN, kodikOk, error, allohaToken: !!process.env.ALLOHA_TOKEN });
});
app.get("/index.html", (req, res) => res.redirect(301, "/"));

app.use(express.static(PUB, { index: false, maxAge: "7d" }));
app.listen(PORT, () => { console.log("NoiseAnime: http://localhost:" + PORT); if (!TOKEN) findToken(); });
