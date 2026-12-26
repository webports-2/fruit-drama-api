# Cloudflare deployment (Workers.dev)

This project is a full-stack Next.js App Router application with 63 API route handlers.
Deploy it to **Cloudflare Workers** with the OpenNext adapter. Do not use a Pages
static-export build for the complete app: static Pages hosting does not execute these
Next.js API routes.

## 1. Install and test

Use a current Node.js LTS release.

```bash
npm install
npm run dev
```

## 2. Configure the API

The existing API handlers read `NEXT_PUBLIC_API_BASE_URL`. The default remains the
project's existing upstream API (`https://api.sansekai.my.id/api`). If you are replacing
that upstream with your own API, set `NEXT_PUBLIC_API_BASE_URL` to your API's base URL
and make sure it implements the provider paths expected by the existing route handlers.

`NEXT_PUBLIC_CRYPTO_SECRET` is also read by the existing app. Set it to a private,
project-specific value in your deployment environment if your implementation uses it.
Because it is prefixed with `NEXT_PUBLIC_`, it may be exposed to browser code; do not
put credentials or private API keys in it. Move secrets to server-only environment
variables before using private credentials.

For local development, copy `.env.example` to `.env.local` and adjust values.

## 3. Preview in the Cloudflare runtime

```bash
npm run preview
```

Check the home page, search, drama detail pages, episode navigation, and video playback
before deploying. Preview is important because Node.js compatibility differs from the
regular Next.js development server.

## 4. Deploy to Workers.dev

```bash
npx wrangler login
npm run deploy
```

Wrangler prints the deployed `*.workers.dev` address. Connect your GitHub repository
to Cloudflare Workers Builds if you want pushes to deploy automatically. Use the
following build command:

```bash
npm run deploy
```

## 5. Environment variables in Cloudflare

In the Cloudflare dashboard, open the Worker, then Settings > Variables and Secrets.
Add the variables required by your app:

- `NEXT_PUBLIC_API_BASE_URL`
- `NEXT_PUBLIC_CRYPTO_SECRET` (only if needed; it is public by naming convention)

Set build-time `NEXT_PUBLIC_` variables in the Workers Builds environment as well,
because Next.js reads them while building.

## Important compatibility note about video routes

The original project contains Node-specific streaming proxy implementations using
`http.request`, `https.request`, Node response streams, and custom TLS agents in:
- `src/app/api/flickreels/hls/route.ts`
- `src/app/api/proxy/video/route.ts`
- `src/app/api/goodshort/ts-proxy/route.ts`
- `src/app/api/shortmax/hls/route.ts`

Cloudflare Workers use the Fetch/Web Streams runtime, not unrestricted Node networking
or custom TLS agents. `nodejs_compat` does not make every Node networking feature behave
like a traditional server. These routes must be reviewed and, where appropriate,
rewritten to use the standard Fetch API and Web Streams against content you own or are
authorized to serve. The deployment config alone cannot guarantee those particular
proxy routes will work unchanged.

The rest of the app's Next.js route handlers are retained. Test every playback path in
the Cloudflare preview before treating the deployment as production-ready.

## Pages.dev versus Workers.dev

A Pages static export can host only the static frontend; it cannot run this project's
63 Next.js API route handlers as-is. For a single deployment where browsing and playback
API calls live together, use Workers.dev. A Pages frontend would need a separate API
Worker and a deliberate frontend/API split.
