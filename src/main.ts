import { Crepe } from "@milkdown/crepe";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, message, open, save } from "@tauri-apps/plugin-dialog";
import { editorViewCtx, parserCtx } from "@milkdown/kit/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { marked, type Tokens } from "marked";
import { toDocx, toHtmlPage, toSafeHtml, type Picture } from "./export";
import { fileName, fileTree, folder } from "./files";
import { docxToMarkdown } from "./import";
import { toPdf } from "./pdf";
import { imagePath, imageType } from "./images";
import "./styles.css";

const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const editorEl = $("editor");
const source = $<HTMLTextAreaElement>("source");
const filters = [{ name: "Markdown", extensions: ["md", "markdown", "txt"] }];
const openFilters = [
  { name: "Documentos", extensions: ["md", "markdown", "txt", "docx"] },
];

let crepe: Crepe | null = null;
let path: string | null = null;
let saved = ""; // contenido tal como está en disco
let suggested: string | null = null; // nombre propuesto al importar un Word
let sourceMode = false;
// El editor visual no entiende front matter: se guarda aparte.
let frontMatter = "";
// Texto cargado y su versión normalizada, para no reescribir lo no editado.
let loaded = "";
let baseline = "";

// URLs temporales de las imágenes locales del documento abierto.
let imageUrls = new Map<string, Promise<string>>();

function showImage(src: string): Promise<string> | string {
  const file = imagePath(src, path);
  if (!file || !isTauri()) return src;
  let url = imageUrls.get(file);
  if (!url) {
    url = invoke<ArrayBuffer>("read_image", { path: file }).then(
      (data) => URL.createObjectURL(new Blob([data], { type: imageType(file) })),
      () => src,
    );
    imageUrls.set(file, url);
  }
  return url;
}

/** Copia la imagen junto al documento y devuelve su ruta relativa. */
async function storeImage(name: string, data: ArrayBuffer): Promise<string> {
  if (!path) await saveFile();
  if (!path) throw new Error("Guarda el documento antes de añadir imágenes.");
  const contents = Array.from(new Uint8Array(data));
  return invoke<string>("save_image", { document: path, name, contents });
}

// Para el botón de subir imagen del propio editor.
async function uploadImage(file: File): Promise<string> {
  try {
    return await storeImage(file.name, await file.arrayBuffer());
  } catch (error) {
    await showError(error);
    return "";
  }
}

function insertMarkdown(markdown: string) {
  if (sourceMode || !crepe) {
    source.setRangeText(markdown, source.selectionStart, source.selectionEnd, "end");
  } else {
    // Se añade debajo del bloque actual, sin partir títulos ni párrafos.
    crepe.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const { $to } = view.state.selection;
      const position = $to.depth ? $to.after(1) : $to.pos;
      const parsed = ctx.get(parserCtx)(markdown);
      view.dispatch(view.state.tr.insert(position, parsed.content).scrollIntoView());
    });
  }
  refresh();
}

// Guardar un documento nuevo redibuja el editor, así que se inserta después.
async function addImages(images: { name: string; data: () => Promise<ArrayBuffer> }[]) {
  for (const image of images) {
    const link = await storeImage(image.name, await image.data());
    insertMarkdown(`\n![](${encodeURI(link)})\n`);
  }
}

const imageFile = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const fromDisk = (file: string) => ({
  name: fileName(file),
  data: () => invoke<ArrayBuffer>("read_image", { path: file }),
});

async function insertImage() {
  const file = await open({
    filters: [{ name: "Imágenes", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"] }],
  });
  if (file) await addImages([fromDisk(file)]);
}

const donate = () => openUrl("https://www.paypal.com/paypalme/oweeandme");

function freeImages() {
  for (const url of imageUrls.values())
    void url.then((u) => u.startsWith("blob:") && URL.revokeObjectURL(u));
  imageUrls = new Map();
}

function content(): string {
  if (sourceMode || !crepe) return source.value;
  const md = crepe.getMarkdown();
  return frontMatter + (md === baseline ? loaded : md);
}

const dirty = () => content() !== saved;

async function render(text: string) {
  await crepe?.destroy();
  crepe = null;
  editorEl.innerHTML = "";
  freeImages();
  source.value = text;
  if (sourceMode) return refresh();
  frontMatter = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/)?.[0] ?? "";
  loaded = text.slice(frontMatter.length);
  const next = new Crepe({
    root: editorEl,
    defaultValue: loaded,
    featureConfigs: {
      [Crepe.Feature.ImageBlock]: { proxyDomURL: showImage, onUpload: uploadImage },
      [Crepe.Feature.Placeholder]: { text: "Escribe aquí…" },
    },
  });
  next.on((l) => l.markdownUpdated(() => refresh()));
  await next.create();
  baseline = next.getMarkdown();
  crepe = next;
  refresh();
}

function refresh() {
  const text = content();
  const name = fileName(path ?? suggested ?? "Sin título");
  const title = `${text !== saved ? "• " : ""}${name} — OweeMD`;
  document.title = title;
  if (isTauri()) void getCurrentWindow().setTitle(title);
  $("path").textContent = path ?? "Sin guardar";
  const words = text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  $("count").textContent = `${words} palabras · ${text.length} caracteres`;
  buildOutline(text);
}

function buildOutline(text: string) {
  const headings = marked
    .lexer(text.slice(sourceMode ? 0 : frontMatter.length))
    .filter((t): t is Tokens.Heading => t.type === "heading");
  $("outline").replaceChildren(
    ...headings.map((h, i) => {
      const item = document.createElement("a");
      item.textContent = h.text;
      item.style.paddingLeft = `${(h.depth - 1) * 12 + 8}px`;
      item.onclick = () =>
        editorEl
          .querySelectorAll(".ProseMirror :is(h1,h2,h3,h4,h5,h6)")
          [i]?.scrollIntoView({ behavior: "smooth" });
      return item;
    }),
  );
}

async function confirmDiscard(): Promise<boolean> {
  if (!dirty()) return true;
  return ask("Hay cambios sin guardar. ¿Descartarlos?", {
    title: "OweeMD",
    kind: "warning",
  });
}

async function showError(error: unknown) {
  await message(String(error), { title: "OweeMD", kind: "error" });
}

const tree = fileTree($("tree"), (file) => void run(() => openPath(file)));

async function setFolder(dir: string) {
  localStorage.setItem("folder", dir);
  $("folder-name").textContent = fileName(dir);
  $("folder-name").title = dir;
  await tree.setRoot(dir);
}

async function load(file: string | null) {
  // Un Word se importa como documento nuevo: el original no se sobrescribe.
  const word = !!file && /\.docx$/i.test(file);
  let text = "";
  if (file && word) {
    text = await docxToMarkdown(await invoke<ArrayBuffer>("read_docx", { path: file }));
  } else if (file) {
    text = await invoke<string>("read_file", { path: file });
  }
  path = word ? null : file;
  suggested = word ? file!.replace(/docx$/i, "md") : null;
  saved = word ? "" : text;
  await render(text);
  // Sin carpeta abierta se muestra la del documento, para ver sus vecinos.
  if (file && !tree.root) await setFolder(folder(file)!);
  await tree.setActive(file);
}

async function openPath(file: string) {
  if (file !== path && (await confirmDiscard())) await load(file);
}

async function openFolder() {
  const dir = await open({ directory: true });
  if (!dir) return;
  await setFolder(dir);
  showTab("files");
  document.body.classList.remove("no-sidebar");
}

async function newFile() {
  if (await confirmDiscard()) await load(null);
}

async function openFile() {
  if (!(await confirmDiscard())) return;
  const file = await open({ filters: openFilters });
  if (file) await load(file);
}

async function saveFile(saveAs = false) {
  let target = path;
  if (saveAs || !target) {
    target = await save({ filters, defaultPath: path ?? suggested ?? "documento.md" });
    if (!target) return;
  }
  const text = content();
  await invoke("write_file", { path: target, contents: text });
  const moved = folder(path) !== folder(target);
  path = target;
  suggested = null;
  saved = text;
  // Las rutas relativas dependen de la carpeta del documento.
  if (moved) await render(text);
  else refresh();
  await tree.setActive(target);
}

async function askTarget(label: string, extension: string) {
  const base = (path ?? suggested ?? "documento").replace(/\.(md|markdown|txt)$/i, "");
  return save({
    filters: [{ name: label, extensions: [extension] }],
    defaultPath: `${base}.${extension}`,
  });
}

async function exportHtml() {
  const target = await askTarget("HTML", "html");
  if (!target) return;
  await invoke("write_file", { path: target, contents: await toHtmlPage(content()) });
  await message(`Exportado a ${target}`, { title: "OweeMD" });
}

// Convierte cualquier imagen local o incrustada a PNG para Word.
async function loadPicture(src: string): Promise<Picture | null> {
  const url = await showImage(src);
  if (!/^(blob|data):/.test(url)) return null;
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext("2d")!.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    if (!blob) return null;
    const data = new Uint8Array(await blob.arrayBuffer());
    return { data, width: canvas.width, height: canvas.height };
  } catch {
    return null;
  }
}

async function exportDocx() {
  const target = await askTarget("Word", "docx");
  if (!target) return;
  const bytes = await toDocx(content(), loadPicture);
  await invoke("write_bytes", { path: target, contents: Array.from(bytes) });
  await message(`Exportado a ${target}`, { title: "OweeMD" });
}

async function exportPdf() {
  const target = await askTarget("PDF", "pdf");
  if (!target) return;
  const font = await (await fetch("/fonts/DejaVuSansMono.ttf")).arrayBuffer();
  const bytes = await toPdf(content(), loadPicture, new Uint8Array(font));
  await invoke("write_bytes", { path: target, contents: Array.from(bytes) });
  await message(`Exportado a ${target}`, { title: "OweeMD" });
}

async function printDocument() {
  const page = document.createElement("template");
  page.innerHTML = await toSafeHtml(content());
  for (const img of page.content.querySelectorAll("img")) {
    img.src = await showImage(img.getAttribute("src") ?? "");
  }
  $("print").replaceChildren(page.content);
  await Promise.all(
    [...$("print").querySelectorAll("img")].map((i) => i.decode().catch(() => {})),
  );
  if (isTauri()) await invoke("print_page");
  else window.print();
}

async function toggleSource() {
  const text = content();
  sourceMode = !sourceMode;
  source.hidden = !sourceMode;
  editorEl.hidden = sourceMode;
  $("source-btn").classList.toggle("on", sourceMode);
  await render(text);
}

const toggleSidebar = () => document.body.classList.toggle("no-sidebar");

function showTab(tab: "files" | "outline") {
  $("files-panel").hidden = tab !== "files";
  $("outline").hidden = tab !== "outline";
  $("tab-files").classList.toggle("on", tab === "files");
  $("tab-outline").classList.toggle("on", tab === "outline");
  localStorage.setItem("tab", tab);
}

function toggleTheme() {
  const dark = document.documentElement.classList.toggle("dark");
  localStorage.setItem("theme", dark ? "dark" : "light");
}

// Evita que dos acciones (abrir, cambiar de modo...) se pisen.
let busy = false;
async function run(action: () => unknown) {
  if (busy) return;
  busy = true;
  try {
    await action();
  } catch (error) {
    await showError(error);
  } finally {
    busy = false;
  }
}

const menus = [...document.querySelectorAll<HTMLDetailsElement>("details.menu")];
const closeMenus = (except?: Element) => {
  for (const menu of menus) if (menu !== except) menu.open = false;
};
document.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  // Un clic fuera, o en una opción, cierra el menú.
  closeMenus(
    target.closest("summary") ? target.closest("details")! : undefined,
  );
});
document.addEventListener("keydown", (e) => e.key === "Escape" && closeMenus());

for (const [id, action] of [
  ["new", newFile],
  ["open", openFile],
  ["open-folder", openFolder],
  ["open-folder-side", openFolder],
  ["save", () => saveFile()],
  ["save-as", () => saveFile(true)],
  ["print-item", printDocument],
  ["export-pdf", exportPdf],
  ["export-docx", exportDocx],
  ["export-html", exportHtml],
  ["code-item", toggleSource],
  ["insert-image", insertImage],
  ["donate-btn", donate],
  ["donate-item", donate],
] as const) {
  $(id).onclick = () => void run(action);
}
$("refresh-btn").onclick = () => void tree.refresh();
$("tab-files").onclick = () => showTab("files");
$("tab-outline").onclick = () => showTab("outline");
$("panel-item").onclick = toggleSidebar;
$("theme-item").onclick = toggleTheme;
const about = $<HTMLDialogElement>("about");
$("about-btn").onclick = () => about.showModal();

// Pegar una captura o imagen del portapapeles.
window.addEventListener(
  "paste",
  (e) => {
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
    // Si también viene texto, se pega como siempre.
    if (!files.length || e.clipboardData!.types.includes("text/plain")) return;
    e.preventDefault();
    e.stopPropagation();
    void run(() =>
      addImages(
        files.map((f) => ({
          name: f.name || `captura.${f.type.split("/")[1]}`,
          data: () => f.arrayBuffer(),
        })),
      ),
    );
  },
  true,
);
if (isTauri()) void getVersion().then((v) => ($("version").textContent = v));
$("source-btn").onclick = () => run(toggleSource);
$("sidebar-btn").onclick = toggleSidebar;
$("theme-btn").onclick = toggleTheme;
source.oninput = refresh;

window.addEventListener(
  "keydown",
  (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    const actions: Record<string, () => unknown> = {
      n: newFile,
      o: e.shiftKey ? openFolder : openFile,
      p: printDocument,
      e: exportPdf,
      s: () => saveFile(e.shiftKey),
      "/": toggleSource,
      "\\": toggleSidebar,
    };
    const action = actions[key];
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    void run(action);
  },
  true,
);

const theme =
  localStorage.getItem("theme") ??
  (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
document.documentElement.classList.toggle("dark", theme === "dark");

showTab(localStorage.getItem("tab") === "outline" ? "outline" : "files");

void run(async () => {
  await render("");
  if (!isTauri()) return;
  await getCurrentWindow().onCloseRequested(async (event) => {
    if (!(await confirmDiscard())) event.preventDefault();
  });
  await getCurrentWindow().onDragDropEvent((event) => {
    if (event.payload.type !== "drop") return;
    const file = event.payload.paths.find((p) => /\.(md|markdown|txt|docx)$/i.test(p));
    if (file) return void run(() => openPath(file));
    const images = event.payload.paths.filter((p) => imageFile.test(p));
    if (images.length) void run(() => addImages(images.map(fromDisk)));
  });
  const dir = localStorage.getItem("folder");
  if (dir) await setFolder(dir);
  const file = await invoke<string | null>("startup_file");
  if (file) await load(file);
});
