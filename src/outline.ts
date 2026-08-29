import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import { normalizeText, truncate } from "./dom-utils.js";

export interface OutlineEntry {
  tag: string;
  depth: number;
  count: number;
  text?: string;
  samples?: string[];
}

export interface OutlineResult {
  totalNodes: number;
  truncated: boolean;
  outline: OutlineEntry[];
}

const SKIP_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "svg",
  "path",
  "defs",
  "meta",
  "link",
  "head",
  "title",
  "iframe",
  "canvas",
  "audio",
  "video",
  "source",
]);

function signatureOf(node: {
  type: string;
  tagName?: string;
  attribs?: Record<string, string>;
}): string {
  if (node.type !== "tag" || !node.tagName) return "";
  const id = node.attribs?.["id"] ?? "";
  const classes = (node.attribs?.["class"] ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(".");
  return `${node.tagName}#${id}.${classes}`;
}

/**
 * Builds a condensed, bounded outline of the page structure: meaningful
 * elements (headings, elements with id/class, elements with direct text),
 * with repeated siblings aggregated and text samples truncated.
 */
export function buildOutline(
  $: cheerio.CheerioAPI,
  maxNodes: number,
  maxTextLength: number,
): OutlineResult {
  const $root = $("body").length > 0 ? $("body") : $("html");
  const totalNodes = $root.find("*").length;

  const entries: OutlineEntry[] = [];
  let truncated = false;
  let lastAddedNode: AnyNode | null = null;

  $root.find("*").each((_, rawEl) => {
    if (entries.length >= maxNodes) {
      truncated = true;
      return false;
    }
    if (rawEl.type !== "tag") return;
    const tag = rawEl.tagName.toLowerCase();
    if (SKIP_TAGS.has(tag)) return;

    const $el = $(rawEl);
    const id = $el.attr("id");
    const classes = ($el.attr("class") ?? "").split(/\s+/).filter(Boolean);
    const isHeading = /^h[1-6]$/.test(tag);
    const directText = normalizeText(
      $el
        .contents()
        .filter((_, node) => node.type === "text")
        .text(),
    );
    if (!id && classes.length === 0 && !directText && !isHeading) return;

    // Aggregate repeated siblings (e.g. list items) into a single entry.
    const prev = rawEl.prev;
    if (
      prev !== null &&
      prev === lastAddedNode &&
      prev.type === "tag" &&
      signatureOf(prev) === signatureOf(rawEl)
    ) {
      const last = entries[entries.length - 1];
      last.count += 1;
      lastAddedNode = rawEl;
      const sample = truncate(
        directText || normalizeText($el.text()),
        maxTextLength,
      );
      if (sample) {
        if (last.samples) {
          if (last.samples.length < 3 && !last.samples.includes(sample)) {
            last.samples.push(sample);
          }
        } else {
          last.samples = last.text ? [last.text, sample] : [sample];
          delete last.text;
        }
      }
      return;
    }

    const text = truncate(directText || normalizeText($el.text()), maxTextLength);
    entries.push({
      tag,
      depth: $el.parents().length,
      count: 1,
      text: text || undefined,
    });
    lastAddedNode = rawEl;
  });

  return { totalNodes, truncated, outline: entries };
}
