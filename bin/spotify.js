"use strict";

let axios = require('axios');
let qs = require("qs");

// Spotify answers 403 "Active premium subscription required for the owner of the app" when the
// developer app's owner has no Premium. Song searches then use Deezer's public API (no account needed),
// turned into Spotify-shaped track objects so the rest of musicdl-cli works unchanged.
// Their ids look like "deezertrack<id>" (15+ alphanumerics, so they pass the track-URL pattern).
const DEEZER_PREFIX = "deezertrack";

function isPremiumBlock(error) {
  const msg = JSON.stringify(error?.response?.data || "");
  return error?.response?.status === 403 && /premium/i.test(msg);
}

function deezerToSpotify(t) {
  const artists = (t.contributors && t.contributors.length ? t.contributors : [t.artist]).map((a) => ({ name: a.name }));
  return {
    type: "track",
    id: DEEZER_PREFIX + t.id,
    name: t.title_short || t.title,
    artists,
    album: {
      name: t.album?.title || "",
      images: t.album?.cover_xl ? [{ url: t.album.cover_xl }] : [],
      release_date: t.release_date || t.album?.release_date || "",
      artists: [{ name: t.artist?.name || artists[0]?.name }],
    },
    duration_ms: (t.duration || 0) * 1000,
    track_number: t.track_position || 1,
    popularity: 0,
    preview_url: t.preview || null,
    external_urls: { spotify: t.link || "" },
  };
}

// Deezer's public API allows ~50 requests / 5 s and answers {"error":{"code":4}} (quota) past that: wait and retry
async function deezerGet(url, params) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const r = await axios.get(url, { params, timeout: 15000 });
    if (r.data && r.data.error && r.data.error.code === 4) {
      await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
      continue;
    }
    return r.data;
  }
  return null;
}

async function deezerTrack(id) {
  try {
    const d = await deezerGet(`https://api.deezer.com/track/${encodeURIComponent(id)}`);
    if (!d || d.error) return false;
    return deezerToSpotify(d);
  } catch (e) {
    return false;
  }
}

// A song Deezer doesn't have (e.g. Deezer US calls Suede "The London Suede" and lacks some tracks):
// carry the wanted title/artist inside the id (hex JSON) so Soulseek/YouTube can still be tried.
const QUERY_PREFIX = DEEZER_PREFIX + "x";
function queryTrack(title, artist) {
  return {
    type: "track",
    id: QUERY_PREFIX + Buffer.from(JSON.stringify({ t: title, a: artist })).toString("hex"),
    name: title,
    artists: [{ name: artist }],
    album: { name: title, images: [], release_date: "", artists: [{ name: artist }] },
    duration_ms: 0,
    track_number: 1,
    popularity: 0,
    preview_url: null,
    external_urls: { spotify: "" },
  };
}
function decodeQueryTrack(id) {
  try {
    const o = JSON.parse(Buffer.from(id.slice(QUERY_PREFIX.length), "hex").toString());
    return queryTrack(o.t, o.a);
  } catch (e) {
    return false;
  }
}

async function deezerSearch(text, limit) {
  try {
    const f = (k) => (text.match(new RegExp(k + ':"([^"]*)"')) || [])[1] || "";
    const title = f("track"), artist = f("artist");
    if (!title || !artist) {
      // free text: Deezer's own ranking
      const d = await deezerGet("https://api.deezer.com/search/track", { q: text, limit });
      const full = await Promise.all(((d && d.data) || []).map((h) => deezerTrack(h.id)));
      return full.filter(Boolean);
    }
    // track:"..." artist:"...": the hit whose title and artist really match, else the query itself
    const { pickHit } = require("./deezer.js");
    const want = { title, artist: [artist] };
    for (const q of [text, `${artist} ${title}`]) {
      const d = await deezerGet("https://api.deezer.com/search/track", { q, limit: 15 });
      const best = pickHit(d && d.data, want);
      if (best) {
        const full = await deezerTrack(best.hit.id);
        if (full) return [full];
      }
    }
    return [queryTrack(title, artist)];
  } catch (e) {
    console.error("Deezer search failed:", e.message);
    return [];
  }
}

// Spotify's public embed page (the player other websites embed) lists a playlist's / album's tracks
// (title, artists, length) without any login. Playlists are cut at 100 tracks there.
async function embedEntity(kind, id) {
  try {
    const r = await axios.get(`https://open.spotify.com/embed/${kind}/${id}`, {
      headers: { "User-Agent": "Mozilla/5.0" },
      timeout: 20000,
      responseType: "text",
    });
    const m = String(r.data).match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    const e = m && JSON.parse(m[1])?.props?.pageProps?.state?.data?.entity;
    return e || null;
  } catch (err) {
    console.error(`Spotify embed page for ${kind} ${id} failed: ${err.message}`);
    return null;
  }
}

function splitArtists(subtitle) {
  return String(subtitle || "")
    .split(/,\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// One embed track -> Spotify-shaped track: details (album, cover, date, number) from the matching
// Deezer track when there is one, else just what the embed knows. Keeps the real Spotify id.
async function resolveEmbedTrack(t) {
  const { pickHit } = require("./deezer.js");
  const artists = splitArtists(t.subtitle);
  const spotifyId = String(t.uri || "").split(":").pop();
  const want = { title: t.title, artist: artists, duration: t.duration };
  let full = null;
  try {
    for (const q of [`artist:"${artists[0] || ""}" track:"${t.title}"`, `${artists[0] || ""} ${t.title}`]) {
      const d = await deezerGet("https://api.deezer.com/search/track", { q, limit: 10 });
      const best = pickHit(d && d.data, want);
      if (best) {
        full = await deezerTrack(best.hit.id);
        break;
      }
    }
  } catch (e) {}
  if (full) {
    full.id = spotifyId || full.id;
    full.name = t.title; // Spotify's own title and artists, Deezer's album details
    if (artists.length) full.artists = artists.map((name) => ({ name }));
    return full;
  }
  return {
    type: "track",
    id: spotifyId,
    name: t.title,
    artists: artists.map((name) => ({ name })),
    album: { name: t.title, images: [], release_date: "", artists: [{ name: artists[0] }] },
    duration_ms: t.duration || 0,
    track_number: 1,
    popularity: 0,
    preview_url: null,
    external_urls: { spotify: spotifyId ? `https://open.spotify.com/track/${spotifyId}` : "" },
  };
}

async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    })
  );
  return out;
}

function embedCover(e) {
  const src = e?.coverArt?.sources || e?.visualIdentity?.image || [];
  const best = [...src].sort((a, b) => (b.maxWidth || b.width || 0) - (a.maxWidth || a.width || 0))[0];
  return best?.url ? [{ url: best.url }] : [];
}

function embedDate(e) {
  const d = e?.releaseDate;
  return (typeof d === "string" ? d : d?.isoString || "").slice(0, 10);
}

module.exports = class Spotify {
  constructor(details = {}) {
    this.details = details;
    if (!this.details.clientID)
      return console.error("You must specify a Spotify ID!");
    if (!this.details.clientSecret)
      return console.error("You must specify a Spotify Secret!");
    this.headers = {
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      auth: {
        username: this.details.clientID,
        password: this.details.clientSecret,
      },
    };
    this.data = {
      grant_type: "client_credentials",
    };
    this.getToken = async () => {
      try {
        const response = await axios.post(
          "https://accounts.spotify.com/api/token",
          qs.stringify(this.data),
          this.headers
        );
        if (response.statusCode === 400) {
          console.error("Invalid arguments!");
          return false;
        }
        return response.data.access_token;
      } catch (error) {
        if (error.code == "EAI_AGAIN") {
          console.log("Network Error");
          return false;
        }
        console.log("Error while authenticating with Spotify Api");
        return false;
      }
    };
  }

  async searchTrack(trackName, options = {}) {
    let token = await this.getToken();
    if (token === false) return { token: false };

    try {
      const response = await axios.get(`https://api.spotify.com/v1/search`, {
        params: {
          q: trackName,
          type: "track",
          offset: 0,
          limit: options.limit || 1,
        },
        headers: {
          Authorization: "Bearer " + token,
        },
      });
      return response.data.tracks.items;
    } catch (error) {
      if (isPremiumBlock(error)) {
        if (!this.warnedPremium) console.error("Spotify API refuses this app (owner needs Premium); using Deezer's catalogue for song details");
        this.warnedPremium = true;
        return await deezerSearch(trackName, options.limit || 1);
      }
      console.error("Search failed:", error.message);
      return [];
    }
  }

  // True when Spotify's Web API refuses this app because its owner has no Premium (checked once per run)
  async premiumBlocked() {
    if (this._blocked !== undefined) return this._blocked;
    this._blocked = false;
    const token = await this.getToken();
    if (token === false) return false;
    try {
      await axios.get("https://api.spotify.com/v1/tracks/5IfBLN9VPPJOwcKmAZhdXe", {
        headers: { Authorization: "Bearer " + token },
        timeout: 15000,
      });
    } catch (e) {
      this._blocked = isPremiumBlock(e);
      if (this._blocked && !this.warnedPremium) {
        console.error("Spotify API refuses this app (owner needs Premium); using Spotify's public embed pages + Deezer");
        this.warnedPremium = true;
      }
    }
    return this._blocked;
  }

  async embedTrack(trackID) {
    const e = await embedEntity("track", trackID);
    if (!e || !e.title) return false;
    return await resolveEmbedTrack({ uri: "spotify:track:" + trackID, title: e.title, subtitle: (e.artists || []).map((a) => a.name).join(", ") || e.subtitle, duration: e.duration });
  }

  async embedCollection(kind, id) {
    const e = await embedEntity(kind, id);
    if (!e || !Array.isArray(e.trackList)) return false;
    const list = e.trackList.filter((t) => t && t.title && (t.entityType || "track") === "track");
    if (kind === "playlist" && e.trackList.length >= 100)
      console.error(`Spotify's embed page shows only the first 100 tracks of "${e.name || e.title}"; the rest are skipped`);
    const tracks = await mapLimit(list, 4, (t) => resolveEmbedTrack(t));
    if (kind === "album") {
      const images = embedCover(e).length ? embedCover(e) : tracks.find((t) => t.album?.images?.length)?.album.images || [];
      tracks.forEach((t, i) => (t.track_number = i + 1));
      return {
        type: "album",
        id,
        name: e.name || e.title,
        images,
        release_date: embedDate(e) || tracks[0]?.album?.release_date || "",
        artists: splitArtists(e.subtitle).map((name) => ({ name })),
        tracks: { items: tracks },
      };
    }
    return { type: "playlist", id, name: e.name || e.title, images: embedCover(e), tracks: { items: tracks.map((t) => ({ track: t })) } };
  }

  async getTrack(trackID) {
    if (String(trackID).startsWith(QUERY_PREFIX)) return decodeQueryTrack(String(trackID));
    if (String(trackID).startsWith(DEEZER_PREFIX)) return await deezerTrack(String(trackID).slice(DEEZER_PREFIX.length));
    if (await this.premiumBlocked()) return await this.embedTrack(trackID);
    let token = await this.getToken();
    if (token === false) return { token: false };

    try {
      const response = await axios.get(
        `https://api.spotify.com/v1/tracks/${trackID}`,
        {
          headers: {
            Authorization: "Bearer " + token,
          },
        }
      );
      return response.data;
    } catch (error) {
      if (error.response?.status === 400) {
        console.error("Invalid Link!");
      }
      return false;
    }
  }

  async getPlaylist(playListID) {
    if (await this.premiumBlocked()) return await this.embedCollection("playlist", playListID);
    let token = await this.getToken();
    if (token === false) return { token: false };

    try {
      const response = await axios.get(
        `https://api.spotify.com/v1/playlists/${playListID}`,
        {
          headers: {
            Authorization: "Bearer " + token,
          },
        }
      );

      let result = response.data;
      if (result?.tracks?.next) {
        result.tracks.items = result.tracks.items.concat(
          (await this.getPlaylistNextTracks(result.tracks.next))?.items
        );
      }
      return result;
    } catch (error) {
      if (error.response?.status === 400) {
        console.error("Invalid Link!");
      } else if (error.response?.status === 404) {
        console.error(
          "Playlist not found. Spotify does not let apps read its own editorial/algorithmic playlists " +
            "(e.g. Daily Mix, Discover Weekly, \"This Is ...\"); copy the songs into your own playlist first."
        );
      } else {
        console.error("Spotify error: " + error.message);
      }
      return false;
    }
  }

  async getAlbum(albumID) {
    if (await this.premiumBlocked()) return await this.embedCollection("album", albumID);
    let token = await this.getToken();
    if (token === false) return { token: false };

    try {
      const response = await axios.get(
        `https://api.spotify.com/v1/albums/${albumID}`,
        {
          headers: {
            Authorization: "Bearer " + token,
          },
        }
      );
      return response.data;
    } catch (error) {
      if (error.response?.status === 400) {
        console.error("Invalid Link!");
      }
      return false;
    }
  }

  async getTrackByURL(trackURL) {
    // Accepts https://open.spotify.com/[intl-xx/]track/<id> and spotify:track:<id>
    let m = trackURL.match(/(?:open\.spotify\.com\/(?:intl-[a-zA-Z-]+\/)?track\/|spotify:track:)([a-zA-Z0-9]{15,})/);
    let trackID = m && m[1];
    if (!trackID) return false;
    return await this.getTrack(trackID);
  }

  async getAlbumByURL(albumURL) {
    // Accepts https://open.spotify.com/[intl-xx/]album/<id> and spotify:album:<id>
    let m = albumURL.match(/(?:open\.spotify\.com\/(?:intl-[a-zA-Z-]+\/)?album\/|spotify:album:)([a-zA-Z0-9]{15,})/);
    let albumID = m && m[1];
    if (!albumID) return false;
    return await this.getAlbum(albumID);
  }

  async getPlaylistByURL(playlistURL) {
    // Accepts https://open.spotify.com/[intl-xx/]playlist/<id> and spotify:playlist:<id>
    let m = playlistURL.match(/(?:open\.spotify\.com\/(?:intl-[a-zA-Z-]+\/)?playlist\/|spotify:playlist:)([a-zA-Z0-9]{15,})/);
    let playListID = m && m[1];
    if (!playListID) return false;
    return await this.getPlaylist(playListID);
  }

  async getPlaylistNextTracks(nextUrl) {
    let token = await this.getToken();
    if (token === false) return { token: false };

    try {
      const response = await axios.get(nextUrl, {
        headers: {
          Authorization: "Bearer " + token,
        },
      });

      let result = response.data;
      if (result?.next) {
        result.items = result.items.concat(
          (await this.getPlaylistNextTracks(result.next))?.items
        );
      }
      return result;
    } catch (err) {
      return false;
    }
  }
};