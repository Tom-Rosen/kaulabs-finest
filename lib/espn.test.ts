import { test } from "node:test";
import assert from "node:assert/strict";
import { convertSeason } from "./espn.ts";

// A four-team league: one regular week, then a two-week final. Slots: one QB, one bench.
const box = (teamId: number, lineup: [number, number, number][]) => ({
  teamId,
  rosterForCurrentScoringPeriod: { entries: lineup.map(([slot, id, pts]) => ({ lineupSlotId: slot, playerId: id, playerPoolEntry: { appliedStatTotal: pts } })) },
});
const team = (id: number) => ({
  id, name: `Team ${id} `, abbrev: `T${id}`, logo: "", primaryOwner: `{SECRET-${id}}`, owners: [`{SECRET-${id}}`],
  record: { overall: { wins: 0, losses: 0, ties: 0, pointsFor: 1.005, pointsAgainst: 0 } }, roster: { entries: [] },
});
const game = (id: number, period: number, home: number, away: number | null, winner: string, tier = "NONE", pts = [0, 0]) => ({
  id, matchupPeriodId: period, winner, playoffTierType: tier, home: { teamId: home, totalPoints: pts[0] }, ...(away && { away: { teamId: away, totalPoints: pts[1] } }),
});
const names = ["", "Ann Arm", "Bo Bomb Jr.", "Cy Sling", "Di Dart", "Ed Extra", "Flo Free"];
const raw = {
  id: "9",
  base: {
    seasonId: 2026, scoringPeriodId: 3,
    status: { currentMatchupPeriod: 2, finalScoringPeriod: 3 },
    settings: {
      name: "Test", scheduleSettings: { matchupPeriodCount: 1, matchupPeriods: { "1": [1], "2": [2, 3] }, playoffTeamCount: 2 },
      rosterSettings: { lineupSlotCounts: { 0: 1, 20: 1 } }, draftSettings: { type: "SNAKE" }, tradeSettings: {}, acquisitionSettings: {},
    },
    teams: [1, 2, 3, 4].map(team),
    members: [{ id: "{SECRET-1}", firstName: "Private", lastName: "Person" }],
    schedule: [game(1, 1, 1, 2, "HOME", "NONE", [20, 10]), game(2, 1, 3, 4, "AWAY", "NONE", [5, 6]), game(3, 2, 1, 4, "UNDECIDED", "WINNERS_BRACKET"), game(4, 2, 2, 3, "UNDECIDED", "LOSERS_CONSOLATION_LADDER")],
    draftDetail: { drafted: true, picks: [1, 2, 3, 4, 5].map((n) => ({ roundId: n > 4 ? 2 : 1, roundPickNumber: n > 4 ? 1 : n, overallPickNumber: n, teamId: n > 4 ? 4 : n, playerId: n })) },
  },
  boxes: new Map([
    [1, [{ ...game(1, 1, 1, 2, "HOME"), home: box(1, [[0, 1, 20], [20, 5, 3]]), away: box(2, [[0, 2, 10]]) }, { ...game(2, 1, 3, 4, "AWAY"), home: box(3, [[0, 3, 5]]), away: box(4, [[0, 4, 6]]) }]],
    // Teams 2 and 3 swapped quarterbacks; team 3 also picked up player 5 from waivers after team 1 cut him
    [2, [{ ...game(3, 2, 1, 4, ""), home: box(1, [[0, 1, 10], [20, 6, 30]]), away: box(4, [[0, 4, 7]]) }, { ...game(4, 2, 2, 3, ""), home: box(2, [[0, 3, 1]]), away: box(3, [[0, 2, 2], [20, 5, 0]]) }]],
    [3, [{ ...game(3, 2, 1, 4, ""), home: box(1, [[0, 6, 12], [20, 1, 9]]), away: box(4, [[0, 4, 8]]) }, { ...game(4, 2, 2, 3, ""), home: box(2, [[0, 3, 1]]), away: box(3, [[0, 2, 2], [20, 5, 0]]) }]],
  ]),
  transactions: [
    { id: "a", type: "WAIVER", status: "EXECUTED", teamId: 3, scoringPeriodId: 2, proposedDate: 5, items: [{ type: "ADD", playerId: 5, toTeamId: 3, fromTeamId: 0 }] },
    { id: "b", type: "WAIVER", status: "CANCELED", teamId: 1, scoringPeriodId: 2, proposedDate: 6, items: [{ type: "ADD", playerId: 6, toTeamId: 1, fromTeamId: 0 }] },
  ],
  espnPlayers: names.map((fullName, id) => ({ id, fullName, defaultPositionId: 1, proTeamId: 12 })).slice(1),
};
const players = { s1: { n: "Someone Else", p: "QB", t: "KC", a: 25, e: 1 }, s2: { n: "Bo Bomb", p: "QB", t: "KC", a: 25 } };
const season = convertSeason(raw, players, (id) => `h${id.length}`, 99);

test("players match on ESPN ID, then name; the rest are added to the list", () => {
  assert.deepEqual(season.draft!.picks.map((p) => p.player_id), ["s1", "s2", "espn-3", "espn-4", "espn-5"]);
  assert.equal((players as Record<string, { n: string }>)["espn-3"].n, "Cy Sling");
  assert.equal(season.draft!.picks[4].draft_slot, 4); // round 2 of a snake runs backwards
});

test("a two-week game adds both weeks, counting each player only while he started", () => {
  const m = season.weeks[1][1].find((x) => x.roster_id === 1)!;
  assert.equal(m.points, 22); // 10 from week 2's starter, 12 from week 3's
  assert.deepEqual([m.starters, m.starters_points], [["s1", "espn-6"], [10, 12]]);
  assert.equal(m.players_points!["espn-6"], 42);
  assert.equal(season.league.settings.last_scored_leg, 1);
  assert.equal(season.league.status, "post_season");
});

test("a player who changes teams without a waiver add was traded; canceled claims don't count", () => {
  assert.deepEqual(season.transactions.map((t) => t.type).sort(), ["trade", "waiver"]);
  const trade = season.transactions.find((t) => t.type === "trade")!;
  assert.deepEqual([trade.leg, trade.roster_ids, trade.adds], [2, [2, 3], { "espn-3": 2, s2: 3 }]);
});

test("brackets carry places; the consolation ladder starts below the playoff teams", () => {
  assert.deepEqual([season.winners[0].p, season.losers[0].p], [1, 3]);
});

test("nothing published identifies a member", () => {
  assert.doesNotMatch(JSON.stringify(season), /SECRET|Private|Person/);
});
