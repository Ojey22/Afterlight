# AFTERLIGHT

An explorable, cinematic journey through six volumetric nebula environments, set to the *Afterlight* soundtrack, closing on its credits. Pure WebGL2 + Web Audio, no frameworks.

## Run it

The page fetches the soundtrack, so open it through a local web server rather than double-clicking the file (browsers block `fetch` on `file://`).

```bash
# from this folder, either:
npx serve .
# or
python -m http.server 8000
```

Then open the address it prints (for Python: http://localhost:8000) in Chrome, Edge, Firefox or Safari.

Needs a browser with WebGL2. A dedicated GPU (e.g. RTX 3050) runs the High tier; integrated GPUs and phones get Low or Medium automatically.

## The journey

| # | Scene | What it is |
|---|---|---|
| 01 | The Awakening | Darkness, a red ember, the title, then the flight in |
| 02 | The Drift | Crimson emission nebula, red bokeh dust, a rose giant star, meteors |
| 03 | The Emerald Expanse | Marbled green and amber turbulence; a survey ship in silhouette |
| 04 | The Signal | A pulsar inside its supernova remnant; two sweeping lighthouse beams |
| 05 | The Celestial Passage | Blue and gold clouds, a hard white star; a gas giant revealed by a slow pan |
| 06 | The Ember Sea | Stratified golden haze under a low sun; a lone astronaut drifts |
| 07 | Afterlight | A luminous core inside a crimson, orange and emerald formation |

### Cinematic autopilot

After **Enter the Unknown**, the camera flies the whole journey in time with the song. Arrivals were placed from an analysis of the track's loudness and timbre:

| Song time | Arrival |
|---|---|
| 0:09 | The Drift (quiet intro) |
| 1:16 | The Emerald Expanse, on the drop |
| 1:52 | The Signal, as the track turns dark and bass-heavy |
| 2:19 | The Celestial Passage |
| 2:53 | The Ember Sea |
| 3:57 → 5:16 | Afterlight, approaching the core through the song's peak; the closing line appears as it fades |

Each scene has its own camera choreography in cinematic mode: an establishing wide on the Drift, a close pass beneath the survey ship, a subtle dolly-zoom toward the pulsar, a pan that discovers the planet, a telephoto approach to the astronaut against the sun, and a long tilt-up approach to the finale core. Camera speed and rotation are continuous throughout (peak turn rate under 8°/s).

Scrolling, a two-finger swipe, the scene buttons, or the number/arrow keys take control; the choreography fades out smoothly. **AUTO** (`A` or `Space`) resumes. After the song ends you're free to explore; pressing AUTO again restarts the sequence from the top.

The environment listens to the soundtrack, subtly. Bass lets the bright gas breathe, mids swell the starlight, and highs make the fine dust glint. Each band responds to *changes* in the music relative to its own recent level, so loud passages don't simply mean brighter. Muting keeps the response; Reduced motion halves it.

## Controls

| Input | Action |
|---|---|
| Move mouse | Gentle parallax look |
| Drag | Look around (with inertia) |
| Scroll | Drift forward / back along the journey |
| `1`–`6`, arrows | Jump between environments |
| `A` | Toggle cinematic autopilot |
| `M` | Mute / unmute |
| `F` | Fullscreen |
| `Q` | Cycle graphics quality (Auto / Low / Medium / High) |
| `S` or `?` | Settings: graphics, motion, volume, hide interface |
| `H` | Hide / show the interface |
| `Space` | Toggle cinematic mode |
| `C` | Photo mode |
| `P` | Performance overlay (fps, frame time, GPU time of the nebula pass) |

**Touch:** one finger looks around, a two-finger vertical swipe drifts along the journey, and a double-tap hides or shows the interface. Touch targets are 44 px.

**Settings** are remembered per browser: graphics (Auto picks a tier from your GPU; adaptive resolution stays active in every mode), motion (System follows `prefers-reduced-motion`; Full or Reduced override it), and volume. A `?q=low|medium|high` URL parameter overrides the saved quality.

Reduced motion means less sway, slower beams, shorter transitions, gentler choreography and half-strength audio response.

## Photo mode

Press `C` (or the camera button) once the opening flight has arrived. Time freezes and the panel opens; the 3D view moves aside so nothing you're framing sits under it.

- **Frame:** 16:9, 21:9 or 1:1, with rule-of-thirds guides. The guides show exactly what the capture contains.
- **Camera:** field of view (15–100°), roll, and free flight. Use `W` `A` `S` `D` to move, `Q` `E` to go down/up, `Shift` to go faster, drag to look and scroll to zoom. On touch, drag to look and swipe two fingers to move.
- **Grade:** exposure, contrast, saturation, temperature, vignette and grain.
- **Resolution:** Screen, 2× or 3840 px on the long edge. Every capture is **rendered natively at its output size**, never upscaled. The gas volume is re-marched at full resolution and averaged over six jittered passes, stars and silhouettes are drawn at that resolution, and work is split into tiles so no single GPU job runs too long. Your GPU's texture limit caps the size, and the panel says when it does.
- **Capture** with `Enter` or the button, then **Save PNG**. An optional AFTERLIGHT watermark names the scene. `H` hides the panel and `Esc` returns.

A 3840 × 2160 capture takes a few seconds on a dedicated GPU.

## End credits

About ten seconds after the closing line appears on autopilot (or after about twelve seconds in the final environment in free flight), the credits rise over the last nebula: the creator's name and their LinkedIn, Instagram and GitHub. Open them any time with the **CREDITS** button or the `I` key; `Esc` closes them. **Watch again** restarts the journey from the top on autopilot; **Keep exploring** returns you to the nebula.

To change the name or links, edit the `CREDIT` object near the end of `index.html` (search for `const CREDIT`). Links must be `https://`.

### Honest notes

- **The ship and astronaut are raymarched signed-distance models**, built from analytic primitives in the shader, with material IDs, physically based shading and articulated joints. They are procedural geometry, not sculpted meshes.
- **No Three.js, GSAP or Vite.** Everything is hand-written WebGL2 in one file; a framework would have added a second rendering stack and a build step for no visual gain here.

## How it's built

Everything lives in `index.html`; the soundtrack is `afterlight.mp3`.

- **Nebulae:** a volumetric raymarch at reduced resolution through a procedural 3D noise volume (64³, generated at load). Domain-warped fractal noise gives the forms, a low-frequency mask carves walls and voids, and lights cast directional shading and in-scattered light shafts. Dark dust lanes absorb without glowing, and distant gas fades into atmospheric haze.
- **Detail:** a full-resolution pass adds the fine filaments and curls that the low-res volume can't resolve. It's anchored at the gas's real depth: the volume pass writes each pixel's light-weighted gas distance as a second render target, and the bloom chain smooths it at no extra cost. Near clouds therefore carry large features and distant clouds small, softer ones (aerial perspective), and detail stays attached to the gas as you move.
- **Transitions:** palettes blend by position in space during travel, so you see the next nebula ahead and fly into it.
- **Planet, ship, astronaut:** analytic and signed-distance models with anti-aliased edges; the ship and astronaut are lit with physically based shading by the nebula around them. The planet is always physically present: the gas pass stops at its surface, it has cleared its own neighbourhood, and gas beyond the marched range still dims it. It is revealed by the camera's pan, not faded in.
- **Light:** every star has a white-hot core, a temperature-tinted glow and a long halo. The pulsar's beams sweep through the gas without flooding the frame when one crosses you. The finale core gravitationally lenses the gas around it. Two light slots blend through one key light, so lighting never pops at scene boundaries.
- **Emerald marbling:** a full-resolution two-level domain warp with a second, finer generation of eddies riding the first. Eddy cores sink dark and their rims catch the light, and soft luminous rust regions glow through the green, after the reference.
- **Distant galaxies,** placed by sampling each scene's camera for its clearest patch of sky.
- **Temporal smoothing:** the volume is accumulated over frames through last frame's camera (reprojected by the gas's own depth), so it stays clean while the camera moves; history is rejected where gas was hidden, off screen or much brighter, and a cut starts it over.
- **Scrolling:** the wheel (pixel, line or page based, so every browser feels the same) sets a target that the camera follows with the original unhurried, critically damped glide, integrated exactly so it is identical at any frame rate. Resolution changes (adaptive steps, window resizes, quality switches) are applied at the start of a frame, before it is drawn, so a resize never shows a blank frame; adaptive steps go down fast and up slowly with back-off, so they don't oscillate.
- **Performance:** empty-space skipping (roughly halves the raymarch cost), adaptive resolution that holds the frame rate, three quality tiers auto-picked from the GPU, rendering paused in background tabs, and a render loop that reuses its buffers instead of allocating each frame. Press `P` for frame time and the GPU time of the nebula pass.
- **Reliability:** if the browser loses the WebGL context (driver reset, GPU switch, sleep), every GPU resource is rebuilt from CPU-side data when it returns, with no reload and no regeneration of the noise volume.
- **Audio:** the soundtrack streams with byte-accurate loading progress and only starts on click, opening from muffled to full over the first nine seconds.

URL options: `?q=low|medium|high` forces a quality tier.

## Soundtrack

`afterlight.mp3` is the track supplied for this project, re-encoded to ~157 kbps VBR (6.5 MB, from a 13.3 MB original). Make sure you hold the rights before publishing it publicly.
