fn main() {
    // El icono de la ventana se incrusta al compilar: recompilar si cambia.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}
