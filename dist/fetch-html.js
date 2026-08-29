import { RobotsTxt, normalizePathForMatching } from "./robots.js";
export const USER_AGENT = "mcp-dom-extract/0.1.0 (MCP server; extracts structured data from web pages via DOM selectors)";
/** Product token used to select the matching group in robots.txt. */
const USER_AGENT_TOKEN = "mcp-dom-extract";
export const FETCH_TIMEOUT_MS = 20_000;
const ROBOTS_TIMEOUT_MS = 5_000;
// RFC 9309 §2.5: the parsing limit must be at least 500 KiB.
const ROBOTS_MAX_BYTES = 512 * 1024;
// RFC 9309 §2.4: cached rules must not be reused for more than 24 hours.
const ROBOTS_TTL_MS = 24 * 60 * 60 * 1000;
// Transient "unreachable" state: re-check sooner than the 24h rule cache.
const ROBOTS_ERROR_TTL_MS = 5 * 60 * 1000;
const robotsCache = new Map();
async function getRobotsForOrigin(origin) {
    const cached = robotsCache.get(origin);
    const now = Date.now();
    if (cached) {
        const ttl = cached.outcome.kind === "deny-all" ? ROBOTS_ERROR_TTL_MS : ROBOTS_TTL_MS;
        if (now - cached.fetchedAt < ttl)
            return cached.outcome;
        robotsCache.delete(origin);
    }
    let outcome;
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), ROBOTS_TIMEOUT_MS);
        let response;
        try {
            response = await fetch(`${origin}/robots.txt`, {
                headers: { "User-Agent": USER_AGENT, Accept: "text/plain" },
                redirect: "follow",
                signal: controller.signal,
            });
        }
        finally {
            clearTimeout(timer);
        }
        if (response.status >= 400 && response.status < 500) {
            // RFC 9309 §2.3.1.3: unavailable → the crawler may access any resource.
            outcome = { kind: "allow-all" };
        }
        else if (response.status >= 500) {
            // RFC 9309 §2.3.1.4: unreachable → complete disallow.
            outcome = { kind: "deny-all" };
        }
        else {
            const body = (await response.text()).slice(0, ROBOTS_MAX_BYTES);
            outcome = {
                kind: "rules",
                robots: RobotsTxt.parse(body, USER_AGENT_TOKEN),
            };
        }
    }
    catch {
        // Network error / timeout / too many redirects → unreachable → disallow.
        outcome = { kind: "deny-all" };
    }
    robotsCache.set(origin, { outcome, fetchedAt: Date.now() });
    return outcome;
}
async function ensureAllowedByRobots(url) {
    const parsed = new URL(url);
    const pathQuery = normalizePathForMatching(parsed.pathname + parsed.search);
    const outcome = await getRobotsForOrigin(parsed.origin);
    if (outcome.kind === "deny-all") {
        throw new Error(`Blocked by robots policy (RFC 9309): ${parsed.origin}/robots.txt is ` +
            `unreachable (network error or HTTP 5xx) → complete disallow`);
    }
    if (outcome.kind === "rules" && !outcome.robots.isAllowed(pathQuery)) {
        throw new Error(`Blocked by /robots.txt (RFC 9309): ${parsed.origin} disallows ` +
            `fetching ${parsed.pathname}`);
    }
}
export async function fetchHtml(url) {
    if (process.env.MCP_DOM_EXTRACT_IGNORE_ROBOTS !== "1") {
        await ensureAllowedByRobots(url);
    }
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