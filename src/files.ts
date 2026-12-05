import { invoke } from "@tauri-apps/api/core";

interface Entry {
  name: string;
  path: string;
  dir: boolean;
}

export const folder = (file: string | null) =>
  file?.replace(/[^/\\]*$/, "") ?? null;

export const fileName = (file: string) =>
  file.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || file;

/** Árbol de documentos; las subcarpetas se leen al desplegarlas. */
export function fileTree(container: HTMLElement, onOpen: (path: string) => void) {
  const expanded = new Set<string>();
  let root: string | null = null;
  let active: string | null = null;
  let version = 0;

  async function level(dir: string, depth: number): Promise<HTMLElement[]> {
    const entries = await invoke<Entry[]>("list_dir", { path: dir });
    const rows: HTMLElement[] = [];
    for (const entry of entries) {
      const row = document.createElement("a");
      const open = expanded.has(entry.path);
      row.textContent = `${entry.dir ? (open ? "▾ " : "▸ ") : ""}${entry.name}`;
      row.title = entry.path;
      row.className = entry.dir ? "dir" : "file";
      row.classList.toggle("active", entry.path === active);
      row.style.paddingLeft = `${depth * 14 + (entry.dir ? 8 : 22)}px`;
      row.onclick = () => {
        if (!entry.dir) return onOpen(entry.path);
        if (open) expanded.delete(entry.path);
        else expanded.add(entry.path);
        void draw();
      };
      rows.push(row);
      if (entry.dir && open)
        rows.push(...(await level(entry.path, depth + 1).catch(() => [])));
    }
    return rows;
  }

  async function draw() {
    const current = ++version;
    if (!root) return;
    const note = (text: string) => {
      const p = document.createElement("p");
      p.textContent = text;
      return [p];
    };
    const rows = await level(root, 0).then(
      (r) => (r.length ? r : note("No hay documentos .md o .txt aquí.")),
      () => note("No se puede leer la carpeta."),
    );
    // Un dibujo más reciente tiene prioridad.
    if (current === version) container.replaceChildren(...rows);
  }

  return {
    get root() {
      return root;
    },
    setRoot(dir: string) {
      root = dir;
      return draw();
    },
    setActive(path: string | null) {
      active = path;
      return draw();
    },
    refresh: draw,
  };
}
