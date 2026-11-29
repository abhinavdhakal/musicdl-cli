"use strict";
// Offline tests for the Soulseek candidate selection: node --test
const test = require("node:test");
const assert = require("node:assert");
const { pickCandidates, searchText, cleanTitle } = require("../bin/soulseek.js");

const song = { title: "Take Five", artist: ["The Dave Brubeck Quartet"], duration: 324000 };
const f = (filename, extra = {}) => ({ filename, size: 10_000_000, bitRate: 320, length: 324, ...extra });
const r = (username, files, extra = {}) => ({ username, hasFreeUploadSlot: true, queueLength: 0, uploadSpeed: 2_000_000, files, ...extra });

test("search text: main artist + clean title, no feat/remaster noise", () => {
  assert.strictEqual(searchText({ title: "Hotel California - 2013 Remaster", artist: ["Eagles"] }), "eagles hotel california");
  assert.strictEqual(searchText({ title: "Get You (feat. Kali Uchis)", artist: ["Daniel Caesar", "Kali Uchis"] }), "daniel caesar get you");
  assert.strictEqual(cleanTitle("Dreams - 2004 Remaster"), "Dreams");
});

test("prefers lossless, then 320 mp3, over lower bitrates", () => {
  const c = pickCandidates(
    [
      r("a", [f("Music\\The Dave Brubeck Quartet\\Time Out\\03 - Take Five.mp3", { bitRate: 256 })]),
      r("b", [f("Music/The Dave Brubeck Quartet - Time Out/03 Take Five.flac", { bitRate: 900 })]),
      r("c", [f("The Dave Brubeck Quartet - Take Five.mp3")]),
    ],
    song
  );
  assert.deepStrictEqual(c.map((x) => x.username), ["b", "c", "a"]);
});

test("rejects wrong duration, low bitrate, other versions and missing artist", () => {
  const c = pickCandidates(
    [
      r("long", [f("The Dave Brubeck Quartet - Take Five.mp3", { length: 410 })]),
      r("low", [f("The Dave Brubeck Quartet - Take Five.mp3", { bitRate: 128 })]),
      r("live", [f("The Dave Brubeck Quartet - Take Five (Live).mp3")]),
      r("other", [f("Some Band - Take Five.mp3")]),
      r("video", [f("The Dave Brubeck Quartet - Take Five.mp4")]),
      r("ok", [f("The Dave Brubeck Quartet - Take Five.mp3")]),
    ],
    song
  );
  assert.deepStrictEqual(c.map((x) => x.username), ["ok"]);
});

test("artist may be named only in a parent folder", () => {
  const c = pickCandidates([r("x", [f("share\\Jazz\\The Dave Brubeck Quartet\\Time Out (1959)\\03. Take Five.flac")])], song);
  assert.strictEqual(c.length, 1);
});

test("a live song is allowed when the Spotify title is live too", () => {
  const live = { title: "Take Five - Live", artist: ["The Dave Brubeck Quartet"], duration: 324000 };
  assert.strictEqual(pickCandidates([r("x", [f("The Dave Brubeck Quartet - Take Five (Live).mp3")])], live).length, 1);
});

test("free upload slot beats a long queue at equal quality", () => {
  const c = pickCandidates(
    [
      r("queued", [f("The Dave Brubeck Quartet - Take Five.mp3")], { hasFreeUploadSlot: false, queueLength: 40 }),
      r("free", [f("The Dave Brubeck Quartet - Take Five.mp3")]),
    ],
    song
  );
  assert.strictEqual(c[0].username, "free");
});

test("unknown length is allowed but ranked below a matching one; max two files per user", () => {
  const c = pickCandidates(
    [
      r("nolen", [f("The Dave Brubeck Quartet - Take Five.mp3", { length: undefined })]),
      r("len", [f("The Dave Brubeck Quartet - Take Five.mp3")]),
      r("many", [1, 2, 3].map((i) => f(`The Dave Brubeck Quartet - Take Five (${i}).mp3`))),
    ],
    song
  );
  assert.strictEqual(c.filter((x) => x.username === "many").length, 2);
  assert.ok(c.findIndex((x) => x.username === "len") < c.findIndex((x) => x.username === "nolen"));
});
