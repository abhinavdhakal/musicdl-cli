// YouTube cookies.txt helpers: login check and a private per-run copy.
//
// yt-dlp writes the cookie jar back to the --cookies file after every run. When YouTube
// drops or rotates a session, that write-back strips the login cookies from the user's
// file for good, and parallel runs race on the same file. So every run gets its own copy
// and the user's file is never modified.
const fs = require("fs");
const os = require("os");
const path = require("path");

// Cookies that make up a logged-in Google/YouTube session
const LOGIN_COOKIES = ["SID", "__Secure-1PSID", "__Secure-3PSID", "SAPISID", "LOGIN_INFO"];

// Cookie names (never values) in a Netscape cookies.txt for youtube.com / google.com
function cookieNames(text) {
  const names = new Set();
  for (let line of String(text).split(/\r?\n/)) {
    if (line.startsWith("#HttpOnly_")) line = line.slice("#HttpOnly_".length);
    else if (line.startsWith("#") || !line.trim()) continue;
    const f = line.split("\t");
    if (f.length < 7) continue;
    if (!/(^|\.)(youtube|google)\.com$/i.test(f[0])) continue;
    names.add(f[5]);
  }
  return names;
}

// Login cookies missing from the file ([] = looks logged in)
function missingLoginCookies(text) {
  const names = cookieNames(text);
  return LOGIN_COOKIES.filter((n) => !names.has(n));
}

// Copy the cookie file to a private temp dir; returns { file, cleanup }
function privateCopy(src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "musicdl-cookies-"));
  fs.chmodSync(dir, 0o700);
  const file = path.join(dir, "cookies.txt");
  fs.copyFileSync(src, file);
  fs.chmodSync(file, 0o600);
  const cleanup = () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) {}
  };
  return { file, cleanup };
}

module.exports = { LOGIN_COOKIES, cookieNames, missingLoginCookies, privateCopy };
