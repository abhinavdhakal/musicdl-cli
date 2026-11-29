"use strict";
// Soulseek source: searches and downloads through an slskd instance (https://github.com/slskd/slskd)
// using its HTTP API. The selection logic (pickCandidates) is pure so it can be tested offline.

const fs = require("node:fs");
const path = require("path");
const crypto = require("crypto");

const LOSSLESS = new Set(["flac", "wav", "aiff", "aif", "alac", "ape", "wv"]);
const LOSSY_OK = new Set(["mp3", "m4a", "aac", "ogg", "opus"]);
// Words that mark a different version of a song; rejected unless the Spotify title has them too
const VERSION_WORDS = ["live", "remix", "instrumental", "karaoke", "cover", "acoustic", "demo", "sped", "slowed", "reverb", "8d", "nightcore", "tribute", "reprise", "remixed", "rmx", "bootleg", "mashup"];

function norm(s) {
  return String(s || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// "Song (feat. X) - 2011 Remaster" -> "Song"
function cleanTitle(title) {
  return String(title || "")
    .replace(/\s*[\(\[](feat|ft|with)\.?[^\)\]]*[\)\]]/gi, "")
    .replace(/\s+-\s+.*\b(remaster(ed)?|version|mono|stereo|single|radio edit|edit|mix|live)\b.*$/i, "")
    .replace(/\s*[\(\[][^\)\]]*\b(remaster(ed)?|mono|stereo)\b[^\)\]]*[\)\]]/gi, "")
    .trim();
}

function tokens(s) {
  return norm(s).split(" ").filter((t) => t.length > 1 || /\d/.test(t));
}

function searchText(song) {
  // Soulseek search matches every word; keep it short: main artist + clean title
  const words = [...tokens(song.artist[0]), ...tokens(cleanTitle(song.title))];
  return [...new Set(words)].slice(0, 10).join(" ");
}

// Searches to try in order. The Soulseek server silently drops searches containing some artist
// names (they return nothing), so after "artist title" try "album title" and the bare title; the
// candidate filter still requires the artist in the file's path, so a bare title stays safe.
function searchTexts(song) {
  const title = tokens(cleanTitle(song.title));
  const album = tokens(cleanTitle(song.album || "")).filter((t) => !title.includes(t));
  const out = [searchText(song)];
  if (album.length) out.push([...new Set([...album.slice(0, 4), ...title])].slice(0, 10).join(" "));
  if (title.join("").length >= 6) out.push(title.slice(0, 10).join(" "));
  return [...new Set(out)];
}

function extOf(filename) {
  const m = String(filename).toLowerCase().match(/\.([a-z0-9]{2,4})$/);
  return m ? m[1] : "";
}

// Remote paths use backslashes (Windows clients) or slashes
function baseName(filename) {
  return String(filename).split(/[\\/]/).pop();
}
function parentDir(filename) {
  const p = String(filename).split(/[\\/]/);
  return p.length > 1 ? p[p.length - 2] : "";
}

/**
 * Rank the files of slskd search responses for one Spotify song.
 * responses: [{ username, hasFreeUploadSlot, queueLength, uploadSpeed, files: [{ filename, size, bitRate, length, isVariableBitRate }] }]
 * song: { title, artist: [..], duration (ms) }
 * Returns candidates sorted best first: [{ username, filename, size, ext, score, reasons }]
 */
function pickCandidates(responses, song, { allowLossless = true, maxDurationDiff = 6 } = {}) {
  const wantTitle = tokens(cleanTitle(song.title));
  const fullTitleNorm = norm(song.title);
  const artistTokens = (song.artist || []).map((a) => tokens(a));
  const wantSecs = song.duration ? song.duration / 1000 : null;
  const out = [];

  for (const r of responses || []) {
    for (const f of r.files || []) {
      const ext = extOf(f.filename);
      const lossless = LOSSLESS.has(ext);
      if (!lossless && !LOSSY_OK.has(ext)) continue;
      if (lossless && !allowLossless) continue;

      const name = norm(baseName(f.filename).replace(/\.[a-z0-9]{2,4}$/i, ""));
      const where = norm(String(f.filename).split(/[\\/]/).slice(-4).join(" ")); // file + up to 3 folders
      const nameWords = new Set(name.split(" "));
      const whereWords = new Set(where.split(" "));

      // every significant title word must be in the file name
      if (!wantTitle.length || !wantTitle.every((t) => nameWords.has(t))) continue;
      // at least one artist fully named in the file name or its folder
      if (!artistTokens.some((at) => at.length && at.every((t) => whereWords.has(t)))) continue;
      // reject other versions (live, remix, ...) unless the song itself is one
      if (VERSION_WORDS.some((w) => nameWords.has(w) && !fullTitleNorm.split(" ").includes(w))) continue;

      let score = 0;
      const reasons = [];
      const kbps = Number(f.bitRate) || 0;
      if (lossless) {
        score += 100;
        reasons.push(ext);
      } else if (ext === "mp3") {
        if (kbps && kbps < 192 && !f.isVariableBitRate) continue; // too low quality
        score += kbps >= 320 ? 90 : kbps >= 256 ? 75 : kbps ? 60 : 55;
        reasons.push(`mp3 ${kbps || "?"}k`);
      } else {
        if (kbps && kbps < 192) continue;
        score += kbps >= 256 ? 65 : 50;
        reasons.push(`${ext} ${kbps || "?"}k`);
      }

      if (wantSecs && f.length) {
        const diff = Math.abs(f.length - wantSecs);
        if (diff > maxDurationDiff) continue; // a different cut/version
        score += 20 - diff * 2;
        reasons.push(`len ±${Math.round(diff)}s`);
      } else {
        score -= 10; // unknown length: possible, but less sure
        reasons.push("len ?");
      }

      // tidy names score a little better than "01 - Artist - Title [some tag] (2).mp3"
      const extra = name.split(" ").filter((w) => !wantTitle.includes(w) && !artistTokens.flat().includes(w) && !/^\d+$/.test(w));
      score -= Math.min(extra.length, 6) * 2;

      if (r.hasFreeUploadSlot) {
        score += 15;
        reasons.push("free slot");
      } else score -= Math.min(Number(r.queueLength) || 0, 50) / 2;
      score += Math.min((Number(r.uploadSpeed) || 0) / (1024 * 1024), 10); // up to +10 for 10 MB/s

      out.push({ username: r.username, filename: f.filename, size: f.size, ext, score: Math.round(score * 10) / 10, reasons });
    }
  }
  out.sort((a, b) => b.score - a.score);
  // at most two files per user, so one slow user can't take every retry
  const perUser = {};
  return out.filter((c) => (perUser[c.username] = (perUser[c.username] || 0) + 1) <= 2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Slskd {
  constructor({ url, apiKey, downloadsDir, log }) {
    this.url = String(url).replace(/\/+$/, "");
    this.apiKey = apiKey;
    this.downloadsDir = downloadsDir;
    this.log = log || (() => {});
  }

  async api(method, p, body) {
    const res = await fetch(this.url + "/api/v0" + p, {
      method,
      headers: { "X-API-Key": this.apiKey, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`slskd ${method} ${p}: HTTP ${res.status}`);
    const t = await res.text();
    return t ? JSON.parse(t) : null;
  }

  // Is slskd reachable and logged in to the Soulseek network?
  async ready() {
    try {
      const s = await this.api("GET", "/server");
      return !!(s && s.isLoggedIn);
    } catch (e) {
      this.log(`[DEBUG] slskd not reachable: ${e.message}`, "yellow");
      return false;
    }
  }

  async search(text, { timeoutMs = 15000 } = {}) {
    const id = crypto.randomUUID();
    await this.api("POST", "/searches", { id, searchText: text, searchTimeout: timeoutMs, filterResponses: true, minimumResponseFileCount: 1, responseLimit: 200, fileLimit: 20000 });
    const started = Date.now();
    // stop early once enough good answers are in (results keep trickling in until the timeout)
    let done = false;
    while (Date.now() - started < timeoutMs + 5000) {
      await sleep(1500);
      const s = await this.api("GET", `/searches/${id}`);
      if (String(s.state).includes("Completed")) { done = true; break; }
      if (Date.now() - started > 6000 && (s.responseCount || 0) >= 25) break;
      // nobody answered at all: usually a phrase the server drops; let the caller try other words
      if (Date.now() - started > 5000 && !(s.responseCount || 0)) break;
    }
    // slskd only hands out the responses of a finished search: stop it first when we leave early
    if (!done) {
      await this.api("PUT", `/searches/${id}`).catch(() => {});
      for (let i = 0; i < 10; i++) {
        const s = await this.api("GET", `/searches/${id}`).catch(() => null);
        if (s && String(s.state).includes("Completed")) break;
        await sleep(300);
      }
    }
    const responses = (await this.api("GET", `/searches/${id}/responses`)) || [];
    this.api("DELETE", `/searches/${id}`).catch(() => {});
    return responses;
  }

  async transfer(username, filename) {
    const d = await this.api("GET", `/transfers/downloads/${encodeURIComponent(username)}`);
    for (const dir of (d && d.directories) || []) for (const f of dir.files || []) if (f.filename === filename) return f;
    return null;
  }

  // Download one file; resolves to its local path. Gives up when the peer doesn't start
  // sending within startTimeout or the transfer ends badly / stalls.
  async download(c, { startTimeoutMs = 20000, stallTimeoutMs = 15000, totalTimeoutMs = 8 * 60000 } = {}) {
    const t0 = Date.now();
    let lastBytes = -1, lastMove = Date.now();
    await this.api("POST", `/transfers/downloads/${encodeURIComponent(c.username)}`, [{ filename: c.filename, size: c.size }]);
    let started = false;
    let last = null;
    while (Date.now() - t0 < totalTimeoutMs) {
      await sleep(1000);
      const f = await this.transfer(c.username, c.filename);
      if (!f) continue;
      last = f;
      const st = String(f.state);
      if (st.includes("Succeeded")) {
        const local = this.findLocal(c, t0);
        if (!local) throw new Error("slskd finished but the file was not found in " + this.downloadsDir);
        this.api("DELETE", `/transfers/downloads/${encodeURIComponent(c.username)}/${f.id}?remove=true`).catch(() => {});
        return local;
      }
      if (/Errored|Rejected|Cancelled|TimedOut|Failed|Aborted/.test(st)) throw new Error(`peer transfer ${st}`);
      if (st.includes("InProgress")) started = true;
      if (!started && Date.now() - t0 > startTimeoutMs) break;
      // a peer that stops sending mid-file: give up and try the next one
      const b = Number(f.bytesTransferred || 0);
      if (b !== lastBytes) { lastBytes = b; lastMove = Date.now(); }
      else if (started && Date.now() - lastMove > stallTimeoutMs) {
        if (last) this.api("DELETE", `/transfers/downloads/${encodeURIComponent(c.username)}/${last.id}?remove=true`).catch(() => {});
        throw new Error("transfer stalled");
      }
    }
    if (last) this.api("DELETE", `/transfers/downloads/${encodeURIComponent(c.username)}/${last.id}?remove=true`).catch(() => {});
    throw new Error(started ? "transfer too slow (timed out)" : `peer did not start sending (${last ? last.state : "no transfer"})`);
  }

  // slskd saves to <downloads>/<remote folder>/<file name> (default layout); search to be safe
  findLocal(c, since) {
    const want = baseName(c.filename);
    const guess = path.join(this.downloadsDir, parentDir(c.filename), want);
    if (fs.existsSync(guess)) return guess;
    const stack = [this.downloadsDir];
    while (stack.length) {
      const d = stack.pop();
      let entries = [];
      try {
        entries = fs.readdirSync(d, { withFileTypes: true });
      } catch (e) {
        continue;
      }
      for (const e of entries) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) stack.push(p);
        else if (e.name === want || e.name.startsWith(want.replace(/\.[^.]+$/, "") + "_")) {
          const st = fs.statSync(p);
          if (st.mtimeMs >= since - 5000 && (!c.size || st.size === c.size)) return p;
        }
      }
    }
    return null;
  }
}

module.exports = { pickCandidates, searchText, searchTexts, cleanTitle, norm, Slskd };
