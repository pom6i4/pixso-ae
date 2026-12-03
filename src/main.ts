/**
 * main.ts — UI controller & client-side ZIP / JSX / AEUX packager for Pixso AE.
 */

import JSZip from "jszip";
import { generateExportFromAEScript } from "./ae-export-script";
import { generateAEUXJson } from "./aeux-exporter";
import { generateAfterEffectsJSX } from "./jsx-generator";
import type { ImportSnapshot } from "./pixso-importer";
import type {
  AEExportOptions,
  AEExportPackage,
  AELayerNode,
  AEPreflight,
  ExportFormat,
  ExportScope,
  FrameCandidate,
  GroupMode,
  PluginMessage,
  UIMessage,
} from "./types";

const $ = <T extends HTMLElement>(id: string): T =>
  document.getElementById(id) as T;

const elTabBtnExport = $<HTMLButtonElement>("tabBtnExport");
const elTabBtnImport = $<HTMLButtonElement>("tabBtnImport");
const elTabBtnGuide = $<HTMLButtonElement>("tabBtnGuide");
const elPanelExport = $<HTMLElement>("panelExport");
const elPanelImport = $<HTMLElement>("panelImport");
const elPanelGuide = $<HTMLElement>("panelGuide");
const elPageMeta = $<HTMLElement>("pageMeta");
const elBtnRefresh = $<HTMLButtonElement>("btnRefresh");
const elBtnTheme = $<HTMLButtonElement>("btnTheme");
const elScopeControl = $<HTMLElement>("scopeControl");
const elFrameCountBadge = $<HTMLElement>("frameCountBadge");
const elFrameList = $<HTMLElement>("frameList");
const elBtnSelectAll = $<HTMLButtonElement>("btnSelectAll");
const elBtnSelectNone = $<HTMLButtonElement>("btnSelectNone");
const elBtnSelectCanvas = $<HTMLButtonElement>("btnSelectCanvas");

const elPfVectors = $<HTMLElement>("pfVectors");
const elPfTexts = $<HTMLElement>("pfTexts");
const elPfImages = $<HTMLElement>("pfImages");
const elPfMasks = $<HTMLElement>("pfMasks");
const elPfFonts = $<HTMLElement>("pfFonts");

const elOptFormat = $<HTMLSelectElement>("optFormat");
const elOptGroupMode = $<HTMLSelectElement>("optGroupMode");
const elOptFps = $<HTMLSelectElement>("optFps");
const elOptDuration = $<HTMLInputElement>("optDuration");
const elOptRasterScale = $<HTMLSelectElement>("optRasterScale");
const elOptTrimPaths = $<HTMLInputElement>("optTrimPaths");
const elOptRefGuide = $<HTMLInputElement>("optRefGuide");
const elOptColorLabels = $<HTMLInputElement>("optColorLabels");
const elOptRasterGradients = $<HTMLInputElement>("optRasterGradients");

const elBtnDownloadAeScript = $<HTMLButtonElement>("btnDownloadAeScript");
const elBtnClearImport = $<HTMLButtonElement>("btnClearImport");
const elImportDropZone = $<HTMLElement>("importDropZone");
const elImportFileInput = $<HTMLInputElement>("importFileInput");
const elImportSummary = $<HTMLElement>("importSummary");
const elImportCompName = $<HTMLElement>("importCompName");
const elImportCompMeta = $<HTMLElement>("importCompMeta");
const elImpShapes = $<HTMLElement>("impShapes");
const elImpTexts = $<HTMLElement>("impTexts");
const elImpImages = $<HTMLElement>("impImages");
const elImpVideos = $<HTMLElement>("impVideos");
const elImpPrecomps = $<HTMLElement>("impPrecomps");

const elStatusBox = $<HTMLElement>("statusBox");
const elStatusText = $<HTMLElement>("statusText");
const elStatusPct = $<HTMLElement>("statusPct");
const elProgressFill = $<HTMLElement>("progressFill");
const elResultBox = $<HTMLElement>("resultBox");
const elBtnExport = $<HTMLButtonElement>("btnExport");
const elBtnImport = $<HTMLButtonElement>("btnImport");

let activeTab: "export" | "import" | "guide" = "export";
let currentScope: ExportScope = "currentPage";
let frames: FrameCandidate[] = [];
let checkedIds = new Set<string>();
let canvasSelectionIds = new Set<string>();
let loadedSnapshot: ImportSnapshot | null = null;
let loadedSnapshotFileName = "";
let isBusy = false;

function postToPlugin(msg: UIMessage): void {
  parent.postMessage({ pluginMessage: msg }, "*");
}

// ── Theme Detection & Toggle ─────────────────────────────────────────────────

function detectHostDarkTheme(): boolean {
  try {
    const bg = getComputedStyle(document.documentElement)
      .getPropertyValue("--color-bg-popover")
      .trim();
    if (bg) {
      const m = bg.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i);
      if (m) {
        const lum =
          0.299 * parseInt(m[1], 16) +
          0.587 * parseInt(m[2], 16) +
          0.114 * parseInt(m[3], 16);
        return lum < 128;
      }
      const rgb = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (rgb) {
        const lum = 0.299 * +rgb[1] + 0.587 * +rgb[2] + 0.114 * +rgb[3];
        return lum < 128;
      }
    }
  } catch {
    // ignore
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

function applyTheme(dark: boolean): void {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

applyTheme(detectHostDarkTheme());

elBtnTheme.addEventListener("click", () => {
  const isDark = document.documentElement.dataset.theme === "dark";
  applyTheme(!isDark);
});

// ── Tabs ─────────────────────────────────────────────────────────────────────

function updateImportButtonState(): void {
  if (!loadedSnapshot) {
    elBtnImport.textContent = "Import to Pixso Canvas";
    elBtnImport.disabled = true;
    return;
  }
  const n = loadedSnapshot.comps.length;
  elBtnImport.textContent = `Import ${n} Comp${n > 1 ? "s" : ""} → Pixso Canvas`;
  elBtnImport.disabled = isBusy;
}

function switchTab(tab: "export" | "import" | "guide"): void {
  activeTab = tab;
  elTabBtnExport.classList.toggle("is-active", tab === "export");
  elTabBtnImport.classList.toggle("is-active", tab === "import");
  elTabBtnGuide.classList.toggle("is-active", tab === "guide");
  elTabBtnExport.setAttribute("aria-selected", String(tab === "export"));
  elTabBtnImport.setAttribute("aria-selected", String(tab === "import"));
  elTabBtnGuide.setAttribute("aria-selected", String(tab === "guide"));

  elPanelExport.classList.toggle("hidden", tab !== "export");
  elPanelImport.classList.toggle("hidden", tab !== "import");
  elPanelGuide.classList.toggle("hidden", tab !== "guide");

  elBtnExport.classList.toggle("hidden", tab === "import");
  elBtnImport.classList.toggle("hidden", tab !== "import");
  if (tab === "import") updateImportButtonState();
  else updateExportButtonLabel();
}

elTabBtnExport.addEventListener("click", () => switchTab("export"));
elTabBtnImport.addEventListener("click", () => switchTab("import"));
elTabBtnGuide.addEventListener("click", () => switchTab("guide"));

// ── Frame List & Preflight ───────────────────────────────────────────────────

function updateExportButtonLabel(): void {
  const fmt = elOptFormat.value as ExportFormat;
  const n = checkedIds.size;
  const suffix = fmt === "aeux-json" ? "AEUX JSON (.json)" : "AE Package (.zip)";
  elBtnExport.textContent =
    n > 0 ? `Export ${n} Comp${n > 1 ? "s" : ""} → ${suffix}` : `Export ${suffix}`;
  elBtnExport.disabled = isBusy || n === 0;
}

function renderFrameList(): void {
  elFrameCountBadge.textContent = `${checkedIds.size} of ${frames.length} selected`;
  if (frames.length === 0) {
    elFrameList.innerHTML = `<div class="empty-state">No frames found on ${
      currentScope === "allPages" ? "document" : "current page"
    }.</div>`;
    updateExportButtonLabel();
    return;
  }

  elFrameList.innerHTML = "";
  for (const f of frames) {
    const label = document.createElement("label");
    label.className = "frame-item";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = checkedIds.has(f.id);
    cb.addEventListener("change", () => {
      if (cb.checked) checkedIds.add(f.id);
      else checkedIds.delete(f.id);
      elFrameCountBadge.textContent = `${checkedIds.size} of ${frames.length} selected`;
      updateExportButtonLabel();
    });

    const nameSpan = document.createElement("span");
    nameSpan.className = "frame-name";
    nameSpan.textContent =
      currentScope === "allPages" ? `${f.pageName} / ${f.name}` : f.name;
    nameSpan.title = nameSpan.textContent;

    const dimsSpan = document.createElement("span");
    dimsSpan.className = "frame-dims";
    dimsSpan.textContent = `${f.width}×${f.height} · ${f.layerCount}L`;

    label.append(cb, nameSpan, dimsSpan);
    elFrameList.appendChild(label);
  }
  updateExportButtonLabel();
}

function renderPreflight(pf: AEPreflight): void {
  elPfVectors.textContent = `${pf.vectorCount} shapes`;
  elPfTexts.textContent = `${pf.textCount} texts`;
  elPfImages.textContent = `${pf.imageCount} images`;
  elPfMasks.textContent = `${pf.maskCount} masks`;
  elPfFonts.textContent = `${pf.fonts.length} fonts`;
  elPfFonts.title = pf.fonts.join("\n");
}

// ── File Download & ZIP Packager ─────────────────────────────────────────────

function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function safeDownloadName(name: string): string {
  return (
    (name || "Pixso_AE")
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 60) || "Pixso_AE"
  );
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function buildQuickStartReadme(pkg: AEExportPackage, opts: AEExportOptions): string {
  const lines = [
    `Pixso AE — After Effects Package (${pkg.projectName})`,
    `========================================================`,
    ``,
    `HOW TO IMPORT INTO ADOBE AFTER EFFECTS:`,
    `1. Unzip this entire archive to a folder (keep "assets/" next to "import_to_ae.jsx").`,
    `2. Open Adobe After Effects (CC 2019 through 2027, macOS or Windows).`,
    `3. Go to: File -> Scripts -> Run Script File...`,
    `4. Select "import_to_ae.jsx".`,
    ``,
    `SUMMARY:`,
    `- Compositions: ${pkg.stats.compCount} (${opts.fps} fps, ${opts.durationSec}s)`,
    `- Total layers: ${pkg.stats.layerCount} (${pkg.stats.shapeCount} shapes, ${pkg.stats.textCount} texts, ${pkg.stats.imageCount} images, ${pkg.stats.precompCount} precomps, ${pkg.stats.nullCount} nulls)`,
    `- Masks: ${pkg.stats.maskCount}, Guide layers: ${pkg.stats.guideCount}, Ignored: ${pkg.stats.ignoredCount}`,
    `- PNG assets in /assets: ${pkg.assets.length}`,
  ];
  if (pkg.stats.fonts.length > 0) {
    lines.push(``, `FONTS USED (ensure installed on your workstation):`);
    for (const f of pkg.stats.fonts) lines.push(`- ${f}`);
  }
  return lines.join("\n") + "\n";
}

async function handleExportPackage(
  pkg: AEExportPackage,
  options: AEExportOptions
): Promise<void> {
  const baseName = safeDownloadName(pkg.projectName);

  if (options.format === "aeux-json") {
    elStatusText.textContent = "Building AEUX JSON…";
    elProgressFill.style.width = "85%";
    const jsonStr = generateAEUXJson(pkg);
    const blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
    const fileName = `${baseName}.aeux.json`;
    triggerDownload(blob, fileName);

    showResult(
      true,
      `Exported <strong>${fileName}</strong> — ${pkg.stats.compCount} comp(s), ${pkg.stats.layerCount} layers, ${pkg.assets.length} embedded PNG asset(s).`
    );
    postToPlugin({ kind: "notify", message: `Exported ${fileName}` });
    return;
  }

  elStatusText.textContent = "Generating ExtendScript (.jsx)…";
  elProgressFill.style.width = "70%";
  const jsxCode = generateAfterEffectsJSX(pkg, options);

  elStatusText.textContent = `Packing ZIP (${pkg.assets.length} PNG assets)…`;
  elProgressFill.style.width = "88%";

  const zip = new JSZip();
  const rootDir = zip.folder(`${baseName}_AE`)!;
  rootDir.file("import_to_ae.jsx", jsxCode);
  rootDir.file("README.txt", buildQuickStartReadme(pkg, options));

  if (pkg.assets.length > 0) {
    const assetsDir = rootDir.folder("assets")!;
    for (const asset of pkg.assets) {
      assetsDir.file(asset.fileName, base64ToUint8Array(asset.base64));
    }
  }

  const blob = await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  const fileName = `${baseName}_AE.zip`;
  triggerDownload(blob, fileName);

  const kb = (blob.size / 1024).toFixed(1);
  showResult(
    true,
    `Exported <strong>${fileName}</strong> (${kb} KB) — ${pkg.stats.compCount} comp(s), ${pkg.stats.shapeCount} shapes, ${pkg.stats.textCount} texts, ${pkg.assets.length} PNG assets.<br/>Unzip and run <code>import_to_ae.jsx</code> via <strong>File → Scripts → Run Script File…</strong> in After Effects.`
  );
  postToPlugin({ kind: "notify", message: `Exported ${fileName} (${kb} KB)` });
}

function showResult(ok: boolean, html: string): void {
  isBusy = false;
  elStatusBox.classList.add("hidden");
  elResultBox.classList.remove("hidden", "is-success", "is-error");
  elResultBox.classList.add(ok ? "is-success" : "is-error");
  elResultBox.innerHTML = html;
  updateExportButtonLabel();
  updateImportButtonState();
}

// ── Import from After Effects ────────────────────────────────────────────────

function countSnapshotLayers(
  layers: AELayerNode[],
  assetVideoIds: Set<string>,
  acc: { shapes: number; texts: number; images: number; videos: number; precomps: number }
): void {
  for (const l of layers || []) {
    if (l.kind === "shape" || l.kind === "solid") acc.shapes++;
    else if (l.kind === "text") acc.texts++;
    else if (l.kind === "image") {
      if (l.assetId && assetVideoIds.has(l.assetId)) acc.videos++;
      else acc.images++;
    } else if (l.kind === "precomp") {
      acc.precomps++;
      if (l.comp?.layers) countSnapshotLayers(l.comp.layers, assetVideoIds, acc);
    }
  }
}

function clearLoadedSnapshot(): void {
  loadedSnapshot = null;
  loadedSnapshotFileName = "";
  elImportFileInput.value = "";
  elImportSummary.classList.add("hidden");
  elBtnClearImport.classList.add("hidden");
  elImportDropZone.classList.remove("hidden");
  elResultBox.classList.add("hidden");
  updateImportButtonState();
}

function renderLoadedSnapshot(snapshot: ImportSnapshot, fileName: string): void {
  loadedSnapshot = snapshot;
  loadedSnapshotFileName = fileName;

  const mainComp = snapshot.comps[0];
  const videoIds = new Set<string>(
    (snapshot.assets || []).filter((a) => a.isVideoStill).map((a) => a.id)
  );
  const acc = { shapes: 0, texts: 0, images: 0, videos: 0, precomps: 0 };
  for (const c of snapshot.comps) {
    countSnapshotLayers(c.layers || [], videoIds, acc);
  }

  elImportCompName.textContent = mainComp?.name || snapshot.projectName || fileName;
  elImportCompName.title = fileName;
  const tStr =
    typeof snapshot.timeSec === "number" ? ` · t=${snapshot.timeSec.toFixed(2)}s` : "";
  elImportCompMeta.textContent = mainComp
    ? `${Math.round(mainComp.width)}×${Math.round(mainComp.height)}${tStr}`
    : `${snapshot.comps.length} comp(s)`;

  elImpShapes.textContent = `${acc.shapes} shapes`;
  elImpTexts.textContent = `${acc.texts} texts`;
  elImpImages.textContent = `${acc.images} images`;
  elImpVideos.textContent = `${acc.videos} video stills`;
  elImpPrecomps.textContent = `${acc.precomps} precomps`;

  elImportDropZone.classList.add("hidden");
  elImportSummary.classList.remove("hidden");
  elBtnClearImport.classList.remove("hidden");
  elResultBox.classList.add("hidden");
  updateImportButtonState();
}

async function handleImportFile(file: File): Promise<void> {
  try {
    let text = "";
    if (file.name.toLowerCase().endsWith(".zip")) {
      const zip = await JSZip.loadAsync(file);
      const entry = Object.values(zip.files).find(
        (f) => !f.dir && f.name.toLowerCase().endsWith(".json")
      );
      if (!entry) {
        throw new Error("No .pixso-ae.json file found inside the ZIP archive.");
      }
      text = await entry.async("string");
    } else {
      text = await file.text();
    }

    const parsed = JSON.parse(text) as ImportSnapshot;
    if (!parsed || !Array.isArray(parsed.comps) || parsed.comps.length === 0) {
      throw new Error(
        "Invalid snapshot format. Please export using export_from_ae.jsx in After Effects."
      );
    }

    renderLoadedSnapshot(parsed, file.name);
  } catch (err: any) {
    clearLoadedSnapshot();
    showResult(false, `Could not read file: ${err?.message || String(err)}`);
  }
}

elBtnDownloadAeScript.addEventListener("click", () => {
  const jsx = generateExportFromAEScript();
  const blob = new Blob([jsx], { type: "text/javascript;charset=utf-8" });
  triggerDownload(blob, "export_from_ae.jsx");
  showResult(
    true,
    `Downloaded <strong>export_from_ae.jsx</strong>. Run it in After Effects via <strong>File → Scripts → Run Script File…</strong>, then drop the exported <code>.pixso-ae.json</code> file below.`
  );
  postToPlugin({ kind: "notify", message: "Downloaded export_from_ae.jsx" });
});

elBtnClearImport.addEventListener("click", clearLoadedSnapshot);

elImportDropZone.addEventListener("click", () => elImportFileInput.click());
elImportDropZone.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" || ev.key === " ") {
    ev.preventDefault();
    elImportFileInput.click();
  }
});

elImportFileInput.addEventListener("change", () => {
  const file = elImportFileInput.files?.[0];
  if (file) void handleImportFile(file);
});

elImportDropZone.addEventListener("dragover", (ev) => {
  ev.preventDefault();
  elImportDropZone.classList.add("is-dragover");
});
elImportDropZone.addEventListener("dragleave", () => {
  elImportDropZone.classList.remove("is-dragover");
});
elImportDropZone.addEventListener("drop", (ev) => {
  ev.preventDefault();
  elImportDropZone.classList.remove("is-dragover");
  const file = ev.dataTransfer?.files?.[0];
  if (file) void handleImportFile(file);
});

elBtnImport.addEventListener("click", () => {
  if (isBusy || !loadedSnapshot) return;
  isBusy = true;
  elResultBox.classList.add("hidden");
  elStatusBox.classList.remove("hidden");
  elStatusText.textContent = "Reconstructing layers in Pixso…";
  elStatusPct.textContent = "40%";
  elProgressFill.style.width = "40%";
  updateImportButtonState();
  postToPlugin({ kind: "importSnapshot", snapshot: loadedSnapshot });
});

// ── Event Wiring ─────────────────────────────────────────────────────────────

elScopeControl.addEventListener("click", (ev) => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(".seg-btn");
  if (!btn || !btn.dataset.scope) return;
  const nextScope = btn.dataset.scope as ExportScope;
  if (nextScope === currentScope) return;
  currentScope = nextScope;
  for (const b of elScopeControl.querySelectorAll(".seg-btn")) {
    b.classList.toggle("is-active", (b as HTMLElement).dataset.scope === nextScope);
  }
  postToPlugin({ kind: "refreshFrames", scope: currentScope });
});

elBtnRefresh.addEventListener("click", () => {
  postToPlugin({ kind: "refreshFrames", scope: currentScope });
});

elBtnSelectAll.addEventListener("click", () => {
  checkedIds = new Set(frames.map((f) => f.id));
  renderFrameList();
});

elBtnSelectNone.addEventListener("click", () => {
  checkedIds.clear();
  renderFrameList();
});

elBtnSelectCanvas.addEventListener("click", () => {
  const matching = frames.filter((f) => canvasSelectionIds.has(f.id));
  checkedIds = new Set(matching.map((f) => f.id));
  renderFrameList();
});

elOptFormat.addEventListener("change", updateExportButtonLabel);

elBtnExport.addEventListener("click", () => {
  if (isBusy || checkedIds.size === 0) return;
  isBusy = true;
  elResultBox.classList.add("hidden");
  elStatusBox.classList.remove("hidden");
  elStatusText.textContent = "Reading frames from Pixso…";
  elStatusPct.textContent = "10%";
  elProgressFill.style.width = "10%";
  updateExportButtonLabel();

  const options: AEExportOptions = {
    frameIds: Array.from(checkedIds),
    scope: currentScope,
    format: elOptFormat.value as ExportFormat,
    fps: Math.max(1, Number(elOptFps.value) || 25),
    durationSec: Math.max(1, Math.min(600, Number(elOptDuration.value) || 10)),
    groupMode: elOptGroupMode.value as GroupMode,
    rasterScale: Math.max(1, Math.min(3, Number(elOptRasterScale.value) || 2)),
    rasterizeComplexGradients: elOptRasterGradients.checked,
    addTrimPathsReady: elOptTrimPaths.checked,
    includeReferenceGuide: elOptRefGuide.checked,
    colorCodeLabels: elOptColorLabels.checked,
  };

  postToPlugin({ kind: "startExport", options });
});

window.addEventListener("message", async (event: MessageEvent) => {
  const raw = event.data;
  const msg = (raw?.pluginMessage ?? raw) as PluginMessage | undefined;
  if (!msg || typeof msg !== "object" || !("kind" in msg)) return;

  if (msg.kind === "frames") {
    currentScope = msg.scope;
    elPageMeta.textContent =
      msg.scope === "allPages" ? `${msg.pageCount} pages` : msg.pageName;
    frames = msg.frames;
    canvasSelectionIds = new Set(msg.selectionIds);

    const selectedFrames = frames.filter((f) => f.selected);
    if (selectedFrames.length > 0) {
      checkedIds = new Set(selectedFrames.map((f) => f.id));
    } else if (frames.length > 0) {
      checkedIds = new Set(frames.map((f) => f.id));
    } else {
      checkedIds.clear();
    }

    renderFrameList();
    renderPreflight(msg.preflight);
    return;
  }

  if (msg.kind === "exportProgress") {
    const pct = Math.min(65, Math.round((msg.current / Math.max(1, msg.total)) * 60));
    elStatusText.textContent = msg.message;
    elStatusPct.textContent = `${pct}%`;
    elProgressFill.style.width = `${pct}%`;
    return;
  }

  if (msg.kind === "exportData") {
    try {
      await handleExportPackage(msg.pkg, msg.options);
    } catch (err: any) {
      showResult(false, `Packaging failed: ${err?.message || String(err)}`);
    }
    return;
  }

  if (msg.kind === "exportError") {
    showResult(false, msg.error);
    return;
  }

  if (msg.kind === "importResult") {
    if (!msg.success) {
      showResult(false, `Import failed: ${msg.error || "Unknown error"}`);
      return;
    }
    const s = msg.stats!;
    const parts: string[] = [
      `${s.compCount} comp(s)`,
      `${s.shapeCount} shapes`,
      `${s.textCount} texts`,
      `${s.imageCount} images`,
    ];
    if (s.videoStillCount > 0) parts.push(`${s.videoStillCount} video still(s)`);
    if (s.precompCount > 0) parts.push(`${s.precompCount} precomp(s)`);
    const fontNote =
      s.substitutedFonts.length > 0
        ? `<br/>Substituted missing fonts: <code>${s.substitutedFonts.join(", ")}</code>`
        : "";
    showResult(
      true,
      `Imported <strong>${loadedSnapshotFileName || "AE snapshot"}</strong> — ${parts.join(", ")}.${fontNote}`
    );
    postToPlugin({ kind: "refreshFrames", scope: currentScope });
  }
});

postToPlugin({ kind: "ready" });
