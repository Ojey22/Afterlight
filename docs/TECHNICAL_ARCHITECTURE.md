# Technical architecture

AFTERLIGHT is hand-written WebGL2 with no framework and no runtime dependency:

| File | Contains |
|---|---|
| `index.html` | Markup |
| `src/styles.css` | All styles |
| `src/main.js` | The engine, an ES module |
| `src/shaders/*.glsl` | The shaders, as GLSL ES 3.00 sources |

Vite serves these during development and bundles the JavaScript and CSS for production. The shader text, and therefore every rendered pixel, is identical to the earlier single-file version.

## Frame pipeline

Each frame, `loop()` in `src/main.js` (a `requestAnimationFrame` callback) does the following:

1. **Applies any pending resize and adaptive-resolution step first.** Resizing a canvas clears it, so this always happens before drawing, never after.
2. **Advances time, the song clock and the camera.** It calls `updateSongTime()`, then `updatePath()`, then `updateCamera()`.
3. **Renders five passes.** `render()` draws them in this order:

| # | Pass | Shader | Target | What it does |
|---|---|---|---|---|
| 1 | Nebula volume | `nebula.frag.glsl` | `tNeb` (reduced resolution, 2 colour attachments: light + transmittance, gas depth + coverage) | Raymarches the gas; blends with last frame through reprojection |
| 2 | Bloom | `bright.frag.glsl` → `blur.frag.glsl` ×N | `tB1`/`tB2` | Bright-pass and separable blur chain |
| 3 | Stars | `stars.vert.glsl` / `stars.frag.glsl` | screen | Sky and world-space star sprites, occluded by the planet |
| 4 | Composite | `composite.frag.glsl` | screen, blended over the stars by transmittance | Upsamples the volume, adds full-resolution detail, raymarches the ship, astronaut and planet, grades, tone-maps (ACES) and adds grain |
| 5 | Dust | `dust.vert.glsl` / `dust.frag.glsl` | screen | Foreground dust; out-of-focus motes become soft bokeh |

## Nebula rendering

All of this is in `src/shaders/nebula.frag.glsl`, apart from the noise volume, which `src/main.js` builds.


- **Noise volume.** A tileable 64³ RGBA8 texture (four independent channels) is synthesised on the CPU at boot. It's uploaded once and rebuilt only after a context loss.
- **Density field.** Domain-warped fractal noise sampled from the noise volume. Each environment (`ENVS`) sets its palette, density, swirl, light sources and detail strength.
- **Raymarch.** Jittered with interleaved gradient noise plus an R2 sequence per frame. Step count and octaves come from the quality tier (`QUALITY`: Low 30 steps / 3 octaves, Medium 52 / 4, High 60 / 5).
- **Temporal accumulation.** Each pixel's gas is found on the previous frame by reprojecting its light-weighted gas depth through last frame's camera (`uPrevRot`, `uPrevCam`, `uPrevTan`); empty sky reprojects by direction alone. History is rejected where it was off screen, occluded (depth mismatch) or much brighter than the current sample. Its weight falls with travel speed, and a camera jump or snap turn starts it over.
- **Upsampling.** The volume renders at 30–52% of screen resolution. The composite pass upsamples it with a depth-aware filter and adds full-resolution detail anchored to the gas depth.

## Bodies (signed distance fields)

The survey ship (AF-07), the EVA astronaut and the gas giant are raymarched analytically inside `composite.frag.glsl`; they are not meshes.

- `shipMap()` and `astroMap()` return a distance and a material ID. Materials include painted hull, ceramic tile, brushed metal, fabric, rubber, visor glass and emissive LEDs.
- Shading is GGX microfacet with soft shadows, ambient occlusion and nebula-coloured environment lighting.
- The astronaut's limbs are posed from joint positions computed in JavaScript each frame (`uJA`/`uJB`), which drives the floating animation.
- The planet has axial tilt, zonal bands sheared by noise, a storm oval, polar hoods, a soft terminator and limb haze. It blocks every star layer behind it.

## Camera

- **Journey position.** A single scalar `st.s` (0 → 5 across the six environments) indexes authored camera shots (`SHOTS`). The view between shots is a smooth blend.
- **Free exploration.** The wheel, keys or a two-finger swipe set `st.sTarget`, and `st.s` follows it with an exactly integrated, critically damped spring (`w = 1.6`). That makes it frame-rate independent with no overshoot. Mouse parallax and drag-look are layered on top.
- **Autopilot.** `AUTO_KEYS` maps song time (seconds) to journey position with monotone cubic interpolation, so the flight is paced to the 331-second soundtrack.

## Audio pipeline

1. **Fetch.** `audio.load()` fetches the soundtrack with a streaming reader, so the loading bar shows real bytes. It tries `afterlight.mp3` beside the page, then `/afterlight.mp3`, then `Afterlight.mp3`.
2. **Blob.** The bytes become a Blob URL. Nothing plays until ENTER.
3. **Playback graph.** `audio.start()` builds this chain: `HTMLAudioElement` → `MediaElementSource` → low-pass filter (the opening sweep) → gain (fades, volume, mute) → speakers.
4. **Reactivity.** An `AnalyserNode` taps the signal before the gain, so muting keeps the world reacting. Bass, mid and treble bands are compared with their own running average, so the scene answers changes in the music rather than raw loudness. The smoothed values feed nebula glow, dust and light intensity.

## Performance and reliability

- **Adaptive resolution.** It steps down quickly when frames exceed about 21 ms, and steps up slowly, waiting twice as long after each step up that had to be undone.
- **Allocation.** Render targets are reallocated only when their size changes, and the canvas only when its pixel size changes.
- **Hidden tabs.** The loop and audio pause while the tab is hidden.
- **Context loss.** On loss the engine stops cleanly. On restore it rebuilds every GPU resource from CPU-side data without reloading the page.
- **Photo capture.** It renders natively at the chosen resolution (up to 3840 px wide) with 96 raymarch steps. It averages several jittered frames rather than upscaling.
