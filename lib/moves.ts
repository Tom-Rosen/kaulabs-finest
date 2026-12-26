// Pure grading for trades and waiver/free-agent pickups (no React, no fetch), so it runs under `node --test`.
import type { DraftPick, Matchup, Players, Transaction } from "./data";
import { seeded } from "./format.ts";
import { gradeDraft, optimalPoints, playerPoints, type SeasonInput } from "./stats.ts";

/**
 * One rostered week of one player: whose roster he was on, what he scored, whether he started, and his lineup
 * lift: how much his team's best possible lineup that week drops without him (0 for a backup who wouldn't
 * have started; for a starter, his score minus what the next man up would have scored).
 */
type Stint = { week: number; rid: number; pts: number; started: boolean; lift: number };
export type Ledger = Map<string, Stint[]>;

/** Without `lineup` (slots and positions), lift falls back to raw points. */
export function ledger(weeks: Map<number, Matchup[]>, lineup?: { slots: string[]; players: Players }): Ledger {
  const out: Ledger = new Map();
  for (const [week, list] of weeks)
    for (const m of list) {
      const started = new Set(m.starters ?? []);
      // shortcut: IR players count as startable, since only today's IR is known, not past weeks
      const pool = (m.players ?? []).map((id) => ({ id, pos: lineup?.players[id]?.p ?? "?", pts: m.players_points?.[id] ?? 0 }));
      const best = lineup ? optimalPoints(lineup.slots, pool) : 0;
      for (const p of pool) {
        const lift = lineup ? best - optimalPoints(lineup.slots, pool.filter((x) => x !== p)) : p.pts;
        out.set(p.id, [...(out.get(p.id) ?? []), { week, rid: m.roster_id, pts: p.pts, started: started.has(p.id), lift }]);
      }
    }
  return out;
}

/** A player on one team from a week on: all rostered points, the part that was in the lineup, starts, and lineup lift. */
export function onTeam(led: Ledger, id: string, rid: number, from: number) {
  let pts = 0, started = 0, starts = 0, lift = 0;
  for (const s of led.get(id) ?? [])
    if (s.week >= from && s.rid === rid) {
      pts += s.pts;
      lift += s.lift;
      if (s.started) (started += s.pts), starts++;
    }
  return { pts, started, starts, lift };
}

/**
 * Points per game played (weeks he scored anything) for every player on a roster this season. Players with
 * fewer than four such games also count last season, so early-season and offseason trades still have a rate.
 */
export function form(current: Map<number, Matchup[]>, previous?: Map<number, Matchup[]>) {
  const games = (weeks?: Map<number, Matchup[]>) => {
    const out = new Map<string, number[]>();
    for (const list of weeks?.values() ?? [])
      for (const m of list) for (const [id, p] of Object.entries(m.players_points ?? {})) if (p) out.set(id, [...(out.get(id) ?? []), p]);
    return out;
  };
  const now = games(current), before = games(previous);
  return new Map(
    [...new Set([...now.keys(), ...before.keys()])].map((id) => {
      const g = now.get(id) ?? [];
      const all = g.length >= 4 ? g : [...g, ...(before.get(id) ?? [])];
      return [id, all.reduce((a, b) => a + b, 0) / all.length];
    })
  );
}
export type Form = Map<string, number>;

export type Tier = { grade: string; label: string; tone: "win" | "even" | "loss" };

// Trade tiers by "value ratio": what a side got divided by the average side's haul (1 = even; in a 2-team deal 1.6 ≈ an 80/20 split).
const TRADE_TIERS: [number, Tier][] = [
  [1.6, { grade: "A+", label: "Highway robbery", tone: "win" }],
  [1.3, { grade: "A", label: "Steal", tone: "win" }],
  [1.12, { grade: "B+", label: "Won it", tone: "win" }],
  [0.88, { grade: "B", label: "Fair deal", tone: "even" }],
  [0.7, { grade: "C", label: "Slight L", tone: "loss" }],
  [0.4, { grade: "D", label: "Got took", tone: "loss" }],
  [-Infinity, { grade: "F", label: "Fleeced", tone: "loss" }],
];
/** Under this much combined value nothing in the deal matters enough to judge. */
export const TRADE_MIN_PTS = 40;

/** One traded player: lineup points added for the new team since the trade (lift). by: the team that sent him. */
export type Asset = { id: string; pts: number; starts: number; by?: number };
/** pts: what the side received. cost: what it sent away. ratio: 2·pts / (pts + cost), so 1 is even. */
export type TradeSide = { rid: number; pts: number; cost: number; assets: Asset[]; ratio: number; tier: Tier | null };
export type TradeGrade = { sides: TradeSide[]; winner?: TradeSide; loser?: TradeSide; key: TierKey };

/**
 * Grades each side of a trade by the lineup points it got against the lineup points it gave, since the deal. Points
 * count only while a player is on the team that received him, so a flipped player's later points belong to the next trade.
 */
export function gradeTrade(t: Transaction, led: Ledger): TradeGrade {
  const moved = Object.entries(t.adds ?? {}).map(([id, to]) => {
    const { lift, starts } = onTeam(led, id, to, t.leg);
    return { to, a: { id, pts: lift, starts, by: t.drops?.[id] ?? (t.roster_ids.length === 2 ? t.roster_ids.find((r) => r !== to) : undefined) } as Asset };
  });
  const sum = (xs: typeof moved) => xs.reduce((s, m) => s + m.a.pts, 0);
  const sides = t.roster_ids.map((rid) => {
    const got = moved.filter((m) => m.to === rid);
    const pts = sum(got);
    const cost = sum(moved.filter((m) => m.a.by === rid));
    return { rid, pts, cost, assets: got.map((m) => m.a), ratio: pts + cost ? (2 * pts) / (pts + cost) : 1 };
  });
  const early = sides.reduce((s, x) => s + x.pts, 0) < TRADE_MIN_PTS;
  const graded: TradeSide[] = sides.map((s) => ({ ...s, tier: early ? null : TRADE_TIERS.find(([min]) => s.ratio >= min)![1] }));
  if (early) return { sides: graded, key: "early" };
  const byRatio = [...graded].sort((a, b) => b.ratio - a.ratio);
  const top = byRatio[0].tier!;
  const key: TierKey = top.grade === "A+" ? "robbery" : top.grade === "A" ? "steal" : top.grade === "B+" ? "edge" : "fair";
  return { sides: graded, key, ...(key !== "fair" && { winner: byRatio[0], loser: byRatio[byRatio.length - 1] }) };
}

type TierKey = "robbery" | "steal" | "edge" | "fair" | "early";
const LINES: Record<TierKey, string[]> = {
  robbery: [
    "{W} walked in with a crowbar and left with the good stuff. {L} is still filing the police report.",
    "Somebody check on {L}. {W} took everything but the copper wiring.",
    "Call it a mugging with paperwork. Advantage {W}.",
    "{W} should be legally required to send {L} a fruit basket.",
    "The commissioner should look into this one. {W} got the keys to the season; {L} got a coupon.",
    "{L} hit accept like it was the terms and conditions. {W} read the fine print.",
  ],
  steal: [
    "{W} got the better end and knows it. {L} might want to stop answering trade offers for a while.",
    "Clean pickpocket job by {W}. {L} barely felt it.",
    "{W} won this one comfortably. {L}, the receipts are below.",
    "{L} blinked first and {W} cashed in.",
    "{W} sold {L} a timeshare and {L} said thank you.",
  ],
  edge: [
    "{W} nudged ahead on this one by haggling a little harder.",
    "Close, but {W} squeezed a little extra juice out of it.",
    "{W} by a nose. {L} can still call it fair at the bar.",
    "{W} wins on points, not by knockout. {L} keeps their dignity, mostly.",
  ],
  fair: [
    "A genuinely fair trade. Nobody got fleeced, which in this league is basically a miracle.",
    "Both sides got what they paid for. Boring, honest and deeply suspicious.",
    "Dead even. Shake hands and go back to plotting against each other.",
    "Balanced like a spreadsheet. Nobody gets a group-chat roast out of this one.",
  ],
  early: [
    "Nothing in this deal moves the needle yet. Check back when somebody does something.",
    "The jury is still out, mostly because nobody involved has done anything yet.",
  ],
};
/** A one-liner for the trade, picked from its tier by transaction ID so it doesn't change between visits. */
export function tradeLine(g: TradeGrade, id: string, name: (rid: number) => string) {
  const line = seeded(LINES[g.key], id);
  return line.replaceAll("{W}", g.winner ? name(g.winner.rid) : "").replaceAll("{L}", g.loser ? name(g.loser.rid) : "");
}

// Pickup tiers by points the player has put in that team's starting lineup since the move.
const PICKUP_TIERS: [number, Tier][] = [
  [100, { grade: "A+", label: "League winner", tone: "win" }],
  [50, { grade: "A", label: "Waiver gem", tone: "win" }],
  [25, { grade: "B", label: "Solid add", tone: "win" }],
  [10, { grade: "C", label: "Spot starter", tone: "even" }],
  [-Infinity, { grade: "D", label: "Cameo", tone: "loss" }], // started, but barely helped (or a defense went negative)
];
const STASHED: Tier = { grade: "", label: "Stashed", tone: "even" };
const FRESH: Tier = { grade: "", label: "Fresh off the wire", tone: "even" };
const CHURN: Tier = { grade: "F", label: "Churn", tone: "loss" };
/** A dropped player has to score this much for someone else before the drop counts as a regret. */
export const REGRET_PTS = 40;

/**
 * Grades a waiver or free-agent move by the lineup points the added player has given that team. A player who
 * never started is "stashed" while still rostered and "churn" once gone. Drops that went on to score for another
 * team are listed as regrets.
 */
export function gradePickup(t: Transaction, led: Ledger, lastWeek: number, rosters: Map<number, string[]>) {
  const rid = t.roster_ids[0];
  const adds = Object.keys(t.adds ?? {}).map((id) => ({ id, ...onTeam(led, id, rid, t.leg) }));
  const started = adds.reduce((s, a) => s + a.started, 0);
  const starts = adds.reduce((s, a) => s + a.starts, 0);
  const kept = adds.some((a) => rosters.get(rid)?.includes(a.id));
  const tier = !adds.length
    ? null
    : t.leg > lastWeek
      ? FRESH
      : starts > 0
        ? PICKUP_TIERS.find(([min]) => started >= min)![1]
        : kept
          ? STASHED
          : CHURN;
  const regrets = Object.keys(t.drops ?? {}).flatMap((id) => {
    const since = (led.get(id) ?? []).filter((s) => s.week >= t.leg && s.rid !== rid);
    const pts = since.reduce((s, x) => s + x.pts, 0);
    return pts >= REGRET_PTS ? [{ id, pts, rid: since[since.length - 1].rid }] : [];
  });
  return { rid, started, starts, tier, regrets };
}

/** A draft graded by slot within position (see gradeDraft), on that season's regular-season points. */
export const gradeClass = (picks: DraftPick[], season: SeasonInput, players: Players) =>
  gradeDraft(picks.map((p) => ({ ...p, pos: players[p.player_id]?.p ?? "?" })), playerPoints([season]));
