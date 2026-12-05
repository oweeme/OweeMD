import { gfm } from "@joplin/turndown-plugin-gfm";
import TurndownService from "turndown";

/** El HTML de Word no marca la fila de títulos ni deja las celdas en una línea. */
function fixTables(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const cell of doc.querySelectorAll("td, th")) {
    const parts = [...cell.children].filter((c) => c.tagName === "P");
    if (parts.length) cell.innerHTML = parts.map((p) => p.innerHTML).join(" ");
  }
  for (const table of doc.querySelectorAll("table")) {
    for (const cell of table.querySelector("tr")?.querySelectorAll(":scope > td") ?? []) {
      const th = doc.createElement("th");
      th.innerHTML = cell.innerHTML;
      cell.replaceWith(th);
    }
  }
  return doc.body.innerHTML;
}

export async function docxToMarkdown(data: ArrayBuffer): Promise<string> {
  const mammoth = (await import("mammoth")).default;
  const { value } = await mammoth.convertToHtml({ arrayBuffer: data });
  const turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
  });
  turndown.use(gfm);
  return turndown.turndown(fixTables(value)) + "\n";
}
