// Reads every season in ESPN_LEAGUES (lib/config.ts) and writes public/league.json, the one file the site loads.
// Needs public/players.json (scripts/fetch-players.mjs) and a league member's ESPN cookies in ESPN_S2 and ESPN_SWID.
// Any failure stops the build, so the live site keeps its last good copy.
//   npm run data          fetch and write
//   npm run espn:check    only test the cookies
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { ESPN_LEAGUES } from "../lib/config.ts";
import { convertSeason } from "../lib/espn.ts";

const { ESPN_S2, ESPN_SWID } = process.env;
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
if (!ESPN_S2 || !ESPN_SWID) fail("Missing ESPN_S2 or ESPN_SWID. Put both in .env.local (see README).");

async function espn(season, path, query, filter) {
  const res = await fetch(`https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/${path}?${query}`, {
    headers: { cookie: `espn_s2=${ESPN_S2}; SWID=${ESPN_SWID}`, ...(filter && { "x-fantasy-filter": JSON.stringify(filter) }) },
  });
  if (res.ok) return res.json();
  const { messages } = await res.json().catch(() => ({}));
  fail(`ESPN ${season} failed (${res.status}): ${messages?.[0] ?? "no reason given"}${res.status === 401 ? ". The cookies may have expired; copy fresh ones (see README)." : ""}`);
}

if (process.argv.includes("--check")) {
  for (const [season, id] of Object.entries(ESPN_LEAGUES)) {
    const l = await espn(season, `segments/0/leagues/${id}`, "view=mSettings&view=mTeam");
    console.log(`${season}: OK. ${l.settings.name}, ${l.teams.length} teams`);
  }
  process.exit(0);
}

// One-way, so a manager is the same person every season without publishing their ESPN ID
const hash = (memberId) => createHash("sha256").update(memberId).digest("hex").slice(0, 12);
const players = JSON.parse(await readFile("public/players.json", "utf8"));
const seasons = [];
for (const [season, id] of Object.entries(ESPN_LEAGUES).sort(([a], [b]) => b - a)) {
  const base = await espn(season, `segments/0/leagues/${id}`, "view=mSettings&view=mTeam&view=mStatus&view=mMatchupScore&view=mDraftDetail&view=mRoster");
  const last = Math.min(base.scoringPeriodId, base.status.finalScoringPeriod);
  const espnPlayers = await espn(season, "players", "view=players_wl", { filterActive: { value: true } });
  const boxes = new Map();
  const transactions = [];
  for (let week = 0; week <= last; week++) {
    transactions.push(...((await espn(season, `segments/0/leagues/${id}`, `view=mTransactions2&scoringPeriodId=${week}`)).transactions ?? []));
    if (!week || !base.draftDetail.drafted) continue;
    const period = Number(Object.entries(base.settings.scheduleSettings.matchupPeriods).find(([, weeks]) => weeks.includes(week))?.[0]);
    boxes.set(week, (await espn(season, `segments/0/leagues/${id}`, `view=mBoxscore&scoringPeriodId=${week}`, { schedule: { filterMatchupPeriodIds: { value: [period] } } })).schedule ?? []);
  }
  seasons.push(convertSeason({ id, base, boxes, transactions, espnPlayers }, players, hash));
}

for (const p of Object.values(players)) delete p.e; // only needed for matching
await writeFile("public/players.json", JSON.stringify(players));
await writeFile("public/league.json", JSON.stringify({ updated: Date.now(), seasons }));
for (const s of seasons) console.log(`${s.league.season}: ${s.rosters.length} teams, ${s.weeks.length} weeks, ${s.draft?.picks.length ?? 0} draft picks, ${s.transactions.length} moves`);
