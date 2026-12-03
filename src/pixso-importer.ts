/**
 * pixso-importer.ts — Reconstructs an After Effects snapshot (.pixso-ae.json)
 * onto the active Pixso canvas as native editable frames, rectangles, ellipses,
 * polygons, stars, Bezier vectors, text layers, precomp frames, images, and
 * video still-frames.
 */

import type {
  AEAssetFile,
  AEBezierPath,
  AECompScene,
  AEEffect,
  AEFill,
  AELayerNode,
  AEStroke,
  RGBColor,
} from "./types";

export interface ImportSnapshot {
  format?: string;
  version?: string;
  projectName: string;
  timeSec?: number;
  fps?: number;
  comps: AECompScene[];
  assets: Array<AEAssetFile & { isVideoStill?: boolean }>;
}

export interface ImportResultStats {
  compCount: number;
  layerCount: number;
  shapeCount: number;
  textCount: number;
  imageCount: number;
  videoStillCount: number;
  precompCount: number;
  substitutedFonts: string[];
}

// ── Pure QuickJS Base64 Decoder (QuickJS has no atob) ────────────────────────

const B64_LOOKUP: Record<string, number> = {};
{
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let i = 0; i < chars.length; i++) B64_LOOKUP[chars[i]] = i;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const clean = (b64 || "").replace(/[^A-Za-z0-9+/=]/g, "");
  let pad = 0;
  if (clean.endsWith("==")) pad = 2;
  else if (clean.endsWith("=")) pad = 1;
  const byteLen = Math.max(0, (clean.length * 3) / 4 - pad);
  const out = new Uint8Array(byteLen);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64_LOOKUP[clean[i]] ?? 0;
    const b = B64_LOOKUP[clean[i + 1]] ?? 0;
    const c = B64_LOOKUP[clean[i + 2]] ?? 0;
    const d = B64_LOOKUP[clean[i + 3]] ?? 0;
    const trip = (a << 18) | (b << 12) | (c << 6) | d;
    if (p < byteLen) out[p++] = (trip >> 16) & 255;
    if (p < byteLen) out[p++] = (trip >> 8) & 255;
    if (p < byteLen) out[p++] = trip & 255;
  }
  return out;
}

// ── Geometry & SVG Conversion Helpers ────────────────────────────────────────

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function aeBeziersToSvgPath(bp: AEBezierPath, offsetX: number, offsetY: number): string {
  const vs = bp.vertices;
  if (!vs || vs.length < 2) return "";
  const ins = bp.inTangents || [];
  const outs = bp.outTangents || [];

  const px = (i: number) => round2(vs[i][0] + offsetX);
  const py = (i: number) => round2(vs[i][1] + offsetY);

  let d = `M ${px(0)} ${py(0)}`;
  const segCount = bp.closed ? vs.length : vs.length - 1;

  for (let i = 0; i < segCount; i++) {
    const next = (i + 1) % vs.length;
    const o = outs[i] || [0, 0];
    const nIn = ins[next] || [0, 0];
    const hasCurve =
      Math.abs(o[0]) > 0.01 ||
      Math.abs(o[1]) > 0.01 ||
      Math.abs(nIn[0]) > 0.01 ||
      Math.abs(nIn[1]) > 0.01;
    if (hasCurve) {
      const c1x = round2(vs[i][0] + o[0] + offsetX);
      const c1y = round2(vs[i][1] + o[1] + offsetY);
      const c2x = round2(vs[next][0] + nIn[0] + offsetX);
      const c2y = round2(vs[next][1] + nIn[1] + offsetY);
      d += ` C ${c1x} ${c1y} ${c2x} ${c2y} ${px(next)} ${py(next)}`;
    } else {
      d += ` L ${px(next)} ${py(next)}`;
    }
  }
  if (bp.closed) d += " Z";
  return d;
}

/**
 * Places a Pixso node so its visual center lands at (x + w/2, y + h/2)
 * with clockwise rotation `aeRotDeg` (Pixso uses counter-clockwise rotation around top-left).
 */
function placePixsoNode(
  node: any,
  x: number,
  y: number,
  w: number,
  h: number,
  aeRotDeg: number
): void {
  const rot = aeRotDeg || 0;
  if (Math.abs(rot) < 0.05) {
    node.x = round2(x);
    node.y = round2(y);
    return;
  }
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rad = (rot * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  node.rotation = round2(-rot);
  node.x = round2(cx - (w / 2) * cosR + (h / 2) * sinR);
  node.y = round2(cy - (w / 2) * sinR - (h / 2) * cosR);
}

// ── Paint, Stroke & Effects Builders ─────────────────────────────────────────

function toPixsoRGB(c: RGBColor | undefined): { r: number; g: number; b: number } {
  if (!c) return { r: 0, g: 0, b: 0 };
  return {
    r: Math.max(0, Math.min(1, c.r ?? 0)),
    g: Math.max(0, Math.min(1, c.g ?? 0)),
    b: Math.max(0, Math.min(1, c.b ?? 0)),
  };
}

function buildPixsoFills(fills: AEFill[] | undefined, w: number, h: number): any[] {
  if (!fills || fills.length === 0) return [];
  const out: any[] = [];
  for (const f of fills) {
    if (f.type === "solid" && f.color) {
      out.push({
        type: "SOLID",
        color: toPixsoRGB(f.color),
        opacity: Math.max(0, Math.min(1, f.opacity ?? 1)),
        visible: true,
      });
    } else if (
      (f.type === "linearGradient" || f.type === "radialGradient") &&
      f.stops &&
      f.stops.length >= 2
    ) {
      const sp = f.startPoint || [-w / 2, 0];
      const ep = f.endPoint || [w / 2, 0];
      const dx = (ep[0] - sp[0]) / Math.max(1, w);
      const dy = (ep[1] - sp[1]) / Math.max(1, h);
      const lenSq = dx * dx + dy * dy;
      let transform: [[number, number, number], [number, number, number]] = [
        [1, 0, 0],
        [0, 1, 0],
      ];
      if (lenSq > 1e-6) {
        const u0 = sp[0] / Math.max(1, w) + 0.5;
        const v0 = sp[1] / Math.max(1, h) + 0.5;
        if (f.type === "linearGradient") {
          const a = dx / lenSq;
          const c = dy / lenSq;
          const b = -dy / lenSq;
          const d = dx / lenSq;
          const tx = -(a * u0 + c * v0);
          const ty = -(b * u0 + d * v0) + 0.5;
          transform = [
            [a, c, tx],
            [b, d, ty],
          ];
        } else {
          const r = Math.max(0.05, Math.sqrt(lenSq));
          const invR = 0.5 / r;
          transform = [
            [invR, 0, 0.5 - u0 * invR],
            [0, invR, 0.5 - v0 * invR],
          ];
        }
      }
      out.push({
        type: f.type === "radialGradient" ? "GRADIENT_RADIAL" : "GRADIENT_LINEAR",
        opacity: Math.max(0, Math.min(1, f.opacity ?? 1)),
        visible: true,
        gradientTransform: transform,
        gradientStops: f.stops.map((s) => ({
          position: Math.max(0, Math.min(1, s.position ?? 0)),
          color: {
            ...toPixsoRGB(s.color),
            a: Math.max(0, Math.min(1, s.opacity ?? 1)),
          },
        })),
      });
    }
  }
  return out;
}

function applyPixsoStrokes(node: any, strokes: AEStroke[] | undefined): void {
  if (!strokes || strokes.length === 0) {
    node.strokes = [];
    return;
  }
  const primary = strokes[0];
  node.strokes = strokes.map((s) => ({
    type: "SOLID",
    color: toPixsoRGB(s.color),
    opacity: Math.max(0, Math.min(1, s.opacity ?? 1)),
    visible: true,
  }));
  node.strokeWeight = Math.max(0.5, primary.width || 1);
  try {
    if (primary.lineCap === "round") node.strokeCap = "ROUND";
    else if (primary.lineCap === "square") node.strokeCap = "SQUARE";
    else node.strokeCap = "NONE";
  } catch {
    // ignore if unsupported on node type
  }
  try {
    if (primary.lineJoin === "round") node.strokeJoin = "ROUND";
    else if (primary.lineJoin === "bevel") node.strokeJoin = "BEVEL";
    else node.strokeJoin = "MITER";
  } catch {
    // ignore
  }
  if (primary.dashPattern && primary.dashPattern.length > 0) {
    try {
      node.dashPattern = primary.dashPattern;
    } catch {
      // ignore
    }
  }
}

function applyPixsoEffects(node: any, effects: AEEffect[] | undefined): void {
  if (!effects || effects.length === 0) return;
  const out: any[] = [];
  for (const ef of effects) {
    if (ef.type === "dropShadow") {
      const dist = ef.distance ?? 4;
      const rad = (((ef.direction ?? 180) * Math.PI) / 180);
      const ox = round2(Math.sin(rad) * dist);
      const oy = round2(-Math.cos(rad) * dist);
      out.push({
        type: "DROP_SHADOW",
        visible: true,
        color: { ...toPixsoRGB(ef.color), a: Math.max(0, Math.min(1, ef.opacity ?? 0.35)) },
        offset: { x: ox, y: oy },
        radius: Math.max(0, ef.softness ?? 8),
        spread: 0,
        blendMode: "NORMAL",
      });
    } else if (ef.type === "gaussianBlur") {
      out.push({
        type: "LAYER_BLUR",
        visible: true,
        radius: Math.max(0, ef.blurriness ?? 8),
      });
    }
  }
  if (out.length > 0) {
    try {
      node.effects = out;
    } catch {
      // ignore
    }
  }
}

// ── Font Resolver (zero loadFontAsync errors in Pixso) ───────────────────────

interface AvailableFont {
  family: string;
  style: string;
}

class PixsoFontResolver {
  private catalog: AvailableFont[] = [];
  private loaded = new Set<string>();
  public substituted = new Set<string>();

  async init(): Promise<void> {
    try {
      const list = await pixso.listAvailableFontsAsync();
      if (Array.isArray(list)) {
        this.catalog = list
          .map((item: any) => item?.fontName || item)
          .filter((f: any) => f && typeof f.family === "string" && typeof f.style === "string");
      }
    } catch {
      this.catalog = [];
    }
  }

  private async tryLoad(family: string, style: string): Promise<AvailableFont | null> {
    const key = `${family}||${style}`;
    if (this.loaded.has(key)) return { family, style };
    try {
      await pixso.loadFontAsync({ family, style });
      this.loaded.add(key);
      return { family, style };
    } catch {
      return null;
    }
  }

  async resolveAndLoad(family: string, style: string): Promise<AvailableFont> {
    const fam = (family || "Inter").trim();
    const st = (style || "Regular").trim();
    const isBold = /bold|black|heavy|semibold|semi bold|demibold/i.test(st);
    const isSemi = /semibold|semi bold/i.test(st);
    const isItalic = /italic|oblique/i.test(st);

    const styleCandidates: string[] = [st];
    if (isSemi) styleCandidates.push("Semi Bold", "SemiBold", "Bold");
    if (isBold && isItalic) styleCandidates.push("Bold Italic", "Bold");
    else if (isBold) styleCandidates.push("Bold", "Semi Bold", "Medium");
    else if (isItalic) styleCandidates.push("Italic", "Regular");
    styleCandidates.push("Regular");

    // 1. Try exact family from available catalog
    const famMatches = this.catalog.filter(
      (f) => f.family.toLowerCase() === fam.toLowerCase()
    );
    for (const sc of styleCandidates) {
      const hit = famMatches.find((f) => f.style.toLowerCase() === sc.toLowerCase());
      if (hit) {
        const ok = await this.tryLoad(hit.family, hit.style);
        if (ok) return ok;
      }
    }

    // 2. Fallback cascade
    this.substituted.add(`${fam} ${st}`.trim());
    const fallbacks = ["Inter", "Roboto", "Arial", "Noto Sans"];
    for (const fb of fallbacks) {
      for (const sc of styleCandidates) {
        const ok = await this.tryLoad(fb, sc);
        if (ok) return ok;
      }
    }

    // 3. Last resort: first font in catalog
    if (this.catalog.length > 0) {
      const first = this.catalog[0];
      const ok = await this.tryLoad(first.family, first.style);
      if (ok) return ok;
    }

    return { family: "Inter", style: "Regular" };
  }
}

// ── Main Recursive Comp Importer ─────────────────────────────────────────────

interface ImportCtx {
  assetMap: Map<string, AEAssetFile & { isVideoStill?: boolean }>;
  imageHashMap: Map<string, string>;
  fonts: PixsoFontResolver;
  stats: ImportResultStats;
}

function getOrCreatePixsoImageHash(assetId: string, ctx: ImportCtx): string | null {
  if (ctx.imageHashMap.has(assetId)) return ctx.imageHashMap.get(assetId)!;
  const asset = ctx.assetMap.get(assetId);
  if (!asset || !asset.base64) return null;
  try {
    const bytes = base64ToUint8Array(asset.base64);
    if (bytes.length === 0) return null;
    const img = pixso.createImage(bytes);
    if (img && img.hash) {
      ctx.imageHashMap.set(assetId, img.hash);
      return img.hash;
    }
  } catch (err) {
    console.warn("[pixso-ae] createImage failed for", assetId, err);
  }
  return null;
}

async function importCompLayers(
  comp: AECompScene,
  parentFrame: any,
  ctx: ImportCtx
): Promise<void> {
  const layers = comp.layers || [];

  for (const node of layers) {
    const w = Math.max(1, node.width || 100);
    const h = Math.max(1, node.height || 100);
    const baseName = node.isGuide && !/#guide/i.test(node.name)
      ? `${node.name} #guide`
      : node.name || "Layer";

    let created: any = null;

    if (node.kind === "null") {
      // Represent AE Null as a subtle non-filled helper frame tagged #null
      const nf = pixso.createFrame();
      nf.name = /#null/i.test(baseName) ? baseName : `${baseName} #null`;
      nf.resize(Math.max(16, w), Math.max(16, h));
      nf.fills = [];
      nf.strokes = [
        { type: "SOLID", color: { r: 0.94, g: 0.27, b: 0.27 }, opacity: 0.7, visible: true },
      ];
      nf.strokeWeight = 1;
      nf.dashPattern = [4, 4];
      parentFrame.appendChild(nf);
      placePixsoNode(nf, node.x, node.y, Math.max(16, w), Math.max(16, h), node.rotation);
      created = nf;
      ctx.stats.layerCount += 1;
    } else if (node.kind === "solid") {
      const r = pixso.createRectangle();
      r.name = baseName;
      r.resize(w, h);
      r.fills = [
        { type: "SOLID", color: toPixsoRGB(node.solidColor), opacity: 1, visible: true },
      ];
      r.strokes = [];
      parentFrame.appendChild(r);
      placePixsoNode(r, node.x, node.y, w, h, node.rotation);
      created = r;
      ctx.stats.shapeCount += 1;
      ctx.stats.layerCount += 1;
    } else if (node.kind === "image" && node.assetId) {
      const imgHash = getOrCreatePixsoImageHash(node.assetId, ctx);
      if (imgHash) {
        const asset = ctx.assetMap.get(node.assetId);
        const r = pixso.createRectangle();
        r.name = baseName;
        r.resize(w, h);
        r.fills = [
          {
            type: "IMAGE",
            scaleMode: "FILL",
            imageHash: imgHash,
            opacity: 1,
            visible: true,
          },
        ];
        r.strokes = [];
        parentFrame.appendChild(r);
        placePixsoNode(r, node.x, node.y, w, h, node.rotation);
        created = r;
        if (asset?.isVideoStill || /\[VIDEO STILL\]/i.test(baseName)) {
          ctx.stats.videoStillCount += 1;
        } else {
          ctx.stats.imageCount += 1;
        }
        ctx.stats.layerCount += 1;
      }
    } else if (node.kind === "precomp" && node.comp) {
      const subFrame = pixso.createFrame();
      subFrame.name = baseName;
      subFrame.resize(w, h);
      subFrame.clipsContent = true;
      subFrame.fills =
        node.comp.backgroundOpacity > 0
          ? [
              {
                type: "SOLID",
                color: toPixsoRGB(node.comp.backgroundColor),
                opacity: node.comp.backgroundOpacity,
                visible: true,
              },
            ]
          : [];
      parentFrame.appendChild(subFrame);
      placePixsoNode(subFrame, node.x, node.y, w, h, node.rotation);
      await importCompLayers(node.comp, subFrame, ctx);
      created = subFrame;
      ctx.stats.precompCount += 1;
      ctx.stats.layerCount += 1;
    } else if (node.kind === "text" && node.text) {
      const t = node.text;
      const loadedFont = await ctx.fonts.resolveAndLoad(t.fontFamily, t.fontStyle);
      const txt = pixso.createText();
      txt.name = baseName;
      txt.fontName = loadedFont;
      txt.fontSize = Math.max(6, t.fontSize || 18);
      txt.characters = t.characters || "";
      txt.fills = [
        {
          type: "SOLID",
          color: toPixsoRGB(t.color),
          opacity: Math.max(0, Math.min(1, t.opacity ?? 1)),
          visible: true,
        },
      ];
      try {
        txt.textAlignHorizontal =
          t.alignment === "CENTER"
            ? "CENTER"
            : t.alignment === "RIGHT"
              ? "RIGHT"
              : t.alignment === "JUSTIFY"
                ? "JUSTIFIED"
                : "LEFT";
      } catch {
        // ignore
      }
      if (typeof t.lineHeight === "number" && t.lineHeight > 0) {
        try {
          txt.lineHeight = { unit: "PIXELS", value: t.lineHeight };
        } catch {
          // ignore
        }
      }
      if (typeof t.tracking === "number" && t.tracking !== 0) {
        try {
          txt.letterSpacing = { unit: "PERCENT", value: round2(t.tracking / 10) };
        } catch {
          // ignore
        }
      }
      if (t.boxText) {
        try {
          txt.textAutoResize = "HEIGHT";
          txt.resize(Math.max(20, t.boxWidth || w), Math.max(16, t.boxHeight || h));
        } catch {
          // ignore
        }
      }
      parentFrame.appendChild(txt);
      placePixsoNode(txt, node.x, node.y, w, h, node.rotation);
      created = txt;
      ctx.stats.textCount += 1;
      ctx.stats.layerCount += 1;
    } else if (node.kind === "shape") {
      const prim = node.primitive || "rect";
      let shp: any = null;

      if (prim === "ellipse") {
        shp = pixso.createEllipse();
        shp.resize(w, h);
      } else if (prim === "polygon") {
        shp = pixso.createPolygon();
        shp.pointCount = Math.max(3, node.pointCount || 3);
        shp.resize(w, h);
      } else if (prim === "star") {
        shp = pixso.createStar();
        shp.pointCount = Math.max(3, node.pointCount || 5);
        if (typeof node.innerRadiusRatio === "number") {
          try {
            shp.innerRadius = Math.max(0.05, Math.min(0.95, node.innerRadiusRatio));
          } catch {
            // ignore
          }
        }
        shp.resize(w, h);
      } else if (prim === "path" && node.paths && node.paths.length > 0) {
        shp = pixso.createVector();
        const vPaths = node.paths
          .map((bp) => ({
            data: aeBeziersToSvgPath(bp, w / 2, h / 2),
            windingRule: bp.windingRule === "EVENODD" ? "EVENODD" : "NONZERO",
          }))
          .filter((vp) => vp.data.length > 0);
        if (vPaths.length > 0) {
          shp.vectorPaths = vPaths;
        }
        try {
          shp.resize(w, h);
        } catch {
          // vectorPaths may already size the node
        }
      } else if (prim === "line") {
        shp = pixso.createLine();
        try {
          shp.resize(w, 0);
        } catch {
          shp.resize(w, 1);
        }
      } else {
        shp = pixso.createRectangle();
        shp.resize(w, h);
        if (typeof node.cornerRadius === "number" && node.cornerRadius > 0) {
          shp.cornerRadius = node.cornerRadius;
        }
      }

      if (shp) {
        shp.name = baseName;
        shp.fills = buildPixsoFills(node.fills, w, h);
        applyPixsoStrokes(shp, node.strokes);
        if (node.isMask) {
          try {
            shp.isMask = true;
          } catch {
            // ignore
          }
        }
        parentFrame.appendChild(shp);
        placePixsoNode(shp, node.x, node.y, w, h, node.rotation);
        created = shp;
        ctx.stats.shapeCount += 1;
        ctx.stats.layerCount += 1;
      }
    }

    if (created) {
      if (typeof node.opacity === "number") {
        created.opacity = Math.max(0, Math.min(1, node.opacity / 100));
      }
      if (node.blendMode && node.blendMode !== "NORMAL") {
        try {
          created.blendMode = node.blendMode;
        } catch {
          // ignore
        }
      }
      applyPixsoEffects(created, node.effects);
      if (node.visible === false) {
        created.visible = false;
      }
    }
  }
}

export async function importAESnapshotToPixso(
  snapshot: ImportSnapshot
): Promise<ImportResultStats> {
  const fonts = new PixsoFontResolver();
  await fonts.init();

  const assetMap = new Map<string, AEAssetFile & { isVideoStill?: boolean }>();
  for (const a of snapshot.assets || []) {
    if (a && a.id) assetMap.set(a.id, a);
  }

  const ctx: ImportCtx = {
    assetMap,
    imageHashMap: new Map<string, string>(),
    fonts,
    stats: {
      compCount: 0,
      layerCount: 0,
      shapeCount: 0,
      textCount: 0,
      imageCount: 0,
      videoStillCount: 0,
      precompCount: 0,
      substitutedFonts: [],
    },
  };

  // Position imported frames cleanly to the right of existing content on current page
  let nextX = 0;
  let baseY = 0;
  const existing: any[] = Array.isArray(pixso.currentPage?.children)
    ? pixso.currentPage.children
    : [];
  if (existing.length > 0) {
    let maxRight = -Infinity;
    let minTop = Infinity;
    for (const ch of existing) {
      const rx = (ch.x ?? 0) + (ch.width ?? 0);
      if (rx > maxRight) maxRight = rx;
      if ((ch.y ?? 0) < minTop) minTop = ch.y ?? 0;
    }
    if (isFinite(maxRight)) nextX = Math.round(maxRight + 120);
    if (isFinite(minTop)) baseY = Math.round(minTop);
  }

  const createdFrames: any[] = [];
  for (const comp of snapshot.comps || []) {
    const cw = Math.max(16, Math.round(comp.width || 1920));
    const ch = Math.max(16, Math.round(comp.height || 1080));
    const frame = pixso.createFrame();
    frame.name = comp.name || snapshot.projectName || "AE Import";
    frame.resize(cw, ch);
    frame.x = nextX;
    frame.y = baseY;
    frame.clipsContent = true;
    frame.fills =
      comp.backgroundOpacity > 0
        ? [
            {
              type: "SOLID",
              color: toPixsoRGB(comp.backgroundColor),
              opacity: comp.backgroundOpacity,
              visible: true,
            },
          ]
        : [{ type: "SOLID", color: { r: 0.06, g: 0.07, b: 0.1 }, opacity: 1, visible: true }];

    pixso.currentPage.appendChild(frame);
    await importCompLayers(comp, frame, ctx);
    createdFrames.push(frame);
    ctx.stats.compCount += 1;
    nextX += cw + 120;
  }

  ctx.stats.substitutedFonts = Array.from(fonts.substituted).sort();

  if (createdFrames.length > 0) {
    try {
      pixso.currentPage.selection = createdFrames;
      pixso.viewport.scrollAndZoomIntoView(createdFrames);
    } catch {
      // ignore viewport error
    }
  }

  return ctx.stats;
}
