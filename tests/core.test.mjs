import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

import { svgPathToAEBeziers } from "../src/svg-to-bezier.ts";
import { generateAfterEffectsJSX } from "../src/jsx-generator.ts";
import { generateAEUXJson } from "../src/aeux-exporter.ts";
import { generateExportFromAEScript } from "../src/ae-export-script.ts";
import { importAESnapshotToPixso } from "../src/pixso-importer.ts";

const root = process.cwd();

test("dist bundle contains manifest.json, code.js, ui.html, and zip", () => {
  assert.equal(existsSync(resolve(root, "dist/manifest.json")), true);
  assert.equal(existsSync(resolve(root, "dist/code.js")), true);
  assert.equal(existsSync(resolve(root, "dist/ui.html")), true);
  const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
  assert.equal(existsSync(resolve(root, `dist/pixso-ae-v${pkg.version}.zip`)), true);
});

test("dist/code.js parses cleanly with zero syntax errors", () => {
  const code = readFileSync(resolve(root, "dist/code.js"), "utf8");
  assert.doesNotThrow(() => new vm.Script(code, { filename: "code.js" }));
});

test("svgPathToAEBeziers converts M/L/C/Q/A/Z into centered AE relative tangents", () => {
  // Closed triangle centered around (50, 50)
  const tri = svgPathToAEBeziers("M 50 0 L 100 100 L 0 100 Z", 50, 50);
  assert.equal(tri.length, 1);
  assert.equal(tri[0].closed, true);
  assert.deepEqual(tri[0].vertices, [
    [0, -50],
    [50, 50],
    [-50, 50],
  ]);

  // Open cubic Bezier trajectory: P0(0,0), C1(20,0), C2(80,100), P1(100,100)
  const curve = svgPathToAEBeziers("M 0 0 C 20 0 80 100 100 100", 50, 50);
  assert.equal(curve.length, 1);
  assert.equal(curve[0].closed, false);
  assert.deepEqual(curve[0].vertices, [
    [-50, -50],
    [50, 50],
  ]);
  // Relative outTangent of P0 = C1 - P0 = [20, 0]; inTangent of P1 = C2 - P1 = [-20, 0]
  assert.deepEqual(curve[0].outTangents[0], [20, 0]);
  assert.deepEqual(curve[0].inTangents[1], [-20, 0]);

  // Elliptical arc command (A) produces smooth cubic segments
  const arc = svgPathToAEBeziers("M 0 50 A 50 50 0 1 1 100 50", 50, 50);
  assert.equal(arc.length, 1);
  assert.ok(arc[0].vertices.length >= 3);
});

test("generateAfterEffectsJSX emits ES3-clean code and runs end-to-end in AE mock", () => {
  const mockPkg = {
    projectName: "Test_Motion_Scene",
    comps: [
      {
        id: "comp_1",
        name: "01_Main_Stillshot",
        width: 1920,
        height: 1080,
        backgroundColor: { r: 0.05, g: 0.06, b: 0.09 },
        backgroundOpacity: 1,
        layers: [
          {
            id: "null_1",
            name: "[GRP] Units",
            kind: "null",
            visible: true,
            x: 200,
            y: 200,
            width: 400,
            height: 300,
            rotation: 0,
            opacity: 100,
            blendMode: "NORMAL",
            labelColor: 1,
          },
          {
            id: "shp_mask",
            name: "Zone Mask",
            kind: "shape",
            visible: true,
            x: 100,
            y: 100,
            width: 500,
            height: 500,
            rotation: 0,
            opacity: 100,
            blendMode: "NORMAL",
            labelColor: 3,
            isMask: true,
            primitive: "ellipse",
            fills: [{ type: "solid", color: { r: 1, g: 1, b: 1 }, opacity: 1 }],
            strokes: [],
          },
          {
            id: "shp_grad",
            name: "02_Zones_Radar",
            kind: "shape",
            visible: true,
            x: 120,
            y: 120,
            width: 460,
            height: 460,
            rotation: 15,
            opacity: 80,
            blendMode: "SCREEN",
            labelColor: 3,
            matteLayerId: "shp_mask",
            parentId: "null_1",
            primitive: "rect",
            cornerRadius: 24,
            fills: [
              {
                type: "linearGradient",
                opacity: 1,
                startPoint: [-230, 0],
                endPoint: [230, 0],
                stops: [
                  { position: 0, color: { r: 0.1, g: 0.5, b: 1 }, opacity: 1 },
                  { position: 1, color: { r: 0.0, g: 0.9, b: 0.7 }, opacity: 1 },
                ],
              },
            ],
            strokes: [
              {
                color: { r: 0.2, g: 0.7, b: 1 },
                opacity: 1,
                width: 2,
                lineCap: "round",
                lineJoin: "round",
                dashPattern: [12, 6],
              },
            ],
            effects: [
              {
                type: "dropShadow",
                color: { r: 0, g: 0, b: 0 },
                opacity: 0.5,
                distance: 8,
                direction: 180,
                softness: 16,
              },
            ],
          },
          {
            id: "shp_path",
            name: "03_Paths_Flight",
            kind: "shape",
            visible: true,
            x: 300,
            y: 400,
            width: 600,
            height: 200,
            rotation: 0,
            opacity: 100,
            blendMode: "NORMAL",
            labelColor: 11,
            primitive: "path",
            paths: svgPathToAEBeziers("M 0 200 C 150 20 450 20 600 100", 300, 100),
            fills: [],
            strokes: [
              {
                color: { r: 1, g: 0.3, b: 0.2 },
                opacity: 1,
                width: 3,
                lineCap: "round",
                lineJoin: "round",
                dashPattern: [10, 8],
              },
            ],
          },
          {
            id: "txt_1",
            name: "06_HUD_Title",
            kind: "text",
            visible: true,
            x: 80,
            y: 64,
            width: 600,
            height: 80,
            rotation: 0,
            opacity: 100,
            blendMode: "NORMAL",
            labelColor: 2,
            text: {
              characters: "SYSTEM OVERVIEW\nSECTOR 04",
              fontFamily: "Inter",
              fontStyle: "Bold",
              postScriptFont: "Inter-Bold",
              fontSize: 36,
              color: { r: 1, g: 1, b: 1 },
              opacity: 1,
              alignment: "LEFT",
              lineHeight: 44,
              tracking: 20,
              boxText: true,
              boxWidth: 600,
              boxHeight: 80,
            },
          },
          {
            id: "pre_1",
            name: "Clipped Card",
            kind: "precomp",
            visible: true,
            x: 1200,
            y: 100,
            width: 500,
            height: 300,
            rotation: 0,
            opacity: 100,
            blendMode: "NORMAL",
            labelColor: 6,
            comp: {
              id: "comp_sub_1",
              name: "Clipped Card",
              width: 500,
              height: 300,
              backgroundColor: { r: 0, g: 0, b: 0 },
              backgroundOpacity: 0,
              layers: [
                {
                  id: "shp_sub",
                  name: "Card BG",
                  kind: "shape",
                  visible: true,
                  x: 0,
                  y: 0,
                  width: 500,
                  height: 300,
                  rotation: 0,
                  opacity: 100,
                  blendMode: "NORMAL",
                  labelColor: 8,
                  primitive: "rect",
                  cornerRadius: 12,
                  fills: [{ type: "solid", color: { r: 0.12, g: 0.14, b: 0.2 }, opacity: 1 }],
                  strokes: [],
                },
              ],
            },
          },
        ],
      },
    ],
    assets: [],
    stats: {
      compCount: 1,
      layerCount: 7,
      shapeCount: 4,
      textCount: 1,
      imageCount: 0,
      precompCount: 1,
      nullCount: 1,
      maskCount: 1,
      guideCount: 0,
      ignoredCount: 0,
      fonts: ["Inter Bold"],
    },
  };

  const opts = {
    frameIds: ["comp_1"],
    scope: "currentPage",
    format: "zip-jsx",
    fps: 25,
    durationSec: 10,
    groupMode: "null",
    rasterScale: 2,
    rasterizeComplexGradients: false,
    addTrimPathsReady: true,
    includeReferenceGuide: false,
    colorCodeLabels: true,
  };

  const jsx = generateAfterEffectsJSX(mockPkg, opts);

  // 1. Check strict ES3 compliance in script body (after `var SCENE = ...;`)
  const body = jsx.slice(jsx.indexOf("if (typeof app"));
  assert.equal(/\b(const|let)\s+/.test(body), false, "JSX must not contain const/let");
  assert.equal(/=>/.test(body), false, "JSX must not contain arrow functions");
  assert.equal(/`/.test(body), false, "JSX must not contain template literals");
  assert.equal(/\?[^;\n]*\?/.test(body), false, "JSX must not contain chained ternaries (ExtendScript ES3 parser bug)");

  // 2. Execute in a realistic After Effects ExtendScript mock sandbox
  const createdComps = [];
  const addedProperties = [];
  let matteBound = false;
  let parentBound = false;
  let alertMsg = null;

  function makeProp() {
    return {
      value: {},
      setValue() {},
      property() {
        return makeProp();
      },
      addProperty(matchName) {
        addedProperties.push(matchName);
        return makeProp();
      },
    };
  }

  function makeLayer(kind) {
    const layer = {
      kind,
      name: "",
      label: 0,
      guideLayer: false,
      enabled: true,
      _parent: null,
      get parent() {
        return this._parent;
      },
      set parent(v) {
        this._parent = v;
        parentBound = true;
      },
      property() {
        return makeProp();
      },
      sourceRectAtTime() {
        return { left: 0, top: -30, width: 320, height: 78 };
      },
      setTrackMatte() {
        matteBound = true;
      },
    };
    return layer;
  }

  const sandbox = {
    $: { fileName: "/tmp/test/import_to_ae.jsx" },
    PIXSO_AE_SILENT: false,
    alert: (m) => {
      alertMsg = m;
    },
    File: function (p) {
      this.fsName = p;
      this.parent = { fsName: "/tmp/test" };
      this.exists = false;
    },
    Folder: function (p) {
      this.fsName = p;
    },
    Shape: function () {},
    ImportOptions: function () {},
    ImportAsType: { FOOTAGE: 1 },
    BlendingMode: { NORMAL: 1, SCREEN: 2, MULTIPLY: 3 },
    ParagraphJustification: {
      LEFT_JUSTIFY: 1,
      CENTER_JUSTIFY: 2,
      RIGHT_JUSTIFY: 3,
      FULL_JUSTIFY_LASTLINE_LEFT: 4,
    },
    TrackMatteType: { ALPHA: 1 },
    app: {
      beginUndoGroup() {},
      endUndoGroup() {},
      project: {
        items: {
          addFolder(name) {
            return { name, parentFolder: null };
          },
          addComp(name, w, h, par, dur, fps) {
            const comp = {
              name,
              width: w,
              height: h,
              dur,
              fps,
              layersList: [],
              openInViewer() {},
              layers: {
                addShape: () => {
                  const l = makeLayer("shape");
                  comp.layersList.push(l);
                  return l;
                },
                addText: () => {
                  const l = makeLayer("text");
                  comp.layersList.push(l);
                  return l;
                },
                addBoxText: () => {
                  const l = makeLayer("text");
                  comp.layersList.push(l);
                  return l;
                },
                addNull: () => {
                  const l = makeLayer("null");
                  comp.layersList.push(l);
                  return l;
                },
                add: () => {
                  const l = makeLayer("av");
                  comp.layersList.push(l);
                  return l;
                },
                addSolid: () => {
                  const l = makeLayer("solid");
                  comp.layersList.push(l);
                  return l;
                },
              },
            };
            createdComps.push(comp);
            return comp;
          },
        },
      },
    },
  };

  vm.runInNewContext(jsx, sandbox, { filename: "import_to_ae.jsx" });

  assert.equal(createdComps.length, 2, "Main comp + 1 nested precomp");
  assert.equal(createdComps[0].layersList.length, 7, "All 6 top-level layers + background solid created");
  assert.equal(parentBound, true, "Null parenting applied");
  assert.equal(matteBound, true, "Alpha Track Matte applied");
  assert.ok(addedProperties.includes("ADBE Vector Filter - Trim"), "Trim Paths added to open path");
  assert.ok(addedProperties.includes("ADBE Ramp"), "Gradient Ramp added for gradient fill");
  assert.ok(addedProperties.includes("ADBE Drop Shadow"), "Drop Shadow applied");
  assert.ok(alertMsg && alertMsg.includes("Compositions created: 1"), "Clean completion summary");

  // 3. AEUX JSON also valid
  const aeux = JSON.parse(generateAEUXJson(mockPkg));
  assert.equal(aeux.aeuxVersion, 0.81);
  assert.equal(aeux.artboards.length, 1);
  assert.equal(aeux.artboards[0].layers.length, 6);
});

test("generateExportFromAEScript emits strict ES3 without chained ternaries", () => {
  const jsx = generateExportFromAEScript();
  assert.doesNotThrow(() => new vm.Script(jsx, { filename: "export_from_ae.jsx" }));
  assert.equal(/\b(const|let)\s+/.test(jsx), false, "export_from_ae.jsx must not contain const/let");
  assert.equal(/=>/.test(jsx), false, "export_from_ae.jsx must not contain arrow functions");
  assert.equal(/`/.test(jsx), false, "export_from_ae.jsx must not contain template literals");
  assert.equal(
    /\?[^;\n]*\?/.test(jsx),
    false,
    "export_from_ae.jsx must not contain chained ternaries"
  );
  assert.ok(jsx.includes("saveFrameToPng"), "must support video still-frame capture");
  assert.ok(jsx.includes("PIXSO_AE_EXPORT_PATH"), "must support silent automated export path");
});

test("importAESnapshotToPixso reconstructs shapes, vectors, text, images, video stills, and precomps", async () => {
  const createdNodes = [];
  const createdImages = [];

  function makeNode(type) {
    const node = {
      type,
      name: "",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      opacity: 1,
      visible: true,
      fills: [],
      strokes: [],
      effects: [],
      children: [],
      resize(w, h) {
        this.width = w;
        this.height = h;
      },
      appendChild(child) {
        this.children.push(child);
      },
    };
    createdNodes.push(node);
    return node;
  }

  const rootChildren = [];
  globalThis.pixso = {
    currentPage: {
      children: rootChildren,
      selection: [],
      appendChild(n) {
        rootChildren.push(n);
      },
    },
    viewport: {
      scrollAndZoomIntoView() {},
    },
    createFrame: () => makeNode("FRAME"),
    createRectangle: () => makeNode("RECTANGLE"),
    createEllipse: () => makeNode("ELLIPSE"),
    createVector: () => makeNode("VECTOR"),
    createText: () => makeNode("TEXT"),
    createImage(bytes) {
      const hash = `img_${createdImages.length + 1}`;
      createdImages.push({ hash, byteLength: bytes.length });
      return { hash };
    },
    async listAvailableFontsAsync() {
      return [
        { fontName: { family: "Inter", style: "Bold" } },
        { fontName: { family: "Inter", style: "Regular" } },
      ];
    },
    async loadFontAsync() {},
  };

  // Minimal 1x1 PNG encoded as base64
  const tinyPngB64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  const snapshot = {
    format: "pixso-ae-snapshot",
    version: "0.2.0",
    projectName: "AE_Roundtrip_Test",
    timeSec: 1.0,
    fps: 25,
    assets: [
      {
        id: "img_still_1",
        fileName: "photo.png",
        base64: tinyPngB64,
        pixelWidth: 1,
        pixelHeight: 1,
        renderScale: 1,
        isVideoStill: false,
      },
      {
        id: "vid_still_1",
        fileName: "clip_still.png",
        base64: tinyPngB64,
        pixelWidth: 1,
        pixelHeight: 1,
        renderScale: 1,
        isVideoStill: true,
      },
    ],
    comps: [
      {
        id: "ae_comp_1",
        name: "Main_Motion",
        width: 1920,
        height: 1080,
        backgroundColor: { r: 0.08, g: 0.1, b: 0.14 },
        backgroundOpacity: 1,
        layers: [
          {
            id: "l_rect",
            name: "Rotated Card",
            kind: "shape",
            visible: true,
            x: 100,
            y: 120,
            width: 300,
            height: 200,
            rotation: 30,
            opacity: 90,
            blendMode: "NORMAL",
            labelColor: 3,
            primitive: "rect",
            cornerRadius: 16,
            fills: [
              {
                type: "linearGradient",
                opacity: 1,
                startPoint: [-150, 0],
                endPoint: [150, 0],
                stops: [
                  { position: 0, color: { r: 0.1, g: 0.4, b: 1 }, opacity: 1 },
                  { position: 1, color: { r: 0.0, g: 0.9, b: 0.7 }, opacity: 1 },
                ],
              },
            ],
            strokes: [{ color: { r: 1, g: 1, b: 1 }, opacity: 0.8, width: 2, dashPattern: [8, 4] }],
          },
          {
            id: "l_vec",
            name: "Orbit Path",
            kind: "shape",
            visible: true,
            x: 400,
            y: 300,
            width: 200,
            height: 100,
            rotation: 0,
            opacity: 100,
            blendMode: "NORMAL",
            labelColor: 11,
            primitive: "path",
            paths: svgPathToAEBeziers("M 0 100 C 60 0 140 0 200 100", 100, 50),
            fills: [],
            strokes: [{ color: { r: 1, g: 0.3, b: 0.2 }, opacity: 1, width: 3 }],
          },
          {
            id: "l_txt",
            name: "Headline",
            kind: "text",
            visible: true,
            x: 80,
            y: 60,
            width: 500,
            height: 64,
            rotation: 0,
            opacity: 100,
            blendMode: "NORMAL",
            labelColor: 2,
            text: {
              characters: "HELLO FROM AE",
              fontFamily: "Inter",
              fontStyle: "Bold",
              postScriptFont: "Inter-Bold",
              fontSize: 42,
              color: { r: 1, g: 1, b: 1 },
              opacity: 1,
              alignment: "LEFT",
              lineHeight: 50,
              tracking: 0,
              boxText: true,
              boxWidth: 500,
              boxHeight: 64,
            },
          },
          {
            id: "l_img",
            name: "Photo Layer",
            kind: "image",
            visible: true,
            x: 700,
            y: 120,
            width: 400,
            height: 300,
            rotation: 0,
            opacity: 100,
            blendMode: "NORMAL",
            labelColor: 9,
            assetId: "img_still_1",
          },
          {
            id: "l_vid",
            name: "Hero Video.mp4 [VIDEO STILL]",
            kind: "image",
            visible: true,
            x: 1150,
            y: 120,
            width: 640,
            height: 360,
            rotation: 0,
            opacity: 100,
            blendMode: "NORMAL",
            labelColor: 5,
            assetId: "vid_still_1",
          },
          {
            id: "l_pre",
            name: "SubComp",
            kind: "precomp",
            visible: true,
            x: 100,
            y: 600,
            width: 400,
            height: 200,
            rotation: 0,
            opacity: 100,
            blendMode: "NORMAL",
            labelColor: 6,
            comp: {
              id: "sub_1",
              name: "SubComp",
              width: 400,
              height: 200,
              backgroundColor: { r: 0, g: 0, b: 0 },
              backgroundOpacity: 0,
              layers: [
                {
                  id: "l_sub_ell",
                  name: "Dot",
                  kind: "shape",
                  visible: true,
                  x: 20,
                  y: 20,
                  width: 60,
                  height: 60,
                  rotation: 0,
                  opacity: 100,
                  blendMode: "NORMAL",
                  labelColor: 3,
                  primitive: "ellipse",
                  fills: [{ type: "solid", color: { r: 0, g: 1, b: 0.5 }, opacity: 1 }],
                  strokes: [],
                },
              ],
            },
          },
        ],
      },
    ],
  };

  try {
    const stats = await importAESnapshotToPixso(snapshot);
    assert.equal(stats.compCount, 1);
    assert.equal(stats.shapeCount, 3, "rect + vector + nested ellipse");
    assert.equal(stats.textCount, 1);
    assert.equal(stats.imageCount, 1);
    assert.equal(stats.videoStillCount, 1);
    assert.equal(stats.precompCount, 1);
    assert.equal(createdImages.length, 2, "Both PNG and video still decoded cleanly");
    assert.equal(
      createdImages[0].byteLength,
      Buffer.from(tinyPngB64, "base64").length,
      "1x1 PNG decoded to exact byte length"
    );
    assert.equal(rootChildren.length, 1, "Top-level comp frame added to page");
    assert.equal(rootChildren[0].children.length, 6, "All 6 top-level layers placed inside comp frame");

    const rectNode = rootChildren[0].children[0];
    assert.equal(rectNode.rotation, -30, "AE +30° CW converts to Pixso -30° CCW");
    assert.equal(rectNode.fills[0].type, "GRADIENT_LINEAR");

    const vecNode = rootChildren[0].children[1];
    assert.equal(vecNode.type, "VECTOR");
    assert.ok(vecNode.vectorPaths[0].data.includes("C "), "Cubic Bezier curve reconstructed");
  } finally {
    delete globalThis.pixso;
  }
});
