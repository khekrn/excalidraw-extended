/**
 * Notes are Markdown files. The editor has no place for YAML front matter
 * (`---` … `---` at the top), so it's set aside on load and written back
 * unchanged on save.
 */

const FRONT_MATTER = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

export const splitFrontMatter = (text: string) => {
  const match = text.match(FRONT_MATTER);
  return match
    ? { frontMatter: match[0], body: text.slice(match[0].length) }
    : { frontMatter: "", body: text };
};

/** the file text for `body` (Markdown from the editor) */
export const joinFrontMatter = (frontMatter: string, body: string) => {
  const trimmed = body.replace(/\s+$/, "");
  const head =
    frontMatter && !frontMatter.endsWith("\n")
      ? `${frontMatter}\n`
      : frontMatter;
  return trimmed ? `${head}${trimmed}\n` : head;
};
