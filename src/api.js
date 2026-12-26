import {
  initializeEngine,
  searchDramas,
  latestDramas,
  forYouDramas,
  comingSoonDramas,
  rankDramas,
  vipDramas,
  classifyDramas,
  setRequestDeadline,
} from "./engine.js";

// The scraper keeps a single session in each isolate. Serialize calls so token,
// signature, and cookie state cannot be changed by overlapping requests.
let queue = Promise.resolve();
function withEngine(task) {
  const current = queue.then(task, task);
  queue = current.catch(() => {});
  return current;
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function handleApiRequest(request) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return null;
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "86400",
      },
    });
  }
  if (request.method !== "GET") return json({ ok: false, error: "Method not allowed" }, 405);

  try {
    const pathname = url.pathname;
    if (pathname === "/api/health") {
      const ready = await withEngine(async () => {
        setRequestDeadline(Date.now() + 20000);
        try { return await initializeEngine(); }
        finally { setRequestDeadline(0); }
      });
      return json({
        ok: Boolean(ready),
        engine: ready ? "connected" : "not connected",
        message: ready ? "The scraper session is ready." : "The scraper session could not initialize.",
      }, ready ? 200 : 503);
    }

    let task;
    if (pathname === "/api/search") {
      task = () => searchDramas(url.searchParams.get("q"), url.searchParams.get("sort") || 1);
    } else if (pathname === "/api/latest") {
      task = latestDramas;
    } else if (pathname === "/api/foryou") {
      task = forYouDramas;
    } else if (pathname === "/api/coming-soon") {
      task = comingSoonDramas;
    } else if (pathname === "/api/rank") {
      task = () => rankDramas(url.searchParams.get("type") || 1);
    } else if (pathname === "/api/vip") {
      task = vipDramas;
    } else if (pathname === "/api/classify") {
      task = classifyDramas;
    } else {
      return json({ ok: false, error: "Unknown API route" }, 404);
    }

    const data = await withEngine(async () => {
      setRequestDeadline(Date.now() + 23000);
      try { return await task(); }
      finally { setRequestDeadline(0); }
    });
    return json({ ok: true, count: Array.isArray(data) ? data.length : 0, data });
  } catch (error) {
    console.error("DramaBox API error:", error);
    const message = error?.message || "The upstream service failed.";
    return json({ ok: false, error: message }, 502);
  }
}
