# Fix for Cloudflare Worker error 10021

The previous build failed because `src/engine.js` generated a random session ID while the Worker module was being evaluated. Cloudflare does not permit random-value generation, network I/O, or timers in module global scope.

This version leaves session identifiers empty at module load and generates them lazily from `initializeEngine()` during an incoming request.

## Upload and deploy

1. Upload the contents of this project ZIP to the root of the GitHub repository (the archive paths begin with `src/`, `public/`, and `functions/`).
2. Keep the Cloudflare Workers Build settings as:
   - Root directory: `/`
   - Build command: `None` / empty
   - Deploy command: `npx wrangler deploy`
3. Retry the deployment.

No new Cloudflare binding or secret is required by this particular fix.
