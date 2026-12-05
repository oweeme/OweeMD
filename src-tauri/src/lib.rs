use std::fs;
use std::path::PathBuf;

#[tauri::command]
fn read_file(path: PathBuf) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| e.to_string())
}

/// Escribe en un temporal y renombra, para no dejar el documento a medias.
fn write_atomic(path: &std::path::Path, contents: &[u8]) -> std::io::Result<()> {
    // Sigue enlaces simbólicos para no reemplazar el enlace por un archivo.
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut tmp = target.clone().into_os_string();
    tmp.push(".oweemd-tmp");
    fs::write(&tmp, contents)?;
    if let Ok(meta) = fs::metadata(&target) {
        fs::set_permissions(&tmp, meta.permissions())?;
    }
    fs::rename(&tmp, &target)
}

#[tauri::command]
fn write_file(path: PathBuf, contents: String) -> Result<(), String> {
    write_atomic(&path, contents.as_bytes()).map_err(|e| e.to_string())
}

const IMAGE_EXTENSIONS: [&str; 8] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"];

/// Bytes de una imagen local. Solo extensiones de imagen, para que un
/// documento no pueda pedir otros archivos.
#[tauri::command]
fn read_image(path: PathBuf) -> Result<tauri::ipc::Response, String> {
    image_bytes(&path).map(tauri::ipc::Response::new)
}

fn image_bytes(path: &std::path::Path) -> Result<Vec<u8>, String> {
    // Se comprueba el destino real, no el nombre de un enlace simbólico.
    let real = fs::canonicalize(path).map_err(|e| e.to_string())?;
    let is_image = real
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| IMAGE_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()));
    if !is_image {
        return Err("no es una imagen".into());
    }
    fs::read(real).map_err(|e| e.to_string())
}

/// Contenido de un documento de Word, para importarlo.
#[tauri::command]
fn read_docx(path: PathBuf) -> Result<tauri::ipc::Response, String> {
    let docx = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("docx"));
    if !docx {
        return Err("no es un documento .docx".into());
    }
    fs::read(path)
        .map(tauri::ipc::Response::new)
        .map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
struct Entry {
    name: String,
    path: String,
    dir: bool,
}

/// Subcarpetas y documentos de una carpeta: primero carpetas, por nombre.
#[tauri::command]
fn list_dir(path: PathBuf) -> Result<Vec<Entry>, String> {
    let mut entries: Vec<Entry> = fs::read_dir(path)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|item| {
            let name = item.file_name().to_string_lossy().into_owned();
            let path = item.path();
            let dir = path.is_dir();
            let document = path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
                ["md", "markdown", "txt", "docx"].contains(&e.to_ascii_lowercase().as_str())
            });
            let hidden = name.starts_with('.') || name == "node_modules";
            (!hidden && (dir || document)).then(|| Entry {
                name,
                path: path.to_string_lossy().into_owned(),
                dir,
            })
        })
        .collect();
    entries.sort_by_key(|e| (!e.dir, e.name.to_lowercase()));
    Ok(entries)
}

#[tauri::command]
fn write_bytes(path: PathBuf, contents: Vec<u8>) -> Result<(), String> {
    write_atomic(&path, &contents).map_err(|e| e.to_string())
}

/// Guarda una imagen en `imagenes/` junto al documento, sin sobrescribir,
/// y devuelve la ruta relativa para el Markdown.
#[tauri::command]
fn save_image(document: PathBuf, name: String, contents: Vec<u8>) -> Result<String, String> {
    store_image(&document, &name, &contents)
}

fn store_image(document: &std::path::Path, name: &str, contents: &[u8]) -> Result<String, String> {
    use std::io::Write;
    // Solo el nombre, sin carpetas ni caracteres que rompan un enlace Markdown.
    let name = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let (stem, extension) = name.rsplit_once('.').ok_or("la imagen no tiene extensión")?;
    let extension = extension.to_ascii_lowercase();
    if !IMAGE_EXTENSIONS.contains(&extension.as_str()) {
        return Err("no es una imagen".into());
    }
    let mut stem: String = stem
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '_' { c } else { '-' })
        .take(60)
        .collect();
    if stem.is_empty() {
        stem.push_str("imagen");
    }
    let folder = document.parent().ok_or("documento sin carpeta")?.join("imagenes");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    for number in 1..1000 {
        let file = match number {
            1 => format!("{stem}.{extension}"),
            n => format!("{stem}-{n}.{extension}"),
        };
        match fs::File::create_new(folder.join(&file)) {
            Ok(mut out) => {
                out.write_all(contents).map_err(|e| e.to_string())?;
                return Ok(format!("imagenes/{file}"));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("demasiadas imágenes con el mismo nombre".into())
}

/// Diálogo de impresión del sistema, desde donde se guarda como PDF.
#[tauri::command]
fn print_page(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| e.to_string())
}

/// Archivo pasado al abrir la app: `oweemd nota.md`.
#[tauri::command]
fn startup_file() -> Option<String> {
    let arg = std::env::args().skip(1).find(|a| !a.starts_with('-'))?;
    let path = fs::canonicalize(arg).ok()?;
    path.is_file().then(|| path.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            read_file, write_file, read_image,
            startup_file,
            list_dir,
            write_bytes,
            print_page,
            read_docx,
            save_image
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_images_are_served() {
        let dir = std::env::temp_dir();
        let png = dir.join(format!("oweemd-img-{}.PNG", std::process::id()));
        let txt = dir.join(format!("oweemd-img-{}.txt", std::process::id()));
        fs::write(&png, [1, 2, 3]).unwrap();
        fs::write(&txt, "secreto").unwrap();
        assert_eq!(image_bytes(&png).unwrap(), [1, 2, 3]);
        assert!(image_bytes(&txt).is_err());
        fs::remove_file(png).unwrap();
        fs::remove_file(txt).unwrap();
    }

    #[test]
    fn lists_folders_first_and_only_documents() {
        let dir = std::env::temp_dir().join(format!("oweemd-dir-{}", std::process::id()));
        fs::create_dir_all(dir.join("sub")).unwrap();
        fs::create_dir_all(dir.join(".oculta")).unwrap();
        fs::write(dir.join("b.md"), "").unwrap();
        fs::write(dir.join("A.TXT"), "").unwrap();
        fs::write(dir.join("foto.png"), "").unwrap();
        let names: Vec<String> = list_dir(dir.clone()).unwrap().into_iter().map(|e| e.name).collect();
        assert_eq!(names, ["sub", "A.TXT", "b.md"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn images_are_copied_without_overwriting() {
        let dir = std::env::temp_dir().join(format!("oweemd-ins-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let doc = dir.join("nota.md");
        assert_eq!(store_image(&doc, "../Mi foto (1).PNG", b"a").unwrap(), "imagenes/Mi-foto--1-.png");
        assert_eq!(store_image(&doc, "Mi foto (1).png", b"b").unwrap(), "imagenes/Mi-foto--1--2.png");
        assert_eq!(fs::read(dir.join("imagenes/Mi-foto--1-.png")).unwrap(), b"a");
        assert!(store_image(&doc, "script.sh", b"x").is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn write_then_read() {
        let path = std::env::temp_dir().join(format!("oweemd-test-{}.md", std::process::id()));
        write_file(path.clone(), "# hola ñ".into()).unwrap();
        write_file(path.clone(), "# adiós".into()).unwrap();
        assert_eq!(read_file(path.clone()).unwrap(), "# adiós");
        fs::remove_file(path).unwrap();
    }
}
