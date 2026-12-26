"use client";
import { useMemo } from "react";
import { useIdentity } from "@/components/identity";
import type { SeasonInput } from "./stats";
import { wl } from "./format";
import { gradePickup, gradeTrade, ledger, type TradeGrade } from "./moves";
import { usePlayers, useSeason, useSeasons, type Roster, type Transaction } from "./data";

export type Team = {
  rosterId: number;
  name: string;
  owner: string; // the team's ESPN abbreviation
  avatar: string | null;
  wins: number;
  losses: number;
  ties: number;
  pf: number;
  pa: number;
  rank: number;
  roster: Roster;
};

export function useTeams() {
  const { data, error } = useSeason();
  const teams = useMemo(() => {
    if (!data) return undefined;
    const byUser = new Map(data.users.map((u) => [u.user_id, u]));
    return data.rosters
      .map((r): Team => {
        const u = byUser.get(r.owner_id);
        const { wins, losses, ties, fpts: pf, fpts_against: pa } = r.settings;
        return { rosterId: r.roster_id, name: u?.team_name ?? `Team ${r.roster_id}`, owner: u?.display_name ?? "", avatar: u?.avatar ?? null, wins, losses, ties, pf, pa, rank: 0, roster: r };
      })
      .sort((a, b) => b.wins - a.wins || b.ties - a.ties || b.pf - a.pf)
      .map((t, i) => ({ ...t, rank: i + 1 }));
  }, [data]);
  const byRoster = useMemo(() => new Map(teams?.map((t) => [t.rosterId, t])), [teams]);
  return { league: data?.league, teams, byRoster, error, isLoading: !data };
}

export type Manager = { name: string; avatar: string | null; rosterId?: number };

/** Every season shaped for lib/stats (newest first), plus a name for every manager who has ever played. */
export function useHistory() {
  const raw = useSeasons();
  const players = usePlayers();
  const { teams, byRoster } = useTeams();
  const { me } = useIdentity();
  const data = useMemo(() => {
    if (!raw.data) return undefined;
    const seasons: SeasonInput[] = raw.data.seasons.map(({ league, rosters, winners, losers, weeks }) => ({
      season: league.season,
      leagueId: league.league_id,
      playoffStart: league.settings.playoff_week_start,
      lastWeek: league.settings.last_scored_leg,
      playoffTeams: league.settings.playoff_teams || undefined,
      tradeDeadline: league.settings.trade_deadline,
      legs: league.settings.legs,
      slots: league.roster_positions.filter((p) => p !== "BN"),
      owner: new Map(rosters.map((r) => [r.roster_id, r.owner_id])),
      places: new Map(rosters.flatMap((r) => (r.place ? [[r.roster_id, r.place] as const] : []))),
      // shortcut: uses each season's final IR, not week by week
      benchOnly: new Set(rosters.flatMap((r) => r.reserve)),
      weeks,
      winners,
      losers,
    }));
    // Current team names win; managers who left keep the name from their latest season.
    const managers = new Map<string, Manager>();
    for (const { users } of [...raw.data.seasons].reverse())
      for (const u of users) managers.set(u.user_id, { name: u.team_name, avatar: u.avatar });
    for (const t of teams ?? []) managers.set(t.roster.owner_id, { name: t.name, avatar: t.avatar, rosterId: t.rosterId });
    return { seasons, managers };
  }, [raw.data, teams]);
  const who = (owner: string): Manager => data?.managers.get(owner) ?? { name: "A former manager", avatar: null };
  // The manager behind the signed-in team, for highlighting "you" across seasons
  const myOwner = (me ? byRoster.get(me)?.roster.owner_id : undefined) ?? undefined;
  return { ...data, who, myOwner, players: players.data, error: raw.error, isLoading: !data || !players.data || !teams };
}

export { fmtMargin, fmtPts, fmtSigned, inSentence } from "./format";

export const record = (t: Pick<Team, "wins" | "losses" | "ties">) => wl({ w: t.wins, l: t.losses, t: t.ties });

export { ordinal } from "./format";

export type Pickup = ReturnType<typeof gradePickup>;

// The last grading and the data it came from. Every page that asks shares it, since grading is the heaviest work on the
// site and each page's own useMemo would redo it.
let lastGrades: { deps: unknown[]; value: { trades: Map<string, TradeGrade>; pickups: Map<string, Pickup> } } | undefined;

/** Grades for every move this season. */
export function useGrades(txs?: Transaction[]) {
  const { seasons, players } = useHistory();
  const { byRoster } = useTeams();
  return useMemo(() => {
    const season = seasons?.[0];
    if (!txs || !season || !players || !byRoster.size) return undefined;
    const deps = [txs, season.weeks, players];
    if (lastGrades && deps.every((x, i) => x === lastGrades!.deps[i])) return lastGrades.value;
    const led = ledger(new Map([...season.weeks].filter(([w]) => w <= season.lastWeek)), { slots: season.slots, players });
    const rosters = new Map([...byRoster].map(([rid, t]) => [rid, t.roster.players]));
    const trades = new Map<string, TradeGrade>();
    const pickups = new Map<string, Pickup>();
    for (const t of txs)
      if (t.type === "trade") trades.set(t.transaction_id, gradeTrade(t, led));
      else pickups.set(t.transaction_id, gradePickup(t, led, season.lastWeek, rosters));
    lastGrades = { deps, value: { trades, pickups } };
    return lastGrades.value;
  }, [txs, seasons, players, byRoster]);
}
export type Grades = NonNullable<ReturnType<typeof useGrades>>;
