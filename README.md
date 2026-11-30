# Designite

[![Live demo](https://img.shields.io/badge/demo-vauth.github.io%2FDesignite-orange?style=flat-square)](https://vauth.github.io/Designite/)
[![three.js](https://img.shields.io/badge/three.js-bundled-blue?style=flat-square)](https://threejs.org/)
[![No build](https://img.shields.io/badge/build-none-green?style=flat-square)](#run-it-locally)
[![WebGL](https://img.shields.io/badge/WebGL-required-lightgrey?style=flat-square)](#browser-requirements)

**Design it. See it in 3D.**

Designite is a web app for customizing real 3D garments. Switch between a
hoodie, a t-shirt and a sweatshirt, change the fabric colour, and upload a
transparent logo or image onto the garment — then move it, resize it and
rotate it by hand, right on the cloth. The garments are real 3D model files
(GLB), rendered with three.js; the print is projected onto the fabric itself,
so it wraps around every curve and fold instead of sitting on top like a
flat sticker.

## Live demo

**https://vauth.github.io/Designite/**

> The demo link goes live once GitHub Pages is enabled for this repository
> (Settings → Pages → Deploy from a branch → `main`, root). Until then, run
> it locally as below.

## Features

- **Three real 3D garments** — Pullover Hoodie, Classic T-Shirt and
  Sweatshirt (see [Garments](#garments) for the model notes).
- **Garment colour** — 12 preset fabric colours plus a custom colour
  picker. The colour applies to the whole garment instantly.
- **Upload a transparent logo or image** — PNG, JPG, WebP or GIF.
  Transparent backgrounds print exactly as-is, with no box around the
  art; transparent borders of the uploaded image are trimmed, so the
  print's outline matches the visible artwork. Animated GIFs print as a
  still of their first frame. Several images can be picked or dropped at
  once — each one becomes its own print, cascaded across the chest so
  they do not land exactly on top of each other.
- **Add text** — type your own text, pick a font (Sans, Serif, Mono,
  Display or Script), size and colour, and add it as a print. Text
  prints are ordinary prints: they move, resize, rotate, flip and layer
  like a logo, and a selected text print can be reworded, restyled or
  recoloured in the editor — the print on the garment updates live.
- **Freehand drawing** — draw on a pad with mouse or touch (brush
  colour and size, eraser, clear), then add the drawing as a print.
  The pad has a transparent background, so only the strokes print.
  Drawings are ordinary prints too: they move, resize, rotate, flip
  and layer like a logo.
- **Move, resize and rotate on the garment** — drag the print's body to
  move it anywhere on the cloth (chest, back, sleeves, hood, sides,
  hem), drag a corner to resize, drag the top handle to rotate. The
  print stays upright at 0° and follows the surface as it moves. The
  editor panel offers the same controls as sliders, plus Front/Back
  side switching, flip, duplicate, re-centre and Done.
- **Print layer ordering** — the "Your prints" list is the layer stack:
  the top print in the list is the top layer on the garment. Each row
  has move-up (↑) and move-down (↓) buttons to reorder the stack; the
  higher print renders above the lower ones wherever they overlap.
  Rows also select, hide/show and remove their print.
- **Camera views and snapshot** — Front, ¾ View, Back and Left side
  presets, auto-spin, and a Snapshot button that downloads a 1200×1200
  PNG of the design (the "Download transparent PNG" button saves the
  same image with a transparent background). The canvas is focusable:
  with it focused, the arrow keys orbit the camera and + / − zoom.
- **Works offline except for fonts** — three.js is bundled locally; the
  only network dependency is Google Fonts (Sora / Manrope), which fall
  back to system fonts when unavailable.
- **Responsive** — laptop, tablet and phone layouts, portrait and
  landscape; touch drag, resize and rotate work on phones too. While a
  garment file downloads, the loading overlay shows a real progress
  bar with the downloaded size.

## Run it locally

The models load over HTTP, so open the page through a static server —
do not open `index.html` by double-clicking it, because browsers block
`fetch` from `file://` and the garment files would fail to load:

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

Any static host works for deployment (GitHub Pages, Netlify, Vercel,
...): upload the whole folder as-is. No build step is needed.

## Deploy to GitHub Pages

1. Push this folder to a GitHub repository.
2. In the repository, go to **Settings → Pages**.
3. Under **Build and deployment → Source**, choose **Deploy from a branch**.
4. Choose the `main` branch and the `/ (root)` folder, then save.

The site is served from the repository root, so all paths are relative
and the page works under a project subpath such as
`https://<user>.github.io/<repo>/`.

## Project structure

```
.
├── index.html                  # Page markup only — no inline CSS/JS
├── README.md
├── .gitignore
└── assets/
    ├── css/
    │   └── styles.css          # All page styles
    ├── js/
    │   ├── app.js              # App logic: garments, colour, prints (logo, text, drawing), UI
    │   ├── error-handler.js    # Global error handler (benign three.js noise filtered)
    │   └── vendor/
    │       └── three.bundle.js # Pinned three.js + GLTFLoader/OrbitControls bundle
    ├── models/
    │   ├── hoodie_0_ukm7.glb  # Pullover Hoodie (Sketchfab export)
    │   ├── t_shirt.glb        # Classic T-Shirt (Sketchfab export)
    │   └── sweatshirts.glb    # Sweatshirt (Sketchfab export)
    └── favicon.svg
```

Rules of the layout: markup lives in `index.html`, styles in `assets/css`,
scripts in `assets/js`, 3D models in `assets/models`. Nothing is inlined
into the HTML — the page loads each file by path.

## Garments

All three garments are user-supplied Sketchfab exports, normalized on
load to a common frame (height ~2.05, grounded at y = 0, centred, front
facing +Z). Their wrapper nodes differ per file, so each entry in
`GARMENTS` (in `assets/js/app.js`) carries its own `strip` list:

- **Pullover Hoodie** (`hoodie_0_ukm7.glb`, 4 meshes, ~376k triangles) —
  the loader transform already lands Y-up with front at +Z, so nothing
  is stripped (`strip: []`).
- **Classic T-Shirt** (`t_shirt.glb`, 10 meshes, ~238k triangles) — the
  raw geometry is Y-up with front at +Z, but the `Sketchfab_model` and
  `GLTF_SceneRootNode` wrapper nodes carry rotations that tilt it, so
  those two nodes are reset to identity after load.
- **Sweatshirt** (`sweatshirts.glb`, 3 meshes, ~28k triangles) — the raw
  geometry is Z-up (its height runs along Z), so the `.fbx` wrapper's
  rotation is load-bearing: it is what turns the garment Y-up, and
  nothing is stripped (`strip: []`). Front is +Z (the tiny neck-label
  mesh sits on the back, −Z).

Do not guess the `strip` list for a new model: inspect the file's node
transforms first. The hoodie needs its wrappers kept, the t-shirt needs
its wrappers stripped, and a wrong choice leaves the garment tilted or
lying flat.

## How the print engine works

A print is anchored to a real surface point plus its normal in garment
space (found by raycasting a picking proxy of the garment through a
small BVH), never to a flat heightmap — so it can sit on any cloth the
user can point at. The artwork itself is garment geometry clipped
against an oriented box centred on that anchor (the three.js
DecalGeometry technique): the box is deep enough to contain the cloth
where it curves away from the anchor, so the art wraps the fabric
instead of being sliced by it.

These models are closed shells — every panel has an outer and an inner
wall — so two guards keep the print on the anchor's own sheet:

- **Depth budget.** The box reaches at most 0.55 behind the anchor
  (scaled to the print size) and 0.14 in front of it: enough for the
  cloth to curve away under the whole print, even a large one on a
  shoulder or side, never far enough to touch the opposite panel.
- **Sheet guard.** A heightfield over the print rect records the front
  sheet's true height at each cell (each triangle's barycentric height
  at the cell's own centre), and a triangle is kept only if its height
  matches that sheet at its own XY. The back panel's inner wall faces
  the projector and would pass the facing test, but the guard rejects
  it — a front print appears on the front only, a back print on the
  back only. The guard alone cannot tell the print's own cloth from a
  different sheet when a fold or a sleeve overhangs it (both sit
  behind the front sheet at that XY), so the print's own sheet is
  traced first: a flood-fill over the soup's triangle adjacency,
  starting on the triangle under the anchor and crossing only edges
  where the surface turns gently, follows the anchor's sheet around
  curves and folds. It is fenced in twice: it only steps onto
  triangles facing the anchor's hemisphere (so it stops at the side
  seam instead of walking around it onto the opposite panel), and
  only onto the outer wall (a triangle whose normal points away from
  the garment's centre — so it cannot cross a fold or hem edge onto
  the inner wall, whose normals point back toward the centre).
  Triangles the flood-fill reaches skip the guard (they still face
  the facing test and the box). The facing test drops a triangle only
  when all three of its normals point more than ~110° away from the
  projector, so cloth wrapping around a shoulder or side keeps its
  share of the art.

Two more invariants the engine preserves:

- **Upright at 0°.** A print's frame is derived from garment up at its
  anchor every time it is built; the print's own rotation is the only
  thing that ever turns it. (An earlier design carried a tangent axis
  with the print and parallel-transported it; transport accumulates
  twist over curved cloth, so prints slowly rotated themselves while
  being dragged. Parallel transport is gone and must not come back.)
- **True surface tracking.** Drags raycast the garment on every move
  and keep the exact grabbed point of the print under the pointer;
  rotate and scale are measured 1:1 from the gesture start.

Performance notes: the clipper works on a lightly decimated copy of the
cloth (vertex-clustered at 0.03 cells, keyed on positions pushed along
their own normals so the two walls of the shell never merge into one
cluster); picking uses a coarser proxy (0.09 cells) with a BVH. Print
vertices are lifted 0.0045 along their normals so the art never
z-fights the fabric, prints are matte (environment intensity 0.35) and
receive the garment's shadows, so they read as ink in the cloth rather
than stickers.

## Tech stack

- [three.js](https://threejs.org/) (bundled locally, pinned — no CDN)
- Plain HTML / CSS / JavaScript — no framework, no build step
- WebGL for the 3D preview; Google Fonts (Sora / Manrope) with system
  font fallbacks

## Browser requirements

- A browser with WebGL (any recent Chrome, Edge, Firefox or Safari).
  Without WebGL the page shows a clear message instead of a spinner.
- JavaScript enabled; the page needs internet only for the Google Fonts
  (system fonts are used when they cannot load).

## Scope

- Garments: hoodie, t-shirt and sweatshirt
- Garment colour (presets + custom picker)
- Upload a transparent logo/image, add text or draw, place it on the front or back, drag
  to move, handles to resize/rotate, layer ordering with move up/down
- **Add text** — type, pick a font, size and colour, add it as a print,
  and edit it later from the selected print's editor.
- **Freehand drawing** — a draw pad (brush, eraser, clear); the drawing
  becomes a print like any other.
- Snapshot / download as PNG
- No sizes, prices or built-in graphics

## Licence notes

- The hoodie model (`hoodie_0_ukm7.glb`, "Hoodie Base" by IssacMakes)
  is a Sketchfab export under Sketchfab's standard licence, which does
  not allow redistributing the model file itself. Keep that in mind
  before publishing this repo publicly.
- The t-shirt model (`t_shirt.glb`, "T-Shirt" by funlab117) is CC BY —
  credit the author when sharing.
- The sweatshirt model (`sweatshirts.glb`) is a Sketchfab export; check
  its licence before redistributing.
- three.js is MIT-licensed (see the bundle header in
  `assets/js/vendor/three.bundle.js`).
