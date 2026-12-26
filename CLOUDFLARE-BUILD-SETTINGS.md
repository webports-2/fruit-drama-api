# Fix the Cloudflare build error shown in the screenshot

The log shows Cloudflare running an OpenNext build. This project does not use Next.js or OpenNext; it is a plain Worker configured by `wrangler.toml`.

## Worker (`workers.dev`)

In **Workers & Pages → dramashelf → Settings → Build → Build configuration**, set:

- Framework preset: **None / No framework** (if shown)
- Build command: **blank** (delete `opennextjs-cloudflare build`)
- Deploy command: `npx wrangler deploy`
- Root directory: the folder containing `package.json` and `wrangler.toml`

If the GitHub uploader kept the ZIP's outer `dramabox-ui` folder, set root directory to `dramabox-ui`. If the uploader placed `package.json` directly in the repo root, set root directory to `/`.

Save, then retry the failed deployment.

## Pages (`pages.dev`)

Create/use a Pages project, not a Worker Build. Set framework preset to None, build command to `exit 0`, and build output directory to `public`. Keep `functions/` and `src/` alongside `public/` at the selected project root.

Do not add `open-next.config.ts` to this project. That file is only for actual Next.js applications using OpenNext.
