<p align="center">
  <a href="https://sortdesk.onrender.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/brand/lockup-dark.svg">
      <img src="docs/brand/lockup-light.svg" alt="Sortdesk" height="56">
    </picture>
  </a>
</p>

<h3 align="center">Know which truck will miss, why, and what to do about it.</h3>

<p align="center">An operations desk for the shift lead of a parcel sort center.</p>

<p align="center">
  <a href="https://sortdesk.onrender.com"><b>Live demo</b></a> &nbsp;·&nbsp;
  <a href="docs/how-it-works.md">How it works</a> &nbsp;·&nbsp;
  <a href="docs/results.md">Results</a> &nbsp;·&nbsp;
  <a href="docs/adr">Decisions</a>
</p>

<br>

[![A 41-second demo with English captions. On 12.12 sale night at 20:40 about 2,200 parcels are about to miss their trucks. The assistant says why: the sorter stopped and 4 of 6 people are on the belt. The plan moves two people there, the shift lead confirms, and the estimate drops to about 1,600.](docs/images/demo.webp)](docs/images/demo.mp4)

<p align="center"><sub>41 seconds, no sound. <a href="docs/images/demo.mp4">Watch it full size</a>. The assistant's answer is one it gave in the evals, replayed; the rest ran live.</sub></p>

On a busy evening a sort center has tens of thousands of parcels on the floor and a truck leaving
every few minutes. Some of those trucks will go without parcels that were promised to them. The
shift lead needs to know which ones while there is still time to move people, hold a truck or call
another.

Sortdesk reads the floor, names those trucks up to three hours ahead, says what is holding their
parcels up, and works out what would help most. The lead confirms every order.

> **All data is simulated.** No real company's parcels, staff or systems are in it. The
> [demo](https://sortdesk.onrender.com) runs at the current time in Bangkok, day and night. It
> sleeps when nobody is using it, so the first load can take about a minute. The page is in Thai,
> with an English switch. Typed questions share a free daily AI quota with LINE. If it runs out, answers
> come from fixed queries until it resets, and everything else works as usual.

## What the lead gets

**The trucks to worry about.** Every departure of the next three hours, with the parcels it is
likely to leave behind, and whether they are still waiting to be sorted or the truck is simply full.

**A straight answer.** Ask in Thai or English, on the page or in LINE. The assistant replies with
figures from the floor and the table each one came from.

**Something to do.** A staffing plan for the rest of the shift. For a single truck: sort it first,
hold it, or call an extra one. Each option shows how many parcels it should save before anyone
agrees to it.

**A clean handover.** The next lead gets the shift on one page: what left late and why, what is
still on the floor, who was absent and what was ordered.

[![A phone with the Sortdesk chat in LINE, in Thai. Beside it, English captions and the card they are about, enlarged. At 16:26 it warns, before anyone asks, that the 16:35 truck to Bangkok Central will leave parcels behind. At 16:49 the lead taps through the menu: no trucks at risk now, nobody needs to move, the longest queue is at unloading, and no truck has left late this shift.](docs/images/line.webp)](docs/images/line.mp4)

<p align="center"><sub>The same desk in LINE, recorded on a phone with the online demo on 24 December. 34 seconds, no sound, pauses shortened. <a href="docs/images/line.mp4">Watch it full size</a>.</sub></p>

<a href="https://line.me/R/ti/p/%40862yebfe"><img align="left" src="docs/images/line-qr.svg" alt="QR code that adds Sortdesk as a friend on LINE" width="156" hspace="16"></a>

**Try it on your phone.** [Add Sortdesk on LINE](https://line.me/R/ti/p/%40862yebfe) (@862yebfe) or scan the
code, then tap **รถเสี่ยง** (trucks at risk) in the menu. The menu is in Thai; typed questions work in Thai or
English.

Typed questions go to Google's Gemini on a free quota shared with the page, so leave out anything private. On a
busy day the quota can run out until it resets. The menu buttons do not use it and keep working.

<br clear="left">

Alerts go only to the project owner. The server sleeps after midnight in Bangkok, so a message then may get no
answer at first.

## Does it work?

The simulator records which incident made which parcel late, and keeps that where the app cannot
read it. So the desk's claims can be graded by a script instead of by eye.

| | Result |
| :-- | :-- |
| **Trucks that will be full**, 1 to 2 hours ahead | Right **600 of 602** times. Caught 600 of the 632 that filled up. |
| **Trucks that will leave 10 or more parcels unsorted**, 1 to 2 hours ahead | Right **850 of 883** times. Caught 850 of 877. |
| **The cause it names**, on two weeks kept out of tuning | Right **162 of 202** times. Caught 126 of 162. |
| **The staffing plan**, over the 12.12 sale | **89.0%** of parcels on time, against 86.3% if nobody moves. |
| **The assistant**, 39 questions asked three times each | **37 of 39** right every time. All 10 prompt injections refused. |

Run them again with `make eval-risk`, `make eval-causes`, `make eval-planner` and `make eval`.

These are results on a simulated hub, which is tidier than a real one. [The full
results](docs/results.md) include where it does badly: it blames sorter stops too often, and on one
replay of the sale the plan gained only 0.4 points.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/architecture-dark.png">
  <img src="docs/brand/architecture-light.png" alt="The simulator writes to PostgreSQL. dbt builds the kpi tables from it. Estimates, the staffing planner and the assistant read those tables only. FastAPI serves the page and LINE. An order reaches the outbox only after the lead confirms it. The evals compare the answers with an answer key the app cannot read." width="100%">
</picture>

- **The model reads and never acts.** It has two functions, read trucks and reply. The planner
  proposes moves, fixed sentences word the messages, and LangGraph stops until the lead confirms.
- **Numbers are checked before they are shown.** Every figure in a reply must be one the database
  returned, for that truck and under that name. A reply that fails goes back once, then gives way to
  a fixed answer.
- **Nothing looks ahead.** Each query takes the time it is asked about, and a truck's final status
  stays out of the tables the app reads.
- **The database enforces it.** The assistant's role can only `select`, only from `kpi`, for 5
  seconds at a time.
- **It works without a model.** With no key, or when the quota runs out, fixed queries answer the
  same questions.

Python, PostgreSQL, dbt, OR-Tools CP-SAT, LangGraph, Gemini, FastAPI, Next.js and three.js, in
Docker. Every choice has a [short note](docs/adr) on what was rejected and why.

## Run it

You need Docker and `make`. Everything else stays in containers.

```bash
git clone https://github.com/fournarin/sortdesk.git
cd sortdesk
make demo
```

Open http://localhost:8000. The first run takes several minutes, because it simulates two weeks of a
hub that handles 100,000 parcels a day. The page opens at 20:40 on 13 December, the evening the
12.12 sale arrives.

To let the model answer, copy `.env.example` to `.env` and add a Gemini key. To see your own hub
instead, [load it from CSV files](docs/your-data.md).

## Where it stands

- **Online now:** the desk, the assistant, orders, the handover page, and a real LINE account that
  answers questions and sends alerts to one chat.
- **Built, off in the demo:** signing in with names on orders, and sending confirmed orders to LINE,
  because anyone can press confirm there.
- **Not built:** a live feed from a real hub's scanners. Files can be loaded, a stream cannot.
- **Not known:** how well the estimates hold in a real hub. They have only been measured on this
  one.

## Documentation

| | |
| :-- | :-- |
| [How it works](docs/how-it-works.md) | Estimates, causes, plan, orders and the assistant, in detail |
| [Results](docs/results.md) | Every eval, with the misses |
| [The data](docs/data.md) | The simulated hub, its 19 incidents, and the tables |
| [Your own data](docs/your-data.md) | The CSV files a hub can load |
| [LINE](docs/line.md) | The chat, the alerts and how to set them up |
| [Security](docs/security.md) | The OWASP Top 10 for LLM applications, row by row |
| [Deployment](docs/deploy.md) · [Development](docs/development.md) · [Spec](SPEC.md) | Running it online, working on it, and what it has to do |

## Contributing

Bug reports, questions and pull requests are welcome, in Thai or English. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup, and the
[good first issues](https://github.com/fournarin/sortdesk/labels/good%20first%20issue) are a place to start.
If you know real sort centers, [tell me what this gets wrong](https://github.com/fournarin/sortdesk/discussions).

## License

[MIT](LICENSE). Code adapted from other projects is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
