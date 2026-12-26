const VERSION = "2.6";
const UA_BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const cache = new Map(), pending = new Map(), lanes = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const throttle = (lane, gap) => {
  const p = (lanes.get(lane) || Promise.resolve()).then(() => sleep(gap));
  lanes.set(lane, p);
  return p;
};
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const num = (v) => v == null || v === "" || isNaN(v) ? null : parseFloat(v);
const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...extra } });
const withTimeout = (p, ms, label) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error(label + " timed out")), ms);
  p.then((v) => {
    clearTimeout(t);
    res(v);
  }, (e) => {
    clearTimeout(t);
    rej(e);
  });
});
async function get(url, o = {}) {
  const { ttl = 3e5, kind = "json", headers = {}, gap = 0, lane = "x", tries = 3 } = o;
  const key = kind + "|" + url, hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.data;
  if (pending.has(key)) return pending.get(key);
  const host = new URL(url).hostname;
  const p = (async () => {
    let err;
    for (let i = 0; i < tries; i++) {
      if (gap) await throttle(lane, gap);
      try {
        const r = await fetch(url, { headers: { "User-Agent": UA_BROWSER, ...headers }, signal: AbortSignal.timeout(15e3) });
        if (r.status === 429 || r.status >= 500) {
          err = new Error(host + " " + r.status);
          await sleep(Math.min(+r.headers.get("retry-after") * 1e3 || 700 * 2 ** i, 6e3));
          continue;
        }
        if (!r.ok) throw Object.assign(new Error(host + " " + r.status), { final: true });
        const data = kind === "text" ? await r.text() : await r.json();
        if (cache.size > 300) cache.delete(cache.keys().next().value);
        cache.set(key, { data, exp: Date.now() + ttl });
        return data;
      } catch (e) {
        if (e.final) throw e;
        err = e;
        await sleep(500 * 2 ** i);
      }
    }
    throw err || new Error(host + " unreachable");
  })();
  pending.set(key, p);
  try {
    return await p;
  } finally {
    pending.delete(key);
  }
}
function sim(a, b) {
  a = norm(a);
  b = norm(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  return s.length >= 4 && l.includes(s) ? s.length / l.length : 0;
}
function bestMatch(cands, titles) {
  let best = null, top = 0;
  for (const c of cands) for (const n of c.names) for (const t of titles) {
    const v = sim(n, t);
    if (v > top) {
      top = v;
      best = c;
    }
  }
  return top >= 0.8 ? best : null;
}
function variants(titles) {
  const out = [], add = (t) => {
    t = String(t || "").replace(/\s+/g, " ").trim();
    if (t && !out.some((o) => norm(o) === norm(t))) out.push(t);
  };
  const base = titles.filter(Boolean);
  base.forEach(add);
  base.forEach((t) => {
    add(t.replace(/\(.*?\)/g, ""));
    add(t.split(/\s+[:\-–—]\s+|:\s+/)[0]);
  });
  return out.slice(0, 6);
}
async function searchEach(titles, n, fn) {
  let lastErr = null, ok = false;
  for (const t of titles.slice(0, n)) {
    try {
      const hit = await fn(t);
      ok = true;
      if (hit) return hit;
    } catch (e) {
      lastErr = e;
    }
  }
  if (!ok && lastErr) throw lastErr;
  return null;
}
const MD = "https://api.mangadex.org";
const mdGet = (path, ttl) => get(MD + path, { ttl, gap: 220, lane: "md", tries: 4, headers: { "User-Agent": "tonedot/2.5", Accept: "application/json" } });
async function mdFind({ al, mal, titles }) {
  let fallback = null;
  for (const t of titles.slice(0, 4)) {
    const r = await mdGet("/manga?limit=10&title=" + encodeURIComponent(t) + "&availableTranslatedLanguage[]=en&order[relevance]=desc");
    const list = r.data || [];
    const byId = list.find((m) => {
      const l = m.attributes.links || {};
      return al && l.al === String(al) || mal && l.mal === String(mal);
    });
    if (byId) return { manga: byId, matched: "exact" };
    const byName = list.find((m) => [m.attributes.title, ...m.attributes.altTitles || []].some((o) => Object.values(o).some((x) => norm(x) === norm(t))));
    if (byName) return { manga: byName, matched: "title" };
    fallback = fallback || list[0];
  }
  return fallback ? { manga: fallback, matched: "guess" } : null;
}
async function mdChapters(id) {
  const out = [];
  for (let offset = 0, total = 1; offset < total && offset < 1e4; offset += 500) {
    const r = await mdGet(`/manga/${id}/feed?limit=500&offset=${offset}&translatedLanguage[]=en&order[volume]=asc&order[chapter]=asc&includes[]=scanlation_group&includeExternalUrl=0&includeEmptyPages=0&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica`);
    total = r.total || 0;
    out.push(...r.data);
  }
  const best = new Map();
  for (const c of out) {
    const a = c.attributes;
    if (a.externalUrl || !a.pages) continue;
    const key = a.chapter == null ? c.id : (a.volume || "") + "|" + a.chapter;
    const old = best.get(key);
    if (!old || a.pages > old.attributes.pages) best.set(key, c);
  }
  const rows = [...best.values()].map((c) => ({
    ch: c.attributes.chapter,
    vol: c.attributes.volume,
    title: c.attributes.title,
    pages: c.attributes.pages,
    group: c.relationships.filter((x) => x.type === "scanlation_group" && x.attributes).map((x) => x.attributes.name).join(", "),
    ref: "mangadex:" + c.id
  }));
  const vn = (v) => num(v.vol) == null ? 1e9 : num(v.vol);
  rows.sort((a, b) => vn(a) - vn(b) || (num(a.ch) ?? 1e9) - (num(b.ch) ?? 1e9));
  let season = 1, max = 0, seasons = false;
  rows.forEach((c) => {
    const n = num(c.ch);
    if (n != null && c.vol && n <= 1.5 && max >= 10 && rows.some((x) => x.vol && x.vol !== c.vol)) {
      season++;
      max = 0;
      seasons = true;
    }
    if (n != null) max = Math.max(max, n);
    c.s = season;
  });
  return { rows, seasons };
}
async function pMangaDex(ctx) {
  const f = await mdFind(ctx);
  if (!f) return null;
  const { rows, seasons } = await mdChapters(f.manga.id);
  const t = f.manga.attributes.title;
  return { matched: f.matched, title: t.en || Object.values(t)[0], mdId: f.manga.id, seasons, rows };
}
async function pagesMangaDex(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("bad MangaDex id");
  const s = await mdGet("/at-home/server/" + id, 6e4), h = s.chapter.hash;
  return {
    urls: s.chapter.data.map((f) => proxy(`${s.baseUrl}/data/${h}/${f}`)),
    alts: (s.chapter.dataSaver || []).map((f) => proxy(`${s.baseUrl}/data-saver/${h}/${f}`))
  };
}
const CK = "https://api.comick.fun";
const ckGet = (path, ttl) => get(CK + path, { ttl, gap: 300, lane: "ck", tries: 2, headers: { Accept: "application/json" } });
async function pComick({ titles }) {
  const found = await searchEach(titles, 3, async (t) => {
    const list = await ckGet("/v1.0/search?type=comic&limit=8&q=" + encodeURIComponent(t));
    const cands = (Array.isArray(list) ? list : []).map((c) => ({ c, names: [c.title, c.slug && c.slug.replace(/-/g, " "), ...(c.md_titles || []).map((x) => x.title)].filter(Boolean) }));
    const pick = bestMatch(cands, titles);
    return pick && pick.c;
  });
  if (!found) return null;
  const rows = [];
  let prevFirst = null;
  for (let page = 1; page <= 15; page++) {
    const r = await ckGet(`/comic/${found.hid}/chapters?lang=en&limit=300&page=${page}`);
    const list = r.chapters || [];
    if (!list.length || list[0].hid === prevFirst) break;
    prevFirst = list[0].hid;
    for (const c of list) rows.push({
      ch: c.chap,
      vol: c.vol,
      title: c.title,
      pages: null,
      group: Array.isArray(c.group_name) ? c.group_name.join(", ") : c.group_name || "",
      ref: "comick:" + c.hid
    });
    if (r.total != null && rows.length >= r.total) break;
  }
  return { matched: "title", title: found.title, rows };
}
async function pagesComick(hid) {
  if (!/^[A-Za-z0-9_-]{3,40}$/.test(hid)) throw new Error("bad Comick id");
  const r = await ckGet(`/chapter/${hid}/get_images`, 6e5);
  const urls = (Array.isArray(r) ? r : []).map((i) => i.url || i.b2key && "https://meo.comick.pictures/" + i.b2key).filter(Boolean).map(proxy);
  return { urls, alts: [] };
}
const PP = "https://mangapill.com";
const ppGet = (path, ttl) => get(PP + path, { kind: "text", ttl, gap: 300, lane: "pp", tries: 2, headers: { Accept: "text/html" } });
const strip = (s) => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
function ppSearch(html) {
  const map = new Map();
  for (const m of html.matchAll(/<a[^>]+href="(\/manga\/\d+\/[^"?#]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const e = map.get(m[1]) || { href: m[1], names: [m[1].split("/").pop().replace(/-/g, " ")] };
    for (const d of m[2].matchAll(/<div[^>]*>([^<]{2,200})<\/div>/g)) {
      const t = strip(d[1]);
      if (t && !e.names.includes(t)) e.names.push(t);
    }
    map.set(m[1], e);
  }
  return [...map.values()];
}
function ppChapters(html) {
  const rows = [], seen = new Set();
  for (const m of html.matchAll(/<a[^>]+href="(\/chapters\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const href = m[1].replace(/&amp;/g, "&");
    let ch = (strip(m[2]).match(/chapter\s+(\d+(?:\.\d+)?)/i) || [])[1];
    if (ch == null) {
      const s = (href.match(/chapter-(\d+(?:-\d+)?)\/?$/i) || [])[1];
      if (s) ch = s.replace("-", ".");
    }
    if (ch == null || seen.has(ch)) continue;
    seen.add(ch);
    rows.push({ ch, vol: null, title: null, pages: null, group: "Mangapill", ref: "mangapill:" + href });
  }
  return rows;
}
async function pMangapill({ titles }) {
  const found = await searchEach(titles, 3, async (t) => bestMatch(ppSearch(await ppGet("/search?q=" + encodeURIComponent(t))), titles));
  if (!found) return null;
  return { matched: "title", title: found.names[1] || found.names[0], rows: ppChapters(await ppGet(found.href)) };
}
async function pagesMangapill(path) {
  if (!/^\/chapters\/[A-Za-z0-9._~%+-]+(?:\/[A-Za-z0-9._~%+-]+)?$/.test(path)) throw new Error("bad Mangapill path");
  const html = await ppGet(path, 6e5), urls = [];
  for (const m of html.matchAll(/<img\b[^>]*>/g)) {
    if (!/js-page|readdetectiveconan/.test(m[0])) continue;
    const u = ((m[0].match(/data-src="([^"]+)"/) || m[0].match(/\ssrc="([^"]+)"/) || [])[1] || "").replace(/&amp;/g, "&");
    if (/^https?:/.test(u) && !urls.includes(u)) urls.push(u);
  }
  return { urls: urls.map(proxy), alts: [] };
}
const WC = "https://weebcentral.com";
const wcGet = (path, ttl) => get(WC + path, { kind: "text", ttl, gap: 300, lane: "wc", tries: 2, headers: { Accept: "text/html", "HX-Request": "true" } });
async function pWeeb({ titles }) {
  const found = await searchEach(titles, 3, async (t) => {
    const html2 = await wcGet("/search/data?text=" + encodeURIComponent(t) + "&sort=Best+Match&order=Descending&official=Any&anime=Any&adult=False&display_mode=Full+Display");
    const map = new Map();
    for (const m of html2.matchAll(/<a[^>]+href="(?:https:\/\/weebcentral\.com)?(\/series\/[A-Z0-9]+\/[^"?#]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      const e = map.get(m[1]) || { href: m[1], names: [decodeURIComponent(m[1].split("/").pop()).replace(/-/g, " ")] };
      for (const d of m[2].matchAll(/>([^<>]{2,150})</g)) {
        const x = strip(d[1]);
        if (x && !e.names.includes(x)) e.names.push(x);
      }
      map.set(m[1], e);
    }
    return bestMatch([...map.values()], titles);
  });
  if (!found) return null;
  const id = found.href.split("/")[2], html = await wcGet("/series/" + id + "/full-chapter-list"), rows = [], seen = new Set();
  for (const m of html.matchAll(/<a[^>]+href="(?:https:\/\/weebcentral\.com)?\/chapters\/([A-Z0-9]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const ch = (strip(m[2]).match(/chapter\s+(\d+(?:\.\d+)?)/i) || [])[1];
    if (ch == null || seen.has(ch)) continue;
    seen.add(ch);
    rows.push({ ch, vol: null, title: null, pages: null, group: "WeebCentral", ref: "weebcentral:" + m[1] });
  }
  return { matched: "title", title: found.names[0], rows: rows.reverse() };
}
async function pagesWeeb(id) {
  if (!/^[A-Z0-9]{10,40}$/.test(id)) throw new Error("bad WeebCentral id");
  const html = await wcGet("/chapters/" + id + "/images?is_prev=False&current_page=1&reading_style=long_strip", 6e5), urls = [];
  for (const m of html.matchAll(/<img\b[^>]*\bsrc="(https?:[^"]+)"/g)) {
    const u = m[1].replace(/&amp;/g, "&");
    if (/\/manga\//.test(u) && !urls.includes(u)) urls.push(u);
  }
  return { urls: urls.map(proxy), alts: [] };
}
const MK = "https://mangakatana.com";
const mkGet = (path, ttl) => get(MK + path, { kind: "text", ttl, gap: 300, lane: "mk", tries: 2, headers: { Accept: "text/html" } });
function mkChapters(html) {
  const rows = [], seen = new Set();
  for (const m of html.matchAll(/<a[^>]+href="(?:https:\/\/mangakatana\.com)?(\/manga\/[^"\/]+\/c[\d.]+[^"]*)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const ch = (strip(m[2]).match(/chapter\s+(\d+(?:\.\d+)?)/i) || m[1].match(/\/c(\d+(?:\.\d+)?)/) || [])[1];
    if (ch == null || seen.has(ch)) continue;
    seen.add(ch);
    rows.push({ ch, vol: null, title: null, pages: null, group: "MangaKatana", ref: "mangakatana:" + m[1] });
  }
  return rows.reverse();
}
async function pKatana({ titles }) {
  let direct = null;
  const found = await searchEach(titles, 3, async (t) => {
    const html = await mkGet("/?search=" + encodeURIComponent(t) + "&search_by=book_name");
    if (/class="heading"/.test(html) && mkChapters(html).length) {
      const h = strip((html.match(/<h1[^>]*class="heading"[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || "");
      if (sim(h, t) >= 0.8 || titles.some((x) => sim(h, x) >= 0.8)) {
        direct = { title: h, rows: mkChapters(html) };
        return direct;
      }
      return null;
    }
    const cands = [...html.matchAll(/<h3[^>]*class="title"[^>]*>\s*<a[^>]+href="(?:https:\/\/mangakatana\.com)?([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => ({ href: m[1], names: [strip(m[2])] }));
    return bestMatch(cands, titles);
  });
  if (!found) return null;
  if (direct) return { matched: "title", title: direct.title, rows: direct.rows };
  return { matched: "title", title: found.names[0], rows: mkChapters(await mkGet(found.href)) };
}
async function pagesKatana(path) {
  if (!/^\/manga\/[A-Za-z0-9._~%+-]+\/c[A-Za-z0-9._-]+$/.test(path)) throw new Error("bad MangaKatana path");
  const html = await mkGet(path, 6e5), arr = (html.match(/var\s+thzq\s*=\s*\[([^\]]*)\]/) || [])[1] || "";
  return { urls: [...arr.matchAll(/'([^']+)'/g)].map((m) => proxy(m[1])), alts: [] };
}
const PROVIDERS = [
  { name: "MangaDex", key: "mangadex", run: pMangaDex, pages: pagesMangaDex },
  { name: "Comick", key: "comick", run: pComick, pages: pagesComick },
  { name: "Mangapill", key: "mangapill", run: pMangapill, pages: pagesMangapill },
  { name: "WeebCentral", key: "weebcentral", run: pWeeb, pages: pagesWeeb },
  { name: "MangaKatana", key: "mangakatana", run: pKatana, pages: pagesKatana }
];
const proxy = (u) => "/api/image?u=" + encodeURIComponent(u);
function merge(results) {
  const live = results.filter((r) => r.rows.length);
  if (!live.length) return { rows: [], seasons: false };
  let base = live.length > 1 ? live.filter((r) => !(r.name === "MangaDex" && r.matched === "guess")) : live;
  if (!base.length) base = live;
  const seasonal = base.find((r) => r.seasons);
  if (seasonal) {
    return { seasons: true, rows: seasonal.rows.map((c) => ({ ...c, src: [c.ref], via: [seasonal.name] })) };
  }
  const byKey = new Map();
  for (const r of base) for (const c of r.rows) {
    const n = num(c.ch), key = n == null ? "id:" + c.ref : "n:" + n;
    let e = byKey.get(key);
    if (!e) {
      e = { ch: c.ch, vol: c.vol, title: c.title, pages: c.pages, group: c.group, s: 1, src: [], via: [] };
      byKey.set(key, e);
    } else {
      e.vol = e.vol || c.vol;
      e.title = e.title || c.title;
      e.pages = e.pages || c.pages;
    }
    if (!e.src.includes(c.ref)) {
      e.src.push(c.ref);
      e.via.push(r.name);
    }
  }
  const rows = [...byKey.values()].sort((a, b) => (num(a.ch) ?? 1e9) - (num(b.ch) ?? 1e9));
  return { rows, seasons: false };
}
async function getPages(refs) {
  let best = null;
  const errs = [];
  for (const ref of refs) {
    const i = ref.indexOf(":"), key = ref.slice(0, i), id = ref.slice(i + 1), p = PROVIDERS.find((x) => x.key === key);
    if (!p) {
      errs.push("unknown source");
      continue;
    }
    try {
      const r = await withTimeout(p.pages(id), 25e3, p.name);
      const res = { provider: p.name, urls: r.urls, alts: r.alts || [] };
      if (r.urls.length >= 2) return res;
      if (!best || r.urls.length > best.urls.length) best = res;
    } catch (e) {
      errs.push(p.name + ": " + e.message);
    }
  }
  if (best && best.urls.length) return best;
  throw new Error("Could not load pages. " + errs.join("; "));
}
export async function handleManga(url) {
  const q = Object.fromEntries(url.searchParams);
  try {
    if (q.action === "health") {
      const T = { MangaDex: "https://api.mangadex.org/ping", Comick: "https://api.comick.fun/v1.0/search?q=one&limit=1", Mangapill: "https://mangapill.com/", WeebCentral: "https://weebcentral.com/", MangaKatana: "https://mangakatana.com/" }, out = {};
      await Promise.all(Object.entries(T).map(async ([k, u]) => {
        try {
          const r = await fetch(u, { headers: { "User-Agent": UA_BROWSER }, signal: AbortSignal.timeout(8e3) });
          out[k] = { status: r.status, ok: r.ok };
        } catch (e) {
          out[k] = { status: 0, ok: false, note: e.message };
        }
      }));
      return json({ version: VERSION, providers: out }, 200, { "Cache-Control": "no-store" });
    }
    if (q.action === "info") return json({ version: VERSION, providers: PROVIDERS.map((p) => p.name) });
    if (q.action === "chapters") {
      const titles = variants([q.title, q.alt]);
      if (!titles.length) return json({ error: "title required" }, 400);
      const ctx = { al: q.al, mal: q.mal, titles };
      const results = await Promise.all(PROVIDERS.map(async (p) => {
        try {
          const r = await withTimeout(p.run(ctx), 4e4, p.name);
          if (!r) return { name: p.name, rows: [], status: "not found" };
          return { name: p.name, ...r, status: r.rows.length ? "ok" : "no english chapters" };
        } catch (e) {
          return { name: p.name, rows: [], status: "error", error: e.message };
        }
      }));
      const providers = results.map((r) => ({ name: r.name, status: r.status, count: r.rows.length, matched: r.matched, title: r.title, error: r.error }));
      const m = merge(results);
      if (!m.rows.length) return json({ error: "No chapters found on any provider (" + providers.map((p) => p.name + ": " + (p.error || p.status)).join(", ") + ")", providers }, 404);
      const md = results.find((r) => r.name === "MangaDex" && r.mdId), top = results.find((r) => r.rows.length);
      const flaky = results.some((r) => r.status === "error");
      return json({
        version: VERSION,
        mdId: md ? md.mdId : null,
        mdTitle: (md || top).title,
        matched: (md || top).matched,
        seasons: m.seasons,
        providers,
        chapters: m.rows.map((c) => ({ id: c.src[0], src: c.src.slice(0, 6), via: c.via.slice(0, 6), ch: c.ch, vol: c.vol, title: c.title, pages: c.pages, group: c.group, s: c.s }))
      }, 200, { "Cache-Control": "public, max-age=" + (flaky ? 20 : 300) });
    }
    if (q.action === "pages") {
      const refs = (q.src || (q.id ? "mangadex:" + q.id : "")).split(",").map((s) => s.trim()).filter(Boolean).slice(0, 6);
      if (!refs.length) return json({ error: "src required" }, 400);
      return json(await getPages(refs));
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: e.message || "Could not reach manga providers" }, 502);
  }
}
export const handleMangadex = handleManga;
function imageReferer(h) {
  if (h.endsWith(".mangadex.network") || h.endsWith(".mangadex.org")) return "";
  if (h === "comick.pictures" || h.endsWith(".comick.pictures") || h.endsWith(".comick.fun") || h.endsWith(".comick.io")) return "https://comick.io/";
  if (h === "readdetectiveconan.com" || h.endsWith(".readdetectiveconan.com")) return "https://mangapill.com/";
  if (h === "planeptune.us" || h.endsWith(".planeptune.us") || h.endsWith(".compsci88.com") || h === "compsci88.com" || h.endsWith(".weebcentral.com")) return "https://weebcentral.com/";
  if (h === "mangakatana.com" || h.endsWith(".mangakatana.com")) return "https://mangakatana.com/";
  return null;
}
export async function handleImage(url) {
  let u;
  try {
    u = new URL(String(url.searchParams.get("u")));
  } catch {
    return new Response(null, { status: 400 });
  }
  const ref = u.protocol === "https:" ? imageReferer(u.hostname) : null;
  if (ref === null) return new Response(null, { status: 400 });
  const headers = { "User-Agent": ref ? UA_BROWSER : "tonedot/2.5", Accept: "image/*,*/*;q=0.8" };
  if (ref) headers.Referer = ref;
  let status = 502;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(u, { headers });
      if (r.ok) return new Response(r.body, { headers: { "Content-Type": r.headers.get("content-type") || "image/jpeg", "Cache-Control": "public, max-age=604800, immutable" } });
      status = r.status;
      if (r.status < 500 && r.status !== 429) break;
    } catch {
      status = 502;
    }
    await sleep(400 * 2 ** i);
  }
  return new Response(null, { status });
}
export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === "/api/tts" || path === "/api/voices") return vocalLab(request, env, path);
    const url = new URL(request.url);
    if (url.pathname === "/api/health") url.search = "?action=health";
    const h = url.pathname === "/api/manga" || url.pathname === "/api/health" || url.pathname === "/api/mangadex" ? handleManga : url.pathname === "/api/image" ? handleImage : null;
    if (!h) return env.ASSETS.fetch(request);
    if (request.method !== "GET") return new Response(null, { status: 405 });
    const cacheable = url.pathname === "/api/image" || url.searchParams.get("action") === "chapters";
    if (cacheable) {
      const hit = await caches.default.match(request);
      if (hit) return hit;
    }
    const res = await h(url);
    if (cacheable && res.ok) ctx.waitUntil(caches.default.put(request, res.clone()));
    return res;
  }
};

// Anime voices from VocalLab. The key stays on the server (Cloudflare secret VOCALLAB_KEY).
async function vocalLab(request, env, path) {
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (!env.VOCALLAB_KEY) return json({ error: { message: "VOCALLAB_KEY is not set" } }, 503);
  if (request.headers.get("sec-fetch-site") !== "same-origin") return json({ error: { message: "Forbidden" } }, 403);
  const init = { headers: { authorization: "Bearer " + env.VOCALLAB_KEY, "content-type": "application/json" } };
  if (path === "/api/tts") {
    if (request.method !== "POST") return json({ error: { message: "Use POST" } }, 405);
    const { text, voice } = await request.json().catch(() => ({}));
    if (!text || !voice || text.length > 600) return json({ error: { message: "Bad request" } }, 400);
    Object.assign(init, { method: "POST", body: JSON.stringify({ text, voice, model: "v-flash", format: "MP3" }) });
  }
  const API = "https://api.vocallab.ai/api/v1";
  const res = await fetch(API + path.slice(4), init);
  if (path === "/api/tts" && res.ok) return sendAudio(await res.json(), API, env.VOCALLAB_KEY, json);
  return new Response(res.body, { status: res.status, headers: { "content-type": "application/json" } });
}

// Turns VocalLab's answer into a real audio file, fetching it by id if it isn't inline yet.
function audioType(b) {
  const head = String.fromCharCode(...b.slice(0, 4));
  if (head.startsWith("ID3") || (b[0] === 255 && (b[1] & 224) === 224)) return "audio/mpeg";
  return head === "RIFF" ? "audio/wav" : head === "OggS" ? "audio/ogg" : "";
}
async function sendAudio(j, API, key, json) {
  const audio = (b) => new Response(b, { headers: { "content-type": audioType(b) } });
  try {
    const raw = atob(String(j.audio_base64 || "").replace(/^data:[^,]*,/, "").replace(/\s/g, ""));
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    if (audioType(bytes)) return audio(bytes);
  } catch {}
  let last = "no id";
  for (let i = 0; j.id && i < 15; i++) {
    const r = await fetch(API + "/tts/" + j.id + "/audio", { headers: { authorization: "Bearer " + key } });
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (r.ok && audioType(bytes)) return audio(bytes);
    last = r.status + " " + new TextDecoder().decode(bytes.slice(0, 100));
    await new Promise((done) => setTimeout(done, 1000));
  }
  return json({ error: { message: "No audio from VocalLab (" + (j.status || "") + ", " + last + ")" } }, 502);
}
