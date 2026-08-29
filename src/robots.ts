/**
 * RFC 9309 (Robots Exclusion Protocol) implementation: robots.txt parsing
 * and URI matching for a single product token.
 *
 * Key behaviors implemented per the RFC:
 * - group selection: case-insensitive product-token match, groups merged,
 *   fallback to "*", no rules apply if nothing matches
 * - rule matching: prefix match from the first octet, case sensitive,
 *   "*" matches any character (including "/"), "$" anchors the end,
 *   most specific (longest) match wins, "allow" wins ties
 * - percent-encoded octets decoding to unreserved characters are unencoded
 *   prior to comparison (reserved characters are kept encoded)
 */

const UNRESERVED = /^[A-Za-z0-9\-._~]$/;

/** Decodes percent-encoded octets that decode to RFC 3986 unreserved characters. */
export function normalizePathForMatching(value: string): string {
  return value.replace(/%([0-9A-Fa-f]{2})/g, (_match, hex: string) => {
    const ch = String.fromCharCode(parseInt(hex, 16));
    return UNRESERVED.test(ch) ? ch : `%${hex.toUpperCase()}`;
  });
}

interface ParsedRule {
  kind: "allow" | "disallow";
  pattern: string;
}

interface CompiledRule extends ParsedRule {
  regex: RegExp;
  specificity: number;
}

interface Group {
  agents: string[];
  rules: ParsedRule[];
}

function patternToRegex(pattern: string): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "*") {
      source += ".*";
    } else if (ch === "$" && i === pattern.length - 1) {
      source += "$";
    } else {
      source += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}`);
}

function stripComment(line: string): string {
  const hash = line.indexOf("#");
  return hash === -1 ? line : line.slice(0, hash);
}

function parseGroups(text: string): Group[] {
  const groups: Group[] = [];
  let current: Group | null = null;

  // Strip a possible UTF-8 BOM; support CRLF and LF line endings.
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = stripComment(rawLine).trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (key === "user-agent") {
      current = { agents: [value], rules: [] };
      groups.push(current);
    } else if (current !== null && (key === "allow" || key === "disallow")) {
      if (value === "") continue; // empty pattern means no restriction
      current.rules.push({ kind: key, pattern: value });
    }
    // Other records (sitemap, crawl-delay, unknown keys) are ignored per the RFC.
  }
  return groups;
}

export class RobotsTxt {
  private readonly rules: CompiledRule[];

  private constructor(rules: CompiledRule[]) {
    this.rules = rules;
  }

  static parse(text: string, userAgent: string): RobotsTxt {
    const groups = parseGroups(text);
    const ua = userAgent.toLowerCase();
    const matching = groups.filter((group) =>
      group.agents.some((agent) => agent.toLowerCase() === ua),
    );
    const selected =
      matching.length > 0
        ? matching
        : groups.filter((group) => group.agents.includes("*"));

    const rules: CompiledRule[] = [];
    for (const group of selected) {
      for (const rule of group.rules) {
        const pattern = normalizePathForMatching(rule.pattern);
        rules.push({
          kind: rule.kind,
          pattern,
          regex: patternToRegex(pattern),
          specificity: pattern.length,
        });
      }
    }
    return new RobotsTxt(rules);
  }

  /** Returns whether fetching the given path + query is allowed. */
  isAllowed(pathQuery: string): boolean {
    const target = normalizePathForMatching(pathQuery);
    let best: CompiledRule | null = null;
    for (const rule of this.rules) {
      if (!rule.regex.test(target)) continue;
      if (
        best === null ||
        rule.specificity > best.specificity ||
        // RFC 9309 §2.2.2: if an allow and a disallow rule are equivalent,
        // the allow rule is used.
        (rule.specificity === best.specificity &&
          rule.kind === "allow" &&
          best.kind === "disallow")
      ) {
        best = rule;
      }
    }
    if (best === null) return true;
    return best.kind === "allow";
  }
}
