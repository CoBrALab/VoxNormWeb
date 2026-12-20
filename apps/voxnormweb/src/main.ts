// VoxNormWeb: maps in, z-maps out. The interface comes from the shared
// workspace vocabulary; the science is in @neurodesk/voxnormweb
// (packages/voxnormweb, shared with the command line; see docs/GLOSSARY.md
// and docs/adr/).
import "@neurodesk/webapp-components/styles/imaging-workspace.css";
import { mountImagingWorkspace } from "@neurodesk/webapp-components/core/mount-imaging-workspace";
import {
  bindFileDrop,
  bindInfoTooltips,
  createConsole,
  createExampleSelector,
  createInfoDialog,
  createResultList,
  createViewerToolbar,
  ProgressManager,
} from "@neurodesk/webapp-components/ui";
import { downloadBlob, downloadFile } from "@neurodesk/webapp-components/file-io/download";
import { gzipSync, zipSync } from "fflate";
import { registerAppAutomation } from "@neurodesk/webapp-components/automation";
import {
  FIELD_OF_VIEW,
  MARKERS,
  TISSUE_COVARIATES,
  clampingSummary,
  displayNifti,
  fieldOfViewOverlap,
  filesDirectory,
  gridMapping,
  guessRole,
  isMarker,
  levelsText,
  loadCombatModel,
  NothingScoredError,
  outsideFileName,
  loadSubjectMap,
  openModelStore,
  parseCovariates,
  readBackground,
  scoreMap,
  skippedNotices,
  tissueOnGrid,
  voxelAtMm,
  zmapFileName,
  type BackgroundImage,
  type CombatModel,
  type Covariates,
  type Marker,
  type ModelStore,
  type StoreSource,
  type SubjectMap,
  type TissueCovariate,
} from "@neurodesk/voxnormweb";
import { APP, CSF_HIDE_THRESHOLD, DEFAULT_STORE_URL, Z_DISPLAY_LIMIT, Z_LIMIT_RANGE, TISSUE_CLAMP_BITS, clampedOnView, clampedText, defaultThreads, outsideCsf, parseThreads, parseZLimit, stepLogLine, tissueClamped } from "./config.ts";
import { cachingFetch, clearModelCache, pruneOldCaches } from "./model-store/persistent-cache.ts";
import { createZViewer } from "./viewer.ts";
import { acquisitionFromSidecar, addRawFiles, defaultCorrection, missingForRun, sortRawFiles, type Correction, type RawFiles } from "./raw/inputs.ts";
import { loadTemplates, runNativeWorker, runRawWorker, synb0Models, type NativeInputs } from "./raw/pipeline.ts";
import examples from "../examples.json";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

mountImagingWorkspace({
  controls: "#controls",
  viewer: "#viewer",
  status: "#status",
  title: APP.title,
  subtitle: "Voxelwise normative z-scores for diffusion microstructure",
  mark: "N",
  controlsContract: { about: "#aboutBtn", privacy: "#privacyBtn" },
});

const viewer = createZViewer("gl1", (text) => ($("location").textContent = text));
// The z-map's opacity over a background, top right as in the other apps: the
// shared Overlay slider (uniform opacity) and, beside it, opacity from |z|.
const fromZControl = document.createElement("label");
fromZControl.className = "nd-check nd-opacity-control";
fromZControl.title = "Opacity from |z|: each voxel's opacity is |z| divided by the ±|z| limit, full from the limit on. Off: the Overlay slider sets one opacity for the whole z-map.";
fromZControl.innerHTML = `<input id="opacityFromZ" type="checkbox" checked disabled aria-label="Opacity from |z|" /> From |z|`;
// Hide the z where the subject is mostly CSF (ventricles, CSF around the brain; issue #33).
const csfControl = document.createElement("label");
csfControl.className = "nd-check nd-opacity-control";
csfControl.title = `Hide CSF: hide voxels where the subject's CSF probability is above ${CSF_HIDE_THRESHOLD} (ventricles and the CSF around the brain), for every marker. Display only: the downloaded z-maps keep every scored voxel.`;
csfControl.innerHTML = `<input id="hideCsf" type="checkbox" checked aria-label="Hide CSF" /> Hide CSF`;
// Hide the z where the kernel clamped the subject's CSF or WM probability into the voxel's training range (issue #39).
const clampedControl = document.createElement("label");
clampedControl.className = "nd-check nd-opacity-control";
clampedControl.title = "Hide clamped: hide voxels where the subject's CSF or WM probability was outside that voxel's training range and was clamped into it before scoring (age is not counted). Each marker has its own models, so the voxels hidden differ from marker to marker. Display only: the downloaded z-maps keep every scored voxel.";
clampedControl.innerHTML = `<input id="hideClamped" type="checkbox" aria-label="Hide clamped" /> Hide clamped`;
// Where the colour saturates (one value for ±z, so CET-D1 stays centred on 0).
const limitControl = document.createElement("label");
limitControl.className = "nd-opacity-control";
limitControl.title = `Colour limit: z-scores of ±|z| and beyond take the colormap's end colours (${Z_LIMIT_RANGE.min}–${Z_LIMIT_RANGE.max}; default ${Z_DISPLAY_LIMIT}). Display only: the downloaded z-maps keep their values.`;
limitControl.innerHTML = `±|z| <input id="zLimit" class="nd-window-input" type="number" min="${Z_LIMIT_RANGE.min}" max="${Z_LIMIT_RANGE.max}" step="0.5" value="${Z_DISPLAY_LIMIT}" aria-label="Colour limit, |z|" />`;
const toolbar = createViewerToolbar({
  window: false, overlay: true, colormap: false, download: false, screenshot: false,
  actions: [fromZControl, csfControl, clampedControl],
  views: (["multiplanar", "axial", "coronal", "sagittal"] as const).map((id) => ({
    id,
    label: id === "multiplanar" ? "3-Plane" : id[0].toUpperCase() + id.slice(1),
    active: id === "multiplanar",
    onClick: () => { viewer.setView(id); toolbar.setActive(id); },
  })),
});
$("viewer").prepend(toolbar);
// The toolbar scopes its controls' ids; name them for the rest of the app (as SynthSeg does).
// Order: ±|z|, then the Overlay slider, then From |z|, Hide CSF and Hide clamped (actions follow the slider).
toolbar.control("overlayOpacityControl")!.before(limitControl);
toolbar.control("overlayOpacity")!.id = "overlayOpacity";
toolbar.control("overlayOpacityValue")!.id = "overlayOpacityValue";
($("overlayOpacity") as HTMLInputElement).value = "1";
const log = createConsole({ id: "technicalLog", resizable: true });
$("viewer").append(log);
const progress = new ProgressManager();
bindInfoTooltips(document);
const info = createInfoDialog();
$("aboutBtn").onclick = () => info.open(`About ${APP.title}`, $("aboutContent"));
$("privacyBtn").onclick = () => info.open("Privacy", $("privacyContent"));

/** What a loaded map is used as: a marker to score, a tissue covariate, or nothing. */
type Role = Marker | TissueCovariate;
const isTissue = (role: Role | null): role is TissueCovariate => (TISSUE_COVARIATES as readonly string[]).includes(role ?? "");
const TISSUE_LABELS: Record<TissueCovariate, string> = { probCSF: "CSF probability", probWM: "WM probability" };

interface InputMap {
  file: File;
  map: SubjectMap;
  role: Role | null;
  /** Why the map cannot be used with the open store, if it cannot. */
  problem?: string;
}
/** A download-only row: an out-of-range mask, or a raw run's processed T1. */
interface MaskOutput {
  [key: string]: unknown;
  description: string;
  file: File;
  viewable: false;
}
interface ZmapOutput {
  [key: string]: unknown;
  description: string;
  file: File;
  /** Display copies saturated at a colour limit, with or without the CSF and clamped voxels, made on first view so. */
  views: (choice: DisplayChoice) => DisplayCopies;
  /** The map's header: the grid the z-map is on. */
  header: SubjectMap["header"];
  /** True z on the map's grid (NaN where not scored), for the viewer's readout. */
  values: Float32Array;
  /** World position (mm) → the map voxel there (index into `values`, centre in mm), or null. */
  locate: ReturnType<typeof voxelAtMm>;
  /** World position (mm) → whether Hide CSF hides the voxel shown there; null if there is no CSF map to hide by. */
  hiddenAt: ((mm: ArrayLike<number>) => boolean) | null;
  /** World position (mm) → whether Hide clamped hides the voxel shown there; null if there is no clamped mask to hide by. */
  clampedAt: ((mm: ArrayLike<number>) => boolean) | null;
  /** Whether Hide clamped hides any voxel of this z-map. */
  anyClamped: boolean;
  /** The kernel's `outside` bits (1 age, 2 CSF, 4 WM) on the grid of `values`, 0 where not scored, for the readout. */
  outside: Uint8Array;
}

let inputs: InputMap[] = [];
let outputs: Record<string, ZmapOutput> = {};
let masks: Record<string, MaskOutput> = {};
/** Download-only rows after the z-maps (a raw run's processed T1). */
let downloads: Record<string, MaskOutput> = {};
let store: ModelStore | null = null;
/** A store served over HTTP, read through the persistent cache. */
const urlSource = (url: string): StoreSource => ({ kind: "url", url, fetch: cachingFetch() });
let storeSource: StoreSource | null = DEFAULT_STORE_URL ? urlSource(DEFAULT_STORE_URL) : null;
let running: AbortController | null = null;
let background: (BackgroundImage & { file: File }) | null = null;
/** The subject's T1 a raw run shows its z-maps on: in UKB orientation but not registered to UKB space. */
let rawViewBackground: (BackgroundImage & { file: File }) | null = null;
let shownMarker: string | null = null;
/** |z| where the viewer's colour saturates, from the toolbar's ±|z| box. */
let zLimit = Z_DISPLAY_LIMIT;

interface DisplayCopies {
  /** The z-map alone: unscored voxels below the range (displayNifti's default). */
  zmap: File;
  /** The z-map over a background (unscored voxels 0), its |z| and its scored mask (the opacity, from |z| or uniform). */
  overlay: File;
  magnitude: File;
  scored: File;
}

/** What a set of display copies shows: the colour limit, and the Hide CSF and Hide clamped boxes. */
interface DisplayChoice {
  limit: number;
  hideCsf: boolean;
  hideClamped: boolean;
}

/**
 * Display copies of one z-map, saturated at the limit asked for, with or without the voxels where
 * the subject's CSF probability (`csf`, in the order of `z`; null: none to hide by) is above
 * CSF_HIDE_THRESHOLD, and with or without the voxels Hide clamped hides (`clamped`, 1 there, in
 * the order of `z`); the last one is kept. Display only: the z-map's file keeps every scored voxel.
 */
function displayCopies(z: Float64Array, valid: Uint8Array, mapping: Int32Array, map: SubjectMap, name: string, csf: ArrayLike<number> | null, clamped: ArrayLike<number>): (choice: DisplayChoice) => DisplayCopies {
  const magnitude = z.map(Math.abs);
  const tissue = csf ? outsideCsf(valid, csf) : valid;
  const ones = new Float64Array(z.length).fill(1);
  let last: { choice: DisplayChoice; copies: DisplayCopies } | null = null;
  const file = (bytes: Uint8Array, suffix: string) => new File([bytes as Uint8Array<ArrayBuffer>], name.replace(/\.nii\.gz$/, `${suffix}.nii`));
  // Per Hide CSF and Hide clamped: the voxels shown, and their scored mask (1 where shown; saturating 1
  // at a limit of 1 keeps it 1), the same at every limit.
  const masks = new Map<string, { shown: Uint8Array; scored: File }>();
  return (choice) => {
    const { limit, hideCsf, hideClamped } = choice;
    if (last?.choice.limit !== limit || last.choice.hideCsf !== hideCsf || last.choice.hideClamped !== hideClamped) {
      const key = `${hideCsf}/${hideClamped}`;
      if (!masks.has(key)) {
        const base = hideCsf ? tissue : valid;
        const shown = hideClamped ? Uint8Array.from(base, (s, v) => (s && !clamped[v] ? 1 : 0)) : base;
        masks.set(key, { shown, scored: file(displayNifti(ones, shown, mapping, map, 1, 0), "_scored") });
      }
      const { shown, scored } = masks.get(key)!;
      last = { choice: { ...choice }, copies: {
        zmap: file(displayNifti(z, shown, mapping, map, limit), ""),
        overlay: file(displayNifti(z, shown, mapping, map, limit, 0), "_overlay"),
        magnitude: file(displayNifti(magnitude, shown, mapping, map, limit, 0), "_abs"),
        scored,
      } };
    }
    return last.copies;
  };
}

/**
 * World position (mm) → whether Hide CSF hides the scored voxel there: `csf` in the order of
 * `valid`, which `mapping` places on the grid of `header`.
 */
function csfHiddenAt(valid: Uint8Array, csf: ArrayLike<number>, mapping: Int32Array, header: SubjectMap["header"]): (mm: ArrayLike<number>) => boolean {
  const shown = outsideCsf(valid, csf);
  return hiddenAt(Uint8Array.from(valid, (s, v) => (s && !shown[v] ? 1 : 0)), mapping, header);
}

/** World position (mm) → whether the voxel there is `hide`den (1, in the order `mapping` places on the grid of `header`). */
function hiddenAt(hide: ArrayLike<number>, mapping: Int32Array, header: SubjectMap["header"]): (mm: ArrayLike<number>) => boolean {
  const hidden = new Uint8Array(header.nx * header.ny * header.nz);
  for (let v = 0; v < mapping.length; v++) if (hide[v]) hidden[mapping[v]] = 1;
  const locate = voxelAtMm(header);
  return (mm) => {
    const voxel = locate(mm);
    return voxel !== null && hidden[voxel.index] === 1;
  };
}

/** Whether the viewer hides the CSF voxels (the toolbar's Hide CSF box). */
const hideCsf = () => ($("hideCsf") as HTMLInputElement).checked;
/** Whether the viewer hides the voxels where CSF or WM was clamped (the toolbar's Hide clamped box). */
const hideClamped = () => ($("hideClamped") as HTMLInputElement).checked;

/** Show a message in the status bar and write it to the log (an error in red). */
function status(message: string, error = false) {
  showStatus(message, error);
  log.log(message, error ? "error" : "info");
}

/** The status bar only, for a step that is starting ("…"): the log gets one line when it ends. */
function showStatus(message: string, error = false) {
  $("statusText").textContent = message;
  $("statusText").classList.toggle("error", error);
}

const uiCovariates = () => parseCovariates(($("age") as HTMLInputElement).value, ($("sex") as HTMLSelectElement).value);
const markerInputs = () => inputs.filter((i): i is InputMap & { role: Marker } => isMarker(i.role ?? ""));
const tissueInput = (name: TissueCovariate) => inputs.find((i) => i.role === name);

function refreshActions() {
  const inputsReady = rawMode() ? rawMissing().length === 0 && rawThreads() !== null : markerInputs().length > 0 && TISSUE_COVARIATES.every(tissueInput);
  // ComBat models, when given, need the scan's batch, and must be read before a run starts.
  const combatReady = !combatLoading && !combatFailed && (!combat || (combatBatch() !== "" && !combatBatchProblem()));
  const ready = !running && storeSource && uiCovariates() && inputsReady && combatReady;
  ($("runButton") as HTMLButtonElement).disabled = !ready;
}

/** While scoring, nothing that feeds the run may change. */
function setBusy(busy: boolean) {
  for (const id of ["imageInput", "backgroundInput", "clearBackgroundButton", "storeFolder", "storeUrl", "age", "sex", "clearCacheButton",
    "modeRaw", "modeMaps", "rawInput", "clearRawButton", "peDirection", "correction", "threads",
    "combatUrl", "combatFolder", "combatBatch", "clearCombatButton"]) ($(id) as HTMLInputElement).disabled = busy;
  for (const select of $("mapList").querySelectorAll("select")) select.disabled = busy;
  exampleControl.setDisabled(busy);
  refreshActions();
}

const results = createResultList<ZmapOutput | MaskOutput>({
  element: $("resultList"),
  onView: (stage) => void showOutput(stage),
  onDownload: (_stage, result) => result && downloadFile(result.file),
});

/** The z-maps, each followed by its out-of-range mask, then the other downloads. */
function renderResults(order: string[] = Object.keys(outputs)) {
  const rows: Record<string, ZmapOutput | MaskOutput> = {};
  const stages: string[] = [];
  for (const marker of order) {
    rows[marker] = outputs[marker];
    stages.push(marker);
    if (masks[marker]) {
      rows[`${marker}-outside`] = masks[marker];
      stages.push(`${marker}-outside`);
    }
  }
  for (const [key, row] of Object.entries(downloads)) {
    rows[key] = row;
    stages.push(key);
  }
  results.render(rows, stages);
}

/**
 * Show a z-map. `logged`: whether the "Showing…" line also goes to the log; not for redisplays
 * from the viewer's own controls (Hide CSF, ±|z|, opacity), which would repeat it at each change.
 */
async function showOutput(marker: string, logged = true) {
  const output = outputs[marker];
  if (!output) return;
  const mismatch = background && backgroundProblem(background, output.header);
  if (mismatch) {
    setBackground(null);
    status(mismatch, true);
  }
  shownMarker = marker;
  await viewer.show({ ...output.views({ limit: zLimit, hideCsf: hideCsf(), hideClamped: hideClamped() }), background: background?.file, limit: zLimit }, (mm) => {
    const voxel = output.locate(mm);
    if (!voxel) return "";
    const value = output.values[voxel.index];
    const where = `${voxel.centre.map((v) => Number(v.toFixed(1))).join(", ")} mm`;
    // The readout keeps a hidden voxel's z (a decision on #33), and says why it is hidden: by the voxel as drawn.
    const why = [hideCsf() && output.hiddenAt?.(mm) && "CSF", hideClamped() && output.clampedAt?.(mm) && "clamped"].filter(Boolean);
    const hidden = why.length ? ` · hidden (${why.join(", ")})` : "";
    // Which tissue covariates were clamped at the voxel scored (#39).
    const clampedHere = clampedText(output.outside[voxel.index]);
    const clamped = clampedHere && ` · ${clampedHere}`;
    return `${where} · ${Number.isFinite(value) ? `${marker} z = ${value.toFixed(3)}${clamped}${hidden}` : `${marker} not scored`}`;
  });
  $("emptyState").hidden = true;
  if (!mismatch) (logged ? status : showStatus)(showingText(marker));
}

function showingText(marker: string): string {
  const output = outputs[marker];
  const csf = hideCsf() && output?.hiddenAt ? ` · hidden where CSF probability > ${CSF_HIDE_THRESHOLD}` : "";
  const clamped = !hideClamped() || !output?.clampedAt ? "" : output.anyClamped ? " · hidden where CSF or WM was clamped" : " · CSF and WM clamped nowhere";
  if (!background) return `Showing ${marker} z-map · colour saturates at |z| = ${zLimit}${csf}${clamped}`;
  const { fromZ, opacity } = overlayStyle();
  return `Showing ${marker} z-map over ${background.name} · ${fromZ
    ? `opacity grows with |z|, opaque and colour saturated at |z| = ${zLimit}`
    : `opacity ${Math.round(100 * opacity)}%, colour saturates at |z| = ${zLimit}`}${csf}${clamped}`;
}

/** The z-map's opacity over a background, from the controls. */
const overlayStyle = () => ({
  fromZ: ($("opacityFromZ") as HTMLInputElement).checked,
  opacity: Number(($("overlayOpacity") as HTMLInputElement).value),
});

/** Apply the opacity controls: they act over a background only, and the slider is for uniform opacity. */
function applyOverlayStyle() {
  const style = overlayStyle();
  ($("opacityFromZ") as HTMLInputElement).disabled = !background;
  ($("overlayOpacity") as HTMLInputElement).disabled = !background || style.fromZ;
  $("overlayOpacityValue").textContent = `${Math.round(100 * style.opacity)}%`;
  void viewer.setOverlayOpacity(style)
    .then(() => { if (shownMarker && outputs[shownMarker] && background) showStatus(showingText(shownMarker)); })
    .catch((error) => status(`Viewer: ${(error as Error).message}`, true));
}

/** Least share of the z-map's field of view a background must cover. */
const MIN_BACKGROUND_OVERLAP = 0.5;

/** Why a background cannot sit under a z-map on `header`'s grid, if it cannot. */
function backgroundProblem(image: BackgroundImage, header: SubjectMap["header"]): string | undefined {
  const overlap = fieldOfViewOverlap(image.header, header);
  if (overlap >= MIN_BACKGROUND_OVERLAP) return undefined;
  return `${image.name}: its field of view covers only ${Math.round(100 * overlap)}% of the z-map grid; is it in UK Biobank space?`;
}

function setBackground(image: (BackgroundImage & { file: File }) | null) {
  background = image;
  $("backgroundInfo").hidden = !image;
  $("backgroundInfo").textContent = image ? `${image.name} · ${image.header.nx}×${image.header.ny}×${image.header.nz} at ${image.header.voxelSize.map((v) => Number(v.toFixed(2))).join("×")} mm` : "";
  $("clearBackgroundButton").hidden = !image;
  applyOverlayStyle();
}

/**
 * Show what there is: the shown z-map, else (raw mode) the subject's T1 as uploaded, else (maps
 * mode) the background alone, else nothing.
 */
async function redisplay() {
  if (shownMarker && outputs[shownMarker]) return showOutput(shownMarker);
  const t1 = rawMode() ? rawFiles?.t1 ?? null : null;
  const image = rawMode() ? t1 : background?.file;
  if (!image) {
    await viewer.show({}, null);
    $("emptyState").hidden = false;
    return;
  }
  await viewer.show({ background: image }, null);
  $("emptyState").hidden = true;
  if (t1) status(`T1 ${t1.name} shown as uploaded · compute z-maps to see them on it`);
  else status(`Background ${background!.name} loaded · compute z-maps to draw them over it`);
}

/** Read a background image; the first file is used. */
async function loadBackground(files: File[]) {
  if (running) throw new Error("Wait for the current run to finish, or cancel it.");
  const [file] = files;
  const image = { ...(await readBackground(file.name, file)), file };
  const reference = (shownMarker && outputs[shownMarker]?.header) || inputs[0]?.map.header;
  const problem = reference && backgroundProblem(image, reference);
  if (problem) throw new Error(problem);
  setBackground(image);
  await redisplay();
  if (files.length > 1) status(`Background: using ${file.name}; ignored ${files.slice(1).map((f) => f.name).join(", ")}`, true);
}

function renderMapList() {
  const list = $("mapList");
  list.replaceChildren(
    ...inputs.map((input, index) => {
      const field = document.createElement("div");
      field.className = "nd-field";
      const label = document.createElement("label");
      label.htmlFor = `marker-${index}`;
      label.textContent = input.file.name;
      const select = document.createElement("select");
      select.id = `marker-${index}`;
      select.append(new Option("Not used", ""), ...MARKERS.map((m) => new Option(m, m)), ...TISSUE_COVARIATES.map((t) => new Option(`${TISSUE_LABELS[t]} (covariate)`, t)));
      select.value = input.role ?? "";
      select.disabled = Boolean(running);
      select.onchange = () => {
        const role = isMarker(select.value) || isTissue(select.value as Role) ? (select.value as Role) : null;
        // One map per role: choosing a role takes it from any other map.
        for (const other of inputs) if (other !== input && role && other.role === role) other.role = null;
        input.role = role;
        renderMapList();
        refreshActions();
      };
      field.append(label, select);
      if (input.problem) {
        const message = document.createElement("p");
        message.className = "nd-message warning";
        message.id = `marker-${index}-problem`;
        message.textContent = input.problem;
        select.setAttribute("aria-describedby", message.id);
        field.append(message);
      }
      return field;
    }),
  );
  $("dropZone").classList.toggle("has-files", inputs.length > 0);
}

/** Tell the page drop which files the list holds now, so Undo restores it as it was. */
function reportFiles() {
  $("imageInput").dispatchEvent(new CustomEvent("nd-files", { bubbles: true, detail: { files: inputs.map((i) => i.file) } }));
}

function resetOutputs() {
  outputs = {};
  masks = {};
  downloads = {};
  shownMarker = null;
  results.render({});
}

/** Bumped by clearMaps: a load that started before a clear must not add to the new list. */
let loadGeneration = 0;

/** Read maps and add them to the list; a newer map of a marker or tissue replaces the older one. Returns the maps read. */
async function loadMaps(files: File[], signal?: AbortSignal): Promise<InputMap[]> {
  if (running) throw new Error("Wait for the current run to finish, or cancel it.");
  const generation = loadGeneration;
  const loaded: InputMap[] = [];
  for (const file of files) {
    signal?.throwIfAborted();
    if (generation !== loadGeneration) return [];
    try {
      const map = await loadSubjectMap(file.name, await file.arrayBuffer());
      loaded.push({ file, map, role: guessRole(file.name), problem: store ? gridProblem(map, store) : undefined });
    } catch (error) {
      status((error as Error).message, true);
    }
  }
  signal?.throwIfAborted();
  if (generation !== loadGeneration || running) return [];
  // One map per role: within this batch the last file wins, and it replaces an earlier map.
  const seen = new Set<Role>();
  const duplicates: string[] = [];
  for (const input of [...loaded].reverse()) {
    if (!input.role) continue;
    if (seen.has(input.role)) {
      duplicates.push(input.file.name);
      input.role = null;
    } else seen.add(input.role);
  }
  const replaced = inputs.filter((i) => i.role && seen.has(i.role));
  inputs = [...inputs.filter((i) => !replaced.includes(i)), ...loaded];
  resetOutputs();
  renderMapList();
  // The page drop records what an input holds; tell it after every change
  // (drop-zone adds never fire `change`, and failed files are not in the list).
  reportFiles();
  const unnamed = loaded.filter((i) => !i.role).length;
  const missing = TISSUE_COVARIATES.filter((t) => !tissueInput(t)).map((t) => TISSUE_LABELS[t]);
  if (duplicates.length) status(`Same marker or tissue twice; set to "Not used": ${duplicates.join(", ")}`, true);
  else if (loaded.length) {
    const todo = [unnamed ? `choose what ${unnamed} map(s) are` : "", missing.length ? `add the ${missing.join(" and ")} map${missing.length > 1 ? "s" : ""}` : ""].filter(Boolean);
    status(`${loaded.length} map(s) loaded${todo.length ? ` · ${todo.join("; ")}` : ""}`);
  }
  refreshActions();
  return loaded;
}

function clearMaps() {
  if (running) return; // e.g. the status-bar Undo after a page drop, during a run
  loadGeneration++;
  inputs = [];
  setBackground(null); // it belongs to the subject being replaced
  resetOutputs();
  renderMapList();
  refreshActions();
}

/** Why a map cannot be scored against the store (without its file name, shown beside it), if it cannot. */
function gridProblem(map: SubjectMap, modelStore: ModelStore): string | undefined {
  try {
    gridMapping(map, modelStore.grid);
    return undefined;
  } catch (error) {
    const message = (error as Error).message;
    return message.startsWith(`${map.name}: `) ? message.slice(map.name.length + 2) : message;
  }
}

/** Open the chosen store once; a store chosen meanwhile wins over a slow open. */
async function ensureStore(): Promise<ModelStore> {
  const source = storeSource;
  if (!source) throw new Error("Choose a model store under Normative models");
  if (store) return store;
  showStatus("Opening model store…");
  const opened = await openModelStore(source);
  if (storeSource !== source) throw new Error("The model store changed while it was opening; run again.");
  store = opened;
  log.log(`Model store ${opened.label}: ${opened.family}, ${opened.markers.join(", ")}, ${opened.grid.nVox} voxels`, "info");
  for (const input of inputs) input.problem = gridProblem(input.map, opened);
  renderMapList();
  return opened;
}

function setStoreSource(source: StoreSource | null) {
  storeSource = source;
  store = null;
  for (const input of inputs) input.problem = undefined;
  renderMapList();
  refreshActions();
}

// --- ComBat models (issue #41) -----------------------------------------------------------------
// A site's models from voxnorm combat --mode fit, one <marker>.npz per marker: each marker's map
// is harmonized with its model, at the scan's batch, before it is scored.

/** The ComBat models in use: one per marker that has one, and every batch any of them was fit on. */
interface CombatSet {
  label: string;
  models: Partial<Record<Marker, CombatModel>>;
  batches: string[];
}
let combat: CombatSet | null = null;
/** While ComBat models are being read: no run until they are in. */
let combatLoading = false;
/** The chosen ComBat models could not be read: no run (it would score without them) until fixed or removed. */
let combatFailed = false;
/** Bumped by every change of the ComBat models, so a slow read cannot replace a newer choice. */
let combatGeneration = 0;
/** The URL the ComBat models in use (or being read) came from; null for a folder or none. */
let combatUrlInUse: string | null = null;
const combatBatch = () => ($("combatBatch") as HTMLSelectElement).value;
/** The batch the user chose: kept as it is when the models change, never replaced by another. */
let chosenBatch = "";
/** File name of a marker's ComBat model. */
const combatFile = (marker: Marker) => `${marker}.npz`;

function setCombat(set: CombatSet | null) {
  combat = set;
  const select = $("combatBatch") as HTMLSelectElement;
  const batches = set?.batches ?? [];
  // The chosen batch stays chosen, even when the new models do not know it (the error below says so).
  const kept = chosenBatch && !batches.includes(chosenBatch) ? [new Option(`${chosenBatch} (not in these models)`, chosenBatch)] : [];
  select.replaceChildren(new Option("Choose…", ""), ...batches.map((b) => new Option(b, b)), ...kept);
  select.value = chosenBatch;
  $("combatBatchField").hidden = !set;
  // Shown while loading too: removing the models cancels a slow read.
  $("clearCombatButton").hidden = !set && !combatFailed && !combatLoading;
  $("combatInfo").hidden = !set;
  $("combatInfo").textContent = set ? `${set.label} · ${Object.keys(set.models).join(", ")}` : "";
  updateCombatNote();
  refreshActions();
}

/**
 * Why the chosen batch cannot be used with the ComBat models, or null: every model must have been
 * fit on it (VoxNorm's --mode apply cannot correct a scan of another batch, and no other batch is
 * ever used instead).
 */
function combatBatchProblem(): string | null {
  const batch = combat ? combatBatch() : "";
  if (!combat || !batch) return null;
  const models = Object.values(combat.models) as CombatModel[];
  const without = models.filter((m) => !m.batches.includes(batch));
  if (!without.length) return null;
  if (without.length === models.length) return `Batch ${batch} is not in these ComBat models (fit on ${combat.batches.join(", ")}).`;
  return `Batch ${batch} is not in the ComBat model${without.length > 1 ? "s" : ""} for ${without.map((m) => `${m.marker} (fit on ${m.batches.join(", ")})`).join(", ")}: every model must be fit on the scan's batch.`;
}

/** The Batch field's error, and maps mode's site note: harmonized with ComBat, or site effects not removed. */
function updateCombatNote() {
  const problem = combatBatchProblem();
  const select = $("combatBatch");
  select.setAttribute("aria-invalid", String(Boolean(problem)));
  $("combatBatchError").hidden = !problem;
  $("combatBatchError").textContent = problem ?? "";
  const batch = combat && !problem ? combatBatch() : "";
  $("siteWarning").hidden = Boolean(batch);
  $("combatNote").hidden = !batch;
  $("combatNote").textContent = batch ? `Harmonized with ComBat before scoring: batch ${batch}, models for ${Object.keys(combat!.models).join(", ")}.` : "";
}

/** Forget the ComBat models: score without ComBat. */
function clearCombat() {
  combatGeneration++;
  combatLoading = false;
  combatFailed = false;
  combatUrlInUse = null;
  chosenBatch = "";
  ($("combatUrl") as HTMLInputElement).value = "";
  setCombat(null);
}

/** Read each marker's model with `read` (null: none for that marker), check them, and use them. */
async function loadCombat(label: string, read: (marker: Marker) => Promise<Uint8Array | null>) {
  if (running) throw new Error("Wait for the current run to finish, or cancel it.");
  const generation = ++combatGeneration;
  combatFailed = false;
  combatLoading = true;
  setCombat(null);
  refreshActions();
  showStatus(`Reading the ComBat models in ${label}…`);
  try {
    const models: Partial<Record<Marker, CombatModel>> = {};
    for (const marker of MARKERS) {
      const bytes = await read(marker);
      if (generation !== combatGeneration) return;
      if (bytes) models[marker] = await loadCombatModel(bytes, { marker, label: `${label}/${combatFile(marker)}` });
    }
    if (generation !== combatGeneration) return;
    const found = Object.values(models) as CombatModel[];
    if (!found.length) throw new Error(`${label}: no ComBat model found (${MARKERS.map(combatFile).join(", ")})`);
    const batches = [...new Set(found.flatMap((m) => m.batches))].sort();
    combatLoading = false;
    setCombat({ label, models, batches });
    const without = MARKERS.filter((m) => !models[m]);
    const problem = combatBatchProblem();
    status(`ComBat models for ${Object.keys(models).join(", ")}, fit on ${batches.join(", ")}${without.length ? ` · no model for ${without.join(", ")}: scored uncorrected` : ""}${problem ? ` · ${problem}` : chosenBatch ? "" : " · choose the scan's batch"}`, Boolean(problem));
  } catch (error) {
    if (generation === combatGeneration) {
      combatFailed = true;
      // Entering the same URL again retries it.
      combatUrlInUse = null;
      $("clearCombatButton").hidden = false;
      throw new Error(`${(error as Error).message} · fix the ComBat models or remove them to score without ComBat`, { cause: error });
    }
  } finally {
    if (generation === combatGeneration) {
      combatLoading = false;
      refreshActions();
    }
  }
}

/** Use the ComBat models in a folder (<marker>.npz at its top level). */
function useCombatFolder(files: File[]) {
  const label = files[0].webkitRelativePath.split("/")[0] || "the folder";
  const byName = new Map(files.filter((f) => f.webkitRelativePath.split("/").length <= 2).map((f) => [f.name, f]));
  ($("combatUrl") as HTMLInputElement).value = "";
  combatUrlInUse = null;
  return loadCombat(label, async (marker) => {
    const file = byName.get(combatFile(marker));
    return file ? new Uint8Array(await file.arrayBuffer()) : null;
  });
}

/** Use the ComBat models at a URL (<url>/<marker>.npz; a 404, 403 or 410 means no model for that marker:
 * S3 and CloudFront answer 403 for a missing file when listing is not allowed). */
function useCombatUrl(url: string) {
  const base = url.replace(/\/+$/, "");
  ($("combatUrl") as HTMLInputElement).value = url;
  combatUrlInUse = url;
  return loadCombat(base, async (marker) => {
    const address = `${base}/${combatFile(marker)}`;
    let response: Response;
    try {
      response = await fetch(address);
    } catch (error) {
      throw new Error(`${address}: ${(error as Error).message} (is the server reachable, and does it allow CORS?)`, { cause: error });
    }
    if ([403, 404, 410].includes(response.status)) return null;
    if (!response.ok) throw new Error(`${address}: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  });
}

interface RunResult {
  artifacts: { role: string; file: File }[];
  provenance: Record<string, unknown>;
}

/** What a raw run adds to scoring: the inputs that take the z-maps back to the T1. */
interface RawContext {
  native: NativeInputs;
  /** The UKB 2 mm template (NIfTI bytes): the z-maps' grid. */
  ukb: Uint8Array;
  threads: number;
}

async function run(cov: Covariates, signal: AbortSignal, raw?: RawContext): Promise<RunResult> {
  // ComBat is optional, but models that were chosen must be read before scoring, never skipped.
  if (combatLoading) throw new Error("Wait for the ComBat models to be read, or remove them to score without ComBat");
  if (combatFailed) throw new Error("The ComBat models failed to load: fix them, or remove them to score without ComBat");
  const modelStore = await ensureStore();
  signal.throwIfAborted();
  const chosen = markerInputs();
  if (!chosen.length) throw new Error("Load at least one map and choose its marker");
  // The tissue maps are every voxel model's covariates: without them nothing is scored.
  const tissueMaps: Partial<Record<TissueCovariate, SubjectMap>> = {};
  for (const name of TISSUE_COVARIATES) {
    const input = tissueInput(name);
    if (!input) throw new Error(`Load the ${TISSUE_LABELS[name]} map (${name}): the models use it as a covariate`);
    if (input.problem) throw new Error(`${input.file.name}: ${input.problem}`);
    tissueMaps[name] = input.map;
  }
  const tissue = tissueOnGrid(modelStore.grid, tissueMaps);
  const batch = combat ? combatBatch() : "";
  if (combat && !batch) throw new Error("Choose the scan's batch for the ComBat models under Normative models");
  const batchProblem = combatBatchProblem();
  if (batchProblem) throw new Error(batchProblem);
  const combatSet = combat;
  /** The marker's ComBat model and the scan's batch, when the marker has a model. */
  const combatFor = (marker: Marker) => (combatSet?.models[marker] ? { model: combatSet.models[marker]!, batch } : undefined);
  // ISOVF is scored only inside the field of view its session's FA map marks.
  const fieldOfView = (marker: Marker) => chosen.find((i) => i.role === FIELD_OF_VIEW[marker] && !i.problem)?.map;
  const whyNot = (input: InputMap & { role: Marker }): string | undefined => {
    if (input.problem) return input.problem;
    if (!modelStore.markers.includes(input.role)) return `the store has no ${input.role} models`;
    const needed = FIELD_OF_VIEW[input.role];
    if (needed && !fieldOfView(input.role)) return `${input.role} needs the ${needed} map of the same session: load it too`;
    return undefined;
  };
  const usable = chosen.filter((i) => !whyNot(i));
  // Skipped maps with their reasons: not scoreable up front, or nothing could be scored in them.
  const skipped: { input: InputMap & { role: Marker }; reason: string }[] = chosen.flatMap((input) => {
    const reason = whyNot(input);
    return reason ? [{ input, reason }] : [];
  });
  for (const { input, reason } of skipped) log.log(`${input.file.name}: ${reason}`, "warning");
  if (!usable.length) throw new Error(`${skipped[0].input.file.name}: ${skipped[0].reason}`);

  resetOutputs();
  // The raw view's T1 is not in UKB space, so it cannot sit under maps-mode z-maps.
  if (!raw && background && background === rawViewBackground) setBackground(null);
  const produced: Record<string, ZmapOutput> = {};
  const producedMasks: Record<string, MaskOutput> = {};
  /** Voxels ComBat corrected, per marker it corrected. */
  const corrected: Record<string, number> = {};
  let anyClamped = false;
  let anyUnscored = false;
  const levels: Record<string, Record<string, string>> = {};
  const clamped: Record<string, Record<string, number>> = {};
  const unscored: Record<string, { missingCovariate: number; unknownLevel: number }> = {};
  const done: (InputMap & { role: Marker })[] = [];
  const started = performance.now();
  try {
    for (const [k, input] of usable.entries()) {
      const marker = input.role;
      const share = (f: number) => (k + f) / usable.length;
      let result: Awaited<ReturnType<typeof scoreMap>>;
      try {
        result = await scoreMap({
          store: modelStore,
          map: input.map,
          marker,
          covariates: cov,
          tissue,
          fieldOfView: fieldOfView(marker),
          combat: combatFor(marker),
          signal,
          onStatus: (message) => showStatus(message),
          onLoadProgress: (f) => progress.setProgress(share(f)),
        });
      } catch (error) {
        // One map with nothing to score must not discard the others; cancellation and real errors still stop the run.
        if (!(error instanceof NothingScoredError)) throw error;
        log.log(error.message, "warning");
        skipped.push({ input, reason: error.message });
        progress.setProgress(share(1));
        continue;
      }
      done.push(input);
      const { z, valid, mapping, scored, nifti } = result;
      levels[marker] = result.levels;
      clamped[marker] = result.counts.clamped;
      const { missingCovariate, unknownLevel } = result.counts;
      unscored[marker] = { missingCovariate, unknownLevel };
      anyUnscored ||= missingCovariate + unknownLevel > 0;
      anyClamped ||= Object.values(result.counts.clamped).some((n) => n > 0);
      // Clamping is logged once for the run, after the loop: the tissue maps are the same for every marker.
      for (const notice of skippedNotices(result.counts)) log.log(`${marker}: ${notice}`, "warning");
      const name = zmapFileName(marker);
      const { nx, ny, nz } = input.map.header;
      const values = new Float32Array(nx * ny * nz).fill(Number.NaN);
      const outside = new Uint8Array(nx * ny * nz);
      for (let v = 0; v < mapping.length; v++) {
        if (!valid[v]) continue;
        values[mapping[v]] = z[v];
        outside[mapping[v]] = result.outside[v];
      }
      const hideMask = tissueClamped(valid, result.outside);
      produced[marker] = {
        description: `${marker} z-map · ${scored.toLocaleString("en")} voxels`,
        file: new File([nifti as Uint8Array<ArrayBuffer>], name, { type: "application/gzip" }),
        views: displayCopies(z, valid, mapping, input.map, name, tissue.probCSF, hideMask),
        header: input.map.header,
        values,
        outside,
        locate: voxelAtMm(input.map.header),
        hiddenAt: csfHiddenAt(valid, tissue.probCSF, mapping, input.map.header),
        clampedAt: hiddenAt(hideMask, mapping, input.map.header),
        anyClamped: hideMask.includes(1),
      };
      producedMasks[marker] = {
        description: `${marker} covariates out of range`,
        file: new File([result.outsideNifti as Uint8Array<ArrayBuffer>], outsideFileName(marker), { type: "application/gzip" }),
        viewable: false,
      };
      if (result.harmonized) corrected[marker] = result.harmonized.corrected;
      log.log(`${marker}: ${scored.toLocaleString("en")} voxels scored at ${levelsText(result.levels)}`, "info");
      progress.setProgress(share(1));
    }
  } finally {
    // Also when the run is cancelled or fails part way: the markers scored so far were clamped.
    for (const line of clampingSummary(cov, clamped, chosen.map((i) => i.role))) log.log(line, "warning");
  }
  if (!done.length) throw new Error(skipped.at(-1)!.reason);
  const uncorrected = combatSet ? done.map((i) => i.role).filter((m) => !(m in corrected)) : [];
  if (combatSet) {
    const list = Object.entries(corrected).map(([m, n]) => `${m} (${n.toLocaleString("en")} voxels)`).join(", ");
    log.log(`ComBat ${combatSet.label}, batch ${batch}: corrected ${list || "nothing"}${uncorrected.length ? ` · no model, scored uncorrected: ${uncorrected.join(", ")}` : ""}`, uncorrected.length ? "warning" : "info");
  }
  if (raw) {
    // Raw data: the z-maps on the subject's T1; the downloads are in native space only.
    const view = await toNative(produced, raw, signal);
    outputs = view.outputs;
    masks = {};
    downloads = view.downloads;
    rawViewBackground = view.background;
    setBackground(view.background);
  } else {
    outputs = produced;
    masks = producedMasks;
  }
  const order = done.map((i) => i.role);
  renderResults(order);
  ($("outputSection") as HTMLDetailsElement).open = true;
  await showOutput(order[0]);
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  progress.end(`${done.length} z-map(s) ready in ${seconds} s`);
  const skippedNote = skipped.length ? ` · skipped ${skipped.map(({ input }) => input.role).join(", ")} (see log)` : "";
  // Raw runs download no out-of-range masks: the log is where the clamping is reported.
  const clampNote = anyClamped ? ` · some covariates were outside the training range and clamped (see log${raw ? "" : " and the out-of-range masks"})` : "";
  const unscoredNote = anyUnscored ? " · some voxels could not be scored (see log)" : "";
  status(`${done.length} z-map(s) ready · ${seconds} s${unscoredNote}${clampNote}${skippedNote}`, skipped.length > 0);
  return {
    artifacts: [
      ...Object.values(outputs).map((o) => ({ role: "zmap", file: o.file })),
      ...Object.values(masks).map((o) => ({ role: "outside", file: o.file })),
      ...Object.values(downloads).map((o) => ({ role: "t1", file: o.file })),
    ],
    provenance: {
      method: "voxnorm-blr-apply",
      space: raw ? "native" : "UKB",
      store: modelStore.label,
      family: modelStore.family,
      covariates: cov,
      tissue: Object.fromEntries(TISSUE_COVARIATES.map((t) => [t, tissueInput(t)?.file.name])),
      markers: order,
      // Without ComBat, site effects are not removed: scored at the store's own most common scanner
      // and sequence. With it, at Scanner=Other where the store has it (voxnorm normative --combat).
      levels,
      combat: combatSet ? {
        models: combatSet.label,
        batch,
        corrected,
        uncorrected,
        fitted: Object.fromEntries(Object.entries(combatSet.models).map(([m, model]) => [m, model!.meta.created ?? null])),
      } : null,
      clamped,
      unscored,
      skipped: skipped.map(({ input, reason }) => ({ file: input.file.name, marker: input.role, reason })),
    },
  };
}

/** A raw run's native-space z-map name: <MARKER>_zscore_native.nii.gz. */
const nativeZmapName = (marker: Marker) => zmapFileName(marker).replace(/\.nii\.gz$/, "_native.nii.gz");
/** A raw run's processed T1 (bias-corrected, denoised, scaled 0 to 100), on its own grid. */
const NATIVE_T1_NAME = "T1_processed_native.nii.gz";

/**
 * A raw run's z-maps on the subject's T1 (issue #29). The viewer shows them on the T1 turned and
 * moved into UKB orientation, and its readout gives the true z of the UKB voxel under the
 * crosshair. The downloads are in native space: each z-map at 2 mm on the T1's orientation and
 * extent, and the processed T1 on its own grid.
 */
async function toNative(produced: Record<string, ZmapOutput>, raw: RawContext, signal: AbortSignal) {
  showStatus("Taking the z-maps back to the subject's T1…");
  const zmaps: Record<string, Uint8Array> = {};
  for (const [marker, output] of Object.entries(produced)) zmaps[marker] = new Uint8Array(await output.file.arrayBuffer());
  // The CSF is for display only (Hide CSF): without it the z-maps are still shown, with nothing hidden.
  const csfMap = tissueInput("probCSF");
  const csf = csfMap ? new Uint8Array(await csfMap.file.arrayBuffer()) : undefined;
  // Each marker's clamped voxels (CSF or WM) on the UKB grid, resampled as the CSF is: display only (Hide clamped).
  const clamped = Object.fromEntries(Object.entries(produced).map(([marker, output]) => [marker, Uint8Array.from(output.outside, (bits) => (bits & TISSUE_CLAMP_BITS ? 1 : 0))]));
  const result = await runNativeWorker({ native: raw.native, ukb: raw.ukb, zmaps, csf, clamped, threads: raw.threads, signal });
  let viewCsf: ArrayLike<number> | null = null;
  let csfProblem = csfMap ? result.view.csfError : "there is no CSF probability map";
  if (result.view.csf) {
    try {
      viewCsf = (await loadSubjectMap("probCSF_view.nii", result.view.csf.buffer as ArrayBuffer)).data;
    } catch (error) {
      csfProblem = (error as Error).message;
    }
  }
  if (!viewCsf) log.log(`Hide CSF is off for this run's z-maps: ${csfProblem ?? "the CSF probability did not come back"}`, "warning");
  const viewClamped: Record<string, ArrayLike<number>> = {};
  let clampedProblem = result.view.clampedError;
  try {
    for (const [marker, bytes] of Object.entries(result.view.clamped ?? {})) viewClamped[marker] = (await loadSubjectMap(`${marker}_clamped_view.nii`, bytes.buffer as ArrayBuffer)).data;
  } catch (error) {
    clampedProblem = (error as Error).message;
  }
  if (clampedProblem) log.log(`Hide clamped is off for this run's z-maps: ${clampedProblem}`, "warning");
  const lookup = await loadSubjectMap("ukb_voxel.nii", result.view.ukbVoxel.buffer as ArrayBuffer);
  const locateView = voxelAtMm(lookup.header);
  // The view voxel under the crosshair → the UKB voxel it maps to, whose true z the readout gives.
  const locate: ZmapOutput["locate"] = (mm) => {
    const voxel = locateView(mm);
    const k = voxel ? lookup.data[voxel.index] : 0;
    return voxel && k > 0 ? { index: k - 1, centre: voxel.centre } : null;
  };
  const outputs: Record<string, ZmapOutput> = {};
  for (const [marker, output] of Object.entries(produced)) {
    const name = nativeZmapName(marker as Marker);
    const map = await loadSubjectMap(`${marker}_view.nii`, result.view.zmaps[marker].buffer as ArrayBuffer);
    const z = Float64Array.from(map.data);
    const valid = Uint8Array.from(z, (v) => (v !== 0 && Number.isFinite(v) ? 1 : 0));
    const identity = Int32Array.from(z, (_, i) => i);
    // Hidden or not by the view voxel as drawn (more than half from clamped UKB voxels), as for the CSF.
    const share = clampedProblem ? undefined : viewClamped[marker];
    if (!share && !clampedProblem) log.log(`Hide clamped is off for ${marker}'s z-map: its clamped mask did not come back`, "warning");
    const hideMask = share ? clampedOnView(valid, share) : new Uint8Array(valid.length);
    outputs[marker] = {
      description: `${marker} z-map in native space · 2 mm`,
      file: new File([result.native.zmaps[marker] as Uint8Array<ArrayBuffer>], name, { type: "application/gzip" }),
      views: displayCopies(z, valid, identity, map, name, viewCsf, hideMask),
      header: map.header,
      values: output.values,
      outside: output.outside,
      locate,
      // Hidden or not by the view voxel under the crosshair, as drawn; the z is the UKB voxel's.
      hiddenAt: viewCsf && csfHiddenAt(valid, viewCsf, identity, map.header),
      clampedAt: share ? hiddenAt(hideMask, identity, map.header) : null,
      anyClamped: hideMask.includes(1),
    };
  }
  const t1 = new File([gzipSync(raw.native.t1, { level: 6 }) as Uint8Array<ArrayBuffer>], NATIVE_T1_NAME, { type: "application/gzip" });
  const viewT1 = new File([result.view.t1 as Uint8Array<ArrayBuffer>], "T1_view.nii");
  const downloads: Record<string, MaskOutput> = { t1: { description: "Processed T1 in native space · its own grid", file: t1, viewable: false } };
  return { outputs, downloads, background: { ...(await readBackground("the subject's T1", viewT1)), file: viewT1 } };
}

/** One run at a time, from the UI or automation; the footer × cancels it. */
async function guardedRun(cov: Covariates, signal?: AbortSignal, raw?: RawContext): Promise<RunResult> {
  if (running) throw new Error("A run is already in progress.");
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  running = controller;
  setBusy(true);
  progress.begin("Computing z-maps…", { cancellable: true });
  try {
    return await run(cov, controller.signal, raw);
  } catch (error) {
    const aborted = (error as Error).name === "AbortError";
    progress.end(aborted ? "Cancelled" : "Failed", { success: false });
    status(aborted ? "Cancelled" : (error as Error).message, !aborted);
    throw error;
  } finally {
    signal?.removeEventListener("abort", abort);
    running = null;
    progress.setCancellable(false);
    setBusy(false);
  }
}

// --- Raw DWI + T1 ---------------------------------------------------------------------------
// The pipeline worker makes the UK Biobank-space maps, which then go through the maps mode's
// list and scoring as if the user had loaded them; the native-view worker then takes the z-maps
// back to the subject's T1 (toNative).

const rawMode = () => ($("modeRaw") as HTMLInputElement).checked;
let rawPicked: File[] = [];
let rawFiles: RawFiles | null = null;
/** The series' sidecar's TotalReadoutTime (s), or null: the pipeline then uses 0.05 s, silently. */
let rawReadout: number | null = null;
const rawSettings = () => ({
  direction: ($("peDirection") as HTMLSelectElement).value,
  correction: ($("correction") as HTMLSelectElement).value as Correction,
  synb0: synb0Available,
});
/** Whether Synb0-DisCo's model files have a folder to come from (synb0-assets.ts); its option is off otherwise. */
const synb0Available = synb0Models() !== null;
{
  const option = $("correction").querySelector('option[value="synb0"]') as HTMLOptionElement;
  option.disabled = !synb0Available;
  if (!synb0Available) option.textContent += " – model files not hosted yet";
}
/** The threads the device reports: the default and the most the Threads box takes. */
function deviceThreads(): number {
  return Math.max(1, Math.floor(navigator.hardwareConcurrency || 1));
}
/** The Threads box as a budget (empty: defaultThreads), or null when it holds something else than 1 to deviceThreads(). */
function rawThreads(): number | null {
  const box = $("threads") as HTMLInputElement;
  // Malformed text in a number box ("1e", "-") reads as "", which would mean the default.
  if (box.validity.badInput) return null;
  return parseThreads(box.value, deviceThreads());
}
function rawMissing(): string[] {
  return rawFiles ? missingForRun(rawFiles, rawSettings()) : ["the T1 and the DWI series"];
}

// The inactive panel is hidden and inert, so page drops, the shell's handoff and the example
// selector reach only the active mode's file input. Advanced settings are raw mode's only.
function showMode() {
  const raw = rawMode();
  $("rawMode").hidden = !raw;
  $("rawMode").inert = !raw;
  $("mapsMode").hidden = raw;
  $("mapsMode").inert = raw;
  $("advancedSettings").hidden = !raw;
  $("emptyState").textContent = raw
    ? "Drop the T1 and the DWI series with its .bval, .bvec and .json anywhere."
    : "Drop DTI or NODDI maps and the tissue probability maps anywhere, or choose an example.";
  refreshActions();
  void redisplay().catch((error) => status(`Viewer: ${(error as Error).message}`, true));
}

/**
 * Add picked or dropped raw files to the ones already chosen (so anat/ and dwi/ can be picked in
 * turn), sort them, and fill the acquisition fields from a new series' sidecar.
 */
async function loadRaw(files: File[]) {
  if (running) throw new Error("Wait for the current run to finish, or cancel it.");
  const all = addRawFiles(rawPicked, files);
  const counts = new Map<File, number>();
  for (const file of all) if (/\.bval$/i.test(file.name)) counts.set(file, (await file.text()).trim().split(/\s+/).filter(Boolean).length);
  const sorted = sortRawFiles(all, counts);
  if (!sorted.sidecar) rawReadout = null;
  if (sorted.sidecar && sorted.sidecar !== rawFiles?.sidecar) {
    let sidecar: Record<string, unknown> | null = null;
    try {
      sidecar = JSON.parse(await sorted.sidecar.text());
    } catch {
      status(`${sorted.sidecar.name} is not valid JSON; enter the acquisition fields`, true);
    }
    const { direction, totalReadoutTime } = acquisitionFromSidecar(sidecar);
    rawReadout = totalReadoutTime;
    if (direction !== null) ($("peDirection") as HTMLSelectElement).value = direction;
  }
  if (sorted.dwi !== rawFiles?.dwi || sorted.reverse !== rawFiles?.reverse) ($("correction") as HTMLSelectElement).value = defaultCorrection(sorted, { synb0: synb0Available });
  // A new T1 or series is a new subject: earlier z-maps no longer belong to it.
  const newSubject = sorted.t1 !== rawFiles?.t1 || sorted.dwi !== rawFiles?.dwi;
  rawPicked = all;
  rawFiles = sorted;
  if (newSubject) {
    resetOutputs();
    setBackground(null);
  }
  const line = (label: string, file: File | null, extra = "") => `${label}: ${file ? file.name + extra : "—"}`;
  const volumes = sorted.bval ? ` (${counts.get(sorted.bval)} volumes)` : "";
  $("rawFileList").hidden = false;
  $("rawFileList").textContent = [
    line("T1", sorted.t1),
    line("DWI", sorted.dwi, volumes),
    line("Reverse phase-encoding", sorted.reverse),
    sorted.unused.length ? `Not used: ${sorted.unused.map((f) => f.name).join(", ")}` : "",
  ].filter(Boolean).join(" · ");
  $("rawDropZone").classList.add("has-files");
  $("clearRawButton").hidden = false;
  reportRawFiles();
  // The T1 as uploaded, until the run puts the z-maps on it.
  if (newSubject) await redisplay().catch((error) => status(`Viewer: ${(error as Error).message}`, true));
  const missing = rawMissing();
  status(missing.length ? `Raw data loaded · still needed: ${missing.join("; ")}` : "Raw data loaded · enter age and sex, then compute");
  refreshActions();
}

/** Forget the raw files and the acquisition fields, which belong to the subject being replaced. */
function clearRaw() {
  if (running) return; // e.g. the status-bar Undo after a page drop, during a run
  rawPicked = [];
  rawFiles = null;
  rawReadout = null;
  ($("peDirection") as HTMLSelectElement).value = "";
  $("rawFileList").hidden = true;
  $("rawFileList").textContent = "";
  $("rawDropZone").classList.remove("has-files");
  $("clearRawButton").hidden = true;
  // The z-maps and the T1 they are shown on belong to the subject being removed.
  resetOutputs();
  setBackground(null);
  refreshActions();
  void redisplay().catch((error) => status(`Viewer: ${(error as Error).message}`, true));
}

/** Tell the page drop which raw files are chosen now, so Undo restores them as they were. */
function reportRawFiles() {
  $("rawInput").dispatchEvent(new CustomEvent("nd-files", { bubbles: true, detail: { files: rawPicked } }));
}

/** Preprocess the raw data in the pipeline worker, load its maps, then score them as in the maps mode. */
async function guardedRaw(cov: Covariates): Promise<RunResult> {
  if (running) throw new Error("A run is already in progress.");
  const files = rawFiles;
  const missing = rawMissing();
  if (!files || missing.length) throw new Error(`Still needed: ${missing.join("; ")}`);
  const threads = rawThreads();
  if (threads === null) throw new Error(`Threads: enter a whole number from 1 to ${deviceThreads()}`);
  const settings = rawSettings();
  const controller = new AbortController();
  running = controller;
  setBusy(true);
  progress.begin("Preprocessing the raw data…", { cancellable: true });
  progress.startTimer();
  let maps: Record<string, Uint8Array>;
  let context: RawContext;
  let stepLabel = "";
  try {
    await ensureStore(); // fail early, before the long run, if the store cannot open
    showStatus("Loading the UK Biobank templates…");
    const templates = await loadTemplates(controller.signal);
    const bytes = async (file: File) => new Uint8Array(await file.arrayBuffer());
    const result = await runRawWorker({
      inputs: {
        t1: await bytes(files.t1!),
        dwi: await bytes(files.dwi!),
        bval: await files.bval!.text(),
        bvec: await files.bvec!.text(),
        phaseEncodingDirection: settings.direction,
        ...(rawReadout !== null ? { totalReadoutTime: rawReadout } : {}),
        correction: settings.correction,
        ...(settings.correction === "reverse" && files.reverse ? { reverseB0: await bytes(files.reverse), ...(files.reverseBval ? { reverseBval: await files.reverseBval.text() } : {}) } : {}),
      },
      templates,
      threads,
      signal: controller.signal,
      onStep: ({ id, label }, fraction, seconds) => {
        progress.setProgress(fraction);
        if (seconds !== undefined) return; // the step's seconds go to timings.json, not the log
        stepLabel = label;
        showStatus(`${label}…`);
        const line = stepLogLine(id, label, settings.correction);
        if (line) log.log(line, "info");
      },
      onLog: (line) => log.log(line, "info"),
      // shoreline's and SyN-SDC's progress, under the step they belong to: status bar only.
      onProgress: (line) => showStatus(`${stepLabel}… ${line}`),
    });
    maps = result.maps;
    context = { native: result.native, ukb: templates.t1_2mm, threads };
    // Testing (?keepIntermediate): the UK Biobank-space maps and every intermediate in one zip.
    if (result.intermediate) {
      const entries: Record<string, Uint8Array> = {};
      for (const [name, value] of Object.entries(result.maps)) entries[`maps_UKB_${name}.nii`] = value;
      for (const [name, value] of Object.entries(result.intermediate)) {
        if (typeof value === "string") entries[`intermediate/${name}.mat`] = new TextEncoder().encode(value);
        else entries[`intermediate/${name}.nii`] = value;
      }
      entries["timings.json"] = new TextEncoder().encode(JSON.stringify(result.timings, null, 2));
      downloadBlob(new Blob([zipSync(entries, { level: 0 }) as Uint8Array<ArrayBuffer>]), "raw_intermediate.zip");
    }
    const total = Object.values(result.timings).reduce((a, b) => a + b, 0);
    log.log(`Preprocessing done in ${(total / 60).toFixed(1)} min`, "info");
  } catch (error) {
    const aborted = (error as Error).name === "AbortError";
    progress.end(aborted ? "Cancelled" : "Failed", { success: false });
    status(aborted ? "Cancelled" : (error as Error).message, !aborted);
    setBusy(false);
    throw error;
  } finally {
    // loadMaps and clearMaps refuse during a run; the controls stay disabled until scoring ends.
    running = null;
    progress.stopTimer();
    progress.setCancellable(false);
  }
  try {
    const file = (name: string) => new File([maps[name] as Uint8Array<ArrayBuffer>], `maps_UKB_${name}.nii`);
    clearMaps();
    await loadMaps([...MARKERS, ...TISSUE_COVARIATES].filter((name) => maps[name]).map(file));
  } catch (error) {
    progress.end("Failed", { success: false });
    status(`The preprocessed maps did not load: ${(error as Error).message}`, true);
    setBusy(false);
    throw error;
  }
  return guardedRun(cov, undefined, context);
}

$("runButton").addEventListener("click", () => {
  const cov = uiCovariates();
  if (cov) void (rawMode() ? guardedRaw(cov) : guardedRun(cov)).catch(() => {});
});
for (const id of ["modeRaw", "modeMaps"]) $(id).addEventListener("change", showMode);
for (const id of ["peDirection", "correction"]) $(id).addEventListener("input", refreshActions);
($("threads") as HTMLInputElement).max = String(deviceThreads());
($("threads") as HTMLInputElement).value = String(defaultThreads(deviceThreads()));
($("threads") as HTMLInputElement).placeholder = `${defaultThreads(deviceThreads())} (default)`;
// The box's own message, not the status line, so a fixed value leaves nothing stale behind.
$("threads").addEventListener("input", () => {
  const valid = rawThreads() !== null;
  $("threads").setAttribute("aria-invalid", String(!valid));
  $("threadsError").hidden = valid;
  $("threadsError").textContent = valid ? "" : `Enter a whole number from 1 to ${deviceThreads()}, or leave it empty for ${defaultThreads(deviceThreads())}.`;
  refreshActions();
});
$("rawInput").addEventListener("change", (event) => {
  const target = event.target as HTMLInputElement;
  const files = Array.from(target.files ?? []);
  target.value = "";
  // Maps handed over or dropped while raw mode is on belong to maps mode.
  if (files.length && files.every((file) => guessRole(file.name))) {
    ($("modeMaps") as HTMLInputElement).checked = true;
    showMode();
    void loadMaps(files).catch((error) => status((error as Error).message, true));
    return;
  }
  if (files.length) void loadRaw(files).catch((error) => status((error as Error).message, true));
});
bindFileDrop($("rawDropZone"), (files) => {
  void files.then((f) => (f.length ? loadRaw(f) : undefined)).catch((error) => status((error as Error).message, true));
}, undefined, () => Boolean(running));
$("clearRawButton").addEventListener("click", () => {
  clearRaw();
  reportRawFiles();
});
// Raw files add up (data-appends). A whole-window drop replaces the subject:
// the shell fires nd-replace first, then change with the new files.
$("rawInput").addEventListener("nd-replace", clearRaw);
$("cancelButton").onclick = () => {
  exampleControl.cancel();
  running?.abort();
};
for (const id of ["age", "sex"]) $(id).addEventListener("input", refreshActions);
/** Use a store URL and show it under Normative models. */
function useStoreUrl(url: string) {
  ($("storeUrl") as HTMLInputElement).value = url;
  $("storeInfo").hidden = true;
  setStoreSource(urlSource(url));
}

$("storeUrl").addEventListener("change", () => {
  const url = ($("storeUrl") as HTMLInputElement).value.trim();
  setStoreSource(url ? urlSource(url) : DEFAULT_STORE_URL ? urlSource(DEFAULT_STORE_URL) : null);
});
$("storeFolder").addEventListener("change", (event) => {
  const files = Array.from((event.target as HTMLInputElement).files ?? []);
  if (!files.length) return;
  setStoreSource({ kind: "directory", handle: filesDirectory(files) });
  ($("storeUrl") as HTMLInputElement).value = "";
  $("storeInfo").hidden = false;
  $("storeInfo").textContent = `${files[0].webkitRelativePath.split("/")[0]} · ${files.length} files`;
});
$("combatUrl").addEventListener("change", () => {
  const url = ($("combatUrl") as HTMLInputElement).value.trim();
  if (!url) return clearCombat();
  // The box fires change again when it loses focus (choosing the batch, say): read only a new URL.
  // To read the same URL again, remove the models first.
  if (url === combatUrlInUse) return;
  void useCombatUrl(url).catch((error) => status((error as Error).message, true));
});
$("combatFolder").addEventListener("change", (event) => {
  const target = event.target as HTMLInputElement;
  const files = Array.from(target.files ?? []);
  target.value = "";
  if (files.length) void useCombatFolder(files).catch((error) => status((error as Error).message, true));
});
$("combatBatch").addEventListener("change", () => {
  chosenBatch = combatBatch();
  updateCombatNote();
  refreshActions();
});
$("clearCombatButton").addEventListener("click", () => {
  clearCombat();
  status("ComBat models removed · maps are scored without ComBat");
});
$("clearCacheButton").addEventListener("click", () => {
  void clearModelCache().then((cleared) => status(cleared ? "Cached models cleared" : "No cached models"));
});

// The map list appends (data-appends). A whole-window drop replaces the
// session: the shell fires nd-replace first, then change with the new files.
$("imageInput").addEventListener("nd-replace", clearMaps);
$("imageInput").addEventListener("change", (event) => {
  const target = event.target as HTMLInputElement;
  const files = Array.from(target.files ?? []);
  target.value = "";
  exampleControl.cancel();
  if (files.length) void loadMaps(files).catch((error) => status((error as Error).message, true));
});
$("backgroundInput").addEventListener("change", (event) => {
  const target = event.target as HTMLInputElement;
  const files = Array.from(target.files ?? []);
  target.value = "";
  if (files.length) void loadBackground(files).catch((error) => status((error as Error).message, true));
});
// No page-level target: a whole-window drop still goes to the maps.
bindFileDrop($("backgroundDrop"), (files) => {
  void files.then((f) => (f.length ? loadBackground(f) : undefined)).catch((error) => status((error as Error).message, true));
}, undefined, () => Boolean(running));
$("opacityFromZ").addEventListener("change", applyOverlayStyle);
for (const id of ["hideCsf", "hideClamped"]) $(id).addEventListener("change", () => {
  if (shownMarker && outputs[shownMarker]) void showOutput(shownMarker, false).catch((error) => status(`Viewer: ${(error as Error).message}`, true));
});
$("zLimit").addEventListener("change", () => {
  const box = $("zLimit") as HTMLInputElement;
  const limit = parseZLimit(box.value);
  if (limit === null) {
    status(`The colour limit must be a |z| from ${Z_LIMIT_RANGE.min} to ${Z_LIMIT_RANGE.max}; kept ${zLimit}`, true);
    box.value = String(zLimit);
    return;
  }
  zLimit = limit;
  if (shownMarker && outputs[shownMarker]) void showOutput(shownMarker, false);
});
$("overlayOpacity").addEventListener("input", applyOverlayStyle);
$("clearBackgroundButton").addEventListener("click", () => {
  setBackground(null);
  void redisplay();
});
bindFileDrop($("dropZone"), (files) => {
  exampleControl.cancel();
  void files.then((f) => loadMaps(f)).catch((error) => status((error as Error).message, true));
}, document, () => Boolean(running));

const exampleControl = createExampleSelector({
  examples,
  // The maps panel only: its file input is the one "Load files…" and "Load folder…" open.
  scope: $("mapsMode"),
  onStatus: status,
  onLoad: async (_example, { fetchFiles, assertCurrent, signal }) => {
    const files = await fetchFiles();
    assertCurrent();
    clearMaps();
    const loaded = await loadMaps(files, signal);
    if (!loaded.some((i) => isMarker(i.role ?? ""))) throw new Error("The example has no usable maps");
  },
});
$("exampleControl").append(exampleControl);

registerAppAutomation({
  app: APP.id,
  operations: {
    zmap: async ({ inputs: given, parameters, signal }) => {
      const cov = parseCovariates(String(parameters.age ?? ""), String(parameters.sex ?? ""));
      if (!cov) throw new Error("zmap needs age (years, > 0) and sex (female or male)");
      if (running) throw new Error("A run is already in progress.");
      // storeUrl, else the store already chosen in the page (URL or folder), else the default.
      const url = typeof parameters.storeUrl === "string" && parameters.storeUrl ? parameters.storeUrl : null;
      if (url) {
        if (storeSource?.kind !== "url" || storeSource.url !== url) useStoreUrl(url);
      } else if (!storeSource) {
        throw new Error("zmap needs storeUrl until a default model store is published");
      }
      // combatUrl, else the ComBat models already chosen in the page, if any; batch picks the scan's batch.
      const combatUrl = typeof parameters.combatUrl === "string" ? parameters.combatUrl.trim() : "";
      if (combatUrl && (combatUrl !== combatUrlInUse || !combat)) await useCombatUrl(combatUrl);
      if (parameters.batch !== undefined && parameters.batch !== "") {
        const batch = String(parameters.batch);
        if (!combat) throw new Error("batch is for ComBat models: give combatUrl too");
        if (!combat.batches.includes(batch)) throw new Error(`batch ${batch} is not one the ComBat models were fit on (${combat.batches.join(", ")})`);
        ($("combatBatch") as HTMLSelectElement).value = batch;
        chosenBatch = batch;
        updateCombatNote();
      }
      const batchProblem = combatBatchProblem();
      if (batchProblem) throw new Error(batchProblem);
      if (combat && !combatBatch()) throw new Error(`zmap needs batch with ComBat models (${combat.batches.join(", ")})`);
      clearMaps();
      await loadMaps(given.maps as File[], signal);
      const unnamed = inputs.filter((i) => !i.role).map((i) => i.file.name);
      if (unnamed.length) throw new Error(`Cannot tell the marker or tissue of ${unnamed.join(", ")} from its name`);
      return guardedRun(cov, signal);
    },
  },
});

window.addEventListener("pagehide", () => {
  exampleControl.destroy();
  running?.abort();
});

void pruneOldCaches();
await viewer.attach().catch((error) => status(`Viewer unavailable: ${(error as Error).message}`, true));
applyOverlayStyle(); // the browser may restore the controls on reload
showMode();
