/**
 * Plain-text normalisation for assistant responses.
 *
 * The chat panel (and every other client) renders the answer as plain text,
 * one paragraph per blank-line block. Any Markdown the model writes or an old
 * hand-written knowledge entry carries — `**bold**`, `# headings`, backticks,
 * bullet dashes — would otherwise reach the member as literal symbols.
 *
 * The knowledge-base generator strips the same markers from the articles. This
 * is the runtime boundary, so model output is cleaned even when the prompt
 * rule is ignored.
 */
export function toPlainText(input: string): string {
  if (!input) return "";

  let text = input.replace(/\r\n?/g, "\n");

  // Fenced code blocks and inline code: keep the words, drop the fences.
  text = text.replace(/```[^\n]*\n?([\s\S]*?)```/g, "$1");
  text = text.replace(/`([^`\n]+)`/g, "$1");

  // Links and images: keep the label only.
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

  const lines = text.split("\n");
  const out: string[] = [];
  let previousWasList = false;

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (line.length === 0) {
      out.push("");
      previousWasList = false;
      continue;
    }

    // Horizontal rule.
    if (/^([-*_])\1{2,}$/.test(line)) {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      previousWasList = false;
      continue;
    }

    let isList = false;

    // Headings and blockquotes: drop the marker, keep the heading text.
    if (/^#{1,6}\s*/.test(line)) {
      line = line.replace(/^#{1,6}\s*/, "");
    }
    if (/^>+\s*/.test(line)) {
      line = line.replace(/^>+\s*/, "");
    }

    // Bullet markers: drop the symbol and make each item its own paragraph.
    if (/^[-*+]\s+/.test(line)) {
      line = line.replace(/^[-*+]\s+/, "");
      isList = true;
    } else if (/^\d+\.\s+/.test(line)) {
      // Numbered steps keep their number but get their own paragraph too.
      isList = true;
    }

    if (isList && (out.length > 0 && out[out.length - 1] !== "")) {
      out.push("");
    }
    if (isList && previousWasList && out.length > 0 && out[out.length - 1] !== "") {
      out.push("");
    }

    out.push(line);
    if (isList) {
      out.push("");
    }
    previousWasList = isList;
  }

  text = out.join("\n");

  // Inline emphasis markers. Paired markers only, so a literal asterisk in
  // "3 * 4" is left alone; any leftover paired bold markers go too.
  text = text
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,;:!?])/gm, "$1$2")
    .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,;:!?])/gm, "$1$2")
    .replace(/\*\*+/g, "")
    .replace(/^#+\s*/gm, "");

  // Tidy the spacing the removals leave behind.
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
