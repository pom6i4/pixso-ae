# Status — Pixso AE

- **Current version**: `0.2.0`
- **State**: Verified end-to-end (live Pixso ↔ Adobe After Effects 2027 round-trip passed with 0 errors)

## Done

- **Export (Pixso → AE)**:
    - Pixso QuickJS scene extractor (`src/plugin.ts`) supporting shapes, Bezier paths, `EVENODD` compound holes, strokes/dashes, gradients, text, masks, blend modes, effects, precomps, Null parenting, smart tags (`#ignore`, `#guide`, `#precomp`, `#raster`, `#null`), deduplicated image assets with crop/aspect-ratio/non-rect guards, and `[VIDEO POSTER]` export for video fills.
    - SVG path (`M/L/H/V/C/S/Q/T/A/Z`) to AE Shape converter (`src/svg-to-bezier.ts`).
    - Self-contained ES3 ExtendScript generator (`src/jsx-generator.ts`) and `AEUX JSON` (`v0.81`) exporter (`src/aeux-exporter.ts`).
    - Verified in live **Adobe After Effects 2027** on a real 67-layer design frame and a 12-case edge-case stress suite.
- **Import (AE → Pixso)**:
    - Zero-install ES3 ExtendScript snapshot exporter (`src/ae-export-script.ts` → `export_from_ae.jsx`) evaluating full 2D parent chains at playhead time `t`, extracting shapes, Bezier paths, strokes/dashes, gradients, text, precomps, PNG/JPG footage, and automatic video still-frames via `saveFrameToPng`.
    - QuickJS Pixso canvas importer (`src/pixso-importer.ts`) with pure-JS Base64 decoding, `listAvailableFontsAsync()` font resolution, and exact rotation/pivot reconstruction.
    - Verified live round-trip from **Adobe After Effects 2027** (including a real `.mp4` video captured at `t = 1.00s`) onto the live **Pixso** canvas with 1-to-1 layout match and 0 console errors.
- **UI & Tests**:
    - 3-tab Native Pixso Inspector UI (`Export`, `Import`, `Guide`) with Dark/Light theme parity.
    - 6/6 automated unit & sandbox tests (`npm test`).

## Next

- Brand icon (`128×128`, `400×400`), cover (`1280×720`), and English screenshots.
- Publish to GitHub (`pom6i4/pixso-ae`) and Pixso Community.
