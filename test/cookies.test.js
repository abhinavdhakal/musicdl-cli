"use strict";
// Offline tests for the cookies.txt helpers: node --test
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { cookieNames, missingLoginCookies, privateCopy } = require("../bin/cookies.js");

const line = (domain, name) => [domain, "TRUE", "/", "TRUE", "1900000000", name, "x"].join("\t");
const loggedIn = ["# Netscape HTTP Cookie File", line(".youtube.com", "SID"), "#HttpOnly_" + line(".youtube.com", "__Secure-1PSID"),
  "#HttpOnly_" + line(".youtube.com", "__Secure-3PSID"), line(".youtube.com", "SAPISID"), "#HttpOnly_" + line(".youtube.com", "LOGIN_INFO"),
  line(".youtube.com", "PREF")].join("\n");
const loggedOut = ["# Netscape HTTP Cookie File", "#HttpOnly_" + line(".youtube.com", "__Secure-3PSID"), line(".youtube.com", "VISITOR_INFO1_LIVE"),
  line(".example.com", "SID")].join("\n");

test("cookie names: HttpOnly lines count, other sites and comments do not", () => {
  const n = cookieNames(loggedOut);
  assert.ok(n.has("__Secure-3PSID") && n.has("VISITOR_INFO1_LIVE"));
  assert.ok(!n.has("SID"));
});

test("login check", () => {
  assert.deepStrictEqual(missingLoginCookies(loggedIn), []);
  assert.deepStrictEqual(missingLoginCookies(loggedOut), ["SID", "__Secure-1PSID", "SAPISID", "LOGIN_INFO"]);
});

test("private copy: same content, 0600, original untouched, cleanup removes it", () => {
  const src = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ck-test-")), "c.txt");
  fs.writeFileSync(src, loggedIn);
  const c = privateCopy(src);
  assert.notStrictEqual(c.file, src);
  assert.strictEqual(fs.readFileSync(c.file, "utf8"), loggedIn);
  assert.strictEqual(fs.statSync(c.file).mode & 0o777, 0o600);
  fs.writeFileSync(c.file, "rewritten by yt-dlp");
  assert.strictEqual(fs.readFileSync(src, "utf8"), loggedIn);
  c.cleanup();
  assert.ok(!fs.existsSync(c.file));
  fs.rmSync(path.dirname(src), { recursive: true });
});
