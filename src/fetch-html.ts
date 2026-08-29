import { RobotsTxt, normalizePathForMatching } from "./robots.js";

export const USER_AGENT =
  "mcp-dom-extract/0.1.0 (MCP server; extracts structured data from web pages via DOM selectors)";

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

type RobotsOutcome =
  | { kind: "rules"; robots: RobotsTxt }
  | { kind: "allow-all" }
  | { kind: "deny-all" };

const robotsCache = new Map<
  string,
  { outcome: RobotsOutcome; fetchedAt: number }
>();
// Coalesces concurrent robots.txt fetches for the same origin.
const inflightRobots = new Map<string, Promise<RobotsOutcome>>();

function getRobotsForOrigin(origin: string): Promise<RobotsOutcome> {
  const cached = robotsCache.get(origin);
  const now = Date.now();
  if (cached) {
    const ttl =
      cached.outcome.kind === "deny-all" ? ROBOTS_ERROR_TTL_MS : ROBOTS_TTL_MS;
    if (now - cached.fetchedAt < ttl) return Promise.resolve(cached.outcome);
    robotsCache.delete(origin);
  }

  // Reuse an in-flight robots.txt fetch instead of duplicating it.
  const pending = inflightRobots.get(origin);
  if (pending) return pending;

  const promise = fetchRobots(origin).finally(() =>
    inflightRobots.delete(origin),
  );
  inflightRobots.set(origin, promise);
  return promise;
}

async function fetchRobots(origin: string): Promise<RobotsOutcome> {
  let outcome: RobotsOutcome;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ROBOTS_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${origin}/robots.txt`, {
        headers: { "User-Agent": USER_AGENT, Accept: "text/plain" },
        redirect: "follow",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 400 && response.status < 500) {
      // RFC 9309 §2.3.1.3: unavailable → the crawler may access any resource.
      outcome = { kind: "allow-all" };
    } else if (response.status >= 500) {
      // RFC 9309 §2.3.1.4: unreachable → complete disallow.
      outcome = { kind: "deny-all" };
    } else {
      const body = (await response.text()).slice(0, ROBOTS_MAX_BYTES);
      outcome = {
        kind: "rules",
        robots: RobotsTxt.parse(body, USER_AGENT_TOKEN),
      };
    }
  } catch {
    // Network error / timeout / too many redirects → unreachable → disallow.
    outcome = { kind: "deny-all" };
  }

  robotsCache.set(origin, { outcome, fetchedAt: Date.now() });
  return outcome;
}

async function ensureAllowedByRobots(url: string): Promise<void> {
  const parsed = new URL(url);
  const pathQuery = normalizePathForMatching(parsed.pathname + parsed.search);
  const outcome = await getRobotsForOrigin(parsed.origin);

  if (outcome.kind === "deny-all") {
    throw new Error(
      `Blocked by robots policy (RFC 9309): ${parsed.origin}/robots.txt is ` +
        `unreachable (network error or HTTP 5xx) → complete disallow`,
    );
  }
  if (outcome.kind === "rules" && !outcome.robots.isAllowed(pathQuery)) {
    throw new Error(
      `Blocked by /robots.txt (RFC 9309): ${parsed.origin} disallows ` +
        `fetching ${parsed.pathname}`,
    );
  }
}

// How long a fetched page is reused before being re-fetched.
const CACHE_TTL_MS = Number(
  process.env.MCP_DOM_EXTRACT_CACHE_TTL_MS ?? 5 * 60 * 1000,
);
// Total size limit of the page cache; oldest entries are evicted first.
// Set to 0 to disable caching entirely.
const CACHE_MAX_BYTES = Number(
  process.env.MCP_DOM_EXTRACT_CACHE_MAX_BYTES ?? 50 * 1024 * 1024,
);

// In-memory LRU cache of fetched pages, keyed by URL. This avoids
// re-fetching the same page during multi-step workflows
// (discover → probe → extract) and reduces requests to the site.
const htmlCache = new Map<string, { html: string; fetchedAt: number }>();
// Coalesces concurrent fetches of the same URL.
const inflightFetches = new Map<string, Promise<string>>();

function cacheGet(url: string): string | null {
  const entry = htmlCache.get(url);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt >= CACHE_TTL_MS) {
    htmlCache.delete(url);
    return null;
  }
  // Refresh LRU order: the most recently used entry goes last.
  htmlCache.delete(url);
  htmlCache.set(url, entry);
  return entry.html;
}

function cacheSet(url: string, html: string): void {
  if (CACHE_MAX_BYTES <= 0) return;
  if (html.length > CACHE_MAX_BYTES) return; // don't cache oversized pages
  htmlCache.delete(url);
  htmlCache.set(url, { html, fetchedAt: Date.now() });
  let total = 0;
  for (const [, entry] of htmlCache) total += entry.html.length;
  // Evict oldest entries until the cache fits within CACHE_MAX_BYTES.
  for (const [key, entry] of htmlCache) {
    if (total <= CACHE_MAX_BYTES) break;
    total -= entry.html.length;
    htmlCache.delete(key);
  }
}

async function fetchPage(url: string): Promise<string> {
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
    const html = await response.text();
    cacheSet(url, html);
    return html;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchHtml(url: string): Promise<string> {
  const cached = cacheGet(url);
  if (cached !== null) return cached;

  // Reuse an in-flight fetch of the same URL instead of duplicating it.
  const pending = inflightFetches.get(url);
  if (pending) return pending;

  const promise = fetchPage(url).finally(() => inflightFetches.delete(url));
  inflightFetches.set(url, promise);
  return promise;
}
