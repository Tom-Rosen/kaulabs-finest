# KauLab'sFinest

Read-only companion site for our ESPN fantasy football league: standings, rosters, playoffs, draft grades, trades and all-time records.

The league is private, so `npm run data` reads it from ESPN with a member's cookies and saves it to `public/league.json`. The site is static and only loads that file, plus NFL player details and box scores from the public [Sleeper API](https://docs.sleeper.com). The saved file holds team names, abbreviations, logos and football data; members' names and ESPN IDs are left out.

```sh
npm install
npm run data      # fetch the league (needs the cookies below)
npm run dev       # http://localhost:3000
npm test
npm run build     # static site in out/
```

## ESPN cookies

Reading the league takes two cookies from a league member who is signed in to ESPN: `espn_s2` and `SWID`. Treat them like a password.

1. In Chrome, sign in at fantasy.espn.com and open the league.
2. Open DevTools (Cmd+Option+I, or F12 on Windows) → Application → Cookies → `https://fantasy.espn.com`.
3. Copy the values of `espn_s2` and `SWID` (keep the curly braces) into `.env.local`, which git ignores:
   ```
   ESPN_S2=...
   ESPN_SWID={...}
   ```
4. Run `npm run espn:check`.

If the check starts failing, the cookies have expired; copy fresh ones, here and in the GitHub secrets.

## Each new season

Add the new year and its league ID to `ESPN_LEAGUES` in `lib/config.ts`, even if ESPN kept the same ID, and keep the old lines, so records and rivalries build up. The cookies' owner has to be in every league listed.

## Deploying (GitHub Pages)

1. Push this folder to a GitHub repo on the `main` branch.
2. **Settings → Secrets and variables → Actions**: add `ESPN_S2` and `ESPN_SWID`.
3. **Settings → Pages → Source: GitHub Actions**.

`.github/workflows/deploy.yml` rebuilds on every push, once a day, and a few extra times on game days. The finished site is public to anyone with the link, even though the ESPN league is private.

## "Login"

The first screen asks which team is yours. It isn't real auth: it only tailors the view.
