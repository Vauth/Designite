<p align="center">
  <a href="https://vauth.github.io/Designite/"><img src="https://i.ibb.co/YT7CjFRS/designite-banner.png" alt="Designite — Design it. See it in 3D." width="100%"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/three.js-bundled-e8480f?style=flat" alt="three.js bundled">
  <img src="https://img.shields.io/badge/build-none-e8480f?style=flat" alt="No build step">
  <img src="https://img.shields.io/badge/WebGL-required-e8480f?style=flat" alt="WebGL required">
</p>

<p align="center"><b>Design hoodies, t-shirts &amp; sweatshirts in real 3D.</b> Pick a colour, upload your logo, place it right on the cloth.</p>

<p align="center"><a href="https://vauth.github.io/Designite/"><img src="https://img.shields.io/badge/Live_Demo-Try_it_now-e8480f?style=flat" alt="Try the live demo"></a></p>

<p align="center">
  <a href="https://vauth.github.io/Designite/"><img src="docs/screenshot.png" alt="Designite in dark mode — a white hoodie with a Designite print on the chest" width="100%"></a>
</p>

## Features

- **3 real 3D garments** — hoodie, t-shirt, sweatshirt (real GLB models, not shapes)
- **Fabric colour** — 12 presets + custom picker, applied instantly
- **Upload a transparent logo** — PNG, JPG, WebP, GIF; transparent backgrounds print as-is
- **Move, resize, rotate on the cloth** — drag on the garment, or use the editor sliders; front/back, flip, duplicate, re-centre
- **Layer ordering** — the prints list is the layer stack; move prints up/down
- **Views &amp; snapshot** — Front, ¾, Back, Left side, auto-spin, 1200×1200 PNG export (transparent option)
- **Responsive** — laptop, tablet, phone, portrait &amp; landscape; touch drag works
- **Offline except fonts** — three.js bundled locally; only Google Fonts need the network

## How to use

1. Pick a garment — hoodie, t-shirt or sweatshirt.
2. Pick a fabric colour, or your own with the custom picker.
3. Upload your logo — PNG, JPG, WebP or GIF; transparent backgrounds print as-is.
4. Drag it on the garment to move it; corner handles resize, the top handle rotates.
5. Reorder prints in the list to change which sits on top; flip, duplicate or hide any print.
6. Hit Snapshot or Download for a 1200×1200 PNG (transparent option).

## How to run

Open the [live demo](https://vauth.github.io/Designite/), or run it locally:

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

The models load over HTTP, so don't open `index.html` by double-clicking.

## Tech stack

- three.js (bundled locally, no CDN) + GLTFLoader / OrbitControls
- Plain HTML, CSS and JavaScript — no framework, no build step
- WebGL rendering, real GLB garment models
- Decal projection onto the cloth — front prints stay on the front, back prints on the back
