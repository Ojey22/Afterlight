# Features

Everything below was checked against the implementation (not against earlier documentation). Engine code is in `src/main.js`; names ending `.glsl` are in `src/shaders/`. **Status** is one of:

- **Implemented**: the code path exists and was exercised in a browser during this release.
- **Implemented (code-verified)**: the code path exists and was read, but could not be exercised in the test browser (for example, it needs real fullscreen, a touch screen or audible sound).
- **Not implemented**: asked for in an earlier brief, but not present. Listed so nothing is silently claimed.

The test browser was headless Chromium with software WebGL (SwiftShader). It renders correctly but at a few frames per second, so visual and functional results are reliable; frame rates are not representative of a real GPU.

The split into `src/main.js`, `src/styles.css` and `.glsl` files was tested in three ways:

- **Shader text:** all ten shader sources assemble to byte-identical text, including from a Windows CRLF checkout.
- **Rendering:** frames of three environments match the single-file version pixel for pixel.
- **Functional suite:** the 26-check browser suite passes in three setups. One is an emulation of Vite's dev server. The other two are an esbuild production bundle, served at a root and under a GitHub-Pages-style sub-path.

Vite itself could not be installed in the test environment, which had no npm registry access. The real `npm run build` is checked by the GitHub Actions workflow.

## Cinematic experience

| Feature | Status | Where |
|---|---|---|
| Opening title: AFTERLIGHT, "Somewhere beyond the known universe.", real loading progress (shader compile, noise volume, soundtrack bytes) | Implemented | `#intro` (index.html), `boot()`, `setProg()` |
| ENTER THE UNKNOWN (unlocks audio; nothing plays before it) | Implemented | `#enter`, `enter()` |
| Six environments: The Drift, The Emerald Expanse, The Signal, The Celestial Passage, The Ember Sea, Afterlight | Implemented | `ENVS` |
| Volumetric nebula raymarching (domain-warped fractal noise over a 3D noise volume) | Implemented | `nebula.frag.glsl` |
| Temporal accumulation reprojected through the previous camera (smooth gas while moving) | Implemented | `nebula.frag.glsl` (`uPrevRot`, `uReproj`), `render()` |
| Stellar light sources, pulsar beams, light echo, distant galaxies, meteors | Implemented | `nebula.frag.glsl`, `composite.frag.glsl`, `GAL` |
| Banded gas giant with storm, polar hoods, limb haze; occludes the stars behind it | Implemented | `composite.frag.glsl` (planet block), `stars.vert.glsl` |
| Procedural survey ship (AF-07) and EVA astronaut, physically based materials, soft shadows, AO | Implemented | `composite.frag.glsl` (`shipMap`, `astroMap`) |
| Starfield (sky + world-space stars) and bokeh foreground dust | Implemented | `stars.*.glsl`, `dust.*.glsl` |
| Bloom, ACES tone mapping, per-environment colour grade, fine film grain | Implemented | `bright.frag.glsl`, `blur.frag.glsl`, `composite.frag.glsl` |
| Camera choreography: authored shots per environment, damped transitions | Implemented | `SHOTS`, `updateCamera()` |
| Cinematic autopilot paced to the soundtrack (331 s keyframed journey) | Implemented | `AUTO_KEYS`, `updatePath()`, `setAuto()` |
| Closing line "THE UNIVERSE IS FAR MORE BEAUTIFUL THAN WE IMAGINED." | Implemented | `#finale`, `MESSAGE_AT` |
| End credits (Ojas Srivastava; LinkedIn, Instagram, GitHub), Watch again / Keep exploring | Implemented | `#credits`, `CREDIT`, `showCredits()` |

## Audio

| Feature | Status | Where |
|---|---|---|
| Soundtrack download with byte-accurate loading progress | Implemented | `audio.load()` |
| Soundtrack lookup that works at a domain root, under a sub-path (GitHub Pages) and with the capitalised file name | Implemented | `SOUNDTRACK` |
| Web Audio graph: media element → low-pass sweep → gain → speakers | Implemented (code-verified) | `audio.start()` |
| Audio-reactive environments (bass / mid / treble against their own running average) | Implemented (code-verified) | `AU`, `BANDS`, `audio.update()` |
| Volume slider (saved), mute toggle (M) | Implemented | `#vol`, `#btnSound` |
| Playback synchronisation (autopilot clock follows the song) | Implemented (code-verified) | `updateSongTime()` |
| Pause on hidden tab, resume on return | Implemented (code-verified) | `visibilitychange` handler |

## Interaction

| Feature | Status | Where |
|---|---|---|
| Mouse look (parallax) | Implemented | `pointermove` |
| Drag to look around | Implemented | `pointerdown`/`pointermove` |
| Scroll to travel (wheel normalised for pixel, line and page modes) | Implemented | `wheel` handler, `updatePath()` |
| Keyboard: arrows / Page Up/Down / 1–6, Space or A (autopilot), M, F, H, S, C, I, Q, P, Esc | Implemented | `keydown` handler |
| Touch: drag to look, two-finger vertical swipe to travel, double-tap to hide the interface | Implemented (code-verified) | touch block near `const touches` |
| Fullscreen (F) | Implemented (code-verified) | `toggleFs()` |
| Graphics quality: Auto / Low / Medium / High (saved) | Implemented | `QUALITY`, `applyQuality()` |
| Adaptive resolution with back-off (keeps ~60 fps) | Implemented | `loop()` |
| Reduced motion: System / Full / Reduced (saved; honours the OS setting) | Implemented | `#segM`, `motionScale()` |
| Hide interface (H) | Implemented | `setUiHidden()` |
| Photo mode: free camera (WASD/QE), FOV, roll, exposure, contrast, saturation, temperature, vignette, grain; 16:9 / 21:9 / 1:1; Screen / 2× / 3840 px; watermark and guides; PNG export | Implemented (capture tested at 3840 × 2160) | `#ppanel`, `capturePhoto()` |
| WebGL context-loss recovery (rebuilds GPU resources without a reload) | Implemented (code-verified) | `webglcontextlost` / `restored` handlers |
| Graceful message when WebGL2 is unavailable | Implemented (code-verified) | `showError()` |
| Preferences saved in `localStorage` (quality, motion, volume) | Implemented | `PREF`, `savePrefs()` |

## Not implemented

Listed so nothing is claimed by omission:

- A separate two-button entry screen (CINEMATIC FLIGHT / FREE EXPLORATION). There is one ENTER button; the AUTO control (or Space) switches between autopilot and free exploration at any time.
- A scientific "observation" overlay.
- Saving the last-visited or favourite environment.
- Scene-specific shareable URLs. Developer query parameters exist (`?s=` start position, `?q=` quality, `?auto`), but no human-friendly per-scene links.
- A favicon. Browsers request `/favicon.ico` and log one harmless 404.
- Fixed during this release: pressing **P** (frame-time readout) threw an error every frame on GPUs with timer queries, which could freeze the picture. The readout now works.
