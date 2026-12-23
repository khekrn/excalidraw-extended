import { joinFrontMatter, splitFrontMatter } from "../notes/frontMatter";

describe("note front matter", () => {
  it("sets front matter aside and writes it back unchanged", () => {
    const text = "---\ntitle: Envoy\ntags: [logs]\n---\n# Heading\n\nBody\n";
    const { frontMatter, body } = splitFrontMatter(text);
    expect(frontMatter).toBe("---\ntitle: Envoy\ntags: [logs]\n---\n");
    expect(body).toBe("# Heading\n\nBody\n");
    expect(joinFrontMatter(frontMatter, body)).toBe(text);
  });

  it("leaves notes without front matter alone", () => {
    expect(splitFrontMatter("# Title\n---\nnot front matter\n")).toEqual({
      frontMatter: "",
      body: "# Title\n---\nnot front matter\n",
    });
    // a divider at the very top without a closing fence isn't front matter
    expect(splitFrontMatter("---\nno closing fence").frontMatter).toBe("");
  });

  it("ends the file with one newline, and keeps an empty note empty", () => {
    expect(joinFrontMatter("", "Body\n\n\n")).toBe("Body\n");
    expect(joinFrontMatter("", "  \n")).toBe("");
    expect(joinFrontMatter("---\na: 1\n---", "Body")).toBe(
      "---\na: 1\n---\nBody\n",
    );
  });
});
