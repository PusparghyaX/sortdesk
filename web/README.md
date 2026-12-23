# web

The page: Next.js 14 (App Router) built from the Tremor dashboard template (see THIRD_PARTY_NOTICES.md), exported to plain files in `out/` and served by the FastAPI app.
Build it with `make web` from the repo root; check types and lint with `make web-check`.
Node runs only in the `web` Docker service.

Where things are in `src/`:

- `app/page.tsx` puts the desk together: the figures, the floor, the truck board and the strip of the shift.
- `components/floor/` is the 3D floor (three.js). `engine.ts` draws it, `figures.ts` and `geometry.ts` make the people, trucks and parcels in code, `model.ts` turns the API's numbers into what stands where. Without WebGL the same five stations are shown as plain figures.
- `components/board/` is the board of leaving and arriving trucks, `components/desk/` the figures, the strip, a station's card and the briefing.
- `components/AgentChat.tsx` and `MovePlan.tsx` are the assistant, `Mascot.tsx` its character.
- `lib/briefing.ts` decides what the assistant brings up by itself and in which order.
- `lib/i18n.tsx` holds every text of the page, in Thai and English.
