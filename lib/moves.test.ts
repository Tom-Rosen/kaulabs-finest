import { test } from "node:test";
import assert from "node:assert/strict";
import type { Matchup, Transaction } from "./data";
import { form, gradePickup, gradeTrade, ledger, onTeam, tradeLine } from "./moves.ts";

// roster → [player, points, started?] for each week
const wk = (rosters: Record<number, [string, number, boolean?][]>): Matchup[] =>
  Object.entries(rosters).map(([rid, ps]) => ({
    roster_id: Number(rid),
    matchup_id: 1,
    points: 0,
    players: ps.map(([id]) => id),
    starters: ps.filter(([, , s]) => s).map(([id]) => id),
    players_points: Object.fromEntries(ps.map(([id, p]) => [id, p])),
  }));

const tx = (t: Partial<Transaction>): Transaction => ({
  transaction_id: "t1", type: "trade", created: 0, leg: 2, roster_ids: [1, 2],
  adds: null, drops: null, settings: null, ...t,
});

test("trade sides only count points scored after the trade, on the team that received them", () => {
  const led = ledger(new Map([
    [1, wk({ 1: [["a", 50, true]], 2: [["b", 50, true]] })], // before the trade: ignored
    [2, wk({ 1: [["b", 30, true]], 2: [["a", 10, true]] })],
    [3, wk({ 1: [["b", 30]], 3: [["a", 10, true]] })], // a flipped to team 3: not team 2's anymore
  ]));
  const g = gradeTrade(tx({ adds: { a: 2, b: 1 } }), led);
  const [one, two] = g.sides;
  assert.equal(one.pts, 60); // b: 30 started + 30 bench, both on team 1
  assert.equal(two.pts, 10); // a: only week 2 on team 2
  assert.equal(g.winner?.rid, 1);
  assert.equal(one.tier?.label, "Highway robbery"); // ratio 60 / 35 ≈ 1.71
  assert.equal(two.tier?.grade, "F");
  assert.match(tradeLine(g, "t1", (r) => `Team ${r}`), /Team 1|Team 2/);
});

test("tiny trades are too early to grade", () => {
  const led = ledger(new Map([[2, wk({ 1: [["a", 8, true]] })]]));
  const g = gradeTrade(tx({ adds: { a: 1 } }), led);
  assert.equal(g.key, "early");
  assert.ok(g.sides.every((s) => s.tier === null));
});

test("pickups grade on lineup points; unstarted adds are stashed if kept, churn if gone; drops that score elsewhere are regrets", () => {
  const led = ledger(new Map([
    [3, wk({ 1: [["k", 12, true], ["s", 9]], 2: [["d", 25]] })],
    [4, wk({ 1: [["k", 9, true], ["s", 9]], 2: [["d", 30]] })],
  ]));
  const rosters = new Map([[1, ["k", "s"]]]);
  const fa = (adds: string[], drops: string[] = [], leg = 3) =>
    gradePickup(tx({ type: "free_agent", roster_ids: [1], leg, adds: Object.fromEntries(adds.map((a) => [a, 1])), drops: Object.fromEntries(drops.map((d) => [d, 1])) }), led, 4, rosters);
  const kicker = fa(["k"], ["d"]);
  assert.equal(kicker.started, 21);
  assert.equal(kicker.tier?.label, "Spot starter");
  assert.deepEqual(kicker.regrets, [{ id: "d", pts: 55, rid: 2 }]);
  assert.equal(fa(["s"]).tier?.label, "Stashed");
  assert.equal(fa(["x"]).tier?.label, "Churn");
  assert.equal(fa(["k"], [], 5).tier?.label, "Fresh off the wire");
  const neg = ledger(new Map([[3, wk({ 1: [["def", -2, true]] })]]));
  assert.equal(gradePickup(tx({ type: "free_agent", roster_ids: [1], leg: 3, adds: { def: 1 } }), neg, 4, new Map()).tier?.label, "Cameo"); // started, went negative
});

test("form uses this season's games played, topping up with last season when there are fewer than four", () => {
  const cur = new Map([[1, wk({ 1: [["a", 10], ["b", 20]] })], [2, wk({ 1: [["a", 20], ["b", 0]] })], [3, wk({ 1: [["a", 30]] })], [4, wk({ 1: [["a", 40]] })]]);
  const prev = new Map([[1, wk({ 1: [["a", 99], ["b", 10]] })]]);
  const f = form(cur, prev);
  assert.equal(f.get("a"), 25); // four games this season: last season ignored
  assert.equal(f.get("b"), 15); // one game (a zero is a game missed) plus last season's 10
});

test("lineup lift: a starter adds his edge over the next man up; a backup who wouldn't start adds nothing", () => {
  const players = { qb: { n: "", p: "QB", t: "KC", a: 28 }, w1: { n: "", p: "WR", t: "KC", a: 25 }, w2: { n: "", p: "WR", t: "KC", a: 25 }, w3: { n: "", p: "WR", t: "KC", a: 25 } };
  const led = ledger(new Map([[1, wk({ 1: [["qb", 20], ["w1", 15], ["w2", 9], ["w3", 4]] })]]), { slots: ["QB", "WR", "FLEX"], players });
  const lift = (id: string) => onTeam(led, id, 1, 1).lift;
  assert.equal(lift("qb"), 20); // nobody else can play QB
  assert.equal(lift("w1"), 11); // 15, replaced by w3's 4
  assert.equal(lift("w2"), 5); // 9, replaced by w3's 4
  assert.equal(lift("w3"), 0); // bench
});
