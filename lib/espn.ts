// Turns ESPN's league responses into the shapes the pages read (lib/data.ts). Pure, so it runs under `node --test`.
// Everything returned here is published. Members' names and ESPN IDs stay out: an ESPN member ID (SWID) is half of a login.
import type { BracketFrom, BracketMatch } from "./bracket.ts";
import type { Matchup, Players, SavedSeason, Transaction } from "./data";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- ESPN's API is undocumented
type Raw = any;

const BENCH = 20, IR = 21;
// ESPN lineup slot → slot name, in the order a lineup is shown
const SLOTS: [number, string][] = [
  [0, "QB"], [2, "RB"], [4, "WR"], [6, "TE"], [3, "WRRB_FLEX"], [5, "REC_FLEX"], [23, "FLEX"], [7, "SUPER_FLEX"], [16, "DEF"], [17, "K"],
];
const POS: Record<number, string> = { 1: "QB", 2: "RB", 3: "WR", 4: "TE", 5: "K", 16: "DEF" };
// ESPN's NFL team numbers. A defense is player -(16000 + team number).
const NFL: Record<number, string> = {
  1: "ATL", 2: "BUF", 3: "CHI", 4: "CIN", 5: "CLE", 6: "DAL", 7: "DEN", 8: "DET", 9: "GB", 10: "TEN", 11: "IND", 12: "KC", 13: "LV", 14: "LAR",
  15: "MIA", 16: "MIN", 17: "NE", 18: "NO", 19: "NYG", 20: "NYJ", 21: "PHI", 22: "ARI", 23: "PIT", 24: "LAC", 25: "SF", 26: "SEA", 27: "TB",
  28: "WAS", 29: "CAR", 30: "JAX", 33: "BAL", 34: "HOU",
};

// A logo a member uploaded only loads for people signed in to the league, so it stays private; the team gets its initial instead
const publicLogo = (t: Raw): string | null => (t.logoType === "CUSTOM_UPLOAD" ? null : t.logo || null);

const r2 = (n: number) => Math.round(n * 100) / 100;
const plain = (s: string) => s.toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "").replace(/[^a-z]/g, "");

/**
 * ESPN player → Sleeper player ID, which the player list and the NFL box scores are keyed by. Matches on the ESPN ID
 * Sleeper lists (`e`), then on name and position. A player Sleeper doesn't have is added to `players` as "espn-<id>".
 */
export function playerIds(players: Players, espnPlayers: Raw[]) {
  const info = new Map(espnPlayers.map((p) => [p.id, p]));
  const byEspn = new Map(Object.entries(players).flatMap(([id, p]) => (p.e ? [[p.e, id] as const] : [])));
  const byName = new Map<string, string | null>(); // null: two players share it, so it proves nothing
  for (const [id, p] of Object.entries(players)) {
    const key = `${plain(p.n)}|${p.p}`;
    byName.set(key, byName.has(key) ? null : id);
  }
  return (espnId: number) => {
    if (!espnId) throw new Error("ESPN sent a player with no ID; its response format may have changed");
    const player = info.get(espnId);
    if (espnId < 0) return NFL[-espnId - 16000] ?? `espn${espnId}`;
    const known = byEspn.get(espnId) ?? (player && byName.get(`${plain(player.fullName)}|${POS[player.defaultPositionId]}`));
    if (known) return known;
    const id = `espn-${espnId}`;
    if (player) players[id] = { n: player.fullName, p: POS[player.defaultPositionId] ?? "?", t: NFL[player.proTeamId] ?? null, a: null };
    return id;
  };
}

export type RawSeason = {
  id: string;
  base: Raw; // mSettings, mTeam, mStatus, mMatchupScore, mDraftDetail, mRoster
  boxes: Map<number, Raw[]>; // NFL week → that week's schedule with lineups
  transactions: Raw[];
  espnPlayers: Raw[]; // ESPN's own player list for the season: id, fullName, defaultPositionId, proTeamId
};

type Leg = { points: number; starters: string[]; startersPoints: number[]; all: Record<string, number>; slots: string[] };

export function convertSeason({ id, base, boxes, transactions, espnPlayers }: RawSeason, players: Players, hash: (memberId: string) => string, now = Date.now()): SavedSeason {
  const s = base.settings;
  const sched = s.scheduleSettings;
  const pid = playerIds(players, espnPlayers);
  const slots = SLOTS.flatMap(([n, name]) => Array.from({ length: s.rosterSettings.lineupSlotCounts[n] ?? 0 }, () => name));
  // A fantasy week ("matchup period") can span two NFL weeks: this league's final does
  const legs: Record<number, number[]> = sched.matchupPeriods;
  const periodOf = (nflWeek: number) => Number(Object.keys(legs).find((p) => legs[Number(p)].includes(nflWeek)) ?? nflWeek);
  const lastRegular: number = sched.matchupPeriodCount;
  const current: number = base.status.currentMatchupPeriod;
  const games: Raw[] = base.schedule;
  const decided = (g: Raw) => g.winner !== "UNDECIDED";

  // ---- weekly lineups
  const leg = (side: Raw): Leg => {
    const entries: Raw[] = side.rosterForCurrentScoringPeriod?.entries ?? [];
    const out: Leg = { points: 0, starters: [], startersPoints: [], all: {}, slots };
    const bySlot = new Map<number, [string, number][]>();
    for (const e of entries) {
      const pts = r2(e.playerPoolEntry.appliedStatTotal ?? 0);
      const player = pid(e.playerId);
      out.all[player] = pts;
      bySlot.set(e.lineupSlotId, [...(bySlot.get(e.lineupSlotId) ?? []), [player, pts]]);
    }
    for (const [n] of SLOTS)
      for (let i = 0; i < (s.rosterSettings.lineupSlotCounts[n] ?? 0); i++) {
        const [player, pts] = bySlot.get(n)?.[i] ?? ["0", 0];
        out.starters.push(player);
        out.startersPoints.push(pts);
      }
    out.points = r2(out.startersPoints.reduce((a, b) => a + b, 0));
    return out;
  };
  // A two-week game as one lineup: the first week's starters, then anyone who only started the second, each with the
  // points he scored while starting, so the lineup adds up to the score
  const join = (a: Leg, b: Leg): Leg => {
    const starters = [...a.starters], startersPoints = [...a.startersPoints];
    b.starters.forEach((p, i) => {
      if (p === "0") return;
      const at = starters.indexOf(p);
      if (at >= 0) startersPoints[at] = r2(startersPoints[at] + b.startersPoints[i]);
      else starters.push(p), startersPoints.push(b.startersPoints[i]);
    });
    const all = { ...a.all };
    for (const [p, x] of Object.entries(b.all)) all[p] = r2((all[p] ?? 0) + x);
    return { points: r2(a.points + b.points), starters, startersPoints, all, slots };
  };
  const weeks: [number, Matchup[]][] = [];
  for (const [p, nflWeeks] of Object.entries(legs)) {
    const byTeam = new Map<number, { leg: Leg; matchup: number | null }>();
    for (const w of nflWeeks)
      for (const g of boxes.get(w) ?? [])
        for (const side of [g.home, g.away])
          if (side?.rosterForCurrentScoringPeriod) {
            const had = byTeam.get(side.teamId);
            byTeam.set(side.teamId, { leg: had ? join(had.leg, leg(side)) : leg(side), matchup: g.home && g.away ? g.id : null });
          }
    if (!byTeam.size) continue;
    const official = new Map(games.filter((g) => g.matchupPeriodId === Number(p) && decided(g)).flatMap((g) => [g.home, g.away].map((x) => [x.teamId, x.totalPoints] as const)));
    weeks.push([
      Number(p),
      [...byTeam]
        .sort(([a], [b]) => a - b)
        .map(([rid, { leg: l, matchup }]) => ({
          roster_id: rid,
          matchup_id: matchup,
          points: r2(official.get(rid) ?? l.points),
          starters: l.starters,
          starters_points: l.startersPoints,
          players: Object.keys(l.all),
          players_points: l.all,
        })),
    ]);
  }

  // ---- brackets: ESPN lists each round's games; a game with one team is a bye
  const rounds = Math.max(...Object.keys(legs).map(Number)) - lastRegular;
  const bracket = (tiers: string[]): BracketMatch[] => {
    const mine = games
      .filter((g) => g.matchupPeriodId > lastRegular && g.home && g.away && tiers.includes(g.playoffTierType))
      .sort((a, b) => a.matchupPeriodId - b.matchupPeriodId || a.id - b.id);
    const out: BracketMatch[] = [];
    const from = (rid: number, r: number): BracketFrom | undefined => {
      const prev = out.filter((m) => m.r < r && (m.t1 === rid || m.t2 === rid)).at(-1);
      return prev && (prev.w === rid ? { w: prev.m } : { l: prev.m });
    };
    for (const g of mine) {
      const r = g.matchupPeriodId - lastRegular;
      const [t1, t2] = [g.home.teamId, g.away.teamId];
      const homeWon = g.winner === "HOME";
      const [f1, f2] = [from(t1, r), from(t2, r)];
      out.push({
        m: g.id, r, t1, t2,
        w: decided(g) ? (homeWon ? t1 : t2) : null,
        l: decided(g) ? (homeWon ? t2 : t1) : null,
        ...(f1 && { t1_from: f1 }),
        ...(f2 && { t2_from: f2 }),
        ...(g.playoffTierType !== "WINNERS_BRACKET" && { c: true as const }),
      });
    }
    // The last round decides places. ESPN lists the ladder top to bottom, two places a game
    let place = tiers.includes("WINNERS_BRACKET") ? 1 : s.scheduleSettings.playoffTeamCount + 1;
    for (const m of out.filter((x) => x.r === rounds).sort((a, b) => Number(!!a.c) - Number(!!b.c) || a.m - b.m)) (m.p = place), (place += 2);
    return out;
  };
  const winners = bracket(["WINNERS_BRACKET", "WINNERS_CONSOLATION_LADDER"]);
  const losers = bracket(["LOSERS_CONSOLATION_LADDER"]);

  // ---- season state
  const over = winners.some((m) => m.p === 1 && m.w != null);
  let scored = 0;
  while (scored < lastRegular + rounds) {
    const list = games.filter((g) => g.matchupPeriodId === scored + 1 && g.home && g.away);
    if (!list.length || !list.every(decided)) break;
    scored++;
  }
  const status = over ? "complete" : current > lastRegular ? "post_season" : scored || base.draftDetail.drafted ? "in_season" : "pre_draft";
  // NFL weeks turn over on Tuesday morning; count the turnovers between the deadline and now
  const turn = (ms: number) => Math.floor((ms - Date.UTC(1970, 0, 6, 10)) / (7 * 864e5));
  const deadline = s.tradeSettings?.deadlineDate;

  // ---- transactions
  const tx: Transaction[] = [];
  const seen = new Set<string>();
  const added = new Set<string>(); // "week|team|player" for every add, to tell a trade from a drop and re-add
  for (const t of transactions) {
    if (seen.has(t.id) || !["WAIVER", "FREEAGENT"].includes(t.type) || t.status !== "EXECUTED") continue;
    seen.add(t.id);
    const adds: Record<string, number> = {}, drops: Record<string, number> = {};
    for (const i of t.items ?? []) {
      if (i.type === "ADD") (adds[pid(i.playerId)] = i.toTeamId), added.add(`${periodOf(t.scoringPeriodId)}|${i.toTeamId}|${pid(i.playerId)}`);
      if (i.type === "DROP") drops[pid(i.playerId)] = i.fromTeamId;
    }
    if (!Object.keys(adds).length && !Object.keys(drops).length) continue;
    tx.push({
      transaction_id: t.id,
      type: t.type === "WAIVER" ? "waiver" : "free_agent",
      created: t.processDate ?? t.proposedDate,
      leg: periodOf(t.scoringPeriodId),
      roster_ids: [t.teamId],
      adds, drops,
      settings: s.acquisitionSettings?.isUsingAcquisitionBudget ? { waiver_bid: t.bidAmount } : null,
    });
  }
  // ESPN hides what was in other teams' trades, so read them off the weekly rosters: a player who went straight from one
  // team to another without being added off waivers was traded.
  // shortcut: two trades between the same teams in one week show as one, and a traded player cut the same week is missed
  const accepts = transactions.filter((t) => t.type === "TRADE_ACCEPT");
  const swaps = new Map<string, Transaction>();
  weeks.forEach(([week, list], i) => {
    if (!i) return;
    const before = new Map(weeks[i - 1][1].flatMap((m) => m.players!.map((p) => [p, m.roster_id] as const)));
    for (const m of list)
      for (const p of m.players!) {
        const was = before.get(p);
        if (was == null || was === m.roster_id || [week - 1, week].some((w) => added.has(`${w}|${m.roster_id}|${p}`))) continue;
        const pair = [was, m.roster_id].sort((a, b) => a - b);
        const key = `trade-${id}-${week}-${pair.join("-")}`;
        const accept = accepts.filter((t) => pair.includes(t.teamId) && periodOf(t.scoringPeriodId) <= week).sort((a, b) => b.proposedDate - a.proposedDate)[0];
        const t: Transaction = swaps.get(key) ?? { transaction_id: key, type: "trade", created: accept?.proposedDate ?? now, leg: week, roster_ids: pair, adds: {}, drops: {}, settings: null };
        t.adds![p] = m.roster_id;
        t.drops![p] = was;
        swaps.set(key, t);
      }
  });
  tx.push(...swaps.values());

  const picks: Raw[] = base.draftDetail.picks ?? [];
  const perRound = picks.filter((p) => p.roundId === 1).length;
  return {
    league: {
      league_id: id,
      name: s.name.trim(),
      season: String(base.seasonId),
      status,
      roster_positions: [...slots, ...Array.from({ length: s.rosterSettings.lineupSlotCounts[BENCH] ?? 0 }, () => "BN")],
      settings: {
        playoff_teams: sched.playoffTeamCount,
        playoff_week_start: lastRegular + 1,
        last_scored_leg: scored,
        current_week: current,
        ...(deadline && { trade_deadline: base.scoringPeriodId + turn(deadline) - turn(now) }),
        legs,
      },
    },
    users: base.teams.map((t: Raw) => ({ user_id: hash(t.primaryOwner ?? `${id}-${t.id}`), display_name: t.abbrev, avatar: publicLogo(t), team_name: t.name.trim() })),
    rosters: base.teams.map((t: Raw) => {
      const entries: Raw[] = t.roster?.entries ?? [];
      const rec = t.record.overall;
      return {
        roster_id: t.id,
        owner_id: hash(t.primaryOwner ?? `${id}-${t.id}`),
        players: entries.map((e) => pid(e.playerId)),
        starters: leg({ rosterForCurrentScoringPeriod: { entries } }).starters,
        reserve: entries.filter((e) => e.lineupSlotId === IR).map((e) => pid(e.playerId)),
        settings: { wins: rec.wins, losses: rec.losses, ties: rec.ties, fpts: r2(rec.pointsFor), fpts_against: r2(rec.pointsAgainst) },
        ...(over && t.rankCalculatedFinal && { place: t.rankCalculatedFinal }),
      };
    }),
    winners,
    losers,
    weeks,
    draft: base.draftDetail.drafted
      ? {
          rounds: Math.max(0, ...picks.map((p) => p.roundId)),
          type: String(s.draftSettings.type).toLowerCase(),
          picks: picks.map((p) => ({
            round: p.roundId,
            pick_no: p.overallPickNumber,
            // the seat at the table: a snake draft runs back the other way in even rounds
            draft_slot: s.draftSettings.type === "SNAKE" && p.roundId % 2 === 0 ? perRound + 1 - p.roundPickNumber : p.roundPickNumber,
            roster_id: p.teamId,
            player_id: pid(p.playerId),
          })),
        }
      : null,
    transactions: tx.sort((a, b) => b.created - a.created),
  };
}
