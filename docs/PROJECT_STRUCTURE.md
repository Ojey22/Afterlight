# Project structure

```
AFTERLIGHT/
├── index.html                  markup: canvas, title screen, HUD, settings, photo mode, credits
├── src/
│   ├── main.js                 the WebGL2 engine (ES module)
│   ├── styles.css              all styles
│   └── shaders/                GLSL ES 3.00 sources, loaded as text by main.js
│       ├── common.glsl             shared chunk: the camera path, mirrored from main.js
│       ├── fullscreen.vert.glsl    full-screen triangle for every post pass
│       ├── nebula.frag.glsl        the volumetric nebula raymarch + temporal reprojection
│       ├── bright.frag.glsl        bloom bright-pass
│       ├── blur.frag.glsl          bloom blur (separable)
│       ├── composite.frag.glsl     upsample, detail, ship, astronaut, planet, grade, tone map
│       ├── stars.vert.glsl         star sprites (planet occlusion)
│       ├── stars.frag.glsl
│       ├── dust.vert.glsl          foreground dust and bokeh
│       └── dust.frag.glsl
├── public/
│   └── afterlight.mp3          the soundtrack (copied unchanged into dist/)
├── docs/                       this documentation
├── .github/workflows/build.yml runs npm ci + npm run build on every push and pull request
├── vite.config.mjs             one setting: relative asset URLs (base './')
├── package.json                scripts: dev / build / preview
├── package-lock.json           exact dependency versions (used by npm ci)
├── .gitattributes              LF line endings everywhere; the MP3 marked binary
├── .gitignore
└── README.md
```

## `index.html`

The page's markup only, about 110 lines:

- `canvas#gl`
- the opening title (`#intro`)
- the HUD (environment nav, CREDITS, AUTO, photo, settings, sound and fullscreen controls)
- the settings and photo-mode panels and the capture result dialog
- the closing line (`#finale`) and the credits (`#credits`)

It links `src/styles.css` and loads `src/main.js` as an ES module. Vite bundles both in a production build.

## `src/main.js`

The engine, in the same order it has always had:

1. **Configuration.** Quality tiers (`QUALITY`), the six environments (`ENVS`), camera shots (`SHOTS`) and the autopilot keyframes (`AUTO_KEYS`).
2. **Rendering.** Noise-volume synthesis, render targets and the five-pass `render()`.
3. **Motion and sound.** The camera and path, and the audio (`SOUNDTRACK`, `audio`).
4. **Interaction.** Input (mouse, wheel, keyboard, touch), settings and saved preferences, and photo mode.
5. **Start-up.** Context-loss recovery and `boot()`.
6. **Credits.** The end credits (`CREDIT`).

**To change the credited name or the profile links,** edit `const CREDIT` near the end of the file.

## `src/shaders/`

Each shader is a plain `.glsl` file, imported as text with Vite's `?raw` suffix. Two placeholders are filled in at load time by the small `glsl()` helper in `main.js`, exactly as when the shaders were inline template strings:

| Placeholder | Becomes |
|---|---|
| `${GLSL_COMMON}` | The contents of `common.glsl` |
| `${SEG}` | The camera-path segment length (`120`, the `SEG` constant in `main.js`) |

The assembled shader text is byte-identical to the original single-file version. Line endings are normalised, so a Windows checkout compiles the same text.

## `public/afterlight.mp3`

The soundtrack, about 6.2 MB and 331 seconds long. Vite serves `public/` at the site root during development and copies it unchanged into `dist/`. The page fetches it at runtime; it is never bundled or renamed.

## `package.json` and `package-lock.json`

Vite 8 is the only dependency, and it's a dev dependency (nothing from it ships in the page). The lockfile pins Vite 8.4.1, which needs **Node.js 20.19+ or 22.12+**.

| Script | Runs | Purpose |
|---|---|---|
| `npm run dev` | `vite` | Development server |
| `npm run build` | `vite build` | Production build into `dist/` |
| `npm run preview` | `vite preview` | Serves `dist/` locally |

## Generated folders (not in the repository)

| Folder | Created by |
|---|---|
| `node_modules/` | `npm ci` |
| `dist/` | `npm run build` |
| `.vite/` | Vite's cache |
