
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

## YouTube says "Sign in to confirm you're not a bot"

YouTube blocks many servers, VPNs and some home connections. Give yt-dlp the cookies of a logged-in YouTube account:

```bash
# read them straight from a browser on this machine
musicdl-cli --cookies-from-browser firefox "lost frank ocean"

# or export a cookies.txt (Netscape format, e.g. with the "Get cookies.txt LOCALLY" extension)
musicdl-cli --cookies ~/youtube-cookies.txt "lost frank ocean"
```

Tips: use a spare account, export the cookies from a private/incognito window and close that window afterwards (YouTube rotates cookies of open sessions, which makes the exported copy stop working). If the error comes back, update yt-dlp first, then re-export the cookies.

## Scripts, cron and services

- When no terminal is attached, musicdl-cli never asks questions: an unfinished playlist download starts fresh unless you pass `--resume`.
- Exit codes: `0` everything downloaded, `1` one or more tracks failed, `2` usage or config error.
- Unfinished or partly failed album/playlist downloads keep a `process.json` in their folder; `--resume` retries the failed and remaining tracks.
- `--json` prints one JSON line on stdout when the run ends (everything else goes to stderr): `name`, `type`, `total`, `completed`, `failed`, `botBlocked` and `files` (path, title, artist, album, spotifyId, existing) for each saved song.
- `--log-file <path>` keeps the debug log of each run separate (handy when several runs happen at once).
- `--` ends the options: `musicdl-cli -- "-ish song title"`.

## Debugging

Debug logs are automatically saved to:
- **macOS/Linux**: `~/.config/musicdl-cli/musicdl-cli.log` (or `$XDG_CONFIG_HOME/musicdl-cli/`)
- **Windows**: next to the config file (`musicdl-cli -c` shows where)

Check the log file if you encounter any issues with downloads or lyrics.

## Changelog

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

