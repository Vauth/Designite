<p align="center">
  <a href="https://vauth.github.io/Designite/"><img src="https://i.ibb.co/YT7CjFRS/designite-banner.png" alt="Designite — Design it. See it in 3D." width="100%"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/three.js-bundled-e8480f?style=flat" alt="three.js bundled">
  <img src="https://img.shields.io/badge/build-none-e8480f?style=flat" alt="No build step">
  <img src="https://img.shields.io/badge/WebGL-required-e8480f?style=flat" alt="WebGL required">
</p>

<p align="center"><b>Design hoodies, t-shirts &amp; sweatshirts in real 3D.</b> Pick a colour, upload your logo, place it right on the cloth.</p>

<p align="center"><a href="https://vauth.github.io/Designite/"><img src="https://img.shields.io/badge/Live_Demo-Try_it_now-e8480f?style=for-the-badge" alt="Try the live demo"></a></p>

## How to run

Open the [live demo](https://vauth.github.io/Designite/), or run it locally:

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

The models load over HTTP, so don't open `index.html` by double-clicking.

## Features

- **3 real 3D garments** — hoodie, t-shirt, sweatshirt (real GLB models, not shapes)
- **Fabric colour** — 12 presets + custom picker, applied instantly
- **Upload a transparent logo** — PNG, JPG, WebP, GIF; transparent backgrounds print as-is
- **Move, resize, rotate on the cloth** — drag on the garment, or use the editor sliders; front/back, flip, duplicate, re-centre
- **Layer ordering** — the prints list is the layer stack; move prints up/down
- **Views &amp; snapshot** — Front, ¾, Back, Left side, auto-spin, 1200×1200 PNG export (transparent option)
- **Responsive** — laptop, tablet, phone, portrait &amp; landscape; touch drag works
- **Offline except fonts** — three.js bundled locally; only Google Fonts need the network
