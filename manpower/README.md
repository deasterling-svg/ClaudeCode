# CrewCast: electrical manpower planning

A web app for electrical subcontractors. It shows the schedule, the crews and each crew member's
availability, and forecasts manpower by week, month, quarter or year, so you can answer
questions like *"In December 2027, can I put a crew of 8 on a new job, or do I need to hire?"*

## What's in v1

| Screen | What it does |
|---|---|
| **Dashboard** | This week's headcount, utilisation, free people and pending requests. Shows 18 months of people needed vs. available, hire flags, slow-season flags and the "Can I staff it?" check. |
| **Schedule board** | People × weeks, grouped by crew, skill or project. Click a cell to assign. Foremen and supers can split their week across jobs (60% / 40%). Over-booking shows red, free weeks grey. Also assigns a whole crew in one step. |
| **Forecast** | Needed vs. available by week, month, quarter or year, for each skill level or project. Pipeline bids (orange) and what-if scenarios (green) can be switched on or off, and bids can be weighted by win %. Planned hires and pending time off are toggles. Chart and table views, plus a skill × period gap grid. |
| **Projects & bids** | Project → Phase (with cost code) → Task. Each phase holds man-hours by skill level. A new bid can generate the standard electrical phases from total estimate hours and a crew mix. Each project shows weekly staffing, needed vs. assigned. |
| **Crew & people** | Roster with skill levels and crews (people move freely between them), planned hires, end dates and each person's time off. |
| **Time off** | The office approves or denies crew requests. Approved time off reduces capacity in the forecast. |
| **Crew member view** | Choose a crew member in "Viewing as" (bottom left) to see the phone-sized view: my schedule, request time off, my requests. |
| **Settings** | Each company defines its own skill levels, availability types (whether a type reduces capacity, whether it needs approval), work week and hours per day. |

### How the forecast works

* **Demand:** each phase's man-hours per skill level are spread evenly over the phase's working days. Awarded work counts in full. Pipeline bids count × win % when weighting is on. Scenarios count in full.
* **Supply:** each person's working days within their employment dates, minus approved time off whose type reduces capacity, × hours per day.
* **People:** hours ÷ (work days in the period × hours per day), i.e. full-time equivalents.
* **Flags:** *short* when demand exceeds supply by more than ¼ person. *Surplus* when at least one person and more than the threshold (default 20%) of supply would sit idle.

## Run it

```bash
cd manpower
npm install
npm run dev      # http://localhost:5173
npm test         # forecast unit tests
npm run build    # static site in manpower/dist
```

## Deploy to Netlify

`netlify.toml` at the repo root already points Netlify at this folder (base `manpower`, publish `dist`).
In Netlify: **Add new site → Import from Git →** choose this repo and branch, then deploy. No settings are needed.
Any static host works (Vercel, Cloudflare Pages); serve `manpower/dist`.

## Current limits (v1 preview)

* **Data lives in the viewer's browser** (localStorage), with export and import as JSON. The demo data's dates are relative to today.
* **No sign-in yet.** The "Viewing as" switcher stands in for logins.

## Next step: real multi-user

`supabase/schema.sql` is the multi-tenant database: one company per electrical sub, row-level security,
and crew members limited to their own assignments and time-off requests. To switch over:
1. Create a Supabase project and run the schema.
2. Replace `load`/`update` in `src/store.tsx` with Supabase queries. The types in `src/types.ts` mirror the tables.
3. Add email or magic-link sign-in and invite crew by email or phone.
4. Add a trigger so that crew-created requests for types needing approval are always `pending`.

Later: certifications with expiry dates, apprentice-to-journeyman ratio checks, importing estimates
and GC schedules (the repo's `frontend/` Schedule Trade Filter already parses GC schedules),
notifications, and integrations.
