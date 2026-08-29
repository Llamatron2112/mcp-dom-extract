#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as cheerio from "cheerio";
import { fetchHtml } from "./fetch-html.js";
import { normalizeText, truncate } from "./dom-utils.js";
import { buildOutline } from "./outline.js";
import { discoverCandidates } from "./discover.js";
const server = new McpServer({
    name: "mcp-dom-extract",
    version: "0.1.0",
});
function textResult(text, isError = false) {
    const content = [{ type: "text", text }];
    return isError ? { content, isError: true } : { content };
}
const selectorSchema = z.object({
    name: z.string().min(1, "Selector name is required"),
    css: z.string().min(1, "CSS selector is required"),
    attribute: z
        .string()
        .optional()
        .describe("If set, return this HTML attribute instead of the text content"),
    multiple: z
        .boolean()
        .optional()
        .default(false)
        .describe("If true, return all matches as an array instead of only the first one"),
});
server.tool("extract_data_from_url", "Fetches a web page and extracts precise data from its DOM using CSS selectors.", {
    url: z.string().url("Must be a valid absolute URL"),
    selectors: z.array(selectorSchema).min(1, "At least one selector is required"),
    max_value_length: z
        .number()
        .int()
        .positive()
        .max(100_000)
        .optional()
        .default(2_000)
        .describe("Maximum length of each extracted value; longer values are truncated"),
}, async ({ url, selectors, max_value_length }) => {
    try {
        const html = await fetchHtml(url);
        const $ = cheerio.load(html);
        const extracted = {};
        for (const selector of selectors) {
            const values = [];
            $(selector.css).each((_, element) => {
                const $element = $(element);
                const raw = selector.attribute
                    ? $element.attr(selector.attribute)
                    : $element.text();
                if (raw === undefined || raw === null)
                    return;
                const value = selector.attribute ? raw.trim() : normalizeText(raw);
                if (value)
                    values.push(truncate(value, max_value_length));
            });
            extracted[selector.name] = selector.multiple
                ? values
                : (values[0] ?? null);
        }
        const title = normalizeText($("title").first().text()) || null;
        return textResult(JSON.stringify({ url, title, extracted }, null, 2));
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return textResult(JSON.stringify({ url, error: message }, null, 2), true);
    }
});
server.tool("extract_page_text", "Fetches a web page and returns its readable text, optionally scoped to a CSS selector.", {
    url: z.string().url("Must be a valid absolute URL"),
    selector: z
        .string()
        .optional()
        .describe("CSS selector scoping the text; defaults to the whole document"),
    max_length: z
        .number()
        .int()
        .positive()
        .max(100_000)
        .optional()
        .default(20_000),
}, async ({ url, selector, max_length }) => {
    try {
        const html = await fetchHtml(url);
        const $ = cheerio.load(html);
        const $target = selector ? $(selector).first() : $.root();
        let text = normalizeText($target.text());
        if (text.length > max_length) {
            text = `${text.slice(0, max_length)}\n… (truncated)`;
        }
        return textResult(JSON.stringify({ url, text }, null, 2));
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return textResult(JSON.stringify({ url, error: message }, null, 2), true);
    }
});
server.tool("inspect_page_structure", "Fetches a web page and returns a condensed structural outline of its DOM (tags, ids, classes, short text samples, repeated siblings aggregated). Lets the model pick relevant CSS selectors without loading the full page into context.", {
    url: z.string().url("Must be a valid absolute URL"),
    max_nodes: z
        .number()
        .int()
        .min(10)
        .max(500)
        .optional()
        .default(200)
        .describe("Maximum number of outline entries"),
    max_text_length: z
        .number()
        .int()
        .min(10)
        .max(200)
        .optional()
        .default(40)
        .describe("Maximum length of each text sample"),
}, async ({ url, max_nodes, max_text_length }) => {
    try {
        const html = await fetchHtml(url);
        const $ = cheerio.load(html);
        const result = buildOutline($, max_nodes, max_text_length);
        return textResult(JSON.stringify({ url, ...result }, null, 2));
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return textResult(JSON.stringify({ url, error: message }, null, 2), true);
    }
});
server.tool("discover_selectors", "Fetches a web page and finds CSS selectors for elements whose text matches the given keywords. The model describes what it is looking for with keywords; the server returns candidate selectors with short samples, without the full page entering the context.", {
    url: z.string().url("Must be a valid absolute URL"),
    targets: z
        .array(z.object({
        name: z.string().min(1, "Target name is required"),
        keywords: z
            .array(z.string().min(1))
            .min(1, "At least one keyword is required")
            .max(10),
    }))
        .min(1)
        .max(10)
        .describe("What to look for: a name plus keywords matched case-insensitively against element text"),
    max_candidates: z
        .number()
        .int()
        .min(1)
        .max(10)
        .optional()
        .default(5)
        .describe("Maximum number of candidate selectors returned per target"),
}, async ({ url, targets, max_candidates }) => {
    try {
        const html = await fetchHtml(url);
        const $ = cheerio.load(html);
        const results = discoverCandidates($, targets, max_candidates);
        return textResult(JSON.stringify({ url, results }, null, 2));
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return textResult(JSON.stringify({ url, error: message }, null, 2), true);
    }
});
server.tool("probe_selectors", "Fetches a web page and reports, for each CSS selector, how many elements match and a short sample of the first match. Use it to verify or refine candidate selectors cheaply.", {
    url: z.string().url("Must be a valid absolute URL"),
    selectors: z
        .array(selectorSchema.omit({ multiple: true }))
        .min(1, "At least one selector is required"),
}, async ({ url, selectors }) => {
    try {
        const html = await fetchHtml(url);
        const $ = cheerio.load(html);
        const results = selectors.map((selector) => {
            const $matches = $(selector.css);
            let sample = null;
            if ($matches.length > 0) {
                const raw = selector.attribute
                    ? $matches.first().attr(selector.attribute)
                    : $matches.first().text();
                if (raw !== undefined && raw !== null) {
                    sample = truncate(normalizeText(raw), 100);
                }
            }
            return {
                name: selector.name,
                css: selector.css,
                matches: $matches.length,
                sample,
            };
        });
        return textResult(JSON.stringify({ url, results }, null, 2));
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return textResult(JSON.stringify({ url, error: message }, null, 2), true);
    }
});
const transport = new StdioServerTransport();
await server.connect(transport);
//# sourceMappingURL=index.js.map