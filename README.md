# Pixso AE

> Bidirectional **Pixso ↔ Adobe After Effects** bridge: export native Shape Layers, Text, Precomps & Masks, and import AE compositions (including video still-frames) back into Pixso. Zero AE plugins required.

<p align="center">
  <img src="assets/cover-16x9.png" alt="Pixso AE Cover" width="760" />
</p>

![License](https://img.shields.io/badge/license-MIT-blue)
![Version](https://img.shields.io/badge/version-0.2.0-green)
![Pixso](https://img.shields.io/badge/Pixso-plugin-2563EB)
![After Effects](https://img.shields.io/badge/After%20Effects-CC%202019%E2%80%932027-5038E8)

Zero-install Pixso plugin for bidirectional **Pixso ↔ Adobe After Effects** workflow: export frames directly into **Adobe After Effects** as native editable **Shape Layers**, **Text Layers**, **Precomps**, **Null Parents**, **Alpha Track Mattes**, **Effects**, and **Retina PNG Footage**, and import After Effects compositions back onto the Pixso canvas — including automatic **still-frame capture from video layers** at the active playhead frame.

No ZXP/CEP extensions required.

## Screenshots

| Export (Dark Theme) | Import (Dark Theme) | Export (Light Theme) |
|:---:|:---:|:---:|
| ![Export Dark](assets/screenshots/01-export-dark.png) | ![Import Dark](assets/screenshots/02-import-dark.png) | ![Export Light](assets/screenshots/03-export-light.png) |

## Features (`v0.2.0`)

### Export: Pixso → After Effects

- **Zero-Install AE Package (`.zip`)**: generates a self-contained ES3 ExtendScript (`import_to_ae.jsx`) + `assets/*.png` folder that runs directly inside Adobe After Effects (`CC 2019–2027`, macOS & Windows) via `File → Scripts → Run Script File…` with single-step `Cmd/Ctrl+Z` undo.
- **Native Shape Layers**:
    - Rectangles (with `Corner Radius`), Ellipses, Lines, Polygons, Stars;
    - Arbitrary Bezier vector paths (`M/L/H/V/C/S/Q/T/A/Z`) converted to AE `Shape` vertices and relative tangents (including `EVENODD` compound holes);
    - Solid fills, editable `Gradient Ramp` effects (Linear & Radial, rotation-aware), strokes, line caps/joins, and **Dash Patterns**;
    - Optional automatic **Trim Paths** attached to open stroked paths and lines for immediate trajectory animation.
- **Native Text Layers**: Point Text and Box Text, `app.fonts.allFonts` PostScript font resolver with `fauxBold`/`fauxItalic` fallback, size, color, alignment, CSS half-leading compensation, tracking, and `sourceRectAtTime`-based alignment.
- **Images & Video Fills**: deduplicated full-resolution `getImageByHash` extraction (automatic raster fallback for cropped, rounded, or non-rectangular image layers) and automatic `[VIDEO POSTER]` PNG export for Pixso video fills.
- **Hierarchy & Masks**: Groups exported as Null Parents, Nested Precomps, or flattened; clipped frames (`clipsContent`) auto-precomped; Pixso masks bound via Alpha Track Mattes (`setTrackMatte` on AE 2023+ with fallback for older versions).
- **Smart Layer Tags**:
    - `#ignore` — skip draft layers and guides;
    - `#guide` — import as AE Guide Layer (never renders);
    - `#precomp` — force container into its own Precomp;
    - `#raster` — flatten complex node to PNG (`1×` / `2×` / `3×`);
    - `#null` — convert node to Null controller.
- **AEUX JSON Export**: optional `.aeux.json` output compatible with AEUX / AEUX Extended panels.

### Import: After Effects → Pixso

- **Zero-Install AE Exporter (`export_from_ae.jsx`)**: download straight from the plugin's **Import** tab and run in After Effects at any playhead time `t` to generate a single self-contained `.pixso-ae.json` snapshot.
- **Automatic Video Still-Frames**: `.mp4`, `.mov`, `.avi`, `.mkv`, `.webm`, and image sequences are automatically captured at the exact AE playhead time `t` via `saveFrameToPng` and embedded as crisp `[VIDEO STILL]` PNG layers on the Pixso canvas.
- **Native Editable Reconstruction**:
    - Shape layers (Rectangles, Ellipses, Polygons, Stars, Bezier vector paths), Solid & Gradient Ramp fills, Strokes + Dash Patterns, Drop Shadows, Gaussian Blur;
    - Editable Text layers with automatic font resolution via `listAvailableFontsAsync()` and graceful fallback;
    - Direct PNG/JPG footage layers, recursive Nested Precomps (`Clip content`), Null Objects (`#null`), and Guide layers (`#guide`);
    - Full 2D world transform matrix evaluation across arbitrary AE parent chains and exact `AE CW → Pixso CCW` rotation conversion.
- **Native Pixso Inspector UI**: automatic Dark & Light theme parity (`themeColors: true`).

## Usage

### Export from Pixso to After Effects

1. Select one or more frames in Pixso and open **Plugins → Pixso AE — After Effects**.
2. Choose FPS (`24`/`25`/`30`/`60`), duration, group handling (`Null Parent`, `Nested Precomps`, or `Flatten`), and PNG scale.
3. Click **Export AE Package (.zip)** and unzip the downloaded archive.
4. In Adobe After Effects, run **File → Scripts → Run Script File…** and select `import_to_ae.jsx` (keep the `assets/` folder next to it).

### Import from After Effects to Pixso

1. Open the **Import** tab in **Pixso AE** and click **Download export_from_ae.jsx**.
2. In Adobe After Effects, open a composition, move the playhead to the desired frame `t`, and run **File → Scripts → Run Script File…** → `export_from_ae.jsx`.
3. Drop the exported `.pixso-ae.json` file into the **Import** tab and click **Import to Pixso Canvas**.

## Development

```bash
npm install
npm run typecheck
npm run pack
npm test
```

Outputs `dist/manifest.json`, `dist/code.js`, `dist/ui.html`, and `dist/pixso-ae-v0.2.0.zip`.

## License

MIT © Roman Kuligin
