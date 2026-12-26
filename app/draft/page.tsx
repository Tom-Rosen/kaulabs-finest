"use client";
import { useState } from "react";
import { Card, ErrorCard, Loading, PageHeader, Segmented } from "@/components/ui";
import { useHistory } from "@/lib/league";
import { DraftReview } from "./draft-review";

/** Every season's draft, graded; the newest first. */
export default function DraftPage() {
  const { seasons, players, error } = useHistory();
  const [year, setYear] = useState<string>();
  if (error) return <ErrorCard error={error} />;
  if (!seasons || !players) return <Loading rows={10} />;
  const season = seasons.find((s) => s.season === year) ?? seasons[0];
  return (
    <>
      <PageHeader title={`The ${season.season} draft, graded`}>Who found value, who reached, and whose picks are already gone.</PageHeader>
      {seasons.length > 1 && (
        <Segmented label="Draft season" display scroll value={season.season} onChange={setYear} options={seasons.map((s) => [s.season, s.season] as const)} className="mb-6" />
      )}
      {season.lastWeek ? <DraftReview season={season} players={players} /> : <Card className="p-6 text-muted">Grades start after week 1. Until then, everybody drafted brilliantly.</Card>}
    </>
  );
}
