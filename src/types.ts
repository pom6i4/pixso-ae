export type ExportFormat = "zip-jsx" | "aeux-json";
export type ExportScope = "currentPage" | "allPages";
export type GroupMode = "null" | "precomp" | "flatten";

export interface RGBColor {
  r: number; // 0..1
  g: number; // 0..1
  b: number; // 0..1
}

export interface AEBezierPath {
  /** Vertices in layer-local space centered at (0, 0) */
  vertices: [number, number][];
  /** Relative in-tangents per vertex (AE Shape API convention) */
  inTangents: [number, number][];
  /** Relative out-tangents per vertex (AE Shape API convention) */
  outTangents: [number, number][];
  closed: boolean;
  windingRule?: "NONZERO" | "EVENODD";
}

export interface AEGradientStop {
  position: number; // 0..1
  color: RGBColor;
  opacity: number; // 0..1
}

export interface AEFill {
  type: "solid" | "linearGradient" | "radialGradient";
  color?: RGBColor;
  opacity: number; // 0..1
  /** Layer-local coordinates centered at (0, 0) */
  startPoint?: [number, number];
  endPoint?: [number, number];
  stops?: AEGradientStop[];
}

export interface AEStroke {
  color: RGBColor;
  opacity: number; // 0..1
  width: number;
  lineCap: "butt" | "round" | "square";
  lineJoin: "miter" | "round" | "bevel";
  dashPattern?: number[];
  dashOffset?: number;
}

export interface AEEffect {
  type: "dropShadow" | "gaussianBlur";
  color?: RGBColor;
  opacity?: number; // 0..1
  distance?: number;
  direction?: number; // degrees
  softness?: number; // blur radius
  blurriness?: number;
}

export type AEBlendMode =
  | "NORMAL"
  | "MULTIPLY"
  | "SCREEN"
  | "OVERLAY"
  | "DARKEN"
  | "LIGHTEN"
  | "COLOR_DODGE"
  | "COLOR_BURN"
  | "HARD_LIGHT"
  | "SOFT_LIGHT"
  | "DIFFERENCE"
  | "EXCLUSION"
  | "HUE"
  | "SATURATION"
  | "COLOR"
  | "LUMINOSITY";

export type AELayerKind =
  | "shape"
  | "text"
  | "image"
  | "precomp"
  | "null"
  | "solid";

export type AEShapePrimitive =
  | "rect"
  | "ellipse"
  | "polygon"
  | "star"
  | "line"
  | "path";

export interface AETextData {
  characters: string;
  fontFamily: string;
  fontStyle: string;
  postScriptFont: string;
  fontSize: number;
  color: RGBColor;
  opacity: number; // 0..1
  alignment: "LEFT" | "CENTER" | "RIGHT" | "JUSTIFY";
  lineHeight?: number; // px
  tracking?: number; // AE tracking (1/1000 em)
  boxText: boolean;
  boxWidth: number;
  boxHeight: number;
}

export interface AEAssetFile {
  id: string;
  fileName: string; // e.g. "img_001_hero.png"
  base64: string; // raw base64 without data: prefix
  mimeType: string;
  pixelWidth: number;
  pixelHeight: number;
  renderScale: number;
}

export interface AELayerNode {
  id: string;
  name: string;
  kind: AELayerKind;
  visible: boolean;
  /** Top-left position relative to parent comp (px) */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Clockwise rotation in degrees (matches AE Rotation) */
  rotation: number;
  /** 0..100 */
  opacity: number;
  blendMode: AEBlendMode;
  /** AE label index 0..16 */
  labelColor: number;
  isGuide?: boolean;
  isMask?: boolean;
  /** ID of mask layer in the same comp that masks this layer */
  matteLayerId?: string;
  /** ID of parent Null layer in the same comp */
  parentId?: string;
  effects?: AEEffect[];

  // Shape-specific
  primitive?: AEShapePrimitive;
  cornerRadius?: number;
  pointCount?: number;
  innerRadiusRatio?: number;
  paths?: AEBezierPath[];
  fills?: AEFill[];
  strokes?: AEStroke[];

  // Text-specific
  text?: AETextData;

  // Image-specific
  assetId?: string;
  renderScale?: number;

  // Precomp-specific
  comp?: AECompScene;

  // Solid-specific
  solidColor?: RGBColor;
}

export interface AECompScene {
  id: string;
  name: string;
  width: number;
  height: number;
  backgroundColor: RGBColor;
  backgroundOpacity: number; // 0..1
  /** Bottom-to-top order (index 0 = bottom layer in Pixso & AE) */
  layers: AELayerNode[];
}

export interface AEExportPackage {
  projectName: string;
  comps: AECompScene[];
  assets: AEAssetFile[];
  stats: {
    compCount: number;
    layerCount: number;
    shapeCount: number;
    textCount: number;
    imageCount: number;
    precompCount: number;
    nullCount: number;
    maskCount: number;
    guideCount: number;
    ignoredCount: number;
    fonts: string[];
  };
}

export interface AEExportOptions {
  frameIds: string[];
  scope: ExportScope;
  format: ExportFormat;
  fps: number;
  durationSec: number;
  groupMode: GroupMode;
  rasterScale: number; // 1 | 2 | 3
  rasterizeComplexGradients: boolean;
  addTrimPathsReady: boolean;
  includeReferenceGuide: boolean;
  colorCodeLabels: boolean;
}

export interface FrameCandidate {
  id: string;
  name: string;
  type: string;
  width: number;
  height: number;
  x: number;
  y: number;
  selected: boolean;
  pageId: string;
  pageName: string;
  layerCount: number;
}

export interface AEPreflight {
  fonts: string[];
  vectorCount: number;
  textCount: number;
  imageCount: number;
  maskCount: number;
  precompTagCount: number;
  rasterTagCount: number;
  guideTagCount: number;
  nullTagCount: number;
  ignoredCount: number;
}

export type PluginMessage =
  | {
      kind: "frames";
      pageName: string;
      pageCount: number;
      scope: ExportScope;
      fileName: string;
      frames: FrameCandidate[];
      selectionIds: string[];
      preflight: AEPreflight;
    }
  | {
      kind: "exportProgress";
      current: number;
      total: number;
      message: string;
    }
  | {
      kind: "exportData";
      pkg: AEExportPackage;
      options: AEExportOptions;
    }
  | {
      kind: "exportError";
      error: string;
    }
  | {
      kind: "importResult";
      success: boolean;
      error?: string;
      stats?: {
        compCount: number;
        layerCount: number;
        shapeCount: number;
        textCount: number;
        imageCount: number;
        videoStillCount: number;
        precompCount: number;
        substitutedFonts: string[];
      };
    };

export type UIMessage =
  | { kind: "ready" }
  | { kind: "refreshFrames"; scope?: ExportScope }
  | { kind: "startExport"; options: AEExportOptions }
  | { kind: "importSnapshot"; snapshot: any }
  | { kind: "notify"; message: string; error?: boolean };
