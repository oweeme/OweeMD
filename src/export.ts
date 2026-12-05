import DOMPurify from "dompurify";
import { marked, type Token, type Tokens } from "marked";

export const stripFrontMatter = (md: string) =>
  md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");

/** HTML sin scripts: el documento puede venir de cualquier sitio. */
export async function toSafeHtml(md: string): Promise<string> {
  return DOMPurify.sanitize(await marked.parse(stripFrontMatter(md)));
}

export async function toHtmlPage(md: string): Promise<string> {
  return `<!doctype html>
<meta charset="utf-8">
<style>body{max-width:760px;margin:40px auto;padding:0 20px;font:16px/1.6 system-ui}pre{background:#f4f4f4;padding:12px;overflow:auto}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 10px}img{max-width:100%}</style>
${await toSafeHtml(md)}`;
}

export interface Picture {
  data: Uint8Array;
  width: number;
  height: number;
}

type LoadPicture = (src: string) => Promise<Picture | null>;

function decode(text: string): string {
  const el = document.createElement("textarea");
  el.innerHTML = text;
  return el.value;
}

export async function toDocx(md: string, picture: LoadPicture): Promise<Uint8Array> {
  const d = await import("docx");
  type Style = { bold?: boolean; italics?: boolean; strike?: boolean; font?: string; style?: string };
  type Block = InstanceType<typeof d.Paragraph> | InstanceType<typeof d.Table>;
  type Inline = InstanceType<typeof d.TextRun | typeof d.ImageRun | typeof d.ExternalHyperlink>;
  let lists = 0;

  async function inline(tokens: Token[], style: Style = {}): Promise<Inline[]> {
    const out: Inline[] = [];
    for (const t of tokens as Tokens.Generic[]) {
      if (t.type === "strong") out.push(...(await inline(t.tokens!, { ...style, bold: true })));
      else if (t.type === "em") out.push(...(await inline(t.tokens!, { ...style, italics: true })));
      else if (t.type === "del") out.push(...(await inline(t.tokens!, { ...style, strike: true })));
      else if (t.type === "br") out.push(new d.TextRun({ break: 1 }));
      else if (t.type === "codespan")
        out.push(new d.TextRun({ ...style, text: decode(t.text), font: "Courier New" }));
      else if (t.type === "link")
        out.push(
          new d.ExternalHyperlink({
            link: t.href,
            children: await inline(t.tokens!, { ...style, style: "Hyperlink" }),
          }),
        );
      else if (t.type === "image") {
        const image = await picture(t.href);
        if (!image) {
          out.push(new d.TextRun({ ...style, text: `[imagen: ${t.text || t.href}]` }));
          continue;
        }
        const scale = Math.min(1, 600 / image.width);
        out.push(
          new d.ImageRun({
            type: "png",
            data: image.data,
            transformation: { width: image.width * scale, height: image.height * scale },
          }),
        );
      } else if (t.tokens) out.push(...(await inline(t.tokens, style)));
      else if (t.type !== "html")
        out.push(new d.TextRun({ ...style, text: decode(t.text ?? t.raw).replace(/\n/g, " ") }));
    }
    return out;
  }

  async function list(token: Tokens.List, level: number): Promise<Block[]> {
    const out: Block[] = [];
    const instance = ++lists;
    for (const item of token.items) {
      let first = true;
      for (const child of item.tokens as Tokens.Generic[]) {
        if (child.type === "list") out.push(...(await list(child as Tokens.List, level + 1)));
        else if (child.type === "text" || child.type === "paragraph") {
          const children = await inline(child.tokens ?? [child]);
          if (item.task && first)
            children.unshift(new d.TextRun(item.checked ? "☒ " : "☐ "));
          const depth = Math.min(level, 8);
          out.push(
            new d.Paragraph({
              children,
              ...(!first
                ? { indent: { left: 720 * (depth + 1) } }
                : token.ordered
                  ? { numbering: { reference: "ordered", level: depth, instance } }
                  : { bullet: { level: depth } }),
            }),
          );
          first = false;
        } else out.push(...(await blocks([child])));
      }
    }
    return out;
  }

  async function blocks(tokens: Token[], quote = false): Promise<Block[]> {
    const out: Block[] = [];
    const indent = quote ? { left: 720 } : undefined;
    for (const t of tokens as Tokens.Generic[]) {
      if (t.type === "heading") {
        const heading = d.HeadingLevel[`HEADING_${t.depth as 1 | 2 | 3 | 4 | 5 | 6}`];
        out.push(new d.Paragraph({ heading, children: await inline(t.tokens!) }));
      } else if (t.type === "paragraph" || t.type === "text") {
        out.push(
          new d.Paragraph({ indent, spacing: { after: 160 }, children: await inline(t.tokens ?? [t]) }),
        );
      } else if (t.type === "list") out.push(...(await list(t as Tokens.List, 0)));
      else if (t.type === "blockquote") out.push(...(await blocks(t.tokens!, true)));
      else if (t.type === "code") {
        const lines = (t.text as string).split("\n");
        out.push(
          new d.Paragraph({
            indent,
            shading: { fill: "F2F2F2" },
            spacing: { after: 160 },
            children: lines.map(
              (text, i) => new d.TextRun({ text, font: "Courier New", break: i ? 1 : 0 }),
            ),
          }),
        );
      } else if (t.type === "table") {
        const table = t as Tokens.Table;
        const row = async (cells: Tokens.TableCell[], bold: boolean) =>
          new d.TableRow({
            tableHeader: bold,
            children: await Promise.all(
              cells.map(
                async (cell) =>
                  new d.TableCell({
                    children: [new d.Paragraph({ children: await inline(cell.tokens, { bold }) })],
                  }),
              ),
            ),
          });
        const rows = [await row(table.header, true)];
        for (const cells of table.rows) rows.push(await row(cells, false));
        out.push(new d.Table({ rows, width: { size: 100, type: d.WidthType.PERCENTAGE } }));
        out.push(new d.Paragraph({}));
      } else if (t.type === "hr") {
        out.push(
          new d.Paragraph({ border: { bottom: { style: d.BorderStyle.SINGLE, size: 6, color: "999999" } } }),
        );
      }
    }
    return out;
  }

  const children = await blocks(marked.lexer(stripFrontMatter(md)));
  const doc = new d.Document({
    numbering: {
      config: [
        {
          reference: "ordered",
          levels: Array.from({ length: 9 }, (_, level) => ({
            level,
            format: d.LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: d.AlignmentType.START,
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [{ children }],
  });
  return new Uint8Array(await (await d.Packer.toBlob(doc)).arrayBuffer());
}
