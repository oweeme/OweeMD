# OweeMD

**Owee MarkDown** · [Página](https://oweeme.github.io/OweeMD/) · [Descargas](https://github.com/oweeme/OweeMD/releases/latest)

![OweeMD](docs/img/claro.jpg)

Editor Markdown en vivo (estilo Typora) con Tauri 2, TypeScript y Milkdown.

## Funciones
Edición en vivo, modo código (Ctrl+/), nuevo/abrir/guardar (Ctrl+N, O, S; Ctrl+Shift+S guardar como),
esquema (Ctrl+\), tema claro/oscuro, contador de palabras, imágenes locales (rutas relativas y absolutas), explorador de carpetas, arrastrar y soltar, insertar imágenes (menú, pegar o arrastrar; se copian a `imagenes/`), importar Word (.docx), exportar a PDF (Ctrl+E), Word y HTML, imprimir (Ctrl+P), y `oweemd archivo.md`.

## Desarrollo
    pnpm install
    pnpm tauri dev

## Instaladores
    pnpm tauri build

Genera instaladores solo del sistema donde se ejecuta. Para Linux, Windows y macOS a la vez,
usa `.github/workflows/build.yml` (etiqueta `v*` o ejecución manual). Sin firma de código,
Windows y macOS mostrarán un aviso al instalar.

## Pendiente
- Imágenes en HTML exportado a otra carpeta
- Pestañas, y crear o renombrar archivos desde el panel
- Buscar y reemplazar
- Abrir archivos por doble clic en macOS
- Autoguardado

## Apoyar
[Donar con PayPal](https://www.paypal.com/paypalme/oweeandme)

## Autor y licencia
Hector Martinez ([oweeme](https://github.com/oweeme)). Licencia [MIT](LICENSE).
Para colaborar, lee [CONTRIBUTING.md](CONTRIBUTING.md).
