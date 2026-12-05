import { marked, type Token, type Tokens } from "marked";
import { stripFrontMatter, type Picture } from "./export";

type Node = Record<string, unknown> | string;

function decode(text: string): string {
  const el = document.createElement("textarea");
  el.innerHTML = text;
  return el.value;
}

function base64(data: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < data.length; i += 0x8000)
    binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Definición de documento para pdfmake a partir del Markdown. */
export async function pdfDefinition(md: string, picture: (src: string) => Promise<Picture | null>) {
  // Las imágenes no pueden ir dentro de una línea: se sacan como bloque aparte.
  let images: Node[] = [];

  async function inline(tokens: Token[], style: object = {}): Promise<Node[]> {
    const out: Node[] = [];
    for (const t of tokens as Tokens.Generic[]) {
      if (t.type === "strong") out.push(...(await inline(t.tokens!, { ...style, bold: true })));
      else if (t.type === "em") out.push(...(await inline(t.tokens!, { ...style, italics: true })));
      else if (t.type === "del")
        out.push(...(await inline(t.tokens!, { ...style, decoration: "lineThrough" })));
      else if (t.type === "link")
        out.push(
          ...(await inline(t.tokens!, { ...style, link: t.href, color: "#1558b0", decoration: "underline" })),
        );
      else if (t.type === "br") out.push("\n");
      else if (t.type === "codespan")
        out.push({ ...style, text: decode(t.text), background: "#eeeeee" });
      else if (t.type === "image") {
        const image = await picture(t.href);
        if (!image) out.push({ ...style, text: `[imagen: ${t.text || t.href}]` });
        else
          images.push({
            image: `data:image/png;base64,${base64(image.data)}`,
            width: Math.min(image.width * 0.75, 480),
            margin: [0, 0, 0, 8],
          });
      } else if (t.tokens) out.push(...(await inline(t.tokens, style)));
      else if (t.type !== "html")
        out.push({ ...style, text: decode(t.text ?? t.raw).replace(/\n/g, " ") });
    }
    return out;
  }

  async function textBlock(tokens: Token[], extra: object): Promise<Node[]> {
    images = [];
    const text = await inline(tokens);
    const own = images;
    images = [];
    return [...(text.length ? [{ text, ...extra }] : []), ...own];
  }

  async function blocks(tokens: Token[]): Promise<Node[]> {
    const out: Node[] = [];
    for (const t of tokens as Tokens.Generic[]) {
      if (t.type === "heading") {
        const size = [22, 18, 15, 13, 12, 11][t.depth - 1];
        out.push(
          ...(await textBlock(t.tokens!, { fontSize: size, bold: true, margin: [0, 10, 0, 6] })),
        );
      } else if (t.type === "paragraph" || t.type === "text") {
        out.push(...(await textBlock(t.tokens ?? [t], { margin: [0, 0, 0, 8] })));
      } else if (t.type === "list") {
        const list = t as Tokens.List;
        const items: Node[] = [];
        for (const item of list.items) {
          const stack = await blocks(item.tokens);
          if (item.task) {
            const box = item.checked ? "[x] " : "[ ] ";
            const first = stack[0];
            if (typeof first === "object" && Array.isArray(first.text)) first.text.unshift(box);
            else stack.unshift({ text: box });
          }
          items.push({ stack });
        }
        out.push(
          list.ordered
            ? { ol: items, start: Number(list.start || 1), margin: [0, 0, 0, 8] }
            : { ul: items, margin: [0, 0, 0, 8] },
        );
      } else if (t.type === "blockquote") {
        out.push({ stack: await blocks(t.tokens!), margin: [18, 0, 0, 4], color: "#555555" });
      } else if (t.type === "code") {
        out.push({
          table: {
            widths: ["*"],
            body: [[{ text: t.text, font: "Mono", fontSize: 8.5, lineHeight: 1.1, fillColor: "#f2f2f2", preserveLeadingSpaces: true }]],
          },
          layout: "noBorders",
          margin: [0, 0, 0, 8],
        });
      } else if (t.type === "table") {
        const table = t as Tokens.Table;
        const body: Node[][] = [];
        for (const [i, row] of [table.header, ...table.rows].entries()) {
          const cells: Node[] = [];
          for (const cell of row)
            cells.push({ stack: await textBlock(cell.tokens, {}), bold: i === 0 });
          body.push(cells);
        }
        out.push({
          table: { headerRows: 1, widths: table.header.map(() => "*"), body },
          margin: [0, 0, 0, 10],
        });
      } else if (t.type === "hr") {
        out.push({
          canvas: [{ type: "line", x1: 0, y1: 0, x2: 495, y2: 0, lineColor: "#999999" }],
          margin: [0, 4, 0, 12],
        });
      }
    }
    return out;
  }

  return {
    pageSize: "A4",
    pageMargins: [50, 50, 50, 50],
    defaultStyle: { fontSize: 11, lineHeight: 1.25 },
    content: await blocks(marked.lexer(stripFrontMatter(md))),
  };
}

export async function toPdf(
  md: string,
  picture: (src: string) => Promise<Picture | null>,
  mono: Uint8Array, // Roboto no tiene los caracteres de dibujo de árboles y cajas.
): Promise<Uint8Array> {
  const pdfMake = ((await import("pdfmake/build/pdfmake")) as any).default;
  const fonts = ((await import("pdfmake/build/vfs_fonts")) as any).default;
  pdfMake.addVirtualFileSystem(fonts);
  const file = "DejaVuSansMono.ttf";
  pdfMake.addVirtualFileSystem({ [file]: base64(mono) });
  pdfMake.addFonts({ Mono: { normal: file, bold: file, italics: file, bolditalics: file } });
  const buffer = await pdfMake.createPdf(await pdfDefinition(md, picture)).getBuffer();
  return new Uint8Array(buffer);
}
