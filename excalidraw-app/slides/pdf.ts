/**
 * Minimal PDF writer: one JPEG image per page (no dependencies), with a
 * clickable link area over every element that has a web or mail link.
 */
import { arrayToMap } from "@excalidraw/common";
import { getNonDeletedElements } from "@excalidraw/excalidraw";
import {
  getCommonBounds,
  getElementBounds,
  getRootElements,
} from "@excalidraw/element";

import type { NonDeletedExcalidrawElement } from "@excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import { getSlides, PAGE_PADDING, renderJpeg } from "./slides";

import type { Slide } from "./slides";

/** a clickable area, in fractions of the page (origin top-left) */
export type PdfLink = {
  x: number;
  y: number;
  width: number;
  height: number;
  url: string;
};

type PdfPage = {
  jpeg: Uint8Array;
  width: number;
  height: number;
  links?: PdfLink[];
};

/** the scene rectangle a page's image shows */
type Region = { x: number; y: number; width: number; height: number };

const encoder = new TextEncoder();

// only links a PDF viewer can open; element links and other schemes are skipped
const LINKABLE = /^(https?:|mailto:)/i;

/** PDF string literal for a URI: 7-bit ASCII, with `\ ( )` escaped */
const pdfString = (s: string) =>
  `(${s
    .replace(/[^\x21-\x7e]+/g, (run) => {
      try {
        return encodeURI(run);
      } catch {
        return "";
      }
    })
    .replace(/[\\()]/g, "\\$&")})`;

const num = (n: number) => String(Math.round(n * 100) / 100);

export const buildPdf = (pages: PdfPage[]): Blob => {
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;

  const push = (data: string | Uint8Array) => {
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, body: string | (() => void)) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
    if (typeof body === "string") {
      push(body);
    } else {
      body();
    }
    push("\nendobj\n");
  };

  // object ids: 1 catalog, 2 pages, then per page: page, content, image and
  // one link annotation per link
  let nextId = 3;
  const ids = pages.map((page) => ({
    page: nextId++,
    content: nextId++,
    image: nextId++,
    links: (page.links ?? []).map(() => nextId++),
  }));
  const objectCount = nextId;

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(
    2,
    `<< /Type /Pages /Count ${pages.length} /Kids [${ids
      .map(({ page }) => `${page} 0 R`)
      .join(" ")}] >>`,
  );

  pages.forEach((page, i) => {
    const { page: pageId, content: contentId, image: imageId } = ids[i];
    const linkIds = ids[i].links;
    // 960pt wide (13.33in, like a 16:9 slide), height from the aspect ratio
    const pageWidth = 960;
    const pageHeight = Math.round((pageWidth * page.height) / page.width);
    const content = `q ${pageWidth} 0 0 ${pageHeight} 0 0 cm /Im0 Do Q`;
    const annots = linkIds.length
      ? ` /Annots [${linkIds.map((id) => `${id} 0 R`).join(" ")}]`
      : "";

    object(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R${annots} >>`,
    );
    object(
      contentId,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
    object(imageId, () => {
      push(
        `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
      );
      push(page.jpeg);
      push("\nendstream");
    });
    // PDF user space has its origin bottom-left, so flip y
    (page.links ?? []).forEach((link, j) => {
      const rect = [
        link.x * pageWidth,
        pageHeight - (link.y + link.height) * pageHeight,
        (link.x + link.width) * pageWidth,
        pageHeight - link.y * pageHeight,
      ];
      object(
        linkIds[j],
        `<< /Type /Annot /Subtype /Link /Rect [${rect
          .map(num)
          .join(
            " ",
          )}] /Border [0 0 0] /F 4 /A << /Type /Action /S /URI /URI ${pdfString(
          link.url,
        )} >> >>`,
      );
    });
  });

  const xrefOffset = length;
  let xref = `xref\n0 ${objectCount}\n0000000000 65535 f \n`;
  for (let id = 1; id < objectCount; id++) {
    xref += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  push(xref);
  push(
    `trailer\n<< /Size ${objectCount} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  return new Blob(chunks as BlobPart[], { type: "application/pdf" });
};

/**
 * Link areas for the elements with a web or mail link that show in `region`,
 * clipped to it.
 */
export const pageLinks = (
  elements: readonly NonDeletedExcalidrawElement[],
  region: Region | null,
): PdfLink[] => {
  if (!region || region.width <= 0 || region.height <= 0) {
    return [];
  }
  const elementsMap = arrayToMap(elements);
  const links: PdfLink[] = [];
  for (const element of elements) {
    const url = element.link?.trim();
    if (!url || !LINKABLE.test(url)) {
      continue;
    }
    const [x1, y1, x2, y2] = getElementBounds(element, elementsMap);
    const left = Math.max(x1, region.x);
    const top = Math.max(y1, region.y);
    const right = Math.min(x2, region.x + region.width);
    const bottom = Math.min(y2, region.y + region.height);
    if (right <= left || bottom <= top) {
      continue;
    }
    links.push({
      x: (left - region.x) / region.width,
      y: (top - region.y) / region.height,
      width: (right - left) / region.width,
      height: (bottom - top) / region.height,
      url,
    });
  }
  return links;
};

/**
 * The scene area `renderJpeg` drew: the slide's frame, or all content plus
 * the padding. Null when that doesn't match the image's shape, so a link
 * area never lands somewhere else on the page.
 */
const pageRegion = (
  elements: readonly NonDeletedExcalidrawElement[],
  slide: Slide | null,
  image: { width: number; height: number },
): Region | null => {
  const pad = slide ? 0 : PAGE_PADDING;
  const [x1, y1, x2, y2] = getCommonBounds(
    slide ? [slide] : getRootElements(elements),
  );
  const region = {
    x: x1 - pad,
    y: y1 - pad,
    width: x2 - x1 + pad * 2,
    height: y2 - y1 + pad * 2,
  };
  if (region.width <= 0 || region.height <= 0) {
    return null;
  }
  const expectedHeight = (region.height * image.width) / region.width;
  return Math.abs(expectedHeight - image.height) <= 2 ? region : null;
};

const download = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

/**
 * One page per slide (frame) if the drawing has slides, otherwise the whole
 * canvas on one page.
 */
export const exportToPdf = async (
  api: ExcalidrawImperativeAPI,
  opts: { onProgress?: (done: number, total: number) => void } = {},
) => {
  const elements = getNonDeletedElements(api.getSceneElements());
  if (!elements.length) {
    throw new Error("Nothing to export — the canvas is empty.");
  }
  const slides = getSlides(elements);
  const targets = slides.length ? slides : [null];
  const pages: PdfPage[] = [];
  for (let i = 0; i < targets.length; i++) {
    opts.onProgress?.(i, targets.length);
    const image = await renderJpeg(api, targets[i]);
    pages.push({
      ...image,
      links: pageLinks(elements, pageRegion(elements, targets[i], image)),
    });
  }
  opts.onProgress?.(targets.length, targets.length);
  const name = api.getName() || "drawing";
  download(buildPdf(pages), `${name}.pdf`);
  return { pages: pages.length, slides: slides.length };
};
