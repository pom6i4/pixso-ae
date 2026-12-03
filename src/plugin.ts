/**
 * plugin.ts — Pixso QuickJS sandbox controller for Pixso AE.
 *
 * Extracts frames, shapes, Bezier vector paths, strokes/dashes, gradients,
 * text layers, masks, effects, images, and nested precomps from Pixso
 * and sends a structured AEExportPackage to the UI for JSX/ZIP/AEUX generation.
 */

import { importAESnapshotToPixso } from "./pixso-importer";
import { svgPathToAEBeziers } from "./svg-to-bezier";
import type {
  AEAssetFile,
  AEBezierPath,
  AEBlendMode,
  AECompScene,
  AEEffect,
  AEExportOptions,
  AEExportPackage,
  AEFill,
  AELayerNode,
  AEPreflight,
  AEStroke,
  AETextData,
  ExportScope,
  FrameCandidate,
  PluginMessage,
  RGBColor,
  UIMessage,
} from "./types";

// ── Layer Tag Detection ──────────────────────────────────────────────────────

function hasTag(name: string | undefined, tag: string): boolean {
  const re = new RegExp(`(^|\\s)(#${tag}|\\[${tag}\\])(\\s|$)`, "i");
  return re.test(name || "");
}

function stripTags(name: string): string {
  return (name || "Layer")
    .replace(/\s*(#(ignore|guide|precomp|raster|null)|\[(ignore|guide|precomp|raster|null)\])/gi, "")
    .trim() || "Layer";
}

// ── Binary / String Helpers (QuickJS has no btoa/atob) ───────────────────────

const B64_CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function uint8ToBase64(bytes: Uint8Array): string {
  const len = bytes.length;
  let out = "";
  for (let i = 0; i < len; i += 3) {
    const b1 = bytes[i];
    const b2 = i + 1 < len ? bytes[i + 1] : 0;
    const b3 = i + 2 < len ? bytes[i + 2] : 0;
    const triplet = (b1 << 16) | (b2 << 8) | b3;
    out += B64_CHARS[(triplet >> 18) & 63];
    out += B64_CHARS[(triplet >> 12) & 63];
    out += i + 1 < len ? B64_CHARS[(triplet >> 6) & 63] : "=";
    out += i + 2 < len ? B64_CHARS[triplet & 63] : "=";
  }
  return out;
}

function parsePngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (
    bytes.length < 24 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return null;
  }
  const width =
    ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
  const height =
    ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
  return width > 0 && height > 0 ? { width, height } : null;
}

function sanitizeFileSlug(name: string): string {
  return (
    (name || "asset")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 36) || "asset"
  );
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function toRGB(c: any, fallback: RGBColor = { r: 0, g: 0, b: 0 }): RGBColor {
  if (!c) return fallback;
  return {
    r: round2(clamp01(c.r ?? 0)),
    g: round2(clamp01(c.g ?? 0)),
    b: round2(clamp01(c.b ?? 0)),
  };
}

function post(msg: PluginMessage): void {
  pixso.ui.postMessage(msg);
}

// ── Geometry & Transform Helpers ─────────────────────────────────────────────

function getNodeBounds(node: any): { x: number; y: number; width: number; height: number } {
  if (node.absoluteBoundingBox) {
    const b = node.absoluteBoundingBox;
    return {
      x: b.x ?? 0,
      y: b.y ?? 0,
      width: b.width ?? node.width ?? 0,
      height: b.height ?? node.height ?? 0,
    };
  }
  if (Array.isArray(node.absoluteTransform)) {
    const m = node.absoluteTransform;
    return {
      x: m[0]?.[2] ?? node.x ?? 0,
      y: m[1]?.[2] ?? node.y ?? 0,
      width: node.width ?? 0,
      height: node.height ?? 0,
    };
  }
  return {
    x: node.x ?? 0,
    y: node.y ?? 0,
    width: node.width ?? 0,
    height: node.height ?? 0,
  };
}

/**
 * Computes unrotated bounding box (x, y, width, height) and clockwise rotation (deg)
 * around the layer center, matching After Effects Position + Rotation semantics.
 */
function getNodePlacement(node: any): {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
} {
  const m = node.absoluteTransform;
  if (
    Array.isArray(m) &&
    Array.isArray(m[0]) &&
    Array.isArray(m[1]) &&
    typeof node.width === "number" &&
    typeof node.height === "number"
  ) {
    const a = m[0][0] ?? 1;
    const c = m[0][1] ?? 0;
    const tx = m[0][2] ?? 0;
    const b = m[1][0] ?? 0;
    const d = m[1][1] ?? 1;
    const ty = m[1][2] ?? 0;

    const rotDeg = (Math.atan2(b, a) * 180) / Math.PI;
    const w = node.width;
    const h = node.height;
    const cx = tx + a * (w / 2) + c * (h / 2);
    const cy = ty + b * (w / 2) + d * (h / 2);
    return {
      x: round2(cx - w / 2),
      y: round2(cy - h / 2),
      width: round2(w),
      height: round2(h),
      rotation: Math.abs(rotDeg) >= 0.05 ? round2(rotDeg) : 0,
    };
  }
  const b = getNodeBounds(node);
  return {
    x: round2(b.x),
    y: round2(b.y),
    width: round2(b.width),
    height: round2(b.height),
    rotation: 0,
  };
}

// ── Paint, Stroke, Blend Mode & Effects Extraction ───────────────────────────

function getVisiblePaints(paints: any): any[] {
  if (!Array.isArray(paints)) return [];
  return paints.filter((p) => p && p.visible !== false);
}

function mapBlendMode(raw: string | undefined): AEBlendMode {
  switch (raw) {
    case "MULTIPLY":
    case "SCREEN":
    case "OVERLAY":
    case "DARKEN":
    case "LIGHTEN":
    case "COLOR_DODGE":
    case "COLOR_BURN":
    case "HARD_LIGHT":
    case "SOFT_LIGHT":
    case "DIFFERENCE":
    case "EXCLUSION":
    case "HUE":
    case "SATURATION":
    case "COLOR":
    case "LUMINOSITY":
      return raw;
    default:
      return "NORMAL";
  }
}

/**
 * Inverts Figma/Pixso gradientTransform to compute startPoint & endPoint
 * in layer-local coordinates centered at (0, 0).
 */
function extractGradientEndpoints(
  transform: any,
  width: number,
  height: number,
  isRadial: boolean
): { startPoint: [number, number]; endPoint: [number, number] } {
  const hw = width / 2;
  const hh = height / 2;
  if (
    !Array.isArray(transform) ||
    !Array.isArray(transform[0]) ||
    !Array.isArray(transform[1])
  ) {
    return isRadial
      ? { startPoint: [0, 0], endPoint: [round2(hw), 0] }
      : { startPoint: [round2(-hw), 0], endPoint: [round2(hw), 0] };
  }

  const a = transform[0][0] ?? 1;
  const c = transform[0][1] ?? 0;
  const tx = transform[0][2] ?? 0;
  const b = transform[1][0] ?? 0;
  const d = transform[1][1] ?? 1;
  const ty = transform[1][2] ?? 0;

  const det = a * d - b * c;
  if (Math.abs(det) < 1e-6) {
    return { startPoint: [round2(-hw), 0], endPoint: [round2(hw), 0] };
  }

  // Inverse of [[a, c, tx], [b, d, ty]] maps gradient space (gx, gy) -> UV [0..1]
  const inv = (gx: number, gy: number): [number, number] => {
    const dx = gx - tx;
    const dy = gy - ty;
    const u = (d * dx - c * dy) / det;
    const v = (-b * dx + a * dy) / det;
    return [round2((u - 0.5) * width), round2((v - 0.5) * height)];
  };

  if (isRadial) {
    return { startPoint: inv(0.5, 0.5), endPoint: inv(1, 0.5) };
  }
  return { startPoint: inv(0, 0.5), endPoint: inv(1, 0.5) };
}

function extractFills(node: any, width: number, height: number): AEFill[] {
  const visible = getVisiblePaints(node.fills);
  const fills: AEFill[] = [];

  for (const p of visible) {
    if (p.type === "SOLID" && p.color) {
      fills.push({
        type: "solid",
        color: toRGB(p.color),
        opacity: round2(clamp01(p.opacity ?? 1)),
      });
    } else if (
      (p.type === "GRADIENT_LINEAR" || p.type === "GRADIENT_RADIAL") &&
      Array.isArray(p.gradientStops) &&
      p.gradientStops.length >= 2
    ) {
      const isRadial = p.type === "GRADIENT_RADIAL";
      const pts = extractGradientEndpoints(p.gradientTransform, width, height, isRadial);
      fills.push({
        type: isRadial ? "radialGradient" : "linearGradient",
        opacity: round2(clamp01(p.opacity ?? 1)),
        startPoint: pts.startPoint,
        endPoint: pts.endPoint,
        stops: p.gradientStops.map((s: any) => ({
          position: round2(clamp01(s.position ?? 0)),
          color: toRGB(s.color),
          opacity: round2(clamp01((s.color?.a ?? 1) * (p.opacity ?? 1))),
        })),
      });
    }
  }

  return fills;
}

function extractStrokes(node: any): AEStroke[] {
  const visible = getVisiblePaints(node.strokes);
  const weight = typeof node.strokeWeight === "number" ? node.strokeWeight : 0;
  if (visible.length === 0 || weight <= 0) return [];

  const capRaw = String(node.strokeCap || "NONE").toUpperCase();
  const lineCap: AEStroke["lineCap"] =
    capRaw === "ROUND" ? "round" : capRaw === "SQUARE" ? "square" : "butt";

  const joinRaw = String(node.strokeJoin || "MITER").toUpperCase();
  const lineJoin: AEStroke["lineJoin"] =
    joinRaw === "ROUND" ? "round" : joinRaw === "BEVEL" ? "bevel" : "miter";

  const dashPattern =
    Array.isArray(node.dashPattern) && node.dashPattern.length > 0
      ? node.dashPattern.map((n: any) => round2(Number(n) || 0)).filter((n: number) => n > 0)
      : undefined;

  const strokes: AEStroke[] = [];
  for (const p of visible) {
    if (p.type === "SOLID" && p.color) {
      strokes.push({
        color: toRGB(p.color),
        opacity: round2(clamp01(p.opacity ?? 1)),
        width: round2(weight),
        lineCap,
        lineJoin,
        dashPattern: dashPattern && dashPattern.length > 0 ? dashPattern : undefined,
      });
    }
  }
  return strokes;
}

function extractImagePaint(node: any): any | null {
  const vis = getVisiblePaints(node.fills);
  for (let i = vis.length - 1; i >= 0; i--) {
    if (vis[i].type === "IMAGE" && typeof vis[i].imageHash === "string" && vis[i].imageHash) {
      return vis[i];
    }
  }
  return null;
}

function extractImageFillHash(node: any): string | null {
  const p = extractImagePaint(node);
  return p ? p.imageHash : null;
}

function hasImageFill(node: any): boolean {
  return extractImageFillHash(node) !== null;
}

function hasVideoFill(node: any): boolean {
  return getVisiblePaints(node.fills).some((p) => p.type === "VIDEO");
}

function parseJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = bytes[i + 1];
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const h = (bytes[i + 5] << 8) | bytes[i + 6];
      const w = (bytes[i + 7] << 8) | bytes[i + 8];
      return w > 0 && h > 0 ? { width: w, height: h } : null;
    }
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
    if (segLen < 2) break;
    i += 2 + segLen;
  }
  return null;
}

function detectMimeAndExt(bytes: Uint8Array): { mime: string; ext: string } {
  if (bytes.length >= 4) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return { mime: "image/jpeg", ext: "jpg" };
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return { mime: "image/png", ext: "png" };
    }
  }
  return { mime: "image/png", ext: "png" };
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout (${ms}ms) on ${label}`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function hasMultiStopGradient(fills: AEFill[]): boolean {
  return fills.some(
    (f) =>
      (f.type === "linearGradient" || f.type === "radialGradient") &&
      Array.isArray(f.stops) &&
      f.stops.length > 2
  );
}

function extractEffects(node: any): AEEffect[] | undefined {
  if (!Array.isArray(node.effects)) return undefined;
  const out: AEEffect[] = [];

  for (const e of node.effects) {
    if (!e || e.visible === false) continue;
    if (e.type === "DROP_SHADOW") {
      const ox = e.offset?.x ?? 0;
      const oy = e.offset?.y ?? 4;
      const dist = Math.hypot(ox, oy);
      // AE Drop Shadow Direction: 0° = up, 90° = right, 180° = down
      let dir = (Math.atan2(ox, -oy) * 180) / Math.PI;
      if (dir < 0) dir += 360;
      out.push({
        type: "dropShadow",
        color: toRGB(e.color),
        opacity: round2(clamp01(e.color?.a ?? 0.35)),
        distance: round2(dist),
        direction: round2(dir),
        softness: round2(e.radius ?? 6),
      });
    } else if (e.type === "LAYER_BLUR") {
      out.push({
        type: "gaussianBlur",
        blurriness: round2(e.radius ?? 8),
      });
    }
  }

  return out.length > 0 ? out : undefined;
}

function getCornerRadius(node: any): number | undefined {
  if (typeof node.cornerRadius === "number" && node.cornerRadius > 0) {
    return round2(node.cornerRadius);
  }
  const corners = [
    node.topLeftRadius,
    node.topRightRadius,
    node.bottomRightRadius,
    node.bottomLeftRadius,
  ].filter((v) => typeof v === "number" && v > 0);
  if (corners.length > 0) {
    return round2(corners.reduce((a, b) => a + b, 0) / corners.length);
  }
  return undefined;
}

function hasMixedCornerRadii(node: any): boolean {
  if (typeof node.cornerRadius === "number") return false;
  const arr = [
    node.topLeftRadius ?? 0,
    node.topRightRadius ?? 0,
    node.bottomRightRadius ?? 0,
    node.bottomLeftRadius ?? 0,
  ];
  return new Set(arr).size > 1;
}

// ── AE Label Color Heuristics (0..16) ────────────────────────────────────────

function pickLabelColor(
  kind: AELayerNode["kind"],
  name: string,
  isGuide: boolean,
  enabled: boolean
): number {
  if (!enabled) return 0;
  if (isGuide) return 7; // Sea Foam
  const lower = (name || "").toLowerCase();
  if (/^(01_)?(bg|background|grid|map)/.test(lower)) return 8; // Blue
  if (/^(02_)?(zone|radii|radius|sector)/.test(lower)) return 3; // Aqua
  if (/^(03_)?(path|route|arrow|track|line)/.test(lower)) return 11; // Orange
  if (/^(04_)?(unit|icon|asset|object)/.test(lower)) return 9; // Green
  if (/^(05_)?(callout|ui|frame|target|badge)/.test(lower)) return 10; // Purple
  if (/^(06_)?(hud|title|legend|label|text)/.test(lower)) return 2; // Yellow

  switch (kind) {
    case "null":
      return 1; // Red
    case "text":
      return 2; // Yellow
    case "image":
      return 5; // Lavender
    case "precomp":
      return 6; // Peach
    case "solid":
      return 8; // Blue
    case "shape":
    default:
      return 14; // Cyan
  }
}

// ── Text Extraction ──────────────────────────────────────────────────────────

function buildPostScriptFont(family: string, style: string): string {
  const fam = (family || "Arial").replace(/\s+/g, "");
  const st = (style || "Regular").replace(/\s+/g, "");
  if (!st || st.toLowerCase() === "regular") return `${fam}-Regular`;
  return `${fam}-${st}`;
}

function extractTextData(
  node: any,
  width: number,
  height: number,
  fontSet: Set<string>
): AETextData {
  let characters = typeof node.characters === "string" ? node.characters : "";
  const textCase = typeof node.textCase === "string" ? node.textCase : undefined;
  if (textCase === "UPPER") characters = characters.toUpperCase();
  else if (textCase === "LOWER") characters = characters.toLowerCase();

  let fontFamily = "Inter";
  let fontStyle = "Regular";
  if (node.fontName && typeof node.fontName === "object" && node.fontName.family) {
    fontFamily = node.fontName.family;
    fontStyle = node.fontName.style || "Regular";
  } else if (typeof node.getRangeFontName === "function" && characters.length > 0) {
    try {
      const fn = node.getRangeFontName(0, 1);
      if (fn && typeof fn === "object" && fn.family) {
        fontFamily = fn.family;
        fontStyle = fn.style || "Regular";
      }
    } catch {
      // keep fallback
    }
  }
  fontSet.add(`${fontFamily} ${fontStyle}`.trim());

  let fontSize = 18;
  if (typeof node.fontSize === "number" && node.fontSize > 0) {
    fontSize = node.fontSize;
  } else if (typeof node.getRangeFontSize === "function" && characters.length > 0) {
    try {
      const fs = node.getRangeFontSize(0, 1);
      if (typeof fs === "number" && fs > 0) fontSize = fs;
    } catch {
      // keep fallback
    }
  }

  let color: RGBColor = { r: 1, g: 1, b: 1 };
  let opacity = 1;
  const fills = extractFills(node, width, height);
  if (fills.length > 0 && fills[fills.length - 1].color) {
    color = fills[fills.length - 1].color!;
    opacity = fills[fills.length - 1].opacity;
  } else if (typeof node.getRangeFills === "function" && characters.length > 0) {
    try {
      const rf = node.getRangeFills(0, 1);
      const vis = getVisiblePaints(rf);
      if (vis.length > 0 && vis[0].color) {
        color = toRGB(vis[0].color);
        opacity = round2(clamp01(vis[0].opacity ?? 1));
      }
    } catch {
      // ignore
    }
  }

  const alignRaw = String(node.textAlignHorizontal || "LEFT").toUpperCase();
  const alignment: AETextData["alignment"] =
    alignRaw === "CENTER"
      ? "CENTER"
      : alignRaw === "RIGHT"
        ? "RIGHT"
        : alignRaw === "JUSTIFIED"
          ? "JUSTIFY"
          : "LEFT";

  let lineHeight: number | undefined;
  const lh = node.lineHeight;
  if (lh && typeof lh === "object") {
    if (lh.unit === "PIXELS" && typeof lh.value === "number" && lh.value > 0) {
      lineHeight = round2(lh.value);
    } else if (lh.unit === "PERCENT" && typeof lh.value === "number" && lh.value > 0) {
      lineHeight = round2((fontSize * lh.value) / 100);
    }
  }

  let tracking: number | undefined;
  const ls = node.letterSpacing;
  if (ls && typeof ls === "object" && typeof ls.value === "number" && ls.value !== 0) {
    if (ls.unit === "PERCENT") {
      // 1% of em = 10 tracking units in AE (1000 units = 1 em)
      tracking = Math.round(ls.value * 10);
    } else if (ls.unit === "PIXELS") {
      tracking = Math.round((ls.value / fontSize) * 1000);
    }
  }

  const autoResize = String(node.textAutoResize || "NONE");
  const isMultiline = characters.includes("\n");
  const boxText = autoResize === "HEIGHT" || autoResize === "NONE" || isMultiline;

  return {
    characters,
    fontFamily,
    fontStyle,
    postScriptFont: buildPostScriptFont(fontFamily, fontStyle),
    fontSize: round2(fontSize),
    color,
    opacity,
    alignment,
    lineHeight,
    tracking,
    boxText,
    boxWidth: round2(Math.max(width, 20)),
    boxHeight: round2(height > 0 ? height : fontSize * 1.4),
  };
}

// ── Vector Path Extraction ───────────────────────────────────────────────────

function extractVectorPaths(node: any, width: number, height: number): AEBezierPath[] {
  const out: AEBezierPath[] = [];
  const cx = width / 2;
  const cy = height / 2;

  if (Array.isArray(node.vectorPaths) && node.vectorPaths.length > 0) {
    for (const vp of node.vectorPaths) {
      if (vp && typeof vp.data === "string" && vp.data.trim()) {
        const rule = vp.windingRule === "EVENODD" ? "EVENODD" : "NONZERO";
        const parsed = svgPathToAEBeziers(vp.data, cx, cy, rule);
        out.push(...parsed);
      }
    }
  }
  return out;
}

// ── Frame Discovery & Preflight ──────────────────────────────────────────────

const COMP_CONTAINER_TYPES = new Set([
  "FRAME",
  "COMPONENT",
  "COMPONENT_SET",
  "INSTANCE",
  "SECTION",
]);

function countDescendantLayers(node: any): number {
  let count = 0;
  const walk = (n: any) => {
    if (!n || n.visible === false || hasTag(n.name, "ignore")) return;
    count++;
    if (Array.isArray(n.children)) {
      for (const ch of n.children) walk(ch);
    }
  };
  if (Array.isArray(node.children)) {
    for (const ch of node.children) walk(ch);
  }
  return count;
}

function collectPageFrames(page: any, selSet: Set<string>): FrameCandidate[] {
  const frames: FrameCandidate[] = [];
  for (const ch of page.children || []) {
    if (ch.visible === false) continue;
    if (!COMP_CONTAINER_TYPES.has(ch.type)) continue;
    const b = getNodeBounds(ch);
    if (b.width < 10 || b.height < 10) continue;
    frames.push({
      id: ch.id,
      name: ch.name || "Untitled Comp",
      type: ch.type,
      width: Math.round(b.width),
      height: Math.round(b.height),
      x: Math.round(b.x),
      y: Math.round(b.y),
      selected: selSet.has(ch.id),
      pageId: page.id,
      pageName: page.name || "Page",
      layerCount: countDescendantLayers(ch),
    });
  }
  return frames.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 120) return a.y - b.y;
    return a.x - b.x;
  });
}

function scanPreflight(roots: any[]): AEPreflight {
  const fonts = new Set<string>();
  let vectorCount = 0;
  let textCount = 0;
  let imageCount = 0;
  let maskCount = 0;
  let precompTagCount = 0;
  let rasterTagCount = 0;
  let guideTagCount = 0;
  let nullTagCount = 0;
  let ignoredCount = 0;

  const walk = (n: any) => {
    if (!n || n.visible === false) return;
    if (hasTag(n.name, "ignore")) {
      ignoredCount++;
      return;
    }
    if (hasTag(n.name, "guide")) guideTagCount++;
    if (hasTag(n.name, "precomp")) precompTagCount++;
    if (hasTag(n.name, "raster")) rasterTagCount++;
    if (hasTag(n.name, "null")) nullTagCount++;
    if (n.isMask === true) maskCount++;

    if (n.type === "TEXT") {
      textCount++;
      if (n.fontName && typeof n.fontName === "object" && n.fontName.family) {
        fonts.add(`${n.fontName.family} ${n.fontName.style || "Regular"}`.trim());
      }
      return;
    }

    if (hasImageFill(n)) {
      imageCount++;
    } else if (
      n.type === "RECTANGLE" ||
      n.type === "ELLIPSE" ||
      n.type === "LINE" ||
      n.type === "POLYGON" ||
      n.type === "STAR" ||
      n.type === "VECTOR" ||
      n.type === "BOOLEAN_OPERATION"
    ) {
      vectorCount++;
    }

    if (Array.isArray(n.children)) {
      for (const ch of n.children) walk(ch);
    }
  };

  for (const r of roots) walk(r);

  return {
    fonts: Array.from(fonts).sort(),
    vectorCount,
    textCount,
    imageCount,
    maskCount,
    precompTagCount,
    rasterTagCount,
    guideTagCount,
    nullTagCount,
    ignoredCount,
  };
}

let activeScope: ExportScope = "currentPage";
let suppressPageEvents = false;

function sendFrames(scope: ExportScope = activeScope): void {
  activeScope = scope;
  const currentPage = pixso.currentPage;
  const allPages: any[] = Array.isArray(pixso.root?.children)
    ? pixso.root.children
    : [currentPage];
  const selSet = new Set<string>((currentPage.selection || []).map((n: any) => n.id));

  const frames: FrameCandidate[] = [];
  const rawRoots: any[] = [];

  if (scope === "allPages") {
    for (const pg of allPages) {
      const pgSel = pg.id === currentPage.id ? selSet : new Set<string>();
      frames.push(...collectPageFrames(pg, pgSel));
      for (const ch of pg.children || []) {
        if (ch.visible !== false && COMP_CONTAINER_TYPES.has(ch.type)) rawRoots.push(ch);
      }
    }
  } else {
    frames.push(...collectPageFrames(currentPage, selSet));
    for (const ch of currentPage.children || []) {
      if (ch.visible !== false && COMP_CONTAINER_TYPES.has(ch.type)) rawRoots.push(ch);
    }
  }

  post({
    kind: "frames",
    pageName: currentPage.name || "Page 1",
    pageCount: allPages.length,
    scope,
    fileName: (pixso.root && pixso.root.name) || currentPage.name || "Pixso_Scene",
    frames,
    selectionIds: Array.from(selSet),
    preflight: scanPreflight(rawRoots),
  });
}

// ── Scene Tree Extraction ────────────────────────────────────────────────────

interface ExtractContext {
  options: AEExportOptions;
  assets: AEAssetFile[];
  imageHashCache: Map<string, AEAssetFile>;
  assetSeq: number;
  idSeq: number;
  fontSet: Set<string>;
  stats: AEExportPackage["stats"];
}

function nextId(ctx: ExtractContext, prefix: string): string {
  ctx.idSeq += 1;
  return `${prefix}_${ctx.idSeq}`;
}

async function extractImageHashToAsset(
  node: any,
  imageHash: string,
  ctx: ExtractContext
): Promise<AEAssetFile | null> {
  const cached = ctx.imageHashCache.get(imageHash);
  if (cached) return cached;

  try {
    const img = pixso.getImageByHash(imageHash);
    if (!img) return null;
    const bytes: Uint8Array = await withTimeout(
      img.getBytesAsync(),
      8000,
      `getImageByHash(${node.name})`
    );
    if (!bytes || bytes.length === 0) return null;
    const { mime, ext } = detectMimeAndExt(bytes);
    const dims = ext === "png" ? parsePngDimensions(bytes) : parseJpegDimensions(bytes);
    // Guard against aspect-ratio distortion: if Pixso crops/covers the image to a different aspect ratio,
    // reject the raw-hash fast path so the caller falls back to exportAsync (preserving exact visual crop).
    if (dims && node.width > 0 && node.height > 0) {
      const imgAspect = dims.width / dims.height;
      const nodeAspect = node.width / node.height;
      if (Math.abs(imgAspect - nodeAspect) / Math.max(imgAspect, nodeAspect) > 0.03) {
        return null;
      }
    }
    ctx.assetSeq += 1;
    const seqStr = String(ctx.assetSeq).padStart(3, "0");
    const slug = sanitizeFileSlug(stripTags(node.name || "image"));
    const asset: AEAssetFile = {
      id: `asset_${seqStr}`,
      fileName: `img_${seqStr}_${slug}.${ext}`,
      base64: uint8ToBase64(bytes),
      mimeType: mime,
      pixelWidth: dims ? dims.width : Math.round(node.width || 100),
      pixelHeight: dims ? dims.height : Math.round(node.height || 100),
      renderScale: 1,
    };
    ctx.assets.push(asset);
    ctx.imageHashCache.set(imageHash, asset);
    return asset;
  } catch (err) {
    console.warn("[pixso-ae] getImageByHash failed for", node.name, err);
    return null;
  }
}

async function rasterizeNodeToAsset(
  node: any,
  ctx: ExtractContext,
  scaleOverride?: number
): Promise<AEAssetFile | null> {
  let scale = scaleOverride ?? ctx.options.rasterScale;
  const maxDim = Math.max(node.width || 1, node.height || 1);
  // Clamp export scale so WebGL canvas stays safely below 4096px in Pixso
  if (maxDim * scale > 4000) {
    scale = Math.max(0.5, Math.floor((4000 / maxDim) * 10) / 10);
  }
  try {
    const bytes: Uint8Array = await withTimeout(
      node.exportAsync({
        format: "PNG",
        constraint: { type: "SCALE", value: scale },
      }),
      10000,
      `exportAsync(${node.name})`
    );
    if (!bytes || bytes.length === 0) return null;
    const dims = parsePngDimensions(bytes);
    ctx.assetSeq += 1;
    const seqStr = String(ctx.assetSeq).padStart(3, "0");
    const slug = sanitizeFileSlug(stripTags(node.name || "layer"));
    const asset: AEAssetFile = {
      id: `asset_${seqStr}`,
      fileName: `img_${seqStr}_${slug}.png`,
      base64: uint8ToBase64(bytes),
      mimeType: "image/png",
      pixelWidth: dims ? dims.width : Math.round((node.width || 100) * scale),
      pixelHeight: dims ? dims.height : Math.round((node.height || 100) * scale),
      renderScale: scale,
    };
    ctx.assets.push(asset);
    return asset;
  } catch (err) {
    console.warn("[pixso-ae] exportAsync PNG failed for", node.name, err);
    return null;
  }
}

async function extractChildrenIntoComp(
  container: any,
  compOriginX: number,
  compOriginY: number,
  parentNullId: string | undefined,
  outLayers: AELayerNode[],
  ctx: ExtractContext
): Promise<void> {
  const children: any[] = Array.isArray(container.children) ? container.children : [];
  let activeMaskId: string | undefined;

  for (const child of children) {
    if (!child || child.visible === false) continue;

    if (hasTag(child.name, "ignore")) {
      ctx.stats.ignoredCount += 1;
      continue;
    }

    const isGuide = hasTag(child.name, "guide");
    const forcePrecomp = hasTag(child.name, "precomp");
    const forceRaster = hasTag(child.name, "raster");
    const forceNull = hasTag(child.name, "null");
    const cleanName = stripTags(child.name || child.type);
    const placement = getNodePlacement(child);
    const localX = round2(placement.x - compOriginX);
    const localY = round2(placement.y - compOriginY);
    const opacity = round2(clamp01(child.opacity ?? 1) * 100);
    const blendMode = mapBlendMode(child.blendMode);
    const effects = extractEffects(child);

    if (isGuide) ctx.stats.guideCount += 1;

    // 1. Explicit #null tag -> Null Object controller
    if (forceNull) {
      const nullLayer: AELayerNode = {
        id: nextId(ctx, "null"),
        name: cleanName,
        kind: "null",
        visible: true,
        x: localX,
        y: localY,
        width: Math.max(10, placement.width),
        height: Math.max(10, placement.height),
        rotation: placement.rotation,
        opacity,
        blendMode: "NORMAL",
        labelColor: pickLabelColor("null", cleanName, isGuide, ctx.options.colorCodeLabels),
        isGuide,
        parentId: parentNullId,
      };
      outLayers.push(nullLayer);
      ctx.stats.nullCount += 1;
      ctx.stats.layerCount += 1;
      continue;
    }

    // 2. Explicit #raster, Image fill, or Video fill -> PNG/JPG footage asset
    const imgPaint = extractImagePaint(child);
    const imgHash = imgPaint ? imgPaint.imageHash : null;
    const isVideo = hasVideoFill(child);
    if (forceRaster || imgHash || isVideo) {
      // Fast path: raw bytes via getImageByHash only for uncropped, unrounded, unstroked RECTANGLEs
      // whose aspect ratio matches the source image (otherwise exportAsync preserves exact crop/mask/shape).
      let asset: AEAssetFile | null = null;
      const scaleMode = String(imgPaint?.scaleMode || "FILL").toUpperCase();
      const isSimpleRect =
        child.type === "RECTANGLE" &&
        (getCornerRadius(child) ?? 0) === 0 &&
        extractStrokes(child).length === 0 &&
        scaleMode !== "CROP" &&
        scaleMode !== "TILE" &&
        (!Array.isArray(child.children) || child.children.length === 0);

      if (!forceRaster && !isVideo && imgHash && isSimpleRect) {
        asset = await extractImageHashToAsset(child, imgHash, ctx);
      }
      if (!asset) {
        asset = await rasterizeNodeToAsset(child, ctx);
      }
      if (asset) {
        const imgLayer: AELayerNode = {
          id: nextId(ctx, "img"),
          name: isVideo ? `[VIDEO POSTER] ${cleanName}` : cleanName,
          kind: "image",
          visible: true,
          x: localX,
          y: localY,
          width: placement.width,
          height: placement.height,
          rotation: placement.rotation,
          opacity,
          blendMode,
          labelColor: pickLabelColor("image", cleanName, isGuide, ctx.options.colorCodeLabels),
          isGuide,
          matteLayerId: activeMaskId,
          parentId: parentNullId,
          effects,
          assetId: asset.id,
          renderScale: asset.renderScale,
        };
        outLayers.push(imgLayer);
        ctx.stats.imageCount += 1;
        ctx.stats.layerCount += 1;
      }
      continue;
    }

    // 3. Text layer
    if (child.type === "TEXT") {
      const textData = extractTextData(child, placement.width, placement.height, ctx.fontSet);
      const txtLayer: AELayerNode = {
        id: nextId(ctx, "txt"),
        name: cleanName,
        kind: "text",
        visible: true,
        x: localX,
        y: localY,
        width: placement.width,
        height: placement.height,
        rotation: placement.rotation,
        opacity: round2(opacity * textData.opacity),
        blendMode,
        labelColor: pickLabelColor("text", cleanName, isGuide, ctx.options.colorCodeLabels),
        isGuide,
        matteLayerId: activeMaskId,
        parentId: parentNullId,
        effects,
        text: textData,
      };
      outLayers.push(txtLayer);
      ctx.stats.textCount += 1;
      ctx.stats.layerCount += 1;
      continue;
    }

    // 4. Nested containers: GROUP, FRAME, COMPONENT, INSTANCE, SECTION
    const isContainer =
      child.type === "GROUP" ||
      child.type === "FRAME" ||
      child.type === "COMPONENT" ||
      child.type === "INSTANCE" ||
      child.type === "SECTION";

    if (isContainer) {
      const hasKids = Array.isArray(child.children) && child.children.length > 0;
      const fills = extractFills(child, placement.width, placement.height);
      const strokes = extractStrokes(child);
      const hasVisualFrame = fills.length > 0 || strokes.length > 0;

      // Empty frame with fill/stroke -> emit as regular Shape Layer
      if (!hasKids) {
        if (hasVisualFrame) {
          const shapeLayer: AELayerNode = {
            id: nextId(ctx, "shp"),
            name: cleanName,
            kind: "shape",
            visible: true,
            x: localX,
            y: localY,
            width: placement.width,
            height: placement.height,
            rotation: placement.rotation,
            opacity,
            blendMode,
            labelColor: pickLabelColor("shape", cleanName, isGuide, ctx.options.colorCodeLabels),
            isGuide,
            isMask: child.isMask === true,
            matteLayerId: child.isMask === true ? undefined : activeMaskId,
            parentId: parentNullId,
            effects,
            primitive: "rect",
            cornerRadius: getCornerRadius(child),
            fills,
            strokes,
          };
          if (child.isMask === true) {
            activeMaskId = shapeLayer.id;
            ctx.stats.maskCount += 1;
          }
          outLayers.push(shapeLayer);
          ctx.stats.shapeCount += 1;
          ctx.stats.layerCount += 1;
        }
        continue;
      }

      const shouldPrecomp =
        forcePrecomp ||
        child.clipsContent === true ||
        ctx.options.groupMode === "precomp";

      if (shouldPrecomp) {
        const subLayers: AELayerNode[] = [];
        // If precomp frame has its own fill/stroke, put it as bottom shape inside precomp
        if (hasVisualFrame) {
          subLayers.push({
            id: nextId(ctx, "shp"),
            name: `${cleanName} BG`,
            kind: "shape",
            visible: true,
            x: 0,
            y: 0,
            width: placement.width,
            height: placement.height,
            rotation: 0,
            opacity: 100,
            blendMode: "NORMAL",
            labelColor: pickLabelColor("shape", "bg", false, ctx.options.colorCodeLabels),
            primitive: "rect",
            cornerRadius: getCornerRadius(child),
            fills,
            strokes,
          });
          ctx.stats.shapeCount += 1;
          ctx.stats.layerCount += 1;
        }

        await extractChildrenIntoComp(
          child,
          placement.x,
          placement.y,
          undefined,
          subLayers,
          ctx
        );

        const subComp: AECompScene = {
          id: nextId(ctx, "comp"),
          name: cleanName,
          width: Math.max(4, Math.round(placement.width)),
          height: Math.max(4, Math.round(placement.height)),
          backgroundColor: { r: 0, g: 0, b: 0 },
          backgroundOpacity: 0,
          layers: subLayers,
        };

        const precompLayer: AELayerNode = {
          id: nextId(ctx, "pre"),
          name: cleanName,
          kind: "precomp",
          visible: true,
          x: localX,
          y: localY,
          width: placement.width,
          height: placement.height,
          rotation: placement.rotation,
          opacity,
          blendMode,
          labelColor: pickLabelColor("precomp", cleanName, isGuide, ctx.options.colorCodeLabels),
          isGuide,
          matteLayerId: activeMaskId,
          parentId: parentNullId,
          effects,
          comp: subComp,
        };
        outLayers.push(precompLayer);
        ctx.stats.precompCount += 1;
        ctx.stats.layerCount += 1;
        continue;
      }

      // Group mode = "null" or "flatten"
      let groupNullId = parentNullId;
      if (ctx.options.groupMode === "null") {
        const nullLayer: AELayerNode = {
          id: nextId(ctx, "null"),
          name: `[GRP] ${cleanName}`,
          kind: "null",
          visible: true,
          x: localX,
          y: localY,
          width: Math.max(10, placement.width),
          height: Math.max(10, placement.height),
          rotation: placement.rotation,
          opacity,
          blendMode: "NORMAL",
          labelColor: pickLabelColor("null", cleanName, isGuide, ctx.options.colorCodeLabels),
          isGuide,
          parentId: parentNullId,
        };
        outLayers.push(nullLayer);
        groupNullId = nullLayer.id;
        ctx.stats.nullCount += 1;
        ctx.stats.layerCount += 1;
      }

      if (hasVisualFrame) {
        const bgShape: AELayerNode = {
          id: nextId(ctx, "shp"),
          name: `${cleanName} BG`,
          kind: "shape",
          visible: true,
          x: localX,
          y: localY,
          width: placement.width,
          height: placement.height,
          rotation: placement.rotation,
          opacity,
          blendMode,
          labelColor: pickLabelColor("shape", cleanName, isGuide, ctx.options.colorCodeLabels),
          isGuide,
          matteLayerId: activeMaskId,
          parentId: groupNullId,
          effects,
          primitive: "rect",
          cornerRadius: getCornerRadius(child),
          fills,
          strokes,
        };
        outLayers.push(bgShape);
        ctx.stats.shapeCount += 1;
        ctx.stats.layerCount += 1;
      }

      await extractChildrenIntoComp(
        child,
        compOriginX,
        compOriginY,
        groupNullId,
        outLayers,
        ctx
      );
      continue;
    }

    // 5. Vector & primitive shape layers
    const fills = extractFills(child, placement.width, placement.height);
    const strokes = extractStrokes(child);

    // Optional raster fallback for complex multi-stop gradients
    if (
      ctx.options.rasterizeComplexGradients &&
      hasMultiStopGradient(fills) &&
      child.isMask !== true
    ) {
      const asset = await rasterizeNodeToAsset(child, ctx);
      if (asset) {
        outLayers.push({
          id: nextId(ctx, "img"),
          name: cleanName,
          kind: "image",
          visible: true,
          x: localX,
          y: localY,
          width: placement.width,
          height: placement.height,
          rotation: placement.rotation,
          opacity,
          blendMode,
          labelColor: pickLabelColor("image", cleanName, isGuide, ctx.options.colorCodeLabels),
          isGuide,
          matteLayerId: activeMaskId,
          parentId: parentNullId,
          effects,
          assetId: asset.id,
          renderScale: asset.renderScale,
        });
        ctx.stats.imageCount += 1;
        ctx.stats.layerCount += 1;
        continue;
      }
    }

    let primitive: AELayerNode["primitive"] = "path";
    let paths: AEBezierPath[] | undefined;
    let cornerRadius: number | undefined;
    let pointCount: number | undefined;
    let innerRadiusRatio: number | undefined;

    if (child.type === "RECTANGLE") {
      if (hasMixedCornerRadii(child)) {
        paths = extractVectorPaths(child, placement.width, placement.height);
        primitive = paths.length > 0 ? "path" : "rect";
      } else {
        primitive = "rect";
        cornerRadius = getCornerRadius(child);
      }
    } else if (child.type === "ELLIPSE") {
      const arc = child.arcData;
      const isPartialArc =
        arc &&
        (Math.abs((arc.endingAngle ?? Math.PI * 2) - (arc.startingAngle ?? 0)) <
          Math.PI * 1.99 ||
          (arc.innerRadius ?? 0) > 0.001);
      if (isPartialArc) {
        paths = extractVectorPaths(child, placement.width, placement.height);
        primitive = paths.length > 0 ? "path" : "ellipse";
      } else {
        primitive = "ellipse";
      }
    } else if (child.type === "LINE") {
      primitive = "line";
    } else if (child.type === "POLYGON") {
      primitive = "polygon";
      pointCount = typeof child.pointCount === "number" ? child.pointCount : 3;
    } else if (child.type === "STAR") {
      primitive = "star";
      pointCount = typeof child.pointCount === "number" ? child.pointCount : 5;
      innerRadiusRatio =
        typeof child.innerRadius === "number" ? round2(child.innerRadius) : 0.38;
    } else {
      // VECTOR, BOOLEAN_OPERATION, etc.
      paths = extractVectorPaths(child, placement.width, placement.height);
      primitive = "path";
    }

    // If vectorPaths was empty on a VECTOR/BOOLEAN_OPERATION, fallback to raster PNG
    if (primitive === "path" && (!paths || paths.length === 0)) {
      const asset = await rasterizeNodeToAsset(child, ctx);
      if (asset) {
        outLayers.push({
          id: nextId(ctx, "img"),
          name: cleanName,
          kind: "image",
          visible: true,
          x: localX,
          y: localY,
          width: placement.width,
          height: placement.height,
          rotation: placement.rotation,
          opacity,
          blendMode,
          labelColor: pickLabelColor("image", cleanName, isGuide, ctx.options.colorCodeLabels),
          isGuide,
          matteLayerId: activeMaskId,
          parentId: parentNullId,
          effects,
          assetId: asset.id,
          renderScale: asset.renderScale,
        });
        ctx.stats.imageCount += 1;
        ctx.stats.layerCount += 1;
      }
      continue;
    }

    const isMask = child.isMask === true;
    const shapeLayer: AELayerNode = {
      id: nextId(ctx, "shp"),
      name: cleanName,
      kind: "shape",
      visible: true,
      x: localX,
      y: localY,
      width: placement.width,
      height: placement.height,
      rotation: placement.rotation,
      opacity,
      blendMode,
      labelColor: pickLabelColor("shape", cleanName, isGuide, ctx.options.colorCodeLabels),
      isGuide,
      isMask,
      matteLayerId: isMask ? undefined : activeMaskId,
      parentId: parentNullId,
      effects,
      primitive,
      cornerRadius,
      pointCount,
      innerRadiusRatio,
      paths,
      fills,
      strokes,
    };

    if (isMask) {
      activeMaskId = shapeLayer.id;
      ctx.stats.maskCount += 1;
    }

    outLayers.push(shapeLayer);
    ctx.stats.shapeCount += 1;
    ctx.stats.layerCount += 1;
  }
}

async function extractRootComp(
  frame: any,
  ctx: ExtractContext
): Promise<AECompScene> {
  const b = getNodeBounds(frame);
  const compW = Math.max(16, Math.round(b.width));
  const compH = Math.max(16, Math.round(b.height));

  const fills = extractFills(frame, compW, compH);
  let bgColor: RGBColor = { r: 0.06, g: 0.07, b: 0.09 };
  let bgOpacity = 1;
  let extraBgLayer: AELayerNode | null = null;

  if (fills.length > 0) {
    const topFill = fills[fills.length - 1];
    if (topFill.type === "solid" && topFill.color) {
      bgColor = topFill.color;
      bgOpacity = topFill.opacity;
    } else {
      // Gradient frame background -> add an explicit bottom shape layer
      extraBgLayer = {
        id: nextId(ctx, "shp"),
        name: "00_Comp_Background",
        kind: "shape",
        visible: true,
        x: 0,
        y: 0,
        width: compW,
        height: compH,
        rotation: 0,
        opacity: 100,
        blendMode: "NORMAL",
        labelColor: pickLabelColor("solid", "bg", false, ctx.options.colorCodeLabels),
        primitive: "rect",
        fills: [topFill],
        strokes: [],
      };
    }
  } else {
    bgOpacity = 0;
  }

  const layers: AELayerNode[] = [];
  if (extraBgLayer) {
    layers.push(extraBgLayer);
    ctx.stats.shapeCount += 1;
    ctx.stats.layerCount += 1;
  }

  await extractChildrenIntoComp(frame, b.x, b.y, undefined, layers, ctx);

  // Optional 1x flattened Guide Layer for pixel-exact reference in AE (never renders)
  if (ctx.options.includeReferenceGuide) {
    const refAsset = await rasterizeNodeToAsset(frame, ctx, 1);
    if (refAsset) {
      layers.push({
        id: nextId(ctx, "guide"),
        name: `[REF GUIDE] ${frame.name || "Stillshot"}`,
        kind: "image",
        visible: false,
        x: 0,
        y: 0,
        width: compW,
        height: compH,
        rotation: 0,
        opacity: 50,
        blendMode: "NORMAL",
        labelColor: 7,
        isGuide: true,
        assetId: refAsset.id,
        renderScale: 1,
      });
      ctx.stats.guideCount += 1;
      ctx.stats.imageCount += 1;
      ctx.stats.layerCount += 1;
    }
  }

  ctx.stats.compCount += 1;

  return {
    id: nextId(ctx, "comp"),
    name: frame.name || "Pixso Comp",
    width: compW,
    height: compH,
    backgroundColor: bgColor,
    backgroundOpacity: bgOpacity,
    layers,
  };
}

// ── Plugin Bootstrap & Message Loop ──────────────────────────────────────────

pixso.showUI(__html__, {
  width: 396,
  height: 604,
  title: "Pixso AE — After Effects Bridge",
  themeColors: true,
});

// Fallback push in case UI loads before ready listener connects
setTimeout(() => {
  try {
    sendFrames("currentPage");
  } catch (err) {
    console.error("[pixso-ae] initial sendFrames failed:", err);
  }
}, 150);

pixso.on("selectionchange", () => {
  if (!suppressPageEvents) {
    try { sendFrames(activeScope); } catch {}
  }
});

pixso.on("currentpagechange", () => {
  if (!suppressPageEvents) {
    try { sendFrames(activeScope); } catch {}
  }
});

pixso.ui.onmessage = async (rawMsg: any) => {
  const msg = (rawMsg?.pluginMessage ?? rawMsg) as UIMessage | undefined;
  if (!msg || !msg.kind) return;

  if (msg.kind === "ready") {
    sendFrames("currentPage");
    return;
  }

  if (msg.kind === "refreshFrames") {
    sendFrames(msg.scope || activeScope);
    return;
  }

  if (msg.kind === "notify") {
    try {
      pixso.notify(msg.message, msg.error ? { error: true } : undefined);
    } catch {
      // ignore
    }
    return;
  }

  if (msg.kind === "importSnapshot") {
    try {
      const stats = await importAESnapshotToPixso(msg.snapshot);
      sendFrames(activeScope);
      post({ kind: "importResult", success: true, stats });
      try {
        pixso.notify(
          `Imported ${stats.compCount} comp(s): ${stats.layerCount} layers (${stats.videoStillCount} video still(s))`
        );
      } catch {
        // ignore
      }
    } catch (err: any) {
      console.error("[pixso-ae] Import snapshot failed:", err);
      post({
        kind: "importResult",
        success: false,
        error: err?.message || String(err),
      });
    }
    return;
  }

  if (msg.kind === "startExport") {
    const originalPage = pixso.currentPage;
    suppressPageEvents = true;
    try {
      const opts = msg.options;
      const scope: ExportScope = opts.scope || activeScope;
      const idSet = new Set(opts.frameIds);

      const pagesToScan: any[] =
        scope === "allPages" && Array.isArray(pixso.root?.children)
          ? pixso.root.children
          : [originalPage];

      const orderedJobs: Array<{ page: any; frame: any }> = [];
      for (const pg of pagesToScan) {
        const pgCands = collectPageFrames(pg, idSet).filter((c) => idSet.has(c.id));
        const nodeMap = new Map((pg.children || []).map((n: any) => [n.id, n]));
        for (const c of pgCands) {
          const f = nodeMap.get(c.id);
          if (f) orderedJobs.push({ page: pg, frame: f });
        }
      }

      if (orderedJobs.length === 0) {
        post({ kind: "exportError", error: "Select at least one frame to export." });
        return;
      }

      const ctx: ExtractContext = {
        options: opts,
        assets: [],
        imageHashCache: new Map<string, AEAssetFile>(),
        assetSeq: 0,
        idSeq: 0,
        fontSet: new Set<string>(),
        stats: {
          compCount: 0,
          layerCount: 0,
          shapeCount: 0,
          textCount: 0,
          imageCount: 0,
          precompCount: 0,
          nullCount: 0,
          maskCount: 0,
          guideCount: 0,
          ignoredCount: 0,
          fonts: [],
        },
      };

      const comps: AECompScene[] = [];
      for (let i = 0; i < orderedJobs.length; i++) {
        const { page: jobPage, frame } = orderedJobs[i];
        if (pixso.currentPage?.id !== jobPage.id) {
          try {
            pixso.currentPage = jobPage;
          } catch {
            // continue if runtime supports direct access
          }
        }
        post({
          kind: "exportProgress",
          current: i + 1,
          total: orderedJobs.length,
          message: `Extracting comp ${i + 1}/${orderedJobs.length}: ${frame.name}`,
        });
        comps.push(await extractRootComp(frame, ctx));
      }

      ctx.stats.fonts = Array.from(ctx.fontSet).sort();

      const pkg: AEExportPackage = {
        projectName:
          (pixso.root && pixso.root.name) ||
          originalPage?.name ||
          comps[0]?.name ||
          "Pixso_AE_Export",
        comps,
        assets: ctx.assets,
        stats: ctx.stats,
      };

      post({ kind: "exportData", pkg, options: opts });
    } catch (err: any) {
      console.error("[pixso-ae] Export failed:", err);
      post({
        kind: "exportError",
        error: err?.message || String(err),
      });
    } finally {
      if (pixso.currentPage?.id !== originalPage?.id) {
        try {
          pixso.currentPage = originalPage;
        } catch {
          // ignore
        }
      }
      suppressPageEvents = false;
    }
  }
};
