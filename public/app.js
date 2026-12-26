const $ = (selector) => document.querySelector(selector);
const grid = $("#dramaGrid");
const notice = $("#notice");
const titles = {
  latest: ["Latest releases", "FRESH FROM THE CATALOG", "New stories ready to discover."],
  foryou: ["Picked for you", "YOUR PERSONAL MIX", "Recommendations returned by the DramaBox engine."],
  rank: ["Top rankings", "WHAT'S RISING", "Browse the current ranking lists."],
  "coming-soon": ["Coming soon", "UP NEXT", "Upcoming titles listed in the catalog."],
  vip: ["VIP picks", "FEATURED SELECTION", "Explore featured catalog entries."],
  classify: ["Browse categories", "EXPLORE THE LIBRARY", "More titles from the catalog."]
};
let activeView = "latest";
let activeSort = 1;
let lastItems = [];
let loadVersion = 0;

function pick(obj, keys, fallback = "") {
  for (const key of keys) {
    const value = obj?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return fallback;
}
function titleOf(item) {
  return String(pick(item, ["bookName", "dramaName", "title", "name", "bookTitle"], "Untitled drama"));
}
function coverOf(item) {
  let value = pick(item, ["cover", "coverUrl", "coverWap", "bookCover", "coverImg", "verticalCover", "image", "thumbnail"], "");
  if (value && typeof value === "object") value = value.url || value.src || "";
  return typeof value === "string" ? value : "";
}
function descriptionOf(item) {
  return String(pick(item, ["introduction", "description", "bookDesc", "summary", "desc"], "No description was supplied for this catalog entry."));
}
function metaOf(item) {
  const meta = [];
  const episodes = pick(item, ["chapterCount", "episodeCount", "totalChapter", "maxChapter", "chapterNum"]);
  const genre = pick(item, ["tags", "tagNames", "categoryName", "genre"]);
  const score = pick(item, ["score", "rating"]);
  const status = pick(item, ["isFinish", "finished", "updateStatus"]);
  if (episodes) meta.push(`${episodes} episodes`);
  if (Array.isArray(genre)) meta.push(...genre.slice(0, 2).map(x => typeof x === "string" ? x : x?.name).filter(Boolean));
  else if (genre) meta.push(String(genre));
  if (score) meta.push(`★ ${score}`);
  if (status === true || status === 1 || status === "1") meta.push("Completed");
  return meta;
}
function posterMarkup(item, tag = "DRAMA") {
  const cover = coverOf(item);
  const initial = titleOf(item).slice(0, 1).toUpperCase();
  return `<div class="poster-wrap">${cover ? `<img src="${escapeAttr(cover)}" alt="${escapeAttr(titleOf(item))}" loading="lazy" onerror="this.remove();this.parentElement.insertAdjacentHTML('afterbegin','<div class=&quot;poster-fallback&quot;>${escapeHtml(initial)}</div>')">` : `<div class="poster-fallback">${escapeHtml(initial)}</div>`}<div class="poster-shade"></div><span class="poster-tag">${escapeHtml(tag)}</span><span class="poster-open">↗</span></div>`;
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
}
function escapeAttr(value) { return escapeHtml(value); }
function setConnection(state, message) {
  const dot = $("#statusDot");
  dot.className = `status-dot ${state}`;
  $("#connectionTitle").textContent = state === "connected" ? "Engine connected" : state === "disconnected" ? "Connection issue" : "Connecting";
  $("#connectionText").textContent = message;
}
async function api(path) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 35000);
  try {
    const response = await fetch(path, { signal: controller.signal, headers: { "Accept": "application/json" } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) throw new Error(payload.error || `Request failed (${response.status})`);
    return payload;
  } catch (error) {
    if (error.name === "AbortError") throw new Error("The scraper took too long to respond. Try again.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
function showLoading() {
  grid.innerHTML = `<div class="loading-state"><div class="spinner"></div><span>Loading real catalog results…</span></div>`;
  notice.hidden = true;
  $("#resultCount").textContent = "";
}
function showError(error) {
  const msg = error?.message || "Something went wrong.";
  notice.innerHTML = `${escapeHtml(msg)} <button id="retryButton" type="button">Try again</button>`;
  notice.hidden = false;
  $("#retryButton").addEventListener("click", () => loadView(activeView));
  grid.innerHTML = `<div class="empty-state"><div style="font-size:28px">⌁</div><strong>Could not load this section</strong><span>Check that the Cloudflare API route is deployed and the external scraper services are reachable.</span></div>`;
  $("#resultCount").textContent = "";
}
function render(items, tag) {
  lastItems = Array.isArray(items) ? items : [];
  $("#resultCount").textContent = `${lastItems.length} ${lastItems.length === 1 ? "result" : "results"}`;
  if (!lastItems.length) {
    grid.innerHTML = `<div class="empty-state"><div style="font-size:28px">⌕</div><strong>No titles returned</strong><span>The connected API responded, but this section is empty right now.</span></div>`;
    return;
  }
  grid.innerHTML = lastItems.map((item, index) => `<article class="drama-card" data-index="${index}" tabindex="0" role="button" aria-label="View ${escapeAttr(titleOf(item))}">${posterMarkup(item, tag)}<div class="card-title" title="${escapeAttr(titleOf(item))}">${escapeHtml(titleOf(item))}</div><div class="card-subtitle">${escapeHtml(metaOf(item).slice(0, 2).join(" · ") || pick(item, ["subTitle", "subtitle"], "DramaBox catalog"))}</div></article>`).join("");
  grid.querySelectorAll(".drama-card").forEach(card => {
    const open = () => openDetails(lastItems[Number(card.dataset.index)]);
    card.addEventListener("click", open);
    card.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } });
  });
  const firstCover = coverOf(lastItems[0]);
  if (activeView === "latest" && firstCover) $("#heroArt").style.backgroundImage = `url("${firstCover.replace(/["\\]/g, "")}")`;
}
function openDetails(item) {
  if (!item) return;
  $("#detailTitle").textContent = titleOf(item);
  $("#detailDescription").textContent = descriptionOf(item);
  const cover = coverOf(item);
  $("#detailCover").innerHTML = cover ? `<img src="${escapeAttr(cover)}" alt="${escapeAttr(titleOf(item))}">` : `<div class="poster-fallback">${escapeHtml(titleOf(item).slice(0,1))}</div>`;
  const meta = metaOf(item);
  const id = pick(item, ["bookId", "id", "dramaId"]);
  if (id) meta.push(`ID ${id}`);
  $("#detailMeta").innerHTML = meta.map(value => `<span>${escapeHtml(value)}</span>`).join("");
  $("#detailModal").hidden = false;
}
function updateHeading(view) {
  const [title, overline, description] = titles[view] || titles.latest;
  $("#crumbTitle").textContent = title;
  $("#sectionTitle").textContent = title;
  $("#sectionOverline").textContent = overline;
  $("#sectionDescription").textContent = description;
  $("#filters").hidden = view !== "search";
  $("#hero").style.display = view === "search" ? "none" : "block";
}
async function loadView(view) {
  activeView = view;
  const thisLoad = ++loadVersion;
  document.querySelectorAll(".nav-item").forEach(button => button.classList.toggle("active", button.dataset.view === view));
  updateHeading(view);
  showLoading();
  const routes = {
    latest: "/api/latest", foryou: "/api/foryou", "coming-soon": "/api/coming-soon",
    rank: `/api/rank?type=${activeSort}`, vip: "/api/vip", classify: "/api/classify"
  };
  try {
    const result = await api(routes[view] || routes.latest);
    if (thisLoad !== loadVersion) return;
    setConnection("connected", "API is responding");
    render(result.data, view === "rank" ? "TOP RANK" : view === "vip" ? "VIP PICK" : view.toUpperCase().replaceAll("-", " "));
  } catch (error) {
    if (thisLoad !== loadVersion) return;
    setConnection("disconnected", "Could not reach scraper API");
    showError(error);
  }
}
async function search(query, sort = activeSort) {
  const q = String(query || "").trim();
  if (!q) return;
  activeView = "search";
  activeSort = sort;
  const thisLoad = ++loadVersion;
  document.querySelectorAll(".nav-item").forEach(button => button.classList.remove("active"));
  updateHeading("search");
  $("#crumbTitle").textContent = `Search: ${q}`;
  $("#sectionTitle").textContent = `Results for “${q}”`;
  $("#sectionOverline").textContent = "SEARCH THE CATALOG";
  $("#sectionDescription").textContent = "Results returned by your connected scraper.";
  document.querySelectorAll(".filter-chip").forEach(button => button.classList.toggle("selected", Number(button.dataset.sort) === sort));
  showLoading();
  try {
    const result = await api(`/api/search?q=${encodeURIComponent(q)}&sort=${sort}`);
    if (thisLoad !== loadVersion) return;
    setConnection("connected", "API is responding");
    render(result.data, "SEARCH RESULT");
  } catch (error) {
    if (thisLoad !== loadVersion) return;
    setConnection("disconnected", "Could not reach scraper API");
    showError(error);
  }
}

document.querySelectorAll(".nav-item").forEach(button => button.addEventListener("click", () => loadView(button.dataset.view)));
$("#searchForm").addEventListener("submit", event => { event.preventDefault(); search($("#searchInput").value, activeSort); });
document.querySelectorAll(".filter-chip").forEach(button => button.addEventListener("click", () => search($("#searchInput").value, Number(button.dataset.sort))));
$("#refreshButton").addEventListener("click", () => activeView === "search" ? search($("#searchInput").value, activeSort) : loadView(activeView));
$("#exploreButton").addEventListener("click", () => $("#sectionTitle").scrollIntoView({ behavior: "smooth", block: "start" }));
$("#modalClose").addEventListener("click", () => { $("#detailModal").hidden = true; });
$("#detailModal").addEventListener("click", event => { if (event.target === $("#detailModal")) $("#detailModal").hidden = true; });
document.addEventListener("keydown", event => { if (event.key === "Escape") $("#detailModal").hidden = true; });

(async function boot() {
  try {
    const health = await api("/api/health");
    setConnection("connected", health.message || "Scraper is ready");
  } catch (error) {
    setConnection("disconnected", "API needs attention");
  }
  loadView("latest");
})();
