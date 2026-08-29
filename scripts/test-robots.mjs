// Unit tests for the RFC 9309 robots.txt parser (run against the compiled
// dist/robots.js). Cases are taken from RFC 9309 examples and edge behaviors.
import assert from "node:assert/strict";
import { RobotsTxt } from "../dist/robots.js";

const UA = "mcp-dom-extract";

const parse = (rules) => RobotsTxt.parse(rules, UA);
const allowed = (rules, path) => parse(rules).isAllowed(path);

// 1. Empty robots.txt → no rules apply → everything allowed.
assert.equal(allowed("", "/foo"), true);
assert.equal(allowed("User-agent: quxbot\n", "/foo"), true, "group without rules");

// 2. Simple disallow with prefix semantics.
assert.equal(allowed("User-agent: *\nDisallow: /example/\n", "/example/"), false);
assert.equal(allowed("User-agent: *\nDisallow: /example/\n", "/example/page"), false);
assert.equal(allowed("User-agent: *\nDisallow: /example/\n", "/publications/"), true);

// 3. Wildcard "*" (matches any character, including "/") and "$" end anchor.
assert.equal(allowed("User-agent: *\nDisallow: *.gif$\n", "/foo.gif"), false);
assert.equal(allowed("User-agent: *\nDisallow: *.gif$\n", "/a/b.gif"), false);
assert.equal(allowed("User-agent: *\nDisallow: *.gif$\n", "/foo.gifx"), true);
assert.equal(allowed("User-agent: *\nDisallow: *.gif$\n", "/a/b.gif/c"), true);

// 4. RFC 9309 §5.2: the longest (most specific) match wins.
const longest = RobotsTxt.parse(
  "User-agent: foobot\nAllow: /example/page/\nDisallow: /example/page/disallowed.gif\n",
  "foobot",
);
assert.equal(longest.isAllowed("/example/page/disallowed.gif"), false);
assert.equal(longest.isAllowed("/example/page/other.html"), true);

// 5. Equivalent allow/disallow → allow wins, regardless of order.
assert.equal(allowed("User-agent: *\nAllow: /x\nDisallow: /x\n", "/x"), true);
assert.equal(allowed("User-agent: *\nDisallow: /x\nAllow: /x\n", "/x"), true);

// 6. Group selection: exact token match beats "*"; unrelated groups are ignored.
assert.equal(
  allowed("User-agent: googlebot\nDisallow: /g/\nUser-agent: *\nDisallow: /all/\n", "/g/x"),
  true,
  "googlebot group ignored for our token",
);
assert.equal(
  allowed("User-agent: googlebot\nDisallow: /g/\nUser-agent: *\nDisallow: /all/\n", "/all/x"),
  false,
  "* group applies",
);
assert.equal(
  allowed("User-agent: mcp-dom-extract\nDisallow: /mine/\nUser-agent: *\nDisallow: /all/\n", "/mine/x"),
  false,
  "explicit group wins",
);
assert.equal(
  allowed("User-agent: mcp-dom-extract\nDisallow: /mine/\nUser-agent: *\nDisallow: /all/\n", "/all/x"),
  true,
  "* group ignored when an explicit group matches",
);

// 7. User-agent matching is case-insensitive.
assert.equal(allowed("User-agent: MCP-DOM-EXTRACT\nDisallow: /case/\n", "/case/x"), false);

// 8. Prefix semantics: "/foo" also matches "/foobar" (RFC behavior).
assert.equal(allowed("User-agent: *\nDisallow: /foo\n", "/foobar"), false);

// 9. Empty disallow value → no restriction.
assert.equal(allowed("User-agent: *\nDisallow:\n", "/anything"), true);

// 10. Comments are stripped, including trailing ones.
assert.equal(allowed("User-agent: * # all bots\nDisallow: /foo # trailing\n", "/foo"), false);

// 11. Rules before the first user-agent line are ignored.
assert.equal(allowed("Disallow: /x\nUser-agent: *\nAllow: /x\n", "/x"), true);

// 12. Percent-encoding: unreserved octets are unencoded before matching,
// reserved octets are kept encoded.
assert.equal(allowed("User-agent: *\nDisallow: /foo/baz\n", "/foo/%62%61%7A"), false);
assert.equal(allowed("User-agent: *\nDisallow: /foo/bar\n", "/foo/%2Fbar"), true);

console.log("All robots.txt (RFC 9309) tests pass.");
