# DramaBox UI — Cloudflare Pages + Workers

This package keeps the original `dramabox.js` command-line scraper and adds a Cloudflare-compatible web adapter. The deployed website uses `src/engine.js` and standard Fetch/Web Crypto APIs; it does not load Node TLS sockets, SOCKS sockets, or filesystem modules.

## Choose one deployment

### Option A — Cloudflare Pages (`pages.dev`)

1. Upload the contents of this project to a GitHub repository.
2. In Cloudflare, open **Workers & Pages → Create → Pages → Connect to Git**.
3. Select the repository.
4. Set **Build command** to empty / none.
5. Set **Build output directory** to `public`.
6. Keep the repository root as the root directory so the top-level `functions/` and `src/` folders are included.
7. Save and deploy.

The `functions/api/[[path]].js` file provides `/api/*`; the static website is served from `public/`.

For a direct upload from a terminal, from the project root run:

```bash
npm install
npx wrangler pages project create dramabox-ui
npx wrangler pages deploy public --project-name dramabox-ui
```

Keep `functions/` and `src/` at the project root when deploying. The `public/_routes.json` file limits Pages Function invocations to `/api/*`.

### Option B — Cloudflare Workers (`workers.dev`)

From the project root run:

```bash
npm install
npx wrangler login
npx wrangler deploy
```

The `wrangler.toml` file configures the Worker entry point and uploads `public/` as static assets. Cloudflare will provide the Worker URL, usually `https://dramabox-ui.<your-subdomain>.workers.dev`.

For local development:

```bash
npm run dev:worker
```

## API routes

- `GET /api/health`
- `GET /api/latest`
- `GET /api/foryou`
- `GET /api/coming-soon`
- `GET /api/rank?type=1`
- `GET /api/vip`
- `GET /api/classify`
- `GET /api/search?q=title&sort=1`

## Important compatibility note

Cloudflare Workers do not provide Node's raw `tls.connect`, arbitrary TCP sockets, or the SOCKS client used by the original CLI. The Cloudflare web adapter therefore sends ordinary HTTPS requests with the platform's `fetch()` API. It preserves the existing token/signature flow and catalog endpoints, but an upstream service may reject standard Cloudflare requests or change its API. This package cannot guarantee live catalog availability if the external DramaBox token, signature, or catalog services are down or block the request.

The original CLI remains in `dramabox.js` and can still be run separately in a regular Node.js environment with its dependencies installed. Cloudflare only bundles `src/index.js`, `src/api.js`, and `src/engine.js` for the web app.
