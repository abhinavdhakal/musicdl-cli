"use strict";

let axios = require('axios');
let qs = require("qs");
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
      console.error("Search failed:", error.message);
      return [];
    }
  }

  async getTrack(trackID) {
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