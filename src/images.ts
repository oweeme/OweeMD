/** Ruta en disco de una imagen, o null si es una URL o no se puede resolver. */
export function imagePath(src: string, doc: string | null): string | null {
  // Dos o más letras antes de ":" es un esquema (http:, data:); una es un disco (C:).
  if (!src || /^([a-z][a-z0-9+.-]+:|\/\/|#)/i.test(src)) return null;
  let file = src.replace(/[?#].*$/, "");
  try {
    file = decodeURIComponent(file);
  } catch {
    // Un "%" suelto es parte del nombre.
  }
  if (/^([/\\]|[a-z]:)/i.test(file)) return file;
  return doc ? doc.replace(/[^/\\]*$/, "") + file : null;
}

export function imageType(file: string): string {
  const ext = file.split(".").pop()!.toLowerCase();
  if (ext === "svg") return "image/svg+xml";
  return `image/${ext === "jpg" ? "jpeg" : ext}`;
}
