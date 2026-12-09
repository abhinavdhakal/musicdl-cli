// Deezer source: find the song with Deezer's public search API, download it with streamrip
// (https://github.com/nathom/streamrip, the `rip` command) logged in with an ARL cookie.
// A free Deezer account gets 128 kbps MP3 (quality 0); paid accounts can ask for 1 (320k) or 2 (FLAC).
// The ARL only ever goes into a private temp config file (mode 600), never on a command line.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const AUDIO_EXT = [".mp3", ".flac", ".m4a"];

function norm(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s*[\(\[][^\)\]]*(remaster|version|edit|mix|mono|stereo|live|deluxe|feat|ft\.|with)[^\)\]]*[\)\]]/g, "")
    .replace(/\s+-\s+.*(remaster|version|edit|mono|stereo).*$/g, "")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Score one Deezer search hit against the wanted song; null = not the same song
function scoreHit(hit, song) {
  const wantTitle = norm(song.title);
  const gotTitle = norm(hit.title);
  if (!wantTitle || !gotTitle) return null;
  const titleOk = gotTitle === wantTitle || gotTitle.startsWith(wantTitle + " ") || wantTitle.startsWith(gotTitle + " ");
  if (!titleOk) return null;
  const artists = (song.artist || []).map(norm).filter(Boolean);
  const hitArtist = norm(hit.artist && hit.artist.name);
  const artistOk = !artists.length || artists.some((a) => a === hitArtist || hitArtist.includes(a) || a.includes(hitArtist));
  if (!artistOk) return null;
  let score = 100;
  if (gotTitle !== wantTitle) score -= 10;
  const bad = /\b(live|karaoke|instrumental|cover|tribute|acoustic|remix|sped up|slowed)\b/;
  // only the words Deezer adds to the title count ("Live Forever (Live at Knebworth)" -> "(live at knebworth)")
  const extra = String(hit.title).toLowerCase().replace(String(song.title).toLowerCase(), "");
  if (bad.test(extra)) return null; // another version (live, instrumental, remix, ...) than the one asked for
  if (song.duration && hit.duration) {
    const diff = Math.abs(song.duration / 1000 - hit.duration);
    if (diff > 15) return null;
    score -= Math.round(diff);
  }
  if (song.album && norm(hit.album && hit.album.title) === norm(song.album)) score += 5;
  return score;
}

function pickHit(hits, song) {
  let best = null;
  for (const h of hits || []) {
    if (h.readable === false) continue;
    const s = scoreHit(h, song);
    if (s !== null && (!best || s > best.score)) best = { hit: h, score: s };
  }
  return best;
}

function run(bin, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) =>
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, out: String(stdout) + String(stderr), err })
    );
  });
}

function setKey(toml, section, key, value) {
  // replace `key = ...` inside [section] only
  const re = new RegExp(`(\\[${section}\\][\\s\\S]*?^${key} = ).*$`, "m");
  return toml.replace(re, `$1${value}`);
}

class Deezer {
  constructor({ ripBin, arl, quality = 0, log = () => {} }) {
    this.ripBin = ripBin || "rip";
    this.arl = arl;
    this.quality = quality;
    this.log = log;
    this.confDir = null;
    this.confPath = null;
  }

  // Build the private streamrip config once per run: default config + ARL, no history DBs, no cover.jpg
  async config() {
    if (this.confPath) return this.confPath;
    this.confDir = fs.mkdtempSync(path.join(os.tmpdir(), "musicdl-deezer-"));
    fs.chmodSync(this.confDir, 0o700);
    const p = path.join(this.confDir, "config.toml");
    await run(this.ripBin, ["--config-path", p, "url", "--help"], 60000); // writes the default config
    if (!fs.existsSync(p)) throw new Error(`streamrip (${this.ripBin}) did not create its config; is it installed?`);
    let t = fs.readFileSync(p, "utf8");
    t = setKey(t, "deezer", "arl", JSON.stringify(this.arl));
    t = setKey(t, "deezer", "quality", String(this.quality));
    t = setKey(t, "deezer", "use_deezloader", "false");
    t = setKey(t, "database", "downloads_enabled", "false");
    t = setKey(t, "database", "failed_downloads_enabled", "false");
    t = setKey(t, "artwork", "save_artwork", "false");
    t = setKey(t, "conversion", "enabled", "false");
    fs.writeFileSync(p, t, { mode: 0o600 });
    this.confPath = p;
    return p;
  }

  cleanup() {
    if (this.confDir) {
      try {
        fs.rmSync(this.confDir, { recursive: true, force: true });
      } catch (e) {}
      this.confDir = this.confPath = null;
    }
  }

  // Best Deezer track for the song, or null
  async find(song) {
    const artist = (song.artist || [])[0] || "";
    const queries = [`artist:"${artist}" track:"${song.title}"`, `${artist} ${song.title}`];
    for (const q of queries) {
      let data;
      try {
        const r = await fetch("https://api.deezer.com/search/track?q=" + encodeURIComponent(q), {
          signal: AbortSignal.timeout(15000),
        });
        data = await r.json();
      } catch (e) {
        throw new Error("Deezer search failed: " + e.message);
      }
      if (data && data.error) throw new Error("Deezer search failed: " + (data.error.message || JSON.stringify(data.error)));
      const best = pickHit(data && data.data, song);
      if (best) return best.hit;
    }
    return null;
  }

  // Download one track; returns { file, dir } of the audio file in a fresh temp folder
  async download(trackId) {
    const conf = await this.config();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "musicdl-dz-"));
    const r = await run(
      this.ripBin,
      ["--config-path", conf, "-f", dir, "-q", String(this.quality), "--no-db", "--no-progress", "id", "deezer", "track", String(trackId)],
      240000
    );
    const files = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f);
        else files.push(f);
      }
    };
    walk(dir);
    const audio = files.find((f) => AUDIO_EXT.includes(path.extname(f).toLowerCase()));
    if (r.code !== 0 || !audio) {
      fs.rmSync(dir, { recursive: true, force: true });
      const msg = r.out.split("\n").map((l) => l.trim()).filter(Boolean);
      const err = msg.reverse().find((l) => /error|not available|invalid|arl|login/i.test(l)) || msg[0] || "no file";
      throw new Error(String(err).split(this.arl || "\0").join("<ARL>").slice(0, 300));
    }
    // move the audio file to the top of the temp folder, drop everything else (cover.jpg etc.)
    const final = path.join(dir, "track" + path.extname(audio).toLowerCase());
    fs.renameSync(audio, final);
    for (const e of fs.readdirSync(dir)) if (path.join(dir, e) !== final) fs.rmSync(path.join(dir, e), { recursive: true, force: true });
    return { file: final, dir, ext: path.extname(final).slice(1) };
  }
}

module.exports = { Deezer, pickHit, scoreHit, norm };
