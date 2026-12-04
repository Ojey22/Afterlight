# Deployment

AFTERLIGHT builds to a small static site: one page, its bundled script and styles, and one MP3. Any static host works. This guide covers Vercel (recommended) and GitHub, and explains how Vite handles the soundtrack.

## How Vite handles the files

| Source | `npm run dev` | `npm run build` |
|---|---|---|
| `index.html` | Served at `/` | `dist/index.html`, rewritten to load the bundles |
| `src/main.js` + `src/shaders/*.glsl` | Served as ES modules; shaders arrive as text through `?raw` imports | One minified bundle, `dist/assets/index-[hash].js` |
| `src/styles.css` | Served as is | `dist/assets/index-[hash].css` |
| `public/afterlight.mp3` | Served at `/afterlight.mp3` | Copied unchanged to `dist/afterlight.mp3` |

- **Relative asset URLs.** `vite.config.mjs` sets `base: './'`, so `dist/index.html` loads `./assets/...`. The same build works at a domain root and under a sub-path.
- **The soundtrack is never bundled or hashed.** The page fetches it at runtime relative to itself. If it isn't found there, the page also tries `/afterlight.mp3` and `Afterlight.mp3`. Keep the file name lowercase, because hosts are case-sensitive.
- **Everything needs Vite.** The shaders are imported with Vite's `?raw` suffix, so the source must be run through Vite (`npm run dev`) or built first. Opening `index.html` directly, or serving the source folder with a plain static server, will not work. Serving the built `dist/` folder with any static server does.

## Run it locally

```bash
npm ci            # installs the exact versions in package-lock.json
npm run dev       # development server with live reload (usually http://localhost:5173)
npm run build     # production build into dist/
npm run preview   # serves dist/ locally to check the production build (usually http://localhost:4173)
```

Use `npm run dev` while working, and `npm run preview` to check the built site. Opening `index.html` directly from disk does not work.

**Node.js:** Vite 8 needs **20.19+ or 22.12+**. Check with `node -v`.

## Vercel

1. Push the project to a GitHub repository (see below).
2. In Vercel, choose **Add New → Project** and import the repository.
3. Vercel detects Vite automatically. Confirm these settings:
   - **Framework preset:** Vite
   - **Build command:** `npm run build`
   - **Output directory:** `dist`
   - **Install command:** `npm ci` (or leave the default)
4. Click **Deploy**.
5. Open the deployed site, click **ENTER THE UNKNOWN**, and confirm the music plays. Open the browser console (F12): there should be no "Soundtrack unavailable" warning.

Every push to the main branch redeploys automatically.

## GitHub

### Push the source

```bash
git init
git add .
git commit -m "AFTERLIGHT"
git branch -M main
git remote add origin https://github.com/<your-username>/afterlight.git
git push -u origin main
```

`.gitignore` already excludes `node_modules/`, `dist/` and local files, so only the source is pushed.

### Automatic build check (GitHub Actions)

`.github/workflows/build.yml` runs `npm ci` and `npm run build` on every push and pull request, then checks that `dist/index.html`, the bundles and the full-size `dist/afterlight.mp3` are present. A green tick on a commit means the production build works.

Each run also keeps the built site:

1. Open **Actions** in the repository.
2. Open the run.
3. Under **Artifacts**, download **afterlight-dist**. That is a ready-to-host production build.

### Optional: GitHub Pages

GitHub Pages serves a project site from a sub-path (`https://<your-username>.github.io/<repo>/`). Because of `base: './'`, the build needs no changes for it. Publish the contents of `dist/`, either with a Pages workflow that uploads `dist/` or by pushing `dist/` to a `gh-pages` branch.

## Checklist after any deployment

- [ ] The page loads and the loading bar reaches 100%.
- [ ] ENTER THE UNKNOWN starts the music.
- [ ] The browser console shows no errors (one 404 for `/favicon.ico` is expected and harmless).
- [ ] The CREDITS button opens the credits, and the three profile links open.
- [ ] The site is shared publicly only after the soundtrack's rights are confirmed (see `ASSET_CREDITS.md`).
