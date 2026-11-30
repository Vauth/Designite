<p align="center">
  <a href="https://vauth.github.io/Designite/"><img src="https://i.ibb.co/YT7CjFRS/designite-banner.png" alt="Designite — Design it. See it in 3D." width="100%"></a>
</p>

<p align="center">
  <a href="https://vauth.github.io/Designite/"><img src="https://img.shields.io/badge/demo-vauth.github.io%2FDesignite-e8480f?style=flat-square" alt="Live demo"></a>
  <img src="https://img.shields.io/badge/three.js-bundled-e8480f?style=flat-square" alt="three.js bundled">
  <img src="https://img.shields.io/badge/build-none-e8480f?style=flat-square" alt="No build step">
  <img src="https://img.shields.io/badge/WebGL-required-e8480f?style=flat-square" alt="WebGL required">
  <a href="https://github.com/Vauth/Designite"><img src="https://img.shields.io/badge/GitHub-Vauth%2FDesignite-e8480f?style=flat-square&amp;logo=github&amp;logoColor=white" alt="GitHub — Vauth/Designite"></a>
</p>

<p align="center"><b>Design hoodies, t-shirts &amp; sweatshirts in real 3D.</b> Pick a colour, upload your logo, place it right on the cloth.</p>

<p align="center"><a href="https://vauth.github.io/Designite/"><img src="https://img.shields.io/badge/Live_Demo-Try_it_now-e8480f?style=for-the-badge" alt="Try the live demo"></a></p>

> The demo goes live once GitHub Pages is enabled (Settings → Pages → Deploy from a branch → `main`, root). Until then, run it locally.

## Features

- **3 real 3D garments** — hoodie, t-shirt, sweatshirt (real GLB models, not shapes)
- **Fabric colour** — 12 presets + custom picker, applied instantly
- **Upload a transparent logo** — PNG, JPG, WebP, GIF; transparent backgrounds print as-is
- **Move, resize, rotate on the cloth** — drag on the garment, or use the editor sliders; front/back, flip, duplicate, re-centre
- **Layer ordering** — the prints list is the layer stack; move prints up/down
- **Views &amp; snapshot** — Front, ¾, Back, Left side, auto-spin, 1200×1200 PNG export (transparent option)
- **Responsive** — laptop, tablet, phone, portrait &amp; landscape; touch drag works
- **Offline except fonts** — three.js bundled locally; only Google Fonts need the network

## Run it

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

Models load over HTTP — don't open `index.html` by double-clicking (`file://` blocks `fetch`). Any static host works for deployment: upload the folder as-is, no build step.

## Deploy to GitHub Pages

Settings → Pages → Source: Deploy from a branch → `main`, root. All paths are relative, so it works under a project subpath too.

## Garments

| Garment | File | Notes |
|---|---|---|
| Pullover Hoodie | `hoodie_0_ukm7.glb` | 4 meshes · wrappers kept (`strip: []`) |
| Classic T-Shirt | `t_shirt.glb` | 10 meshes · wrapper rotations reset |
| Sweatshirt | `sweatshirts.glb` | 3 meshes · Z-up geometry, wrapper rotation kept |

All three are Sketchfab exports, normalized on load (height ~2.05, grounded, front +Z). Each `GARMENTS` entry carries its own `strip` list — inspect a new model's node transforms before guessing it.

## How prints work

A print is anchored to a real surface point + normal (raycast through a BVH) and clipped against an oriented box around that anchor, so the art wraps the fabric's curves. Two guards keep it on the anchor's own sheet — a depth budget and a heightfield sheet guard with a flood-fill — so a front print appears on the front only, a back print on the back only. Frames derive from garment up at the anchor, so prints stay upright at 0°.

## Project structure

```
.
├── index.html            # Markup only
├── README.md
└── assets/
    ├── css/styles.css
    ├── js/
    │   ├── app.js              # Garments, colour, prints, UI
    │   ├── error-handler.js
    │   └── vendor/three.bundle.js   # Pinned three.js + GLTFLoader/OrbitControls
    ├── models/           # hoodie_0_ukm7.glb · t_shirt.glb · sweatshirts.glb
    └── favicon.svg
```

## Tech

three.js (bundled, pinned) · plain HTML/CSS/JS — no framework, no build · WebGL · Google Fonts (Sora/Manrope) with system fallbacks

## Licence

- Hoodie (`Hoodie Base` by IssacMakes) — Sketchfab standard licence, no redistribution of the model file. Keep that in mind before publishing this repo publicly.
- T-Shirt (`T-Shirt` by funlab117) — CC BY, credit the author when sharing.
- Sweatshirt — Sketchfab export; check its licence before redistributing.
- three.js is MIT-licensed.
