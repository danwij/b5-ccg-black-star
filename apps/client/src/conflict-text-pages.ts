/** Wrap before paging so long names and individual long words remain inside the panel. */
export function conflictTextPages(text: string, width: number, measure: (text: string) => number, rows = 4): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      if (line && measure(`${line} ${word}`) > width) { lines.push(line); line = ""; }
      for (const char of `${line ? " " : ""}${word}`) {
        if (line && measure(line + char) > width) { lines.push(line); line = ""; }
        line += char;
      }
    }
    lines.push(line);
  }
  const pages: string[] = [];
  for (let i = 0; i < lines.length; i += rows) pages.push(lines.slice(i, i + rows).join("\n"));
  return pages;
}
