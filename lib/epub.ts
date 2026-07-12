import JSZip from "jszip";
import type { ImportedBookDraft, ReaderChapter, ReaderParagraph } from "@/lib/types";

type ManifestItem = {
  id: string;
  href: string;
  mediaType: string;
  properties: string;
};

const HTML_MEDIA_TYPES = new Set([
  "application/xhtml+xml",
  "text/html",
  "application/x-dtbook+xml",
]);

export async function parseEpubFile(file: File): Promise<ImportedBookDraft> {
  const zip = await JSZip.loadAsync(file);
  const containerFile = zip.file("META-INF/container.xml");
  if (!containerFile) {
    throw new Error("This EPUB is missing META-INF/container.xml.");
  }

  const containerXml = await containerFile.async("string");
  const containerDoc = parseXml(containerXml, "container.xml");
  const rootFilePath = firstElementByLocalName(containerDoc, "rootfile")?.getAttribute("full-path");

  if (!rootFilePath) {
    throw new Error("This EPUB does not declare an OPF package file.");
  }

  const opfFile = zip.file(rootFilePath);
  if (!opfFile) {
    throw new Error("The EPUB package file could not be found.");
  }

  const opfXml = await opfFile.async("string");
  const opfDoc = parseXml(opfXml, rootFilePath);
  const opfBase = directoryName(rootFilePath);
  const manifest = readManifest(opfDoc);
  const spineIds = readSpine(opfDoc);
  const metadata = readMetadata(opfDoc);
  const chapters = await readChapters(zip, manifest, spineIds, opfBase);

  if (!chapters.length) {
    throw new Error("No readable text chapters were found in this EPUB.");
  }

  return {
    title: metadata.title || stripExtension(file.name),
    author: metadata.author,
    fileName: file.name,
    chapters,
  };
}

function parseXml(xml: string, label: string): Document {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const parserError = firstElementByLocalName(doc, "parsererror");
  if (parserError) {
    throw new Error(`Could not parse ${label}.`);
  }
  return doc;
}

function readManifest(doc: Document): Map<string, ManifestItem> {
  const items = new Map<string, ManifestItem>();
  for (const element of elementsByLocalName(doc, "item")) {
    const id = element.getAttribute("id");
    const href = element.getAttribute("href");
    if (!id || !href) continue;

    items.set(id, {
      id,
      href,
      mediaType: element.getAttribute("media-type") ?? "",
      properties: element.getAttribute("properties") ?? "",
    });
  }
  return items;
}

function readSpine(doc: Document): string[] {
  return elementsByLocalName(doc, "itemref")
    .map((element) => element.getAttribute("idref"))
    .filter((idref): idref is string => Boolean(idref));
}

function readMetadata(doc: Document): { title?: string; author?: string } {
  const title = textOfFirst(doc, "title");
  const author = textOfFirst(doc, "creator");
  return { title, author };
}

async function readChapters(
  zip: JSZip,
  manifest: Map<string, ManifestItem>,
  spineIds: string[],
  opfBase: string,
): Promise<ReaderChapter[]> {
  const spineItems = spineIds
    .map((id) => manifest.get(id))
    .filter((item): item is ManifestItem => Boolean(item))
    .filter((item) => isHtmlItem(item));

  const fallbackItems = [...manifest.values()].filter((item) => isHtmlItem(item) && !isNavItem(item));
  const items = spineItems.length ? spineItems : fallbackItems;
  const chapters: ReaderChapter[] = [];

  for (const [chapterIndex, item] of items.entries()) {
    const path = resolveZipPath(opfBase, item.href);
    const zipFile = zip.file(path);
    if (!zipFile) continue;

    const html = await zipFile.async("string");
    const chapter = parseHtmlChapter(html, item.href, chapterIndex);
    if (chapter.paragraphs.length) {
      chapters.push(chapter);
    }
  }

  return chapters;
}

function parseHtmlChapter(html: string, href: string, chapterIndex: number): ReaderChapter {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, style, noscript").forEach((node) => node.remove());

  const body = doc.body;
  const paragraphs: ReaderParagraph[] = [];
  const blocks = [...body.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li,blockquote,pre")];

  if (blocks.length) {
    for (const [paragraphIndex, block] of blocks.entries()) {
      if (hasBlockAncestor(block)) continue;

      const text = cleanText(block.textContent ?? "");
      if (!text) continue;

      paragraphs.push({
        id: `${chapterIndex}-${paragraphIndex}`,
        text,
        role: isHeading(block) ? "heading" : "paragraph",
      });
    }
  } else {
    const text = cleanText(body.textContent ?? "");
    for (const [paragraphIndex, paragraph] of splitLooseParagraphs(text).entries()) {
      paragraphs.push({
        id: `${chapterIndex}-${paragraphIndex}`,
        text: paragraph,
        role: paragraphIndex === 0 ? "heading" : "paragraph",
      });
    }
  }

  const title =
    cleanText(doc.querySelector("h1,h2,title")?.textContent ?? "") ||
    cleanText(paragraphs.find((paragraph) => paragraph.role === "heading")?.text ?? "") ||
    chapterNameFromHref(href, chapterIndex);

  return {
    id: `chapter-${chapterIndex}`,
    title,
    paragraphs,
  };
}

function hasBlockAncestor(element: Element): boolean {
  const blockSelector = "h1,h2,h3,h4,h5,h6,p,li,blockquote,pre";
  let parent = element.parentElement;
  while (parent && parent !== element.ownerDocument.body) {
    if (parent.matches(blockSelector)) {
      return true;
    }
    parent = parent.parentElement;
  }
  return false;
}

function isHeading(element: Element): boolean {
  return /^H[1-6]$/.test(element.tagName);
}

function isHtmlItem(item: ManifestItem): boolean {
  return HTML_MEDIA_TYPES.has(item.mediaType) || /\.(xhtml|html?)$/i.test(item.href);
}

function isNavItem(item: ManifestItem): boolean {
  return item.properties.split(/\s+/).includes("nav");
}

function elementsByLocalName(root: Document | Element, localName: string): Element[] {
  return [...root.getElementsByTagName("*")].filter((element) => element.localName === localName);
}

function firstElementByLocalName(root: Document | Element, localName: string): Element | undefined {
  return elementsByLocalName(root, localName)[0];
}

function textOfFirst(root: Document | Element, localName: string): string | undefined {
  const value = cleanText(firstElementByLocalName(root, localName)?.textContent ?? "");
  return value || undefined;
}

function cleanText(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function splitLooseParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}|(?<=[。！？!?])\s+/)
    .map(cleanText)
    .filter(Boolean);
}

function directoryName(path: string): string {
  const index = path.lastIndexOf("/");
  return index >= 0 ? path.slice(0, index) : "";
}

function resolveZipPath(base: string, href: string): string {
  const cleanHref = href.split("#")[0];
  const url = new URL(cleanHref, `https://epub.local/${base ? `${base}/` : ""}`);
  return decodeURIComponent(url.pathname.replace(/^\//, ""));
}

function chapterNameFromHref(href: string, chapterIndex: number): string {
  const name = href.split("/").pop()?.replace(/\.(xhtml|html?)$/i, "") ?? "";
  return name ? name.replace(/[_-]+/g, " ") : `Chapter ${chapterIndex + 1}`;
}

function stripExtension(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "");
}
