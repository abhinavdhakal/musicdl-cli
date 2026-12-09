"use strict";
// Offline tests for the Deezer match selection: node --test
const test = require("node:test");
const assert = require("node:assert");
const { pickHit, norm } = require("../bin/deezer.js");

const hit = (id, title, artist, duration, album = "Album", extra = {}) => ({
  id,
  title,
  duration,
  readable: true,
  artist: { name: artist },
  album: { title: album },
  ...extra,
});
const song = { title: "Live Forever", artist: ["Oasis"], duration: 276000, album: "Definitely Maybe" };

test("norm drops remaster/version noise", () => {
  assert.strictEqual(norm("Live Forever (Remastered)"), "live forever");
  assert.strictEqual(norm("Dreams - 2004 Remaster"), "dreams");
  assert.strictEqual(norm("Rock & Roll Star"), "rock and roll star");
});

test("picks the matching remaster over a live version and a cover", () => {
  const best = pickHit(
    [
      hit(1, "Live Forever (Live at Knebworth)", "Oasis", 290),
      hit(2, "Live Forever", "Tribute Band", 276),
      hit(3, "Live Forever (Remastered)", "Oasis", 277, "Definitely Maybe (Deluxe Edition Remastered)"),
    ],
    song
  );
  assert.strictEqual(best.hit.id, 3);
});

test("rejects a different song and a far-off duration", () => {
  assert.strictEqual(pickHit([hit(1, "Wonderwall", "Oasis", 258)], song), null);
  assert.strictEqual(pickHit([hit(1, "Live Forever", "Oasis", 400)], song), null);
});

test("skips tracks Deezer marks unreadable", () => {
  assert.strictEqual(pickHit([hit(1, "Live Forever", "Oasis", 276, "x", { readable: false })], song), null);
});

test("works without a known duration", () => {
  const best = pickHit([hit(5, "Live Forever", "Oasis", 276)], { title: "Live Forever", artist: ["Oasis"] });
  assert.strictEqual(best.hit.id, 5);
});
