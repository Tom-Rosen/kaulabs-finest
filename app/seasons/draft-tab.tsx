"use client";
import { Card, ManagerTag, PosChip, TeamLogo } from "@/components/ui";
import { useHistory } from "@/lib/league";
import { useSeasons, type DraftPick, type Players } from "@/lib/data";
import type { SeasonInput } from "@/lib/stats";
import { pickLabel } from "@/lib/format";

const PREVIEW = 8; // picks shown per team before "show all" on long drafts

/** Every team's haul from one season's draft, teams ordered by their first pick. */
export function DraftBoard({ season, players }: { season: SeasonInput; players: Players }) {
  const { data } = useSeasons();
  const draft = data?.seasons.find((s) => s.league.season === season.season)?.draft;
  const { who, myOwner } = useHistory();
  if (!draft?.picks.length) return <Card className="p-6 text-muted">No draft yet for {season.season}.</Card>;

  const { picks } = draft;
  const perRound = picks.filter((p) => p.round === 1).length || season.owner.size;
  const byTeam = new Map<number, DraftPick[]>();
  for (const p of [...picks].sort((a, b) => a.pick_no - b.pick_no)) byTeam.set(p.roster_id, [...(byTeam.get(p.roster_id) ?? []), p]);
  const teams = [...byTeam].sort((a, b) => a[1][0].pick_no - b[1][0].pick_no);
  const label = (p: DraftPick) => pickLabel(p.round, p.pick_no, perRound);
  const row = (p: DraftPick) => {
    const name = players[p.player_id]?.n ?? "Unknown player";
    return (
      <li key={p.pick_no} className="flex items-center gap-3 py-2">
        <span className="w-10 shrink-0 font-semibold tabular-nums text-muted">{label(p)}</span>
        <PosChip pos={players[p.player_id]?.p ?? "?"} />
        <TeamLogo team={players[p.player_id]?.t} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{name}</div>
        </div>
        <span className="shrink-0 text-xs text-muted">{players[p.player_id]?.t ?? "FA"}</span>
      </li>
    );
  };

  return (
    <section>
      <p className="mb-4 text-sm text-muted">
        {draft.rounds}-round {draft.type} draft, {picks.length} picks. Teams are in the order they first picked.
      </p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 [&>*]:min-w-0">
        {teams.map(([rid, list]) => {
          const owner = season.owner.get(rid) ?? "";
          const shown = list.slice(0, PREVIEW);
          const rest = list.slice(PREVIEW);
          return (
            <Card key={rid} className={`p-4 sm:p-5 ${myOwner && owner === myOwner ? "ring-2 ring-gold" : ""}`}>
              <div className="flex items-center justify-between gap-3 border-b border-ink/80 pb-2">
                <ManagerTag m={who(owner)} size={28} className="font-display text-lg italic" />
                <span className="shrink-0 text-xs text-muted">
                  {list.length} {list.length === 1 ? "pick" : "picks"}
                </span>
              </div>
              <ol className="divide-y divide-rule text-sm">{shown.map(row)}</ol>
              {rest.length > 0 && (
                <details className="group">
                  <summary className="flex min-h-11 cursor-pointer items-center gap-1 text-sm font-semibold">
                    <span aria-hidden className="transition group-open:rotate-90">›</span> Show the other {rest.length}
                  </summary>
                  <ol className="divide-y divide-rule text-sm">{rest.map(row)}</ol>
                </details>
              )}
            </Card>
          );
        })}
      </div>
    </section>
  );
}
