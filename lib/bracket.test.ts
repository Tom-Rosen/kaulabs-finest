import { test } from "node:test";
import assert from "node:assert/strict";
import { fromLabel, matchLabel, placements, teamPath, type BracketMatch } from "./bracket.ts";

// This league's 2026 playoffs going into the final round: 14 teams, seven in the playoffs, team 8 on a bye in round 1
const winners: BracketMatch[] = [
  { m: 93, r: 1, t1: 1, t2: 14, w: 14, l: 1 },
  { m: 94, r: 1, t1: 9, t2: 5, w: 5, l: 9 },
  { m: 95, r: 1, t1: 13, t2: 7, w: 13, l: 7 },
  { m: 100, r: 2, t1: 8, t2: 5, w: 5, l: 8, t2_from: { w: 94 } },
  { m: 101, r: 2, t1: 13, t2: 14, w: 14, l: 13, t1_from: { w: 95 }, t2_from: { w: 93 } },
  { m: 102, r: 2, t1: 9, t2: 1, w: 1, l: 9, t1_from: { l: 94 }, t2_from: { l: 93 }, c: true },
  { m: 108, r: 3, t1: 14, t2: 5, w: null, l: null, t1_from: { w: 101 }, t2_from: { w: 100 }, p: 1 },
  { m: 109, r: 3, t1: 8, t2: 13, w: null, l: null, t1_from: { l: 100 }, t2_from: { l: 101 }, c: true, p: 3 },
];
const losers: BracketMatch[] = [{ m: 112, r: 3, t1: 12, t2: 6, w: 6, l: 12, c: true, p: 8 }];

test("labels", () => {
  assert.equal(matchLabel(winners[0], 3, 14), "Round 1");
  assert.equal(matchLabel(winners[3], 3, 14), "Semifinals");
  assert.equal(matchLabel(winners[5], 3, 14), "Consolation round 2");
  assert.equal(matchLabel(winners[6], 3, 14), "Championship");
  assert.equal(matchLabel(winners[7], 3, 14), "3rd place game");
  assert.equal(matchLabel({ ...losers[0], p: 13 }, 3, 14), "Last-place game");
});

test("placement games settle two places, winner first", () => {
  assert.deepEqual(placements(winners[6]), { w: 1, l: 2 });
  assert.deepEqual(placements(losers[0]), { w: 8, l: 9 });
  assert.equal(placements(winners[0]), undefined);
});

test("fromLabel names the game a team comes from", () => {
  const name = (id: number) => `T${id}`;
  assert.equal(fromLabel({ w: 94 }, winners, name), "Winner of T9 vs T5");
  assert.equal(fromLabel({ l: 101 }, winners, name), "Loser of T13 vs T14");
});

test("teamPath: playing for the title, waiting on a round, and done", () => {
  const b = { winners, losers };
  const five = teamPath(5, b, 16, 14);
  assert.ok(five?.state === "playing" && five.match.p === 1);
  assert.equal(teamPath(5, b, 15, 14)?.state, "waiting");
  const twelve = teamPath(12, b, 17, 14);
  assert.ok(twelve?.state === "done" && twelve.place === 9);
  assert.equal(teamPath(99, b, 16, 14), null);
});

test("bracketTree centres each game between its feeders and sets the placement games aside", async () => {
  const { bracketTree } = await import("./bracket.ts");
  // This league's 2026 winners bracket: two byes, so each semifinal has one feeder
  const b = [
    { m: 1, r: 1, l: null, w: null, t1: 8, t2: 5 },
    { m: 2, r: 1, l: null, w: null, t1: 1, t2: 9 },
    { m: 3, r: 2, l: null, w: null, t1: 6, t2: null, t2_from: { w: 1 } },
    { m: 4, r: 2, l: null, w: null, t1: 7, t2: null, t2_from: { w: 2 } },
    { m: 5, p: 5, r: 2, l: null, w: null, t1: null, t2: null, t2_from: { l: 2 }, t1_from: { l: 1 } },
    { m: 6, p: 1, r: 3, l: null, w: null, t1: null, t2: null, t2_from: { w: 4 }, t1_from: { w: 3 } },
    { m: 7, p: 3, r: 3, l: null, w: null, t1: null, t2: null, t2_from: { l: 4 }, t1_from: { l: 3 } },
  ];
  const t = bracketTree(b);
  const at = (m: number) => t.nodes.find((n) => n.match.m === m)!;
  assert.equal(t.rows, 2);
  assert.equal(t.cols, 3);
  assert.deepEqual([at(1).y, at(3).y, at(2).y, at(4).y, at(6).y], [0.5, 0.5, 1.5, 1.5, 1]);
  assert.deepEqual(at(6).feeds, [3, 4]);
  assert.deepEqual(t.side.map((m) => m.m), [7, 5]); // 3rd place, then 5th
});
