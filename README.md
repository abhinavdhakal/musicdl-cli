
# musicdl-cli

A simple cli spotify music downloader.

It uses freely available music videos as the audio source and Spotify API for playlist/album/track details.

*As there are plenty of reverbs and remix and lofi edits in youtube, the tool may not get the correct audio sometimes*

## Requirements

- **Node.js** v18+
- **yt-dlp** (keep it up to date, YouTube changes often)
  ```bash
  # macOS (Homebrew)
  brew install yt-dlp

  # Windows/Linux (pip) - [default] also installs the YouTube challenge solver
  pip install -U "yt-dlp[default]"
  ```
- **A JavaScript runtime for yt-dlp**: [deno](https://deno.com) is recommended. Without deno, musicdl-cli tells yt-dlp to use the Node.js that runs it (yt-dlp 2025.11.12 or newer).
- ffmpeg is bundled.

## Installation

**Using npm**:

**`
$ sudo npm i musicdl-cli -g
`**

**Using Git**:
```bash
$ git clone https://github.com/AbhinavDhakal/musicdl-cli.git
$ cd musicdl-cli
$ npm install
$ sudo npm link
```


## Configuration
Configuration:

To use this CLI tool, you will need Spotify client id and client secret.
Click [here](#i-dont-have-spotify-client-and-secret
) if you don't have one

After getting Spotify client id and client secret,
Run following command to locate your config file :

```bash
$ musicdl-cli -c
```


![config](./images/config.png?raw=true "Title")

Then edit the config file and update the spotify client and secret.

You can also specify your download location in config file. 

All config keys:

| Key | Meaning |
|---|---|
| `Download_Directory` | Where music is saved (use `/` in paths) |
| `spotify.clientID`, `spotify.clientSecret` | Spotify API credentials (required) |
| `cookies` | Path to a YouTube `cookies.txt` (Netscape format), same as `--cookies` |
| `cookies_from_browser` | Browser yt-dlp should read cookies from, same as `--cookies-from-browser` |
| `yt_dlp_path` | Path to the yt-dlp executable, same as `--yt-dlp` |



## Usage/Examples


```bash
musicdl-cli [options] <song name or spotify URL>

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
```



Search and download **song**: *(one at a time)*
```bash
$ musicdl-cli "lost frank ocean"
```

Download spotify **album**:
```bash
$ musicdl-cli "https://open.spotify.com/album/34GQP3dILpyCN018y2k61L"
```

Download spotify **playlist**:
```bash
$ musicdl-cli "https://open.spotify.com/playlist/any-playlist"
```
Download spotify **track**:
```bash
$ musicdl-cli  "https://open.spotify.com/track/any-track"
```

## Options

Lyrics 

You can also include **synced lyrics** by using `-l` flag:
```bash
$ musicdl-cli -l "joji i'll see you in 40"
```

No. of parallel downloads. Defaul is `2`.
```bash
-d <no of parallel downloads you want>
```
For eg.
```bash
musicdl-cli -l "https://open.spotify.com/album/34GQP3dILpyCN018y2k61L" -d 3
```
The above command will download 3 tracks at a time.

## Music library layout (Navidrome, Jellyfin, Plex)

By default every album/playlist gets its own folder (`tracks/` for single songs). For a music server, use the library layout instead:

```bash
musicdl-cli --layout artist-album --skip-existing -o ~/Music "https://open.spotify.com/album/..."
```

Songs are saved as `<Album Artist>/<Album>/<Artist> - <Title>.mp3` with a `cover.jpg` per album and an album-artist tag, so the same song requested twice (from an album, a playlist or by name) lands in one place. `--skip-existing` skips songs that are already there. A list's own files (resume state, `playlist.m3u8`) go to a hidden `.musicdl/` folder that music servers ignore.

### Play while it downloads

`--events` writes one JSON line per finished song to stdout as soon as the audio file exists (lyrics, cover and MP3 tags may still follow), next to the usual `--json` summary at the end:

```json
{"event":"ready","path":"/music/MGMT/Oracular Spectacular/MGMT - Electric Feel.flac","title":"Electric Feel","artist":"MGMT","album":"Oracular Spectacular","source":"soulseek","format":"flac"}
```

### Keep the original format (fastest)

With `--keep-format`, files from Soulseek are written as they are: FLAC stays FLAC, M4A/OGG/Opus keep their codec, and other lossless formats (WAV, AIFF, ...) become FLAC. Tags are written with a stream copy, so a song is in the library seconds after the download instead of waiting for an MP3 encode. Use it when you want to start listening right away and convert later (or never). `--skip-existing` recognizes a song in any of these formats. Without Soulseek (YouTube downloads) the output is MP3 as before.

```bash
musicdl-cli --source soulseek,youtube --keep-format --layout artist-album -o ~/Music "golden hour jvke"
```

## YouTube says "Sign in to confirm you're not a bot"

YouTube blocks many servers, VPNs and some home connections. Give yt-dlp the cookies of a logged-in YouTube account:

```bash
# read them straight from a browser on this machine
musicdl-cli --cookies-from-browser firefox "lost frank ocean"

# or export a cookies.txt (Netscape format, e.g. with the "Get cookies.txt LOCALLY" extension)
musicdl-cli --cookies ~/youtube-cookies.txt "lost frank ocean"
```

Tips: use a spare account, export the cookies from a private/incognito window and close that window afterwards (YouTube rotates cookies of open sessions, which makes the exported copy stop working). If the error comes back, update yt-dlp first, then re-export the cookies.

musicdl-cli hands yt-dlp a private copy of your cookies.txt for each run, so your file is never rewritten (yt-dlp's write-back used to strip the login cookies once YouTube dropped the session). If the file holds no login cookies (`SID`, `__Secure-1PSID`, `__Secure-3PSID`, `SAPISID`, `LOGIN_INFO`), the error message says so: that session is gone and only a fresh export helps. PO-token providers and other player clients do not get past this block when YouTube has flagged your IP.

## Soulseek (lossless files, no YouTube block)

musicdl-cli can fetch the audio from the [Soulseek](https://www.slsknet.org/) network through a running [slskd](https://github.com/slskd/slskd) instance, and use YouTube only as a fallback. Spotify still provides the names, tags and cover art.

```bash
export MUSICDL_SLSKD_API_KEY=...        # an API key from slskd's config (keeps it out of 'ps')
musicdl-cli --source soulseek,youtube \
  --slskd-url http://127.0.0.1:5030 --slskd-downloads /path/to/slskd/downloads \
  "take five dave brubeck"
```

Or in the config file: `"sources": "soulseek,youtube"`, `"slskd": { "url": "...", "api_key": "...", "downloads_dir": "..." }`.

- Picks the best file: lossless (FLAC, ...) first, then 320k MP3; the length must be within a few seconds of the Spotify track; title and artist must be in the file or folder name; live/remix/cover/instrumental versions are skipped unless the Spotify title is one; free upload slots and fast users win.
- Tries up to 4 files per song; a peer that doesn't start sending within 45 s is skipped.
- MP3s are kept as they are (no second lossy encode); lossless files become 320k MP3s with the usual tags, cover and layout. slskd's own copy is removed afterwards.
- `--source youtube,soulseek` uses YouTube first and Soulseek only when YouTube fails; `--source soulseek` never touches YouTube.
- Soulseek is peer-to-peer: other users see your IP address. Run slskd behind a VPN if that matters to you, and share something back (most users expect it).

## Deezer (128k MP3 with a free account, no YouTube block)

`--source deezer` downloads the song from Deezer with [streamrip](https://github.com/nathom/streamrip) (`pip install streamrip`, gives the `rip` command; it needs Python 3.13 or older), logged in with the `arl` cookie of a Deezer account. Use a spare account: Deezer may ban accounts that download a lot.

```bash
export MUSICDL_DEEZER_ARL=...           # keeps it out of 'ps'; or "deezer": { "arl": "..." } in the config
musicdl-cli --source soulseek,deezer,youtube --streamrip ~/.venv-streamrip/bin/rip "common people pulp"
```

- The song is found with Deezer's public search (title + artist must match, length within 15 s, live/cover/remix versions ranked down) and tagged like every other download.
- A free account gets 128 kbps MP3 (`--deezer-quality 0`, the default); 1 = 320k and 2 = FLAC need a paid plan.
- The ARL only goes into a private temp config file (mode 600) that is deleted when the run ends.

## Without Spotify Premium

Since 2026, Spotify's Web API answers 403 "Active premium subscription required for the owner of the app" when the developer account has no Premium. musicdl-cli checks this once per run and then works without the API:

- **Song searches** use Deezer's public catalogue for the title, artists, album, cover, date and track number.
- **Spotify track, album and playlist links** are read from Spotify's public embed page (no login), and each song's album details come from Deezer. The embed page lists only the **first 100 tracks of a playlist**; a warning says so when a playlist is cut.

## Scripts, cron and services

- When no terminal is attached, musicdl-cli never asks questions: an unfinished playlist download starts fresh unless you pass `--resume`.
- Exit codes: `0` everything downloaded, `1` one or more tracks failed, `2` usage or config error.
- Unfinished or partly failed album/playlist downloads keep a `process.json` in their folder; `--resume` retries the failed and remaining tracks.
- `--json` prints one JSON line on stdout when the run ends (everything else goes to stderr): `name`, `type`, `total`, `completed`, `failed`, `botBlocked` and `files` (path, title, artist, album, spotifyId, source, format, existing) for each saved song.
- `--log-file <path>` keeps the debug log of each run separate (handy when several runs happen at once).
- `--` ends the options: `musicdl-cli -- "-ish song title"`.

## Debugging

Debug logs are automatically saved to:
- **macOS/Linux**: `~/.config/musicdl-cli/musicdl-cli.log` (or `$XDG_CONFIG_HOME/musicdl-cli/`)
- **Windows**: next to the config file (`musicdl-cli -c` shows where)

Check the log file if you encounter any issues with downloads or lyrics.

## Changelog

### v3.9.1
- **Fixed**: Deezer catalogue searches pick the hit whose title and artist match (not just the first), reject other versions (live, instrumental, remix...), and when Deezer lacks a song the title/artist still go on to Soulseek/YouTube

### v3.9.0
- **New**: `--source deezer` (streamrip + Deezer ARL), usable in any order, e.g. `--source soulseek,deezer,youtube`; `--streamrip`, `--deezer-quality`
- **New**: Works without Spotify Premium: searches use Deezer's catalogue, Spotify links use the public embed page (playlists: first 100 tracks)
- **Improved**: Sources after `youtube` in `--source` are all tried when YouTube fails, not only Soulseek

### v3.8.1
- **Fixed**: yt-dlp now gets a private per-run copy of the cookies file, so its write-back can no longer strip the login cookies from your file, and parallel runs no longer race on it
- **New**: Warning when the cookies file holds no YouTube login cookies (logged out / rotated session)
- **Improved**: After YouTube's "not a bot" block, the cookie-less fallbacks (play-dl, youtubei.js, ytdl-core) are skipped: they hit the same block and only cost time

### v3.8.0
- **New**: `--events` prints `{"event":"ready","path":...}` on stdout the moment a song's audio is in place, before lyrics/cover, so a player can start right away
- **Improved**: Soulseek searches that get no answers at all (the server drops some artist names) are retried as "album title" and then "title"; the artist must still appear in the file's path
- **Improved**: Soulseek peers that don't start within 20 s or stop sending for 15 s are skipped sooner (next candidate)

### v3.7.1
- **Fixed**: Soulseek searches that ended early (enough answers before the timeout) returned no files, because slskd only hands out the answers of a finished search; the search is now stopped first

### v3.7.0
- **New**: `--keep-format` keeps Soulseek files in their own format (FLAC, M4A, OGG, Opus; other lossless becomes FLAC) with tags written by stream copy: no re-encode, much faster
- **Improved**: `--skip-existing` finds a song in any of those formats, not only MP3
- **Fixed**: a Soulseek file that could not be used is deleted instead of left in slskd's download folder
- **Fixed**: lyrics (`.lrc`) next to non-MP3 files get the right name

### v3.6.0
- **New**: Soulseek source through slskd: `--source soulseek,youtube`, `--slskd-url`, `--slskd-api-key` (or `MUSICDL_SLSKD_API_KEY`), `--slskd-downloads` (config `sources`, `slskd.*`). Prefers lossless/320k files of the right length; YouTube stays the fallback
- **New**: `source` and `format` of each file in the `--json` summary
- **Improved**: MP3s from Soulseek are copied without re-encoding; embedded cover streams and old tags of the source are dropped before tagging
- **New**: Offline tests for the Soulseek file selection (`npm test`)

### v3.5.0
- **New**: `--layout artist-album` saves songs as `<Album Artist>/<Album>/<Artist> - <Title>.mp3` (+ `cover.jpg`) for music servers
- **New**: `--skip-existing` skips songs whose file is already there
- **New**: `--json` machine-readable summary on stdout (saved files, failures) for scripts
- **New**: `--log-file <path>`, and `--` to end the options
- **New**: Album-artist tag (TPE2) on every song

### v3.4.0
- **New**: `--cookies <file>` and `--cookies-from-browser <browser>` (also config keys `cookies` / `cookies_from_browser`) to get past YouTube's "Sign in to confirm you're not a bot" block
- **New**: `-o/--output <dir>`, `--yt-dlp <path>` (config `yt_dlp_path`), `-v/--version`, long forms `--lyrics`, `--parallel`, `--config`
- **New**: `--resume`, `--no-resume` and `-y/--yes` for non-interactive use; resuming also retries tracks that failed last time
- **New**: Clear summary at the end listing failed tracks, with a hint when YouTube blocked the download; warning when yt-dlp is old or missing
- **New**: Exit codes (`0` ok, `1` tracks failed, `2` usage/config error); unknown options are rejected
- **Fixed**: Parallel downloads (`-d`) ran one at a time because yt-dlp was started synchronously
- **Fixed**: Song names given as several words (`musicdl-cli lost frank ocean`) were joined with commas
- **Fixed**: Spotify links with a language prefix (`/intl-de/`), `?si=` parameters and `spotify:track:` URIs
- **Fixed**: Crashes on playlists with removed/unavailable tracks, albums without images, and failed cover downloads
- **Fixed**: `process.json` left behind after single-track downloads
- **Fixed**: yt-dlp uses Node.js as its JavaScript runtime when deno is not installed
- **Fixed**: Missing `qs` dependency; quieter output (no youtubei.js/ytdl-core warning spam)
- **Improved**: Clearer Spotify errors (bad credentials, editorial playlists that the Spotify API does not expose)

### v3.3.1
- **Fixed**: YouTube search returning no link (scraper breaks when YouTube changes) - falls back to `yt-dlp` search
- **Fixed**: Crash (`ERR_USE_AFTER_CLOSE`) when run without a terminal (scripts, cron, services) and an old `process.json` exists - the resume prompt is skipped and a fresh download starts
- **Fixed**: `yt-dlp` downloads failing on large output (bigger output buffer); `yt-dlp` errors are now written to the debug log
- **Fixed**: `package-lock.json` out of sync with `package.json` (`npm ci` failed)

### v3.3.0
- **Fixed**: YouTube download reliability - now uses `yt-dlp` as primary download method with multiple fallbacks
- **New**: Time-synced lyrics support via multiple APIs (lrclib.net, spotify-lyrics-api)
- **New**: Help command (`-h` or `--help`)
- **Improved**: Better error handling and logging
- **Fixed**: Removed deprecated `request-promise` and `node-fetch` packages
- **Fixed**: Temp file cleanup after encoding

## I don't have spotify client and secret

Sign up for a Spotify developer account [here](https://developer.spotify.com/my-applications/#!/login). If you already have a Spotify account, you'll just have to log in.

Once you're signed up, navigate to https://developer.spotify.com/my-applications/. Follow these steps:

![First Step](./images/1.png?raw=true "Title")
![Second Step](./images/2.png?raw=true "Title")
![Third Step](./images/3.png?raw=true "Title")

There you go, [now add those to the config file](#Configuration). 
## License

[ISC](https://choosealicense.com/licenses/isc/)

