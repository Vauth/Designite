# 3D Hoodie & T-Shirt Customizer

A web app for customizing a 3D hoodie and t-shirt: switch garments, change the
fabric colour, and upload a transparent logo/image onto the garment and move,
resize and rotate it by hand. Built on real 3D model files (GLB), rendered
with three.js.

## Run it locally

The models load over HTTP, so open it through a static server, not by
double-clicking `index.html` (browsers block `fetch` from `file://`):

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

Any static host works for deployment (GitHub Pages, Netlify, Vercel, ...):
upload the whole folder as-is.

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
    │   ├── app.js              # App logic: garments, colour, logo prints, UI
    │   ├── error-handler.js    # Global error handler (benign three.js noise filtered)
    │   └── vendor/
    │       └── three.bundle.js # Pinned three.js + GLTFLoader/OrbitControls bundle
    ├── models/
    │   ├── hoodie_0_ukm7.glb  # Pullover Hoodie (Sketchfab export)
    │   └── t_shirt.glb        # Classic T-Shirt (Sketchfab export)
    └── favicon.svg
```

Rules of the layout: markup lives in `index.html`, styles in `assets/css`,
scripts in `assets/js`, 3D models in `assets/models`. Nothing is inlined
into the HTML — the page loads each file by path.

## Scope

- Garments: hoodie, t-shirt and sweatshirt
- Garment colour (presets + custom picker)
- Upload a transparent logo/image, place it on the front or back, drag to
  move, handles to resize/rotate
- No sizes, prices, built-in graphics, or text printing

## Notes

- The app uses Google Fonts (Sora / Manrope) from the Google Fonts CDN, so
  the page needs internet for the fonts. Everything else is local.
- Licence: the hoodie model (`hoodie_0_ukm7.glb`) is a Sketchfab export
  under Sketchfab's standard licence, which does not allow redistributing
  the model file itself. Keep that in mind before publishing this repo
  publicly.
