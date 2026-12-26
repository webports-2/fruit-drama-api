/**
 * Cloudflare-compatible DramaBox catalog adapter.
 * Uses standard Fetch + Web Crypto APIs only. No Node sockets, TLS modules,
 * filesystem access, Axios, or SOCKS client are loaded by the Worker bundle.
 */
const CONFIG = {
  API_BASE: "https://nb-dramabox-gentoken.vercel.app",
  TIMEOUT_MS: 8000,
  MAX_PAGES: 3,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const randomHex = (length = 16) => {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
};

// Keep module-scope state inert. Cloudflare validates Worker global scope and
// rejects crypto.getRandomValues(), timers, fetch(), and other request-scoped
// operations during module initialization (error 10021).
const session = {
  token: "",
  deviceid: "",
  androidid: "",
  instanceid: "",
  afid: "",
  ins: "",
  st: "cK4n10B_0tTQBrxFyyBWnOKD",
  cookies: [],
};

function initializeSessionIdentity() {
  // Called only from initializeEngine(), which is reached while handling
  // an incoming request—not while the Worker module is being evaluated.
  if (!session.instanceid) session.instanceid = randomHex(16);
  if (!session.afid) {
    session.afid = `${Date.now()}-${Math.floor(Math.random() * 9999999999999999)}`;
  }
  if (!session.ins) session.ins = Date.now().toString();
}

let initializationPromise = null;
let requestDeadline = 0;

export function setRequestDeadline(timestamp) {
  requestDeadline = Number(timestamp) || 0;
}

function remainingTimeout() {
  const remaining = requestDeadline ? requestDeadline - Date.now() : CONFIG.TIMEOUT_MS;
  if (remaining <= 0) throw new Error("The scraper request exceeded its time budget. Try again.");
  return Math.max(250, Math.min(CONFIG.TIMEOUT_MS, remaining));
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), remainingTimeout());
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      redirect: "follow",
    });
    const text = await response.text();
    let data;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`The upstream service returned invalid JSON (${response.status}).`);
    }
    if (!response.ok) {
      throw new Error(data?.message || `Upstream request failed (${response.status}).`);
    }
    return { response, data };
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("The upstream service timed out. Try again.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function generateToken() {
  const { data } = await fetchJson(`${CONFIG.API_BASE}/generate-token`);
  if (!data?.status || !data?.data) {
    throw new Error("The token service did not return a usable DramaBox session.");
  }
  session.token = data.data.sn || "";
  session.deviceid = data.data.device_id || "";
  session.androidid = data.data.android_id || "";
  session.cookies = [];
  if (!session.token || !session.deviceid || !session.androidid) {
    throw new Error("The token service response is missing session fields.");
  }
  return true;
}

export async function initializeEngine() {
  initializeSessionIdentity();
  if (session.token) return true;
  if (!initializationPromise) {
    initializationPromise = generateToken().finally(() => {
      initializationPromise = null;
    });
  }
  return initializationPromise;
}

async function getRemoteSignature(bodyPayload) {
  const payload = {
    body: bodyPayload,
    device_id: session.deviceid,
    android_id: session.androidid,
    token: session.token,
  };
  const { data } = await fetchJson(`${CONFIG.API_BASE}/sign`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload),
  });
  if (!data?.status || !data?.data?.sn || !data?.data?.timestamp) {
    throw new Error("The signature service did not return a usable signature.");
  }
  return data.data;
}

function getLocalTime() {
  const now = new Date();
  const offset = 7 * 60 * 60 * 1000;
  const time = new Date(now.getTime() + offset);
  const pad = (value, size = 2) => String(value).padStart(size, "0");
  return `${time.getUTCFullYear()}-${pad(time.getUTCMonth() + 1)}-${pad(time.getUTCDate())} ${pad(time.getUTCHours())}:${pad(time.getUTCMinutes())}:${pad(time.getUTCSeconds())}.${pad(time.getUTCMilliseconds(), 3)} +0700`;
}

function buildHeaders(signature, token) {
  return {
    Accept: "application/json",
    version: "580",
    "package-name": "com.storymatrix.drama",
    p: "63",
    cid: "DRA1000042",
    apn: "2",
    "country-code": "ID",
    mchid: "DRA1000042",
    tz: "-420",
    language: "in",
    mcc: "510",
    locale: "in_ID",
    is_root: "0",
    "device-id": session.deviceid,
    nchid: "DRA1000042",
    instanceid: session.instanceid,
    md: "Redmi Note 5",
    "store-source": "store_google",
    mf: "XIAOMI",
    "device-score": "60",
    "local-time": getLocalTime(),
    "time-zone": "+0700",
    brand: "Xiaomi",
    lat: "0",
    is_emulator: "0",
    "current-language": "in",
    ov: "10",
    afid: session.afid,
    "android-id": session.androidid,
    srn: "1080x2160",
    ins: session.ins,
    is_vpn: "1",
    build: "Build/QQ3A.200805.001",
    pline: "ANDROID",
    vn: "5.8.0",
    "over-flow": "new-fly",
    tn: token ? `Bearer ${token}` : "",
    sn: signature,
    st: session.st,
    "active-time": String(Math.floor(Math.random() * 20000)),
    "Content-Type": "application/json; charset=UTF-8",
  };
}

async function postData(endpoint, body) {
  const signature = await getRemoteSignature(body);
  const separator = endpoint.includes("?") ? "&" : "?";
  const fullEndpoint = `${endpoint}${separator}timestamp=${encodeURIComponent(signature.timestamp)}`;
  const headers = buildHeaders(signature.sn, session.token);
  if (session.cookies.length) headers.Cookie = session.cookies.join("; ");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), remainingTimeout());
  try {
    const response = await fetch(fullEndpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: "follow",
    });

    const stateHeader = response.headers.get("st");
    if (stateHeader) session.st = stateHeader;
    const setCookies = typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : (response.headers.get("set-cookie") ? [response.headers.get("set-cookie")] : []);
    for (const cookie of setCookies) {
      const mainCookie = cookie.split(";")[0];
      const cookieName = mainCookie.split("=")[0];
      session.cookies = session.cookies.filter((entry) => !entry.startsWith(`${cookieName}=`));
      session.cookies.push(mainCookie);
    }

    const text = await response.text();
    if (!response.ok) {
      return { success: false, statusCode: response.status, error: `DramaBox upstream returned ${response.status}.` };
    }
    let parsed;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      return { success: false, statusCode: response.status, error: "DramaBox returned a non-JSON response." };
    }
    return parsed?.data
      ? { success: true, statusCode: response.status, data: parsed.data }
      : { success: false, statusCode: response.status, error: parsed?.message || "DramaBox returned no catalog data." };
  } catch (error) {
    if (error?.name === "AbortError") return { success: false, error: "DramaBox upstream timed out." };
    return { success: false, error: error?.message || "DramaBox request failed." };
  } finally {
    clearTimeout(timeout);
  }
}

async function apiPost(endpoint, body) {
  await initializeEngine();
  const result = await postData(endpoint, body);
  if (!result.success) throw new Error(result.error || "DramaBox returned no data.");
  return result.data;
}

export async function searchDramas(keyword, sortType = 1) {
  const query = String(keyword || "").trim().slice(0, 100);
  if (!query) throw new Error("Enter a drama name to search.");
  const sort = Math.min(3, Math.max(1, Number(sortType) || 1));
  const results = [];
  for (let page = 1; page <= CONFIG.MAX_PAGES; page += 1) {
    const body = {
      searchSource: sort >= 2 ? "搜索按钮" : "",
      sortType: sort,
      synSwitch: 1,
      pageNo: page,
      pageSize: 20,
      from: sort >= 2 ? "search_sug" : "search_result",
      keyword: query,
    };
    const data = await apiPost("https://sapi.dramaboxvideo.com/drama-box/search/search", body);
    const batch = Array.isArray(data.searchList) ? data.searchList : [];
    results.push(...batch);
    if (data.isMore === 0 || batch.length < 20) break;
    if (page < CONFIG.MAX_PAGES) await sleep(250);
  }
  return results;
}

export async function latestDramas() {
  const results = [];
  for (let page = 1; page <= CONFIG.MAX_PAGES; page += 1) {
    const body = {
      newChannelStyle: 1,
      isNeedRank: 1,
      pageNo: page,
      index: 1,
      channelId: 43,
      recSessionId: randomHex(32),
    };
    const data = await apiPost("https://sapi.dramaboxvideo.com/drama-box/he001/theater", body);
    const batch = Array.isArray(data.newTheaterList?.records) ? data.newTheaterList.records : [];
    results.push(...batch);
    if (!batch.length || page >= (Number(data.newTheaterList?.pages) || 1)) break;
    if (page < CONFIG.MAX_PAGES) await sleep(250);
  }
  return results;
}

export async function forYouDramas() {
  const body = {
    homePageStyle: 0,
    isNeedRank: 1,
    isNeedNewChannel: 1,
    type: 0,
    index: 0,
    channelId: 175,
    recSessionId: randomHex(32),
  };
  const data = await apiPost("https://sapi.dramaboxvideo.com/drama-box/he001/theater", body);
  return Array.isArray(data.columnVoList)
    ? data.columnVoList.flatMap((column) => Array.isArray(column.bookList) ? column.bookList : [])
    : [];
}

export async function comingSoonDramas() {
  const data = await apiPost("https://sapi.dramaboxvideo.com/drama-box/he001/reserveBook", {});
  return Array.isArray(data.reserveBookList) ? data.reserveBookList : [];
}

export async function rankDramas(rankType = 1) {
  const type = Math.min(3, Math.max(1, Number(rankType) || 1));
  const data = await apiPost("https://sapi.dramaboxvideo.com/drama-box/he001/rank", { rankType: type });
  return Array.isArray(data.rankList) ? data.rankList : [];
}

export async function vipDramas() {
  const body = { homePageStyle: 0, isNeedRank: 1, index: 4, type: 0, channelId: 205 };
  const data = await apiPost("https://sapi.dramaboxvideo.com/drama-box/he001/theater", body);
  return Array.isArray(data.columnVoList)
    ? data.columnVoList.flatMap((column) => Array.isArray(column.bookList) ? column.bookList : [])
    : [];
}

export async function classifyDramas() {
  const results = [];
  for (let page = 1; page <= CONFIG.MAX_PAGES; page += 1) {
    const data = await apiPost("https://sapi.dramaboxvideo.com/drama-box/he001/classify", {
      typeList: [],
      showLabels: true,
      pageNo: page,
      pageSize: 15,
    });
    const batch = Array.isArray(data.classifyBookList?.records) ? data.classifyBookList.records : [];
    results.push(...batch);
    if (!batch.length || data.classifyBookList?.isMore === 0) break;
    if (page < CONFIG.MAX_PAGES) await sleep(250);
  }
  return results;
}
