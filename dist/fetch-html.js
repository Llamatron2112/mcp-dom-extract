export const USER_AGENT = "mcp-dom-extract/0.1.0 (MCP server; extracts structured data from web pages via DOM selectors)";
export const FETCH_TIMEOUT_MS = 20_000;
export async function fetchHtml(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        const response = await fetch(url, {
            headers: {
                "User-Agent": USER_AGENT,
                Accept: "text/html,application/xhtml+xml",
            },
            redirect: "follow",
            signal: controller.signal,
        });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status} ${response.statusText} for ${url}`);
        }
        return await response.text();
    }
    finally {
        clearTimeout(timer);
    }
}
//# sourceMappingURL=fetch-html.js.map