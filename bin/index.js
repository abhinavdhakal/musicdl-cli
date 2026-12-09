#!/usr/bin/env node
"use strict";

const { Readable } = require("stream");
const { execFile, execFileSync, spawn } = require("child_process");
const Scraper = require("@yimura/scraper").default;
const ID3Writer = require("browser-id3-writer");
const cliProgress = require("cli-progress");
const ffmpegPath = require("@ffmpeg-installer/ffmpeg").path;
const ffmpeg = require("fluent-ffmpeg");
ffmpeg.setFfmpegPath(ffmpegPath);
process.env.YTDL_NO_UPDATE = "1"; // the update nag is noise for end users
const ytdl = require("@distube/ytdl-core");
const { Innertube, Log: YtLog } = require("youtubei.js");
try {
  YtLog.setLevel(YtLog.Level.NONE); // its own warnings flood the terminal; failures are logged below
} catch (e) {}
const play = require("play-dl");
const LastFM = require("last-fm");
const appPrefix = "musicdl-cli";
const chalk = require("chalk");
const fs = require("node:fs");
const path = require("path");
const os = require("os");
const inquirer = require("inquirer");
const axios = require("axios");

const filenameConverter = require("filename-converter");

const lastfm = new LastFM("43cc7377dd1e2dc13bf74948df183dd7", {
  userAgent: "MyApp/1.0.0 (http://example.com)",
});

const pkg = require("../package.json");

// Exit codes: 0 = everything downloaded, 1 = some/all tracks failed, 2 = usage/config error
const EXIT_FAILED = 1;
const EXIT_USAGE = 2;

/////////////////////////FOR ARGUMENTS////////////////////
function parseArgs(argv) {
  const opts = { query: [], lyrics: false, resume: null };
  const needValue = (i, name) => {
    if (argv[i + 1] === undefined || argv[i + 1].startsWith("-")) {
      console.error(`Option ${name} needs a value. See musicdl-cli --help`);
      process.exit(EXIT_USAGE);
    }
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      opts.query.push(...argv.slice(i + 1)); // everything after -- is the query
      break;
    }
    if (a === "-h" || a === "--help") opts.help = true;
    else if (a === "-v" || a === "--version") opts.version = true;
    else if (a === "-c" || a === "--config") opts.showConfig = true;
    else if (a === "-l" || a === "--lyrics") opts.lyrics = true;
    else if (a === "-d" || a === "--parallel") {
      opts.parallel = Number(needValue(i, a));
      i++;
      if (!Number.isInteger(opts.parallel) || opts.parallel < 1) {
        console.error("-d needs a whole number of parallel downloads (1 or more)");
        process.exit(EXIT_USAGE);
      }
    } else if (a === "-o" || a === "--output") {
      opts.output = needValue(i, a);
      i++;
    } else if (a === "--cookies") {
      opts.cookies = needValue(i, a);
      i++;
    } else if (a === "--cookies-from-browser") {
      opts.cookiesFromBrowser = needValue(i, a);
      i++;
    } else if (a === "--yt-dlp") {
      opts.ytDlp = needValue(i, a);
      i++;
    } else if (a === "--layout") {
      opts.layout = needValue(i, a);
      i++;
      if (!["list", "artist-album"].includes(opts.layout)) {
        console.error("--layout must be list or artist-album");
        process.exit(EXIT_USAGE);
      }
    } else if (a === "--source" || a === "--sources") {
      opts.sources = needValue(i, a);
      i++;
    } else if (a === "--slskd-url") {
      opts.slskdUrl = needValue(i, a);
      i++;
    } else if (a === "--slskd-api-key") {
      opts.slskdApiKey = needValue(i, a);
      i++;
    } else if (a === "--slskd-downloads") {
      opts.slskdDownloads = needValue(i, a);
      i++;
    } else if (a === "--streamrip") {
      opts.streamrip = needValue(i, a);
      i++;
    } else if (a === "--deezer-quality") {
      opts.deezerQuality = needValue(i, a);
      i++;
      if (!["0", "1", "2"].includes(opts.deezerQuality)) {
        console.error("--deezer-quality must be 0 (128k, free accounts), 1 (320k) or 2 (FLAC)");
        process.exit(EXIT_USAGE);
      }
    } else if (a === "--log-file") {
      opts.logFile = needValue(i, a);
      i++;
    } else if (a === "--json") opts.json = true;
    else if (a === "--skip-existing") opts.skipExisting = true;
    else if (a === "--keep-format") opts.keepFormat = true;
    else if (a === "--events") opts.events = true;
    else if (a === "--resume") opts.resume = true;
    else if (a === "--no-resume") opts.resume = false;
    else if (a === "-y" || a === "--yes") opts.yes = true;
    else if (a.startsWith("-") && a.length > 1 && !/^-\d/.test(a)) {
      console.error(`Unknown option: ${a}. See musicdl-cli --help`);
      process.exit(EXIT_USAGE);
    } else opts.query.push(a);
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
opts.layout = opts.layout || "list";

// --json: stdout carries only the final JSON summary; every message goes to stderr
const stdoutWrite = process.stdout.write.bind(process.stdout);
if (opts.json) console.log = (...a) => process.stderr.write(a.join(" ") + "\n");

if (opts.version) {
  console.log(pkg.version);
  process.exit(0);
}

if (opts.help) {
  console.log(`
musicdl-cli ${pkg.version} - Download music from Spotify links or song names

Usage: musicdl-cli [options] <song name or spotify URL>

Options:
  -h, --help                      Show this help message
  -v, --version                   Show the version
  -c, --config                    Show config file location
  -d, --parallel <number>         Number of parallel downloads (default: 2)
  -l, --lyrics                    Download lyrics (if available)
  -o, --output <dir>              Download directory (overrides the config file)
      --cookies <file>            YouTube cookies.txt (Netscape format) passed to yt-dlp
      --cookies-from-browser <b>  Let yt-dlp read cookies from a browser (firefox, chrome, ...)
      --yt-dlp <path>             Path to the yt-dlp executable
      --resume / --no-resume      Resume an interrupted download, or start fresh, without asking
  -y, --yes                       Never ask questions (same as --resume)
      --layout <list|artist-album>
                                  list (default): one folder per album/playlist ("tracks" for songs)
                                  artist-album: <Album Artist>/<Album>/<Artist> - <Title>.mp3, a
                                  library layout for music servers (Navidrome, Jellyfin, Plex)
      --skip-existing             Don't download songs whose file already exists (any audio format)
      --events                    Print a JSON line {"event":"ready",...} on stdout the moment a song's
                                  audio file is in place (lyrics/cover/tags may still follow)
      --keep-format               Keep Soulseek files in their own format (FLAC stays FLAC, tags written
                                  without re-encoding): much faster; convert later if you want mp3
      --json                      Print a JSON summary (files, failures) on stdout, messages on stderr
      --log-file <path>           Write the debug log here instead of next to the config file
      --source <list>             Where to get the audio, in order: youtube (default), soulseek, deezer,
                                  e.g. --source soulseek,deezer,youtube (tried left to right)
      --slskd-url <url>           slskd (Soulseek client) web/API address, e.g. http://127.0.0.1:5030
      --slskd-api-key <key>       slskd API key (or env MUSICDL_SLSKD_API_KEY, keeps it out of 'ps')
      --slskd-downloads <dir>     slskd's downloads directory as seen from this machine
      --streamrip <path>          streamrip's 'rip' executable, used for --source deezer
                                  (Deezer ARL from env MUSICDL_DEEZER_ARL or deezer.arl in the config)
      --deezer-quality <0|1|2>    0 = 128k MP3 (default, all a free account gets), 1 = 320k, 2 = FLAC

Examples:
  musicdl-cli "never gonna give you up"
  musicdl-cli -d 3 "https://open.spotify.com/playlist/..."
  musicdl-cli -l "shape of you"
  musicdl-cli --cookies ~/cookies.txt "take five dave brubeck"
  musicdl-cli --layout artist-album --skip-existing -o ~/Music "https://open.spotify.com/album/..."

Requirements:
  - yt-dlp (recent): 'pip install -U "yt-dlp[default]"' or 'brew install yt-dlp'
  - a JavaScript runtime for yt-dlp (deno recommended; node also works)
  - ffmpeg: bundled with the package

If YouTube says "Sign in to confirm you're not a bot", pass cookies with
--cookies or --cookies-from-browser (or set "cookies" in the config file),
or use Soulseek through slskd (--source soulseek,youtube; see README).

Configuration:
  Config file is stored at: ${configPath()}
  Keys: Download_Directory, spotify.clientID, spotify.clientSecret,
        cookies, cookies_from_browser, yt_dlp_path, sources,
        slskd.url, slskd.api_key, slskd.downloads_dir,
        streamrip_path, deezer.arl, deezer.quality

Debug logs are stored next to the config file (musicdl-cli.log).
Exit codes: 0 all downloaded, 1 some tracks failed, 2 usage/config error.
`);
  process.exit(0);
}

let configFile = configPath();

if (opts.showConfig) {
  console.log("Config file is located at: " + configFile);
  process.exit(0);
}

let parNum = opts.parallel;
let lyricsCmd = opts.lyrics ? 0 : -1;

/////////////////////////FOR CONFIG////////////////////
function configPath() {
  let configFolder;
  if (process.env.XDG_CONFIG_HOME) {
    configFolder = path.join(process.env.XDG_CONFIG_HOME, appPrefix);
  } else if (fs.existsSync(`${os.homedir()}/.config`)) {
    configFolder = path.join(`${os.homedir()}/.config/`, appPrefix);
  } else {
    configFolder = path.join(os.homedir(), "." + appPrefix);
  }

  let configFile = path.join(configFolder, "default.json");

  process.env.NODE_CONFIG_DIR = configFolder;

  if (!fs.existsSync(configFolder) || !fs.existsSync(configFile)) {
    let downloadDir = path.join(os.homedir(), "Downloads").replace(/\\/g, "/"); // replaceAll("\\", "/") replaced with regex for compatibility
    let configFileData = `{\n
		"Warning":"Please use '/' while changing Download_Directory",\n
	"Download_Directory": "${downloadDir}",\n
	"spotify": {\n
		\t"clientID": "Your Spotify Client ID",\n
		\t"clientSecret": "Your Spotify Client Secret"\n
	}\n
}\n
`;
    fs.mkdirSync(configFolder, { recursive: true });
    fs.writeFileSync(configFile, configFileData);
  }
  return configFile;
}

const config = require("config");

//////////////////////////////FOR SPOTIFY///////////////////////////////////

const Spotify = require("./spotify.js");
let spotifyApi;

async function checkSpotifyCredentials() {
  if (config.has("spotify")) {
    spotifyApi = new Spotify(config.get("spotify"));
    let res = await spotifyApi.searchTrack("never gonna give you up");
    if (res.token === false) {
      log(
        "Spotify rejected the client ID/secret (or the network is down). Check the credentials in config : " +
          configFile,
        "red"
      );
    } else {
      res.token = true;
    }
    return res.token;
  } else {
    log(
      "Please provide your Spotify Client Credentials in config : " +
        configFile,
      "red"
    );
    log("Get them free at https://developer.spotify.com/dashboard (see README)", "red");
    return false;
  }
}

//////////////////////////////FOR YT-DLP ////////////////////////
const cfg = (key) => (config.has(key) ? config.get(key) : undefined);
const expandHome = (p) => (p && p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p);

const ytDlpBin = expandHome(opts.ytDlp || cfg("yt_dlp_path") || "yt-dlp");
const cookiesFile = expandHome(opts.cookies || cfg("cookies"));
const cookiesFromBrowser = opts.cookiesFromBrowser || cfg("cookies_from_browser");

if (cookiesFile && !fs.existsSync(cookiesFile)) {
  console.error("Cookies file not found: " + cookiesFile);
  process.exit(EXIT_USAGE);
}
// yt-dlp gets a private copy: its cookie write-back must never strip the user's file
// (a dropped session would wipe the login cookies for every later run)
const cookieHelpers = require("./cookies.js");
let cookiesRun = null; // { file, cleanup } of the per-run copy
let cookiesMissing = []; // login cookies the file lacks, for the warnings
if (cookiesFile) {
  cookiesMissing = cookieHelpers.missingLoginCookies(fs.readFileSync(cookiesFile, "utf8"));
  cookiesRun = cookieHelpers.privateCopy(cookiesFile);
  process.on("exit", cookiesRun.cleanup);
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      cookiesRun.cleanup();
      process.exit(128 + (sig === "SIGINT" ? 2 : 15));
    });
  }
}

//////////////////////////////FOR SOULSEEK (slskd) ////////////////////////
const { Slskd, pickCandidates, searchTexts } = require("./soulseek.js");
const sources = String(opts.sources || cfg("sources") || "youtube")
  .split(",")
  .map((x) => x.trim().toLowerCase())
  .filter(Boolean);
if (!sources.length || sources.some((x) => !["youtube", "soulseek", "deezer"].includes(x))) {
  console.error("--source takes youtube, soulseek and/or deezer, comma separated (e.g. soulseek,deezer,youtube)");
  process.exit(EXIT_USAGE);
}
const { Deezer } = require("./deezer.js");
let dz = null; // set in main() when Deezer is wanted and an ARL is configured
const slskdConf = {
  url: opts.slskdUrl || cfg("slskd.url"),
  apiKey: opts.slskdApiKey || process.env.MUSICDL_SLSKD_API_KEY || cfg("slskd.api_key"),
  downloadsDir: expandHome(opts.slskdDownloads || cfg("slskd.downloads_dir")),
};
let slsk = null; // set in main() when Soulseek is wanted and slskd is logged in
if (sources.includes("soulseek")) {
  const missing = ["url", "apiKey", "downloadsDir"].filter((k) => !slskdConf[k]);
  if (missing.length) {
    console.error("Soulseek needs --slskd-url, --slskd-api-key and --slskd-downloads (or slskd.* in the config file)");
    process.exit(EXIT_USAGE);
  }
}

function commandExists(cmd) {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [cmd], { stdio: "ignore" });
    return true;
  } catch (e) {
    return false;
  }
}

// Version of yt-dlp (YYYY.MM.DD) or null when it is missing
function ytDlpVersion() {
  try {
    return execFileSync(ytDlpBin, ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30000 }).trim();
  } catch (e) {
    return null;
  }
}

// Options shared by every yt-dlp call: cookies and a JS runtime for YouTube's player challenges
function ytDlpCommonArgs() {
  const a = [];
  if (cookiesRun) a.push("--cookies", cookiesRun.file);
  else if (cookiesFromBrowser) a.push("--cookies-from-browser", cookiesFromBrowser);
  // yt-dlp only uses deno by default; fall back to the node that runs this tool
  if (!commandExists("deno") && ytDlpInfo.version && ytDlpInfo.version >= "2025.11.12") {
    a.push("--js-runtimes", "node:" + process.execPath);
  }
  return a;
}

const ytDlpInfo = { version: ytDlpVersion() };
let botBlocked = false; // set when YouTube asks to sign in, for the hint at the end

function isBotBlock(msg) {
  return /confirm you.?re not a bot|sign in to confirm|login required|page needs to be reloaded/i.test(String(msg || ""));
}

function checkYtDlp() {
  if (!ytDlpInfo.version) {
    log(`yt-dlp not found (${ytDlpBin}). Downloads fall back to slower, less reliable methods.`, "yellow");
    log(`Install it: pip install -U "yt-dlp[default]"  (or brew install yt-dlp)`, "yellow");
    return;
  }
  if (cookiesFile && cookiesMissing.length) {
    log(
      `[DEBUG] Cookie file has no YouTube login (missing ${cookiesMissing.join(", ")}): YouTube sees it as logged out. ` +
        "Export fresh cookies from a private/incognito window while logged in, then close that window.",
      "yellow"
    );
  }
  const m = ytDlpInfo.version.match(/^(\d{4})\.(\d{2})\.(\d{2})/);
  if (m) {
    const age = (Date.now() - new Date(`${m[1]}-${m[2]}-${m[3]}`).getTime()) / 86400000;
    if (age > 60) {
      log(`yt-dlp ${ytDlpInfo.version} is ${Math.floor(age)} days old; YouTube changes often, update it: yt-dlp -U (or pip install -U "yt-dlp[default]")`, "yellow");
    }
  }
}

//////////////////////////////FOR DOWNLOAD DIRECTORY ////////////////////////
let downloadDir;
if (opts.output) {
  downloadDir = path.resolve(expandHome(opts.output));
  fs.mkdirSync(downloadDir, { recursive: true });
  console.log("Downloading in: " + downloadDir);
} else if (config.has("Download_Directory")) {
  downloadDir = path.join(config.get("Download_Directory"));
  if (!fs.existsSync(downloadDir)) {
    console.log("Download Directory doesn't exist: " + downloadDir); // Use console.log here
    console.log("Please specify a working directory in " + configFile + "\n"); // Use console.log here
    downloadDir = path.join(process.cwd(), "Music");
    console.log("Downloading in Current Directory: " + downloadDir); // Use console.log here
  } else {
    console.log("Downloading in: " + downloadDir); // Use console.log here
  }
} else {
  console.log("Please specify your Download_Directory in " + configFile); // Use console.log here
  downloadDir = path.join(process.cwd(), "Music");
  console.log("Downloading in Current Directory: " + downloadDir); // Use console.log here
}

// ---------- Define log file path and log functions in package config dir ----------
let logDir;
if (process.env.XDG_CONFIG_HOME) {
  logDir = path.join(process.env.XDG_CONFIG_HOME, appPrefix);
} else if (fs.existsSync(`${os.homedir()}/.config`)) {
  logDir = path.join(`${os.homedir()}/.config/`, appPrefix);
} else if (process.env.APPDATA) {
  logDir = path.join(process.env.APPDATA, appPrefix);
} else {
  logDir = path.join(os.homedir(), "." + appPrefix);
}
if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
const logFilePath = opts.logFile ? path.resolve(expandHome(opts.logFile)) : path.join(logDir, "musicdl-cli.log");
fs.mkdirSync(path.dirname(logFilePath), { recursive: true });
// Clear log file at start of each run
fs.writeFileSync(logFilePath, "");
function logToFile(msg) {
  fs.appendFileSync(logFilePath, `[${new Date().toISOString()}] ${msg}\n`);
}
let log = (msg, colour) => {
  if (!colour) colour = "white";
  msg = String(msg); // Convert to string
  // Only show non-debug logs in CLI
  if (!msg.startsWith("[DEBUG]")) {
    console.log(chalk[`${colour}`](msg));
  }
  // Always log everything to file
  logToFile(msg);
};
// ---------------------------------------------------------------

let imgDir;
//let bar1;
let multibar;
let bars = [];
try {
  imgDir = path.join(process.env.NODE_CONFIG_DIR, "images");
  if (!fs.existsSync(imgDir)) fs.mkdirSync(imgDir);
} catch (err) {
  log("while creating temporary directory: " + err);
  return;
}

main();

async function main() {
  const query = opts.query.join(" ").trim();
  if (!query) {
    log("Please provide a Song Name or Spotify Playlist/Album link (see musicdl-cli --help)", "red");
    process.exit(EXIT_USAGE);
  }

  let spot = await checkSpotifyCredentials();
  if (spot == false) {
    process.exit(EXIT_USAGE);
  }

  if (sources.includes("soulseek")) {
    const c = new Slskd({ ...slskdConf, log });
    if (await c.ready()) slsk = c;
    else
      log(
        `slskd at ${slskdConf.url} is not reachable or not logged in to Soulseek` +
          (sources.includes("youtube") ? "; using YouTube only" : ""),
        "yellow"
      );
    if (!slsk && !sources.includes("youtube") && !sources.includes("deezer")) process.exit(EXIT_FAILED);
  }
  if (sources.includes("deezer")) {
    const arl = process.env.MUSICDL_DEEZER_ARL || cfg("deezer.arl");
    if (!arl) log("Deezer needs an ARL (env MUSICDL_DEEZER_ARL or deezer.arl in the config); skipping Deezer", "yellow");
    else {
      dz = new Deezer({
        ripBin: expandHome(opts.streamrip || cfg("streamrip_path") || "rip"),
        arl,
        quality: Number(opts.deezerQuality || cfg("deezer.quality") || 0),
        log,
      });
      process.on("exit", () => dz && dz.cleanup());
    }
    if (!dz && !slsk && !sources.includes("youtube")) process.exit(EXIT_FAILED);
  }
  if (sources.includes("youtube")) checkYtDlp();

  if (/open\.spotify\.com\/|^spotify:(track|album|playlist):/.test(query)) {
    startDownload(query);
  } else {
    let searchTrackInfos = await spotifyApi.searchTrack(query);
    if (searchTrackInfos[0]) {
      startDownload("https://open.spotify.com/track/" + searchTrackInfos[0].id);
    } else {
      log("ERROR: Couldn't find anything on Spotify for: " + query, "red");
      process.exit(EXIT_FAILED);
    }
  }
}

// Called once every worker has run out of songs
function finish(spotifyObj, dir) {
  try {
    multibar.stop();
  } catch (e) {}
  const state = path.join(dir, "process.json");
  // Keep the state only when a list has failures, so --resume can retry them
  if ((spotifyObj.failed.length === 0 || spotifyObj.type === "track") && fs.existsSync(state)) fs.rmSync(state);
  log(
    "\nDownload Completed: " + spotifyObj.name + " (" + spotifyObj.total + " tracks)",
    "yellow"
  );
  log("Successful: " + spotifyObj.completed, "green");
  log("Failed: " + spotifyObj.failed.length, spotifyObj.failed.length ? "red" : "green");
  spotifyObj.failed.forEach((t) => log("  - " + t, "red"));
  if (botBlocked) {
    log(
      "\nYouTube blocked the download (\"Sign in to confirm you're not a bot\").\n" +
        (cookiesFile && cookiesMissing.length
          ? `Your cookie file holds no YouTube login (missing ${cookiesMissing.join(", ")}), so the session was logged out or rotated.\n` +
            "Export fresh ones from a private/incognito window while logged in, then close that window.\n"
          : cookiesFile || cookiesFromBrowser
          ? "Your cookies were rejected or have expired: export fresh ones from a private/incognito window, then close that window.\n"
          : "Pass YouTube cookies: --cookies cookies.txt (Netscape format) or --cookies-from-browser firefox,\n" +
            'or set "cookies" in the config file.\n') +
        "Also keep yt-dlp current: pip install -U \"yt-dlp[default]\"",
      "yellow"
    );
  }
  if (spotifyObj.failed.length) log("Debug log: " + logFilePath, "yellow");
  if (opts.json) {
    stdoutWrite(
      JSON.stringify({
        name: spotifyObj.name,
        type: spotifyObj.type,
        total: spotifyObj.total,
        completed: spotifyObj.completed,
        failed: spotifyObj.failed,
        botBlocked,
        files: spotifyObj.files || [],
      }) + "\n"
    );
  }
  // Last.fm/axios keep-alive sockets can hold the process open: exit explicitly
  setTimeout(() => process.exit(spotifyObj.failed.length ? EXIT_FAILED : 0), 100);
}

function startDownload(link) {
  spotifyToArray(link).then(async (spotifyObj) => {
    if (!spotifyObj?.songsArray) process.exit(EXIT_FAILED);
    if (spotifyObj.songsArray.length === 0) {
      log("Nothing to download (no playable tracks).", "red");
      process.exit(EXIT_FAILED);
    }

    let playlistName = spotifyObj.type === "track" ? "tracks" : spotifyObj.name;

    ///fix///
    playlistName = playlistName.replace(/\//g, "_").replace(/\\/g, "_"); // replaceAll replaced with regex
    /////////
    //
    // artist-album: songs go into the library tree; the list's own files (state, m3u8, temp files)
    // stay in a hidden folder that music servers ignore
    let dir =
      opts.layout === "artist-album"
        ? path.join(downloadDir, ".musicdl", playlistName)
        : path.join(downloadDir, playlistName);

    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    multibar = new cliProgress.MultiBar(
      {
        stopOnComplete: true,
        hideCursor: true,
      },
      cliProgress.Presets.rect
    );

    // For resuming a download. Single tracks never resume (the state is only useful for lists).
    const statePath = path.join(dir, "process.json");
    let wantResume = null;
    if (spotifyObj.type !== "track" && fs.existsSync(statePath)) {
      if (opts.resume !== null) wantResume = opts.resume;
      else if (opts.yes) wantResume = true;
      else if (!process.stdin.isTTY) {
        // No terminal attached (script/service): never block on a question
        log("Not a terminal: starting fresh (use --resume to continue the previous download)", "yellow");
        wantResume = false;
      } else {
        try {
          let ans = await inquirer.prompt([
            {
              type: "input",
              name: "resume",
              message: "Do you want to resume your previous download? (Y/n)",
            },
          ]);
          wantResume = ans.resume.trim().toLowerCase() != "n";
        } catch (err) {
          wantResume = false;
        }
      }
    }
    if (wantResume) {
      try {
        const old = JSON.parse(fs.readFileSync(statePath));
        old.failed = [];
        old.parNum = parNum || old.parNum || 2;
        console.log("Resuming previous downloads!");
        resume(old, dir);
        return;
      } catch (err) {
        log("Previous download state is unreadable, starting fresh", "yellow");
      }
    } else if (wantResume === false) {
      console.log("Previous downloads will be overridden!");
    }

    ///////

    if (spotifyObj.type != "track") downloadPlaylistInfos(spotifyObj, dir);

    startWorkers(spotifyObj, dir);
  });
}

// Safe single path component (no separators, no reserved characters, no leading/trailing dots)
function safeName(s) {
  const n = String(s || "")
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, "_")
    .replace(/^[\s.]+|[\s.]+$/g, "")
    .slice(0, 120);
  return n || "Unknown";
}

// Where a song's mp3 ends up
function songPath(spotifyObj, song, dir, ext = "mp3") {
  if (opts.layout === "artist-album") {
    return path.join(downloadDir, safeName(song.albumArtist || song.artist[0]), safeName(song.album), `${song.fullTitle}.${ext}`);
  }
  if (spotifyObj.type == "track") return path.join(dir, `${song.fullTitle}.${ext}`);
  return path.join(dir, `${song.id}. ${song.fullTitle}.${ext}`);
}

// Audio formats a finished song may have (mp3 normally; others with --keep-format)
const AUDIO_EXTS = ["mp3", "flac", "m4a", "ogg", "opus"];

function existingSongPath(spotifyObj, song, dir) {
  for (const ext of AUDIO_EXTS) {
    const p = songPath(spotifyObj, song, dir, ext);
    if (fs.existsSync(p) && fs.statSync(p).size > 0) return p;
  }
  return null;
}

// --keep-format: container + codec handling per Soulseek file type
function keepFormatTarget(ext) {
  if (["flac", "m4a", "ogg", "opus"].includes(ext)) return { ext, copy: true };
  if (ext === "aac") return { ext: "m4a", copy: true };
  if (["wav", "aiff", "aif", "alac", "ape", "wv"].includes(ext)) return { ext: "flac", copy: false };
  return null; // mp3 and anything else: the normal mp3 path
}

function recordFile(spotifyObj, song, filepath, existing) {
  (spotifyObj.files = spotifyObj.files || []).push({
    path: filepath,
    title: song.title,
    artist: song.artist.join(", "),
    album: song.album,
    spotifyId: song.spotifyId,
    source: existing ? null : song.source || "youtube",
    format: existing ? null : song.sourceFormat || "youtube",
    existing: !!existing,
  });
}

function startWorkers(spotifyObj, dir) {
  const workers = Math.max(1, Math.min(spotifyObj.parNum || 2, spotifyObj.songsArray.length || 1));
  spotifyObj.activeWorkers = workers;
  for (let i = 0; i < workers; i++) {
    bars[i] = multibar.create(100, 0, {}, { stopOnComplete: false });
    downloadAndSave(spotifyObj, dir, i);
  }
}

function markFailed(spotifyObj, song, dir, currID, reason) {
  if (reason) log(`Download failed for "${song.fullTitle}": ${reason}`, "red");
  bars[currID].update(100);
  spotifyObj.failed.push(song.fullTitle);
  (spotifyObj.failedSongs = spotifyObj.failedSongs || []).push(song);
  spotifyObj.current[currID] = null;
  try {
    fs.writeFileSync(path.join(dir, "process.json"), JSON.stringify(spotifyObj));
  } catch (e) {}
  downloadAndSave(spotifyObj, dir, currID);
}

async function downloadAndSave(spotifyObj, dir, currID) {
  if (spotifyObj.songsArray.length === 0) {
    bars[currID].stop();
    spotifyObj.activeWorkers -= 1;
    if (spotifyObj.activeWorkers <= 0) finish(spotifyObj, dir);
    return;
  }
  spotifyObj.current[currID] = spotifyObj.songsArray.shift();
  let song = spotifyObj.current[currID];

  bars[currID].update(0);
  bars[
    currID
  ].options.format = `{bar} | Starting: ${song.id}. ${song.fullTitle}`;

  if (opts.skipExisting) {
    const existing = existingSongPath(spotifyObj, song, dir);
    if (existing) {
      log(`Already downloaded: ${song.fullTitle}`, "green");
      recordFile(spotifyObj, song, existing, true);
      spotifyObj.completed += 1;
      spotifyObj.current[currID] = null;
      bars[currID].update(100);
      return downloadAndSave(spotifyObj, dir, currID);
    }
  }

  // Sources listed before youtube in --source, left to right (Soulseek, Deezer: no YouTube involved)
  const ytIndex = sources.indexOf("youtube");
  if (await tryOtherSources(spotifyObj, song, dir, currID, ytIndex < 0 ? sources : sources.slice(0, ytIndex))) return;
  if (ytIndex < 0) return markFailed(spotifyObj, song, dir, currID, otherSourcesError(song) || "no source left");

  // Debug: show the YouTube search query
  log(
    `[DEBUG] Searching YouTube for: "${song.artist[0]} - ${song.title} official audio"`,
    "blue"
  );

  song.link = await getYtLink(song);

  // Debug: show the YouTube link found
  log(
    `[DEBUG] YouTube link found: ${song.link ? song.link : "None"}`,
    song.link ? "green" : "red"
  );

  if (!song.link) {
    if (await tryOtherSources(spotifyObj, song, dir, currID, sources)) return;
    return markFailed(spotifyObj, song, dir, currID, "no YouTube video found");
  }

  fs.writeFileSync(path.join(dir, "process.json"), JSON.stringify(spotifyObj));

  try {
    let audioStream;
    let audioBitrate = 128;
    let useYtDlp = false;
    let tempFile = path.join(dir, `temp_${Date.now()}_${currID}.webm`);

    // yt-dlp first (most reliable); run it asynchronously so parallel downloads really run in parallel
    try {
      if (!ytDlpInfo.version) throw new Error("yt-dlp is not installed");
      const ytArgs = [...ytDlpCommonArgs(), "-f", "bestaudio/best", "-o", tempFile, "--no-playlist", "--no-progress", song.link];
      log(`[DEBUG] Running: ${ytDlpBin} ${ytArgs.join(" ").replace(/--cookies \S+/, "--cookies <file>")}`, "blue");

      await new Promise((resolve, reject) => {
        execFile(ytDlpBin, ytArgs, { maxBuffer: 64 * 1024 * 1024, timeout: 10 * 60 * 1000 }, (err, stdout, stderr) => {
          if (err) {
            log(`[DEBUG] yt-dlp stderr: ${String(stderr || "").slice(-800)}`, "red");
            if (isBotBlock(stderr)) botBlocked = true;
            const lastErr = String(stderr || "").split("\n").filter((l) => l.startsWith("ERROR")).pop();
            return reject(new Error(lastErr || err.message));
          }
          resolve();
        });
      });

      if (fs.existsSync(tempFile)) {
        log(`[DEBUG] yt-dlp download successful`, "green");
        audioStream = fs.createReadStream(tempFile);
        useYtDlp = true;
        audioBitrate = 192;
      } else {
        throw new Error("yt-dlp failed to create output file");
      }
    } catch (ytDlpErr) {
      log(
        `[DEBUG] yt-dlp failed or not available: ${ytDlpErr.message}`,
        "yellow"
      );
      // The JS fallbacks below use no cookies, from the same IP: when yt-dlp hit the
      // sign-in wall they can only hit it too (each costs seconds), so give up on YouTube here
      if (isBotBlock(ytDlpErr.message)) throw ytDlpErr;

      // Try play-dl first (most reliable currently)
      try {
        log(`[DEBUG] Trying play-dl for download...`, "blue");

        const streamInfo = await play.stream(song.link);
        audioStream = streamInfo.stream;
        audioBitrate = streamInfo.type === "opus" ? 128 : 192;

        log(`[DEBUG] play-dl stream type: ${streamInfo.type}`, "blue");
        log(`[DEBUG] play-dl download stream created successfully`, "green");
      } catch (playErr) {
        log(
          `[DEBUG] play-dl failed: ${playErr.message}, trying youtubei.js...`,
          "yellow"
        );

        // Try youtubei.js second
        try {
          log(`[DEBUG] Trying youtubei.js for download...`, "blue");
          const yt = await Innertube.create();
          const videoId = song.link.match(/(?:v=|\/)([a-zA-Z0-9_-]{11})/)?.[1];

          if (!videoId) throw new Error("Could not extract video ID");

          const info = await yt.getBasicInfo(videoId);
          log(`[DEBUG] Video Title: ${info.basic_info.title}`, "blue");
          log(`[DEBUG] Duration: ${info.basic_info.duration}s`, "blue");

          const format = info.streaming_data?.adaptive_formats
            ?.filter((f) => f.mime_type?.includes("audio"))
            ?.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))?.[0];

          if (format) {
            audioBitrate = Math.floor((format.bitrate || 128000) / 1000);
            log(`[DEBUG] Audio Bitrate: ${audioBitrate}kbps`, "blue");
            log(`[DEBUG] Audio Format: ${format.mime_type}`, "blue");
          }

          const stream = await yt.download(videoId, {
            type: "audio",
            quality: "best",
          });

          audioStream = Readable.fromWeb(stream);
          log(
            `[DEBUG] youtubei.js download stream created successfully`,
            "green"
          );
        } catch (ytErr) {
          log(
            `[DEBUG] youtubei.js failed: ${ytErr.message}, trying ytdl-core...`,
            "yellow"
          );

          // Fallback to ytdl-core
          const options = {
            quality: "highestaudio",
            requestOptions: {
              headers: {
                "User-Agent":
                  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
              },
            },
          };

          let info;
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              info = await ytdl.getInfo(song.link);
              break;
            } catch (e) {
              log(`[DEBUG] Attempt ${attempt} failed: ${e.message}`, "yellow");
              if (attempt === 3) throw e;
              await new Promise((resolve) => setTimeout(resolve, 1000));
            }
          }

          log(
            `[DEBUG] Available formats: ${
              info.formats ? info.formats.length : 0
            }`,
            "blue"
          );

          let highestFormat = ytdl.chooseFormat(info.formats, {
            quality: "highestaudio",
          });

          log(
            `[DEBUG] Chosen format: ${
              highestFormat ? highestFormat.mimeType : "None"
            }`,
            highestFormat ? "green" : "red"
          );

          audioStream = ytdl(song.link, { ...options, format: highestFormat });
          audioBitrate = highestFormat.audioBitrate || 128;
        }
      }
    }

    let filepath = songPath(spotifyObj, song, dir);
    fs.mkdirSync(path.dirname(filepath), { recursive: true });

    DownloadAndEncode(
      audioStream,
      spotifyObj,
      song,
      filepath,
      audioBitrate,
      dir,
      currID,
      useYtDlp ? tempFile : null
    );
  } catch (err) {
    if (isBotBlock(err.message)) botBlocked = true;
    // Debug: show error stack if available
    if (err.stack) log(`[DEBUG] Error stack:\n${err.stack}`, "red");
    // Debug: show problematic YouTube link
    log(`[DEBUG] Problematic YouTube link: ${song.link}`, "red");
    // YouTube first and it failed: try Soulseek before giving up
    // YouTube failed: try the sources not tried yet (those listed after youtube)
    if (await tryOtherSources(spotifyObj, song, dir, currID, sources)) return;
    markFailed(spotifyObj, song, dir, currID, err.message);
  }
  /////////////////////////////////////////
}

// Try the non-YouTube sources in `list` that are set up and not tried yet for this song, in order.
// Returns true when one of them has the file on its way to the encoder.
async function tryOtherSources(spotifyObj, song, dir, currID, list) {
  for (const s of list) {
    if (s === "soulseek" && slsk && !song.triedSoulseek) {
      if (await downloadFromSoulseek(spotifyObj, song, dir, currID)) return true;
    } else if (s === "deezer" && dz && !song.triedDeezer) {
      if (await downloadFromDeezer(spotifyObj, song, dir, currID)) return true;
    }
  }
  return false;
}

function otherSourcesError(song) {
  return [song.soulseekError, song.deezerError].filter(Boolean).join("; ");
}

// Find the song on Deezer (public search API), download it with streamrip and hand it to the encoder.
async function downloadFromDeezer(spotifyObj, song, dir, currID) {
  song.triedDeezer = true;
  bars[currID].options.format = `{bar} | Deezer search: ${song.id}. ${song.fullTitle}`;
  bars[currID].update(0);
  let hit;
  try {
    hit = await dz.find(song);
  } catch (e) {
    song.deezerError = e.message;
    log(`[DEBUG] ${song.deezerError}`, "yellow");
    return false;
  }
  if (!hit) {
    song.deezerError = "not found on Deezer";
    log(`[DEBUG] Deezer: no match for "${song.fullTitle}"`, "yellow");
    return false;
  }
  log(`[DEBUG] Deezer match: ${hit.id} ${hit.artist.name} - ${hit.title} (${hit.album.title}, ${hit.duration}s)`, "blue");
  bars[currID].options.format = `{bar} | Deezer: ${song.id}. ${song.fullTitle}`;
  let got;
  try {
    got = await dz.download(hit.id);
  } catch (e) {
    song.deezerError = "Deezer: " + e.message;
    log(`[DEBUG] Deezer download failed: ${e.message}`, "yellow");
    return false;
  }
  log(`[DEBUG] Deezer download done: ${got.file}`, "green");
  song.source = "deezer";
  song.sourceFormat = got.ext;
  const keep = opts.keepFormat ? keepFormatTarget(got.ext) : null;
  if (keep) {
    const filepath = songPath(spotifyObj, song, dir, keep.ext);
    fs.mkdirSync(path.dirname(filepath), { recursive: true });
    KeepFormat(got.file, spotifyObj, song, filepath, keep, dir, currID);
    return true;
  }
  const filepath = songPath(spotifyObj, song, dir);
  fs.mkdirSync(path.dirname(filepath), { recursive: true });
  // mp3 is copied as is (no second lossy encode); FLAC (paid accounts) becomes a 320k mp3
  DownloadAndEncode(fs.createReadStream(got.file), spotifyObj, song, filepath, 320, dir, currID, got.file, got.ext === "mp3");
  return true;
}

// Search Soulseek through slskd, download the best match and hand it to the encoder.
// Returns true when the file is on its way (DownloadAndEncode takes over), false otherwise.
async function downloadFromSoulseek(spotifyObj, song, dir, currID) {
  song.triedSoulseek = true;
  bars[currID].options.format = `{bar} | Soulseek search: ${song.id}. ${song.fullTitle}`;
  bars[currID].update(0);
  let candidates = [];
  for (const text of searchTexts(song)) {
    log(`[DEBUG] Soulseek search: "${text}"`, "blue");
    let raw;
    try {
      raw = await slsk.search(text);
    } catch (e) {
      song.soulseekError = "Soulseek search failed: " + e.message;
      log(`[DEBUG] ${song.soulseekError}`, "yellow");
      return false;
    }
    candidates = pickCandidates(raw, song);
    log(`[DEBUG] Soulseek: ${candidates.length} matching files (${raw.length} answers)`, "blue");
    if (candidates.length) break;
    if (raw.length) break;          // people answered but nothing fit: another wording won't help much
  }
  if (!candidates.length) {
    song.soulseekError = "not found on Soulseek";
    return false;
  }
  for (const c of candidates.slice(0, 4)) {
    log(`[DEBUG] Soulseek try: ${c.username} ${c.filename} (${c.reasons.join(", ")}, score ${c.score})`, "blue");
    bars[currID].options.format = `{bar} | Soulseek (${c.ext}): ${song.id}. ${song.fullTitle}`;
    let local = null;
    try {
      local = await slsk.download(c);
      log(`[DEBUG] Soulseek download done: ${local}`, "green");
      song.source = "soulseek";
      song.sourceFormat = c.ext;
      const keep = opts.keepFormat ? keepFormatTarget(c.ext) : null;
      if (keep) {
        const filepath = songPath(spotifyObj, song, dir, keep.ext);
        fs.mkdirSync(path.dirname(filepath), { recursive: true });
        KeepFormat(local, spotifyObj, song, filepath, keep, dir, currID);
        return true;
      }
      const filepath = songPath(spotifyObj, song, dir);
      fs.mkdirSync(path.dirname(filepath), { recursive: true });
      // mp3 is copied as is (no second lossy encode); everything else becomes a 320k mp3
      DownloadAndEncode(fs.createReadStream(local), spotifyObj, song, filepath, 320, dir, currID, local, c.ext === "mp3");
      return true;
    } catch (e) {
      song.soulseekError = "Soulseek: " + e.message;
      log(`[DEBUG] Soulseek try failed: ${e.message}`, "yellow");
      if (local) {
        try {
          fs.unlinkSync(local);
          fs.rmdirSync(path.dirname(local));
        } catch (e2) {}
      }
    }
  }
  return false;
}

function DownloadAndEncode(
  audioReadableStream,
  spotifyObj,
  song,
  filepath,
  audioBitrate,
  dir,
  currID,
  tempFile = null,
  copyAudio = false
) {
  // audio only (drops embedded cover "video" streams), old tags dropped: ours are written after
  let outputOptions = ["-id3v2_version", "4", "-map", "0:a:0", "-map_metadata", "-1"];

  //Start encoding
  const enc = new ffmpeg(audioReadableStream);
  if (copyAudio) enc.withAudioCodec("copy");
  else enc.audioBitrate(audioBitrate || 192).withAudioCodec("libmp3lame");
  enc.toFormat("mp3").outputOptions(...outputOptions);

  enc.on("start", function (obj) {
    bars[
      currID
    ].options.format = `{bar} | Downloading {value}%: ${song.id}. ${song.fullTitle}`;
  });

  enc.on("progress", function (obj) {
    let currTime = obj.timemark.split(":");
    currTime =
      Number(currTime[0]) * 60 * 60 +
      Number(currTime[1]) * 60 +
      Number(currTime[2]);
    const total = (song.ytDuration || song.duration || 0) / 1000;
    if (!total) return;
    let perc = Math.min(99, Math.floor((currTime / total) * 100));
    bars[currID].update(perc);
  });

  enc.saveToFile(filepath);

  enc.on("end", () => finishSong(spotifyObj, song, filepath, dir, currID, tempFile, true));

  enc.on("error", function (err) {
    // Clean up temp file if it exists
    if (tempFile && fs.existsSync(tempFile)) {
      try {
        fs.unlinkSync(tempFile);
        if (song.source === "deezer") fs.rmdirSync(path.dirname(tempFile)); // our own temp folder
      } catch (e) {}
    }
    if (isBotBlock(err.message)) botBlocked = true;
    log(`[DEBUG] ffmpeg error: ${err.message}`, "red");
    markFailed(spotifyObj, song, dir, currID, "encoding failed: " + String(err.message).split("\n")[0]);
  });
}

// --keep-format: write the Soulseek file into the library without re-encoding (stream copy + tags)
function KeepFormat(local, spotifyObj, song, filepath, keep, dir, currID) {
  const tmp = filepath + ".part";
  const meta = {
    title: song.title,
    artist: song.artist.join(", "),
    album_artist: song.albumArtist || song.artist[0],
    album: song.album,
    date: String(song.date || ""),
    track: String(song.trackNo || ""),
    genre: (song.genre && song.genre.length ? song.genre : ["music"]).join(", "),
  };
  const args = ["-y", "-v", "error", "-i", local, "-map", "0:a:0", "-map_metadata", "-1"];
  args.push("-c:a", keep.copy ? "copy" : "flac");
  for (const [k, v] of Object.entries(meta)) if (v) args.push("-metadata", `${k}=${v}`);
  const fmt = { flac: "flac", m4a: "ipod", ogg: "ogg", opus: "opus" }[keep.ext];
  args.push("-f", fmt, tmp);
  bars[currID].options.format = `{bar} | Saving (${keep.ext}): ${song.id}. ${song.fullTitle}`;
  const p = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  p.stderr.on("data", (d) => (err += d));
  p.on("close", (code) => {
    if (code === 0 && fs.existsSync(tmp) && fs.statSync(tmp).size > 0) {
      fs.renameSync(tmp, filepath);
      log(`[DEBUG] Kept ${keep.ext} (no re-encode): ${filepath}`, "green");
      finishSong(spotifyObj, song, filepath, dir, currID, local, false);
    } else {
      try { fs.unlinkSync(tmp); } catch (e) {}
      log(`[DEBUG] keep-format failed (${code}): ${err.trim().split("\n")[0]}; falling back to mp3`, "yellow");
      const mp3 = songPath(spotifyObj, song, dir);
      DownloadAndEncode(fs.createReadStream(local), spotifyObj, song, mp3, 320, dir, currID, local, false);
    }
  });
}

// After the audio file is in place: temp cleanup, tags (mp3), lyrics, folder cover, bookkeeping
async function finishSong(spotifyObj, song, filepath, dir, currID, tempFile, isMp3) {
  if (opts.events) {
    // the audio is playable now; the rest (mp3 tags, lyrics, folder cover) follows
    stdoutWrite(
      JSON.stringify({ event: "ready", path: filepath, title: song.title, artist: song.artist.join(", "),
                       album: song.album, source: song.source || "youtube", format: path.extname(filepath).slice(1) }) + "\n"
    );
  }
  {
    // Clean up temp file if it exists
    if (tempFile && fs.existsSync(tempFile)) {
      try {
        fs.unlinkSync(tempFile);
        log(`[DEBUG] Cleaned up temp file: ${tempFile}`, "blue");
        if (song.source === "soulseek" || song.source === "deezer") {
          try {
            fs.rmdirSync(path.dirname(tempFile)); // slskd's per-folder dir / our Deezer temp dir, only when now empty
          } catch (e) {}
        }
      } catch (e) {
        log(`[DEBUG] Failed to clean up temp file: ${e.message}`, "yellow");
      }
    }

    try {
      if (isMp3) await addCoverAndMetadata(spotifyObj, song, filepath);
    } catch (e) {
      log(`Could not write tags/cover for "${song.fullTitle}": ${e.message}`, "yellow");
    }
    if (lyricsCmd >= 0) {
      const lyrics = await getLyrics(song);
      if (lyrics) {
        fs.writeFileSync(filepath.replace(/\.[^.\/]+$/, ".lrc"), lyrics);
        log(`Lyrics saved for: ${song.fullTitle}`, "green");
      } else {
        let message =
          spotifyObj.type === "track"
            ? "No lyrics available for this track"
            : `Skipping lyrics for: ${song.fullTitle}`;
        log(message, "yellow");
      }
    }
    if (opts.layout === "artist-album" && song.albumPic) {
      const albumCover = path.join(path.dirname(filepath), "cover.jpg");
      if (!fs.existsSync(albumCover)) await downloadImg(song.albumPic, albumCover);
    }
    recordFile(spotifyObj, song, filepath, false);
    spotifyObj.completed += 1;
    spotifyObj.current[currID] = null;
    bars[
      currID
    ].options.format = `{bar} | Completed {value}%: ${song.id}. ${song.fullTitle}`;

    bars[currID].update(100);
    downloadAndSave(spotifyObj, dir, currID);
  }
}

async function downloadPlaylistInfos(spotifyObj, dir) {
  if (spotifyObj.imgUrl) downloadImg(spotifyObj.imgUrl, dir + "/cover.jpg");
  let playlistFile = fs.createWriteStream(dir + "/playlist.m3u8");
  let playlistString = "";
  spotifyObj.songsArray.forEach((song) => {
    playlistString = playlistString + path.relative(dir, songPath(spotifyObj, song, dir)) + "\n";
  });

  playlistFile.write(playlistString, (err) => {
    if (err) log("Error while writing playlist file : " + err);
  });
}

async function addCoverAndMetadata(spotifyObj, song, filepath) {
  const coverPath = path.join(imgDir, `${song.albumFile}`);
  if (!fs.existsSync(coverPath) && song.albumPic) {
    await downloadImg(song.albumPic, coverPath);
  }

  const coverBuffer = fs.existsSync(coverPath) ? fs.readFileSync(coverPath) : null;
  const songBuffer = fs.readFileSync(filepath);
  const writer = new ID3Writer(songBuffer);

  writer
    .setFrame("TPE1", song.artist)
    .setFrame("TPE2", song.albumArtist || song.artist[0])
    .setFrame("TALB", song.album)
    .setFrame("TIT2", song.title)
    .setFrame("TYER", Number(song.date))
    .setFrame("TRCK", Number(song.trackNo))
    .setFrame("TCON", song.genre.length ? song.genre : ["music"]);
  if (coverBuffer && coverBuffer.length) {
    writer.setFrame("APIC", {
      type: 3,
      data: coverBuffer,
      description: "Album picture",
    });
  }
  writer.addTag();

  const taggedSongBuffer = Buffer.from(writer.arrayBuffer); // Buffer() replaced with Buffer.from()
  fs.writeFileSync(filepath, taggedSongBuffer);
}

async function spotifyToArray(link) {
  let spotifyInfosByURL;

  const kind = (link.match(/(?:open\.spotify\.com\/(?:intl-[a-zA-Z-]+\/)?|spotify:)(album|playlist|track)[\/:]/) || [])[1];
  if (kind === "album") {
    spotifyInfosByURL = await spotifyApi.getAlbumByURL(link);
  } else if (kind === "playlist") {
    spotifyInfosByURL = await spotifyApi.getPlaylistByURL(link);
  } else if (kind === "track") {
    spotifyInfosByURL = await spotifyApi.getTrackByURL(link);
  }

  if (!spotifyInfosByURL) {
    log("ERROR: Couldn't find anything.", "red");
    return;
  } else if (
    spotifyInfosByURL.type === "album" ||
    spotifyInfosByURL.type === "playlist"
  ) {
    log(
      `Downloading ${spotifyInfosByURL.type}: ${spotifyInfosByURL.name} (${spotifyInfosByURL.tracks.items.length} tracks)`,
      "blue"
    );
  } else if (spotifyInfosByURL.type === "track") {
    log(
      `Downloading track: ${spotifyInfosByURL.artists[0].name} - ${spotifyInfosByURL.name}`,
      "blue"
    );
    let copiedObject = JSON.parse(JSON.stringify(spotifyInfosByURL));
    spotifyInfosByURL.tracks = { items: [{ track: copiedObject }] };
  }

  let spotifyObj = {
    name: spotifyInfosByURL.name,
    imgUrl: (spotifyInfosByURL?.images || spotifyInfosByURL?.album?.images || [])[0]?.url,
    songsArray: [],
    current: [],
    failed: [],
    completed: 0,
    total: spotifyInfosByURL.tracks.items.length,
    type: spotifyInfosByURL.type,
    parNum: parNum || 2,
  };

  if (spotifyInfosByURL.type === "track") {
    log(`[DEBUG] -------- Spotify Track Details --------`, "blue");
    log(`[DEBUG] Track ID: ${spotifyInfosByURL.id}`, "blue");
    log(`[DEBUG] Title: ${spotifyInfosByURL.name}`, "blue");
    log(
      `[DEBUG] Artists: ${spotifyInfosByURL.artists
        .map((a) => a.name)
        .join(", ")}`,
      "blue"
    );
    log(`[DEBUG] Album: ${spotifyInfosByURL.album.name}`, "blue");
    log(
      `[DEBUG] Release Date: ${spotifyInfosByURL.album.release_date}`,
      "blue"
    );
    log(
      `[DEBUG] Duration: ${Math.floor(spotifyInfosByURL.duration_ms / 1000)}s`,
      "blue"
    );
    log(`[DEBUG] Popularity: ${spotifyInfosByURL.popularity}/100`, "blue");
    log(
      `[DEBUG] Preview URL: ${spotifyInfosByURL.preview_url || "None"}`,
      "blue"
    );
    log(
      `[DEBUG] External URL: ${spotifyInfosByURL.external_urls.spotify}`,
      "blue"
    );
    log(`[DEBUG] -----------------------------------`, "blue");
  }

  spotifyInfosByURL.tracks.items.forEach((item, index) => {
    // Playlists can contain removed/unavailable entries (track: null) and podcast episodes
    if (!item || (item.track === null) || !(item.track?.artists || item.artists)) {
      spotifyObj.failed.push(`Track ${index + 1}: unavailable on Spotify`);
      return;
    }
    let artists = [];
    (item.track?.artists || item.artists).forEach((art) => {
      artists.push(art.name);
    });

    if (item.is_local)
      return spotifyObj.failed.push(
        artists[0] + " - " + (item.track || item)?.name
      );

    let songInfos = {
      id: index + 1,
      title: (item.track || item)?.name,
      artist: artists,
      trackNo: (item.track || item)?.track_number,
      genre: [],
      album: (item.track?.album || spotifyInfosByURL).name,
      albumArtist: ((item.track?.album || spotifyInfosByURL)?.artists || [])[0]?.name || artists[0],
      albumPic: (item.track?.album || spotifyInfosByURL)?.images?.[0]?.url,
      date: ((item.track?.album || spotifyInfosByURL)?.release_date || "").slice(0, 4),
      spotifyId: (item.track || item)?.id,
      duration: (item.track || item)?.duration_ms,
      fullTitle: "",
    };

    ///FIX///
    songInfos.fullTitle = `${songInfos.artist[0]} - ${songInfos.title}`;

    songInfos.fullTitle = filenameConverter.serialize(songInfos.fullTitle);

    songInfos.albumFile = filenameConverter.serialize(songInfos.album);
    ////////

    lastfm.trackTopTags(
      {
        name: songInfos.title,
        artistName: songInfos.artist[0],
        autocorrect: 1,
      },
      (err, data) => {
        if (err) {
          log(`[DEBUG] Last.fm tags failed for ${songInfos.fullTitle}: ${err.message || err}`, "yellow");
        } else {
          if (!data?.tag?.length) return songInfos.genre.push("music");
          data.tag.forEach((tag, index) => {
            if (index < 5) songInfos.genre.push(tag.name);
          });
        }
      }
    );

    // Add debug info for each track in playlist/album
    log(
      `[DEBUG] Processing Track ${index + 1}/${
        spotifyInfosByURL.tracks.items.length
      }`,
      "blue"
    );
    log(`[DEBUG] Track ID: ${songInfos.spotifyId}`, "blue");
    log(`[DEBUG] Title: ${songInfos.title}`, "blue");
    log(`[DEBUG] Artists: ${songInfos.artist.join(", ")}`, "blue");
    log(`[DEBUG] Album: ${songInfos.album}`, "blue");
    log(`[DEBUG] Duration: ${Math.floor(songInfos.duration / 1000)}s`, "blue");

    spotifyObj.songsArray.push(songInfos);
  });

  return spotifyObj;
}

async function getYtLink(song) {
  const youtube = new Scraper();
  let link;
  try {
    let query = song.artist[0] + " - " + song.title + " official audio";
    log(`[DEBUG] -------- YouTube Search Details --------`, "blue");
    log(`[DEBUG] Search Query: "${query}"`, "blue");

    let videos = await youtube.search(query);

    log(`[DEBUG] Total Results: ${videos?.videos?.length || 0}`, "blue");
    if (videos?.videos?.length) {
      videos.videos.slice(0, 3).forEach((vid, idx) => {
        log(`[DEBUG] Result ${idx + 1}:`, "blue");
        log(`[DEBUG] Title: ${vid.title}`, "blue");
        log(`[DEBUG] Duration: ${vid.duration}`, "blue");
        log(`[DEBUG] Channel: ${vid.channel?.name || "Unknown"}`, "blue");
        log(`[DEBUG] URL: ${vid.link}`, "blue");
      });
    }
    log(`[DEBUG] ------------------------------------`, "blue");
    link = videos?.videos[0]?.link;
    song.ytDuration = videos?.videos[0]?.duration;
    if (!link) {
      log(
        `No YouTube link found for "${song.artist[0]} - ${song.title}"`,
        "red"
      );
    }
  } catch (err) {
    log(
      `YouTube search error for "${song.artist[0]} - ${song.title}": ${err.message}`,
      "red"
    );
    if (err.stack) log(`[DEBUG] Error stack:\n${err.stack}`, "red");
  }

  // Fallback: the scraper breaks whenever YouTube changes its page; yt-dlp's search is maintained
  if (!link) {
    try {
      const query = `${song.artist[0]} - ${song.title} official audio`;
      log(`[DEBUG] Scraper found nothing, trying yt-dlp search...`, "yellow");
      if (!ytDlpInfo.version) throw new Error("yt-dlp is not installed");
      const out = execFileSync(
        ytDlpBin,
        [...ytDlpCommonArgs(), "--no-warnings", "--flat-playlist", "--print", "%(id)s\t%(duration)s", "ytsearch1:" + query],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60000 }
      ).trim().split("\n")[0];
      const [id, dur] = (out || "").split("\t");
      if (id && /^[\w-]{11}$/.test(id)) {
        link = `https://www.youtube.com/watch?v=${id}`;
        song.ytDuration = Number(dur) ? Number(dur) * 1000 : song.ytDuration;
        log(`[DEBUG] yt-dlp search found: ${link}`, "green");
      }
    } catch (err) {
      log(`yt-dlp search failed for "${song.artist[0]} - ${song.title}": ${err.message}`, "red");
    }
  }

  return link;
}

// Download an image; never throws (a missing cover must not fail the song)
async function downloadImg(uri, file) {
  try {
    const response = await axios({ method: "get", url: uri, responseType: "arraybuffer", timeout: 30000 });
    fs.writeFileSync(file, Buffer.from(response.data));
    return file;
  } catch (err) {
    log(`[DEBUG] Cover download failed (${uri}): ${err.message}`, "yellow");
    return null;
  }
}

async function getLyrics(song) {
  // List of lyrics API endpoints to try (in order of preference)
  const lyricsApis = [
    // spotify-lyrics-api (fetches from Spotify/Musixmatch - time synced)
    {
      name: "spotify-lyrics-api",
      url: `https://spotify-lyric-api.herokuapp.com/?trackid=${song.spotifyId}&format=lrc`,
      parse: (data) => {
        if (data.error || !data.lines || data.lines.length === 0) return null;
        return data.lines
          .map((line) => `[${line.timeTag}] ${line.words}`)
          .join("\n");
      },
    },
    // lrclib.net - free open source lyrics database
    {
      name: "lrclib",
      url: `https://lrclib.net/api/get?artist_name=${encodeURIComponent(
        song.artist[0]
      )}&track_name=${encodeURIComponent(
        song.title
      )}&album_name=${encodeURIComponent(song.album)}`,
      parse: (data) => {
        if (data.syncedLyrics) return data.syncedLyrics;
        if (data.plainLyrics) {
          // Convert plain lyrics to LRC format (unsynced)
          return data.plainLyrics
            .split("\n")
            .map((line) => `[00:00.00] ${line}`)
            .join("\n");
        }
        return null;
      },
    },
    // Alternative spotify-lyrics-api instance
    {
      name: "spotify-lyrics-api-alt",
      url: `https://spotify-lyrics-api-kappa.vercel.app/?trackid=${song.spotifyId}&format=lrc`,
      parse: (data) => {
        if (data.error || !data.lines || data.lines.length === 0) return null;
        return data.lines
          .map((line) => `[${line.timeTag}] ${line.words}`)
          .join("\n");
      },
    },
    // lyricstify API
    {
      name: "lyricstify",
      url: `https://api.lyricstify.vercel.app/v1/lyrics/${song.spotifyId}`,
      parse: (data) => {
        if (data.error || !data.lines || data.lines.length === 0) return null;
        return data.lines
          .map((line) => `[${line.timeTag}] ${line.words}`)
          .join("\n");
      },
    },
  ];

  log(`[DEBUG] Fetching lyrics for: ${song.artist[0]} - ${song.title}`, "blue");
  log(`[DEBUG] Spotify Track ID: ${song.spotifyId}`, "blue");

  for (const api of lyricsApis) {
    try {
      log(`[DEBUG] Trying ${api.name}...`, "blue");
      const res = await axios.get(api.url, { timeout: 10000 });

      log(`[DEBUG] ${api.name} response status: ${res.status}`, "blue");

      const lyrics = api.parse(res.data);
      if (lyrics) {
        log(`[DEBUG] Lyrics found via ${api.name}!`, "green");
        log(`[DEBUG] Lyrics length: ${lyrics.length} characters`, "blue");
        return lyrics;
      }
      log(`[DEBUG] ${api.name} returned no lyrics`, "yellow");
    } catch (err) {
      log(`[DEBUG] ${api.name} failed: ${err.message}`, "yellow");
    }
  }

  log(`Lyrics not found for: ${song.artist[0]} - ${song.title}`, "yellow");
  return null;
}

function resume(oldSpotifyObj, dir) {
  // Songs that were in progress or failed last time are tried again first
  oldSpotifyObj.songsArray = [
    ...(oldSpotifyObj.failedSongs || []),
    ...(oldSpotifyObj.current || []).filter(Boolean).reverse(),
    ...oldSpotifyObj.songsArray,
  ];
  oldSpotifyObj.failedSongs = [];
  oldSpotifyObj.current = [];
  startWorkers(oldSpotifyObj, dir);
}

