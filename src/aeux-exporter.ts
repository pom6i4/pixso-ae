/**
 * aeux-exporter.ts — Generates an AEUX-compatible JSON payload (v0.81 schema)
 * for motion designers who already use the AEUX / AEUX Extended panel in After Effects.
 */

import type { AECompScene, AEExportPackage, AELayerNode, RGBColor } from "./types";

function rgbToArray(c: RGBColor | undefined, alpha = 1): [number, number, number, number] {
  if (!c) return [0, 0, 0, alpha];
  return [c.r, c.g, c.b, alpha];
}

function convertLayerToAEUX(node: AELayerNode): Record<string, unknown> {
  const base: Record<string, unknown> = {
    name: node.name,
    id: node.id,
    frame: {
      x: node.x,
      y: node.y,
      width: node.width,
      height: node.height,
    },
    rotation: node.rotation,
    opacity: node.opacity,
    blendMode: node.blendMode,
    isVisible: node.visible,
    isMask: Boolean(node.isMask),
    guide: Boolean(node.isGuide),
  };

  if (node.kind === "text" && node.text) {
    return {
      ...base,
      type: "Text",
      stringValue: node.text.characters,
      fontName: node.text.postScriptFont,
      fontSize: node.text.fontSize,
      fillColor: rgbToArray(node.text.color, node.text.opacity),
      alignment: node.text.alignment,
      lineHeight: node.text.lineHeight ?? null,
      tracking: node.text.tracking ?? 0,
      kind: node.text.boxText ? "Area" : "Point",
    };
  }

  if (node.kind === "image") {
    return {
      ...base,
      type: "Image",
      assetId: node.assetId,
      renderScale: node.renderScale ?? 2,
    };
  }

  if (node.kind === "precomp" && node.comp) {
    return {
      ...base,
      type: "Group",
      precomp: true,
      layers: node.comp.layers.map(convertLayerToAEUX),
    };
  }

  if (node.kind === "null") {
    return {
      ...base,
      type: "Null",
    };
  }

  return {
    ...base,
    type:
      node.primitive === "rect"
        ? "Rect"
        : node.primitive === "ellipse"
          ? "Ellipse"
          : "Path",
    roundness: node.cornerRadius ?? 0,
    paths: (node.paths || []).map((p) => ({
      points: p.vertices,
      inTangents: p.inTangents,
      outTangents: p.outTangents,
      closed: p.closed,
    })),
    fill:
      node.fills && node.fills.length > 0
        ? {
            type: node.fills[0].type,
            color: rgbToArray(node.fills[0].color, node.fills[0].opacity),
            stops: node.fills[0].stops,
          }
        : null,
    stroke:
      node.strokes && node.strokes.length > 0
        ? {
            color: rgbToArray(node.strokes[0].color, node.strokes[0].opacity),
            width: node.strokes[0].width,
            cap: node.strokes[0].lineCap,
            join: node.strokes[0].lineJoin,
            dash: node.strokes[0].dashPattern ?? [],
          }
        : null,
  };
}

export function generateAEUXJson(pkg: AEExportPackage): string {
  const artboards = pkg.comps.map((comp: AECompScene) => ({
    type: "Artboard",
    aeuxVersion: 0.81,
    hostApp: "Pixso",
    name: comp.name,
    size: [comp.width, comp.height],
    bgColor: rgbToArray(comp.backgroundColor, comp.backgroundOpacity),
    layerCount: comp.layers.length,
    layers: comp.layers.map(convertLayerToAEUX),
  }));

  return JSON.stringify(
    {
      aeuxVersion: 0.81,
      hostApp: "Pixso",
      projectName: pkg.projectName,
      artboards,
      assets: pkg.assets.map((a) => ({
        id: a.id,
        fileName: a.fileName,
        width: a.pixelWidth,
        height: a.pixelHeight,
        scale: a.renderScale,
        data: a.base64,
      })),
    },
    null,
    2
  );
}
