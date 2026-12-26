"use client";
// All data loading lives here. Pages use these hooks and never call fetch directly. The league comes from ESPN at build time
// (scripts/fetch-league.mjs); player details and NFL box scores come from Sleeper, whose player IDs are used throughout.
import useSWR from "swr";
import { BASE_PATH } from "./config";
import type { BracketMatch } from "./bracket";

const MIN = 60_000;

export type League = {
  league_id: string;
  name: string;
  season: string;
  status: "pre_draft" | "in_season" | "post_season" | "complete";
  roster_positions: string[];
  settings: {
    playoff_teams: number;
    playoff_week_start: number;
    last_scored_leg: number; // last fantasy week that's final
    current_week: number;
    trade_deadline?: number;
    legs: Record<number, number[]>; // fantasy week → the NFL weeks it covers (the final covers two)
  };
};

export type User = { user_id: string; display_name: string; avatar: string | null; team_name: string }; // display_name: the team's ESPN abbreviation

export type Roster = {
  roster_id: number;
  owner_id: string;
  players: string[];
  starters: string[];
  reserve: string[];
  settings: { wins: number; losses: number; ties: number; fpts: number; fpts_against: number };
  place?: number; // final finish, once the season is over
};

export type Transaction = {
  transaction_id: string;
  type: "trade" | "waiver" | "free_agent";
  created: number;
  leg: number;
  roster_ids: number[];
  adds: Record<string, number> | null;
  drops: Record<string, number> | null;
  settings: { waiver_bid?: number } | null; // null when the league doesn't use bids
};

export type Matchup = {
  roster_id: number;
  matchup_id: number | null; // null on a bye
  points: number;
  starters?: string[]; // lined up with the league's roster_positions minus BN; "0" is an empty slot
  starters_points?: number[];
  players?: string[]; // whole roster that week, IR included
  players_points?: Record<string, number>;
};

export type DraftPick = { round: number; pick_no: number; draft_slot: number; roster_id: number; player_id: string };
export type Draft = { rounds: number; type: string; picks: DraftPick[] };

/** One season as scripts/fetch-league.mjs writes it. */
export type SavedSeason = {
  league: League;
  users: User[];
  rosters: Roster[];
  winners: BracketMatch[];
  losers: BracketMatch[];
  weeks: [number, Matchup[]][]; // the week being played included
  draft: Draft | null;
  transactions: Transaction[];
};
export type SeasonData = Omit<SavedSeason, "weeks"> & { weeks: Map<number, Matchup[]> };

/** Trimmed player map built by scripts/fetch-players.mjs: n=name, p=position, t=NFL team, a=age, i=injury status, d=depth chart spot, e=ESPN id (build only) */
export type Players = Record<string, { n: string; p: string; t: string | null; a: number | null; i?: string; d?: number; e?: number }>;

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed (${res.status}): ${url}`);
  return res.json();
}

/** Every season, newest first, plus when the data was fetched. SWR shares the one download between all the hooks below. */
export function useSeasons() {
  return useSWR(
    `${BASE_PATH}/league.json`,
    async (url: string) => {
      const file = await get<{ updated: number; seasons: SavedSeason[] }>(url);
      return { updated: file.updated, seasons: file.seasons.map((s): SeasonData => ({ ...s, weeks: new Map(s.weeks) })) };
    },
    { dedupingInterval: 10 * MIN, refreshInterval: 10 * MIN, revalidateOnFocus: false }
  );
}

/** The newest season's moves, newest first. */
export function useTransactions() {
  const { data, error } = useSeason();
  return { data: data?.transactions, error };
}

/** The newest season. */
export function useSeason() {
  const { data, error } = useSeasons();
  return { data: data?.seasons[0], error };
}

export type WeekStat = { team: string | null; opp: string | null; stats: Record<string, number | undefined> };

/** Every player's NFL box score for a fantasy week, keyed by player id, summed when the week covers two NFL weeks. Only fetched on demand (~110 KB a week). */
export function useWeekStats(season: string | undefined, weeks: number[], live = false) {
  return useSWR(
    season && weeks.length ? ["week-stats", season, ...weeks] : null,
    async () => {
      const pos = ["QB", "RB", "WR", "TE", "K", "DEF"].map((p) => `position[]=${p}`).join("&");
      type Row = { player_id: string; team: string | null; opponent: string | null; stats: WeekStat["stats"] };
      const lists = await Promise.all(weeks.map((w) => get<Row[]>(`https://api.sleeper.com/stats/nfl/${season}/${w}?season_type=regular&${pos}`)));
      const out: Record<string, WeekStat> = {};
      for (const r of lists.flat()) {
        const had = out[r.player_id];
        if (!had) out[r.player_id] = { team: r.team, opp: r.opponent, stats: { ...r.stats } };
        else {
          had.opp = [had.opp, r.opponent].filter(Boolean).join(", ") || null;
          for (const [k, v] of Object.entries(r.stats)) had.stats[k] = (had.stats[k] ?? 0) + (v ?? 0);
        }
      }
      return out;
    },
    live
      ? { dedupingInterval: 10 * MIN, refreshInterval: 10 * MIN, revalidateOnFocus: false }
      : { revalidateIfStale: false, revalidateOnFocus: false, revalidateOnReconnect: false }
  );
}

export const teamLogoUrl = (team: string) => `https://sleepercdn.com/images/team_logos/nfl/${team.toLowerCase()}.png`;

export function usePlayers() {
  return useSWR<Players>(`${BASE_PATH}/players.json`, get, {
    revalidateIfStale: false,
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
  });
}
