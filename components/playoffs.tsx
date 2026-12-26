"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  bracketTree,
  fromLabel,
  matchLabel,
  nextIfAdvance,
  placements,
  roundWeek,
  teamPath,
  type BracketFrom,
  type BracketMatch,
  type Kind,
  type PathState,
} from "@/lib/bracket";
import { lineup } from "@/lib/bowl";
import { weekSpan } from "@/lib/format";
import { fmtPts, inSentence, ordinal, type Manager, type Team } from "@/lib/league";
import { usePlayers, useSeason, useWeekStats } from "@/lib/data";
import { Lineup } from "./bowl";
import { HeatMap } from "./heat-map";
import { Avatar, Flash, SectionTitle } from "./ui";

/** Brackets, points and the current week; `active` is true from the first playoff week on. */
export function usePlayoffs() {
  const { data } = useSeason();
  const s = data?.league.settings;
  return {
    active: (data?.league.status === "post_season" || data?.league.status === "complete") && !!data.winners.length,
    start: s?.playoff_week_start ?? 0,
    week: s?.current_week ?? 0,
    legs: s?.legs ?? {},
    winners: data?.winners ?? [],
    losers: data?.losers ?? [],
    points: data?.weeks,
    loading: !data,
  };
}

type Playoffs = ReturnType<typeof usePlayoffs>;

const pointsFor = (p: Playoffs, rosterId: number | null, week: number) =>
  rosterId == null ? undefined : p.points?.get(week)?.find((m) => m.roster_id === rosterId)?.points;

type Pick = { kind: Kind; m: number };

export function PlayoffSections({ playoffs, byRoster, me }: { playoffs: Playoffs; byRoster: Map<number, Team>; me: number | null }) {
  const teams = byRoster.size;
  const [open, setOpen] = useState<Pick>();
  const select = (p: Pick) => {
    const same = open?.kind === p.kind && open.m === p.m;
    setOpen(same ? undefined : p);
    // Take keyboard and screen-reader focus to the box score it opened
    if (!same)
      requestAnimationFrame(() => {
        document.getElementById("playoff-game")?.scrollIntoView({ behavior: "smooth", block: "start" });
        document.getElementById("playoff-game-title")?.focus({ preventScroll: true });
      });
  };
  // Closing hands focus back to the game that opened it, instead of dropping it to the top of the page
  const close = () => {
    const from = open && `${open.kind}-${open.m}`;
    setOpen(undefined);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-game="${from}"]`)?.focus());
  };
  // A click anywhere outside the box score closes it. Clicks on a game are left to select(), which switches or toggles;
  // focus stays where the click put it rather than jumping back up to the bracket.
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!(e.target as Element).closest?.("#playoff-game, [data-game]")) setOpen(undefined);
    };
    document.addEventListener("click", outside);
    return () => document.removeEventListener("click", outside);
  }, [open]);
  const detail = (kind: Kind) => {
    const bracket = kind === "winners" ? playoffs.winners : playoffs.losers;
    const match = open?.kind === kind ? bracket.find((x) => x.m === open.m) : undefined;
    return match ? (
      <GameDetail key={`${kind}-${match.m}`} kind={kind} match={match} bracket={bracket} playoffs={playoffs} byRoster={byRoster} teams={teams} onClose={close} />
    ) : null;
  };
  return (
    <>
      {me != null && <PathCard playoffs={playoffs} byRoster={byRoster} me={me} />}

      <section className="mb-10">
        <SectionTitle aside={<>Weeks {playoffs.start}–{(playoffs.legs[playoffs.start + maxRound(playoffs.winners) - 1] ?? [playoffs.start + maxRound(playoffs.winners) - 1]).at(-1)}<span className="hidden sm:inline"> · tap a game for the box score</span></>}>Championship bracket</SectionTitle>
        <Tree kind="winners" bracket={playoffs.winners} playoffs={playoffs} byRoster={byRoster} me={me} teams={teams} open={open} onSelect={select} />
        {detail("winners")}
      </section>

      {playoffs.losers.length > 0 && (
        <section className="mb-10">
          <SectionTitle aside="win to move up">Consolation ladder</SectionTitle>
          <p className="mb-4 max-w-prose text-sm text-muted">
            Everyone who missed the playoffs, playing for their dignity. Win and you climb a rung; lose and you slide toward{" "}
            {ordinal(teams)}, which everyone will remember.
          </p>
          <Ladder kind="losers" bracket={playoffs.losers} playoffs={playoffs} byRoster={byRoster} me={me} teams={teams} open={open} onSelect={select} />
          {detail("losers")}
        </section>
      )}
    </>
  );
}

const maxRound = (b: BracketMatch[]) => Math.max(1, ...b.map((m) => m.r));

// Tree geometry at the default 16px text size: narrowest column (phones scroll sideways below this), gap between
// columns where the connectors run, and height per leaf row. Scaled by the root font size, so larger text settings
// grow the bracket with the cards instead of overlapping them.
const MIN_COL = 236;
const GAP = 44;
const ROW = 128;

type TreeProps = {
  kind: Kind;
  bracket: BracketMatch[];
  playoffs: Playoffs;
  byRoster: Map<number, Team>;
  me: number | null;
  teams: number;
  open?: Pick;
  onSelect: (p: Pick) => void;
};

/** The bracket as a tree: rounds left to right, each game level with the middle of the games that feed it. Placement games sit underneath. */
function Tree(props: TreeProps) {
  const { kind, bracket, playoffs } = props;
  const last = maxRound(bracket);
  const { nodes, rows, cols, side } = useMemo(() => bracketTree(bracket), [bracket]);
  // Columns stretch to fill the page, down to the minimum column
  const [avail, setAvail] = useState(0);
  const [scale, setScale] = useState(1);
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const read = () => {
      setAvail(el.clientWidth);
      setScale((parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16);
    };
    const ro = new ResizeObserver(read);
    ro.observe(el);
    read();
    return () => ro.disconnect();
  }, []);
  const gap = GAP * scale, row = ROW * scale, minCol = MIN_COL * scale;
  const COL = Math.max(minCol, Math.floor((avail - (cols - 1) * gap) / cols) || minCol);
  const width = cols * COL + (cols - 1) * gap;
  const height = rows * row;
  const x = (col: number) => col * (COL + gap);
  const at = new Map(nodes.map((n) => [n.match.m, n]));
  const card = (m: BracketMatch) => <MatchCard {...props} match={m} last={last} />;

  return (
    <>
      {/* Scrolls sideways on phones; the bracket keeps its shape instead of reflowing */}
      <div ref={measure} className="-mx-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
        <div style={{ width }} className="relative">
          <div className="mb-3 flex" style={{ gap }}>
            {Array.from({ length: cols }, (_, i) => (
              <RoundHead key={i} kind={kind} r={i + 1} last={last} bracket={bracket} playoffs={playoffs} width={COL} />
            ))}
          </div>
          <div className="relative" style={{ height }}>
            <svg aria-hidden className="absolute inset-0 text-rule" width={width} height={height}>
              {nodes.flatMap((n) =>
                n.feeds.map((f) => {
                  const from = at.get(f)!;
                  const x1 = x(from.col) + COL, y1 = from.y * row, x2 = x(n.col), y2 = n.y * row, mid = x1 + gap / 2;
                  return <path key={`${f}-${n.match.m}`} d={`M${x1},${y1} H${mid} V${y2} H${x2}`} fill="none" stroke="currentColor" strokeWidth="2" />;
                })
              )}
            </svg>
            {nodes.map((n) => (
              <div key={n.match.m} className="absolute -translate-y-1/2" style={{ left: x(n.col), top: n.y * row, width: COL }}>
                {card(n.match)}
              </div>
            ))}
          </div>
        </div>
      </div>
      {side.length > 0 && (
        <div className="mt-5">
          <h3 className="smallcaps mb-2 text-muted">Also playing for places</h3>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {side.map((m) => (
              <li key={m.m}>{card(m)}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** The consolation games round by round. It isn't a tree: everyone keeps playing, and the last round settles every place. */
function Ladder(props: TreeProps) {
  const last = maxRound(props.bracket);
  return (
    <div className="space-y-5">
      {Array.from({ length: last }, (_, i) => i + 1).map((r) => {
        const { week, status } = roundStatus(props.bracket, r, props.playoffs);
        return (
          <div key={r}>
            <div className="mb-2 flex items-baseline gap-3">
              <h3 className="font-display text-lg font-semibold">{r === last ? "Final round" : `Round ${r}`}</h3>
              <StatusChip status={status} week={week} />
            </div>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {props.bracket.filter((m) => m.r === r).map((m) => (
                <li key={m.m} className="min-w-0">
                  <MatchCard {...props} match={m} last={last} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function roundStatus(bracket: BracketMatch[], r: number, playoffs: Playoffs) {
  const week = roundWeek(r, playoffs.start);
  const decided = bracket.filter((m) => m.r === r).every((m) => m.w != null);
  return { week, status: decided ? "Final" : week === playoffs.week ? "Live" : week < playoffs.week ? "Scoring" : `Week ${week}` };
}

function RoundHead({ kind, r, last, bracket, playoffs, width }: { kind: Kind; r: number; last: number; bracket: BracketMatch[]; playoffs: Playoffs; width: number }) {
  const { week, status } = roundStatus(bracket, r, playoffs);
  return (
    <div style={{ width }} className="flex items-baseline justify-between gap-2">
      <h3 className="font-display text-lg font-semibold">{r === last ? "Finals" : r === last - 1 ? "Semifinals" : `Round ${r}`}</h3>
      <StatusChip status={status} week={week} />
    </div>
  );
}

function StatusChip({ status, week }: { status: string; week: number }) {
  return (
    <span className={`smallcaps shrink-0 rounded-full px-2 py-0.5 ${status === "Live" ? "bg-brick text-paper" : status === "Final" ? "bg-ink/80 text-paper" : "text-muted"}`}>
      {status === "Live" ? (
        <>
          <span aria-hidden className="mr-1.5 inline-block h-1.5 w-1.5 motion-safe:animate-pulse rounded-full bg-paper align-middle" />
          Live · wk {week}
        </>
      ) : (
        status
      )}
    </span>
  );
}

function MatchCard({ kind, match, bracket, playoffs, byRoster, me, teams, last, open, onSelect }: TreeProps & { match: BracketMatch; last: number }) {
  const week = roundWeek(match.r, playoffs.start);
  const name = (id: number) => inSentence(byRoster.get(id)?.name ?? `Team ${id}`);
  const p1 = pointsFor(playoffs, match.t1, week);
  const p2 = pointsFor(playoffs, match.t2, week);
  const places = match.w != null ? placements(match) : undefined;
  // A box score exists once both teams are set and the week has started
  const ready = match.t1 != null && match.t2 != null && week <= playoffs.week && !!playoffs.points?.get(week);
  const selected = open?.kind === kind && open.m === match.m;

  const side = (t: number | null, from: BracketFrom | undefined, pts: number | undefined, other: number | undefined) => {
    if (t == null) {
      return <div className="flex min-h-11 items-center px-3 text-sm leading-snug text-muted">{from ? fromLabel(from, bracket, name) : "TBD"}</div>;
    }
    const team = byRoster.get(t);
    const ahead = pts != null && other != null && pts > other;
    let tag: string | undefined;
    if (match.w != null) {
      if (places) tag = places.w === 1 && t === match.w ? "Champion" : places.l === teams && t === match.l ? "Last place" : undefined;
    }
    const bye = match.r > 1 && !from && !match.p;
    return (
      <div className={`flex min-h-11 items-center gap-2.5 px-3 py-1.5 ${t === me ? "bg-gold-soft/70" : ""}`}>
        <Avatar src={team?.avatar ?? null} name={team?.name ?? "?"} size={26} />
        <span className={`min-w-0 flex-1 truncate ${ahead ? "font-semibold" : "font-medium"}`}>{team?.name ?? `Team ${t}`}</span>
        {bye && <span className="smallcaps shrink-0 text-[11px] text-muted">Bye</span>}
        {tag && (
          <span className={`smallcaps shrink-0 rounded px-1.5 py-0.5 ${tag === "Champion" ? "bg-gold-ink text-paper" : "bg-brick-soft text-brick"}`}>{tag}</span>
        )}
        <Flash value={pts} className={`w-12 shrink-0 text-right tabular-nums ${ahead ? "font-semibold" : "text-muted"}`}>
          {pts != null ? fmtPts(pts) : ""}
        </Flash>
      </div>
    );
  };

  const body = (
    <>
      {match.p !== 1 && (match.p != null || (match.c && kind === "winners")) && <div className="smallcaps border-b border-rule bg-paper/60 px-3 py-1.5 text-muted">{matchLabel(match, last, teams)}</div>}
      <div className="divide-y divide-rule/70">
        {side(match.t1, match.t1_from, p1, p2)}
        {side(match.t2, match.t2_from, p2, p1)}
      </div>
    </>
  );
  const shell = `block w-full overflow-hidden rounded-2xl border bg-card text-left shadow-[0_1px_0_rgba(23,21,15,0.04),0_8px_24px_-16px_rgba(23,21,15,0.25)]`;
  return ready ? (
    <button
      type="button"
      aria-expanded={selected}
      aria-controls="playoff-game"
      data-game={`${kind}-${match.m}`}
      aria-label={`${matchLabel(match, last, teams)}: ${name(match.t1!)} vs ${name(match.t2!)}. Show box score`}
      onClick={() => onSelect({ kind, m: match.m })}
      className={`${shell} transition-colors hover:border-gold ${selected ? "border-gold ring-2 ring-gold/40" : "border-rule"}`}
    >
      {body}
    </button>
  ) : (
    <div className={`${shell} border-rule`}>{body}</div>
  );
}

/** A playoff game's box score: the scoreboard, then both lineups with every player's NFL team and stat line. */
function GameDetail({ kind, match, bracket, playoffs, byRoster, teams, onClose }: { kind: Kind; match: BracketMatch; bracket: BracketMatch[]; playoffs: Playoffs; byRoster: Map<number, Team>; teams: number; onClose: () => void }) {
  const { data: season } = useSeason();
  const { data: players } = usePlayers();
  const week = roundWeek(match.r, playoffs.start);
  const legs = playoffs.legs[week] ?? [week];
  const span = weekSpan(legs);
  const done = match.w != null;
  const live = !done && week === playoffs.week;
  const { data: stats } = useWeekStats(season?.league.season, legs, live);
  const list = playoffs.points?.get(week) ?? [];
  const slots = season?.league.roster_positions.filter((p) => p !== "BN") ?? [];
  if (!players || match.t1 == null || match.t2 == null) return null;

  const sides = [match.t1, match.t2].map((rid) => ({ rid, ...lineup(list.find((x) => x.roster_id === rid), slots, players) }));
  const [lead, trail] = [...sides].sort((a, b) => b.pts - a.pts);
  const manager = (rid: number): Manager => {
    const t = byRoster.get(rid);
    return { name: t?.name ?? `Team ${rid}`, avatar: t?.avatar ?? null, rosterId: rid };
  };
  const top = [...lead.starters].sort((a, b) => b.pts - a.pts)[0];
  const label = matchLabel(match, maxRound(bracket), teams);
  const status = done ? "Final" : live ? "Live" : `Week ${week}`;

  return (
    <article id="playoff-game" aria-labelledby="playoff-game-title" className="animate-rise mt-5 scroll-mt-6 rounded-2xl border border-rule bg-card p-4 shadow-[0_1px_0_rgba(23,21,15,0.04),0_8px_24px_-16px_rgba(23,21,15,0.25)] sm:p-6">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h3 id="playoff-game-title" tabIndex={-1} className="scroll-mt-6 font-display text-3xl font-semibold italic leading-none tracking-tight">
            {label}
          </h3>
          <p className="mt-1.5 flex items-center gap-2 text-sm text-muted">
            {span[0].toUpperCase() + span.slice(1)} <StatusChip status={status} week={week} />
          </p>
        </div>
        <button type="button" onClick={onClose} className="-mr-2 -mt-2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-xl text-muted hover:bg-paper hover:text-ink" aria-label="Close box score">
          ×
        </button>
      </header>

      <ol className="mt-5 divide-y divide-rule rounded-xl border border-rule">
        {[lead, trail].map((s, i) => {
          const m = manager(s.rid);
          return (
            <li key={s.rid} className={`flex items-center gap-3 px-3 py-3 sm:px-4 ${i === 0 && s.pts > trail.pts ? "bg-gold-soft/60" : ""}`}>
              <Avatar src={m.avatar} name={m.name} size={32} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{m.name}</div>
                <Link href={`/team/${s.rid}`} className="text-xs text-muted underline underline-offset-2 hover:text-ink">
                  Team page
                </Link>
              </div>
              <span className={`font-display text-3xl tabular-nums sm:text-4xl ${i === 0 ? "font-semibold" : "font-semibold text-muted"}`}>{fmtPts(s.pts)}</span>
            </li>
          );
        })}
      </ol>
      {top && top.pts > 0 && (
        <p className="mt-3 text-sm">
          <span className="smallcaps mr-1.5 text-gold-ink">{done ? "Top scorer" : "Leading the way"}</span>
          {players[top.id]?.n ?? "Unknown player"} with {fmtPts(top.pts)} for {inSentence(manager(lead.rid).name)}
          {lead.pts !== trail.pts && <>, who {done ? "won by" : "leads by"} {fmtPts(lead.pts - trail.pts)}</>}.
        </p>
      )}

      <section className="mt-6" aria-label="Box score">
        <h4 className="mb-3 border-b border-ink/80 pb-1.5 font-display text-xl font-semibold italic">Box score</h4>
        <div className="grid gap-6 lg:grid-cols-2 lg:gap-8">
          {sides.map((s) => (
            <Lineup key={s.rid} side={s} m={manager(s.rid)} mvp={done ? top?.id : undefined} name={(id) => players[id]?.n ?? "Unknown player"} players={players} stats={stats} live={live} />
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">NFL stats from Sleeper for {span}{live ? ". Fantasy scores update a few times on game days, so stats can run ahead of them" : ""}.</p>
      </section>
      {/* The panel is long on a phone: a way out at the bottom too */}
      <button type="button" onClick={onClose} className="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-rule px-4 text-sm font-semibold hover:border-ink">
        <span aria-hidden>‹</span> Back to the bracket
      </button>
    </article>
  );
}

function PathCard({ playoffs, byRoster, me }: { playoffs: Playoffs; byRoster: Map<number, Team>; me: number }) {
  const teams = byRoster.size;
  const path = useMemo(
    () => teamPath(me, { winners: playoffs.winners, losers: playoffs.losers }, playoffs.week, playoffs.start),
    [me, playoffs.winners, playoffs.losers, playoffs.week, playoffs.start]
  );
  if (!path) return null;
  const team = byRoster.get(me);
  const name = (id: number) => inSentence(byRoster.get(id)?.name ?? `Team ${id}`);
  // "Winner of X" -> "the winner of X" when it sits mid-sentence
  const mid = (s: string) => (/^(Winner|Loser) of /.test(s) ? `the ${s[0].toLowerCase()}${s.slice(1)}` : s);
  const bracket = path.kind === "winners" ? playoffs.winners : playoffs.losers;
  const last = maxRound(bracket);
  const label = matchLabel(path.match, last, teams);

  const opponentOf = (s: PathState) => {
    const m = s.match;
    const mineIsT1 = m.t1 === me;
    const id = mineIsT1 ? m.t2 : m.t1;
    const from = mineIsT1 ? m.t2_from : m.t1_from;
    return { id, text: id != null ? name(id) : from ? fromLabel(from, bracket, name) : "TBD" };
  };

  let tone: "alive" | "ladder" | "done" = path.kind === "winners" ? "alive" : "ladder";
  let headline: string;
  let detail: string;
  let score: { mine?: number; theirs?: number; opp?: number | null; week: number } | undefined;

  if (path.state === "done") {
    tone = path.place === 1 ? "alive" : "done";
    headline =
      path.place === 1 ? "Champions." : path.place === teams ? `Finished ${ordinal(teams)}. Dead last.` : `Season over: finished ${ordinal(path.place)}.`;
    detail =
      path.place === 1
        ? "Insufferable for a full year, and you’ve earned every minute of it."
        : path.place === teams
          ? "The bottom of the ladder. The group chat will not let this go."
          : path.place <= 3
            ? "So close. Draft day is where you get even."
            : "Not the year. Everybody starts from zero next season.";
  } else {
    const opp = opponentOf(path);
    const week = path.state === "playing" ? playoffs.week : path.week;
    if (path.state === "playing") {
      score = { mine: pointsFor(playoffs, me, week), theirs: pointsFor(playoffs, opp.id, week), opp: opp.id, week };
      headline = `${label}: you vs ${mid(opp.text)}`;
    } else {
      const hadBye = path.kind === "winners" && !bracket.some((m) => m.r === 1 && (m.t1 === me || m.t2 === me));
      headline = hadBye ? "First-round bye. Feet up." : `${label} in week ${week}`;
    }
    const next = nextIfAdvance(path.match, bracket);
    const nextLabel = next ? matchLabel(next, last, teams) : undefined;
    if (path.match.p === 1) detail = "Win this and you’re the champion. No pressure.";
    else if (path.match.p) detail = `Playing for ${ordinal(path.match.p)} place. A moral victory is still a victory.`;
    else if (path.state === "waiting") detail = `You play ${mid(opp.text)} in week ${week}.`;
    else if (path.match.c) detail = "Win and you climb a rung. Lose and you slide.";
    else detail = nextLabel ? `Win and you’re in the ${nextLabel === "Championship" ? "championship" : nextLabel.toLowerCase()}.` : "Win and you move on.";
  }

  return (
    <section
      aria-label="Your playoff path"
      className={`relative mb-8 overflow-hidden rounded-2xl bg-[#21522c] text-white shadow-[0_18px_40px_-24px_rgba(23,21,15,0.8)]`}
    >
      {/* a football field, white lines on turf, that heats up in the site's black, blue and white under the hand */}
      <HeatMap soft={15} rest={[255, 255, 255]} restOpacity={0.14} className="p-5 sm:p-6">
        <div className="relative flex items-center gap-3">
          <Avatar src={team?.avatar ?? null} name={team?.name ?? "?"} size={44} className="ring-2 ring-white/40" />
          <div className="min-w-0 text-sm text-white/90">
            <div className="font-semibold text-white [overflow-wrap:anywhere]">{team?.name}</div>
            {tone === "ladder" ? "Consolation ladder" : path.state === "done" ? "Final result" : "Still alive"}
          </div>
        </div>
        <h2 className="relative mt-4 font-display text-2xl font-semibold italic leading-tight [overflow-wrap:anywhere]">{headline}</h2>
        {score && score.mine != null && (
          <div className="relative mt-3 flex items-baseline gap-3 font-display text-4xl font-semibold tabular-nums">
            <Flash value={score.mine} className="px-1 -mx-1">{fmtPts(score.mine)}</Flash>
            <span className="text-xl text-white/90">to</span>
            <Flash value={score.theirs} className="px-1 -mx-1 text-white/90">{score.theirs != null ? fmtPts(score.theirs) : "–"}</Flash>
          </div>
        )}
        {score && score.mine != null && (
          // Says the numbers are moving, and which way
          <p className="relative mt-1.5 flex items-center gap-2 text-sm font-semibold text-white/90">
            <span aria-hidden className="h-2 w-2 rounded-full bg-white motion-safe:animate-pulse" />
            Live · Week {score.week}
            {score.theirs != null && score.mine !== score.theirs && (
              <span className="font-normal">
                · {score.mine > score.theirs ? "up" : "down"} {fmtPts(Math.abs(score.mine - score.theirs))}
              </span>
            )}
          </p>
        )}
        <p className="relative mt-3 text-white/90">{detail}</p>
        {score?.opp != null && (
          <Link href={`/team/${score.opp}`} className="relative mt-3 inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">
            Scout {inSentence(name(score.opp))}
          </Link>
        )}
      </HeatMap>
    </section>
  );
}
