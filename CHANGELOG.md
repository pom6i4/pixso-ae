# Changelog

All notable changes to **Pixso AE** will be documented in this file.

## [0.2.0] - 2026-12-03

### Added

- **Import from After Effects** tab in plugin UI: download `export_from_ae.jsx`, drop `.pixso-ae.json` (or `.zip`) snapshot, preview layer/still summary, and import directly onto the Pixso canvas.
- Zero-install ES3 ExtendScript exporter (`src/ae-export-script.ts` → `export_from_ae.jsx`) capturing active AE composition at playhead time `t`: native Shape layers, Bezier paths, Solid & Gradient Ramp fills, Strokes + Dash patterns, Text layers, Nested Precomps, Nulls, Guide layers, direct PNG/JPG footage, and **automatic still-frame capture from video layers** (`.mp4`/`.mov`/etc.) via `saveFrameToPng`.
- Pixso QuickJS canvas importer (`src/pixso-importer.ts`) with pure-JS Base64 decoder, automatic font resolution via `listAvailableFontsAsync()`, Bezier SVG reconstruction, linear/radial gradient transforms, and exact `AE CW → Pixso CCW` rotation placement.
- Video fill poster export (`[VIDEO POSTER]` PNG) and JPEG/PNG dimension + crop/non-rect rasterization guard during Pixso → AE export.
- Expanded test suite (`tests/core.test.mjs`) covering strict ES3 validation for `export_from_ae.jsx` and full mock Pixso import verification.

### Fixed

- **Pixso Desktop messaging**: unwrapped direct `event.data` payloads alongside `.pluginMessage` and added startup fallback frame push.
- **ExtendScript ES3 compatibility**: eliminated chained ternaries (left-associative in AE ExtendScript), added `app.fonts.allFonts` PostScript font matching with `fauxBold`/`fauxItalic` fallback, CSS half-leading compensation for Box Text, `Repeat Edge Pixels = false` on Gaussian Blur, rotated `ADBE Ramp` coordinates, and `EVENODD` fill rule (`ADBE Vector Fill Rule = 2`).
- **AE Stroke Dashes extraction**: check `dashes.isModified` so un-dashed strokes are never exported with default `[10, 10, ...]` dashes.
- **Pixso rotated child placement**: append created nodes to their parent frame before applying `rotation`/`x`/`y` so rotated layers never inherit parent frame offset.

## [0.1.0] - 2026-12-03

### Added

- Initial release of **Pixso AE — Export to After Effects**.
- Zero-Install `.zip` package generator (`import_to_ae.jsx` + `assets/*.png` + `README.txt`) producing ES3 ExtendScript compatible with After Effects CC 2019–2027.
- Full SVG path (`M/L/H/V/C/S/Q/T/A/Z`) to After Effects Bezier (`vertices`, relative `inTangents`, `outTangents`) converter.
- Native Shape Layers (Rectangles, Ellipses, Lines, Polygons, Stars, Bezier Paths, Solid fills, Gradient Ramp effects, Strokes with Dash Patterns, optional Trim Paths).
- Native Text Layers (Point & Box Text, PostScript font mapping, color, alignment, leading, tracking, `sourceRectAtTime` alignment).
- Group modes (`Null Parent`, `Nested Precomps`, `Flatten`), Alpha Track Mattes for masks, Blend Modes, Drop Shadow, and Gaussian Blur.
- Smart layer tags: `#ignore`, `#guide`, `#precomp`, `#raster`, `#null`, plus optional `1×` Reference Stillshot Guide Layer.
- Optional `AEUX JSON` (`v0.81`) export mode.
- Native Pixso Inspector UI with Dark & Light theme parity.
