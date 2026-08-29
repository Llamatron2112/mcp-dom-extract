import { normalizeText, truncate } from "./dom-utils.js";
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
const MAX_MATCHES_PER_TARGET = 100;
const BARE_TAGS = new Set(["div", "span", "li", "td", "tr", "th", "ul", "ol", "a"]);
function cssEscapeId(id) {
    const css = globalThis.CSS;
    if (css?.escape)
        return css.escape(id);
    return id.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
}
/** Builds a short, stable CSS path: #id when possible, else tag + classes, with parent context for bare tags. */
export function cssPathFor($el) {
    const id = $el.attr("id");
    if (id)
        return `#${cssEscapeId(id)}`;
    const tag = ($el.prop("tagName") ?? "").toLowerCase();
    const classes = ($el.attr("class") ?? "").split(/\s+/).filter(Boolean);
    let selector = tag;
    if (classes.length > 0) {
        selector += `.${classes.slice(0, 3).join(".")}`;
    }
    if (BARE_TAGS.has(selector)) {
        const parent = $el.parent().first();
        if (parent.length > 0 && (parent.prop("tagName") ?? "").toLowerCase() !== "body") {
            selector = `${cssPathFor(parent)} ${selector}`;
        }
    }
    return selector;
}
/**
 * For each target, scans the DOM for elements whose text contains any of the
 * keywords, keeps the deepest matches, and returns candidate CSS selectors
 * with a short sample of the matched text.
 */
export function discoverCandidates($, targets, maxCandidates) {
    const results = {};
    const $root = $("body").length > 0 ? $("body") : $("html");
    for (const target of targets) {
        const matches = [];
        $root.find("*").each((_, rawEl) => {
            if (rawEl.type !== "tag")
                return;
            const tag = rawEl.tagName.toLowerCase();
            if (SKIP_TAGS.has(tag))
                return;
            if (matches.length >= MAX_MATCHES_PER_TARGET)
                return false;
            const text = normalizeText($(rawEl).text());
            if (!text)
                return;
            const keyword = target.keywords.find((kw) => text.toLowerCase().includes(kw.toLowerCase()));
            if (!keyword)
                return;
            matches.push({ el: rawEl, text, keyword, depth: $(rawEl).parents().length });
        });
        // Keep only the deepest matches: drop any element containing a deeper match.
        matches.sort((a, b) => b.depth - a.depth);
        const kept = [];
        for (const match of matches) {
            const nested = kept.some((k) => $.contains(match.el, k.el));
            if (!nested)
                kept.push(match);
        }
        const seenCss = new Set();
        const candidates = [];
        for (const match of kept) {
            const css = cssPathFor($(match.el));
            if (seenCss.has(css))
                continue;
            seenCss.add(css);
            candidates.push({
                css,
                sample: truncate(match.text, 80),
                matchedKeyword: match.keyword,
                count: $root.find(css).length,
            });
            if (candidates.length >= maxCandidates)
                break;
        }
        results[target.name] = candidates;
    }
    return results;
}
//# sourceMappingURL=discover.js.map