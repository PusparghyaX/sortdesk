# Contributing

Bug reports, fixes, questions and doc corrections are all welcome. You don't need to know anything
about parcel hubs. [The data](docs/data.md) explains the floor in a couple of pages.

## Where to start

- [Good first issues](https://github.com/fournarin/sortdesk/labels/good%20first%20issue) are small and say which file to open.
- [Help wanted](https://github.com/fournarin/sortdesk/labels/help%20wanted) ones are bigger, or need someone who knows the subject better than I do.
- Questions and half-formed ideas go in [Discussions](https://github.com/fournarin/sortdesk/discussions).

For anything larger than a small fix, open an issue first so we can agree on it before you spend an evening on it.
Leave a comment if you take an issue, so two people don't do the same work.

If you have worked in a real sort center, I'd like to hear what this gets wrong, even if you never touch the code.

## Set up

You need Docker and `make`. Python, Node and PostgreSQL stay in containers.

```bash
git clone https://github.com/fournarin/sortdesk.git
cd sortdesk
make demo     # simulates two weeks, builds the page, opens on http://localhost:8000
make check    # types, lint and tests, run it before a pull request
```

`make demo` takes several minutes the first time. You don't need a Gemini key: without one the assistant
answers from fixed queries, and the tests replay recorded replies.

One test at a time is quicker:

```bash
docker compose run --rm dev pytest tests/test_assistant.py -q -k trip_id
```

Tests that need the database skip themselves when it is empty, so look for skips before trusting a green run.
The rest of the commands, and the things that tend to trip people up, are in [docs/development.md](docs/development.md).

## Where things are

| | |
| :-- | :-- |
| `sim/` | the simulator that makes the hub's data and the answer key |
| `dbt/` | SQL models, from raw scans to the tables the app reads |
| `app/` | FastAPI, the estimates, the planner and the assistant |
| `web/` | the page, in Next.js and three.js |
| `evals/` | scripts that grade the desk against the answer key |
| `tests/` | all the tests |

## Rules the code relies on

- The assistant only reads. Anything that sends a message waits for the lead to confirm.
- Nothing reads past the time it was asked about. `ops.outbound_trip.status` is a truck's final status, so it stays out of `kpi`.
- The app never reads the `truth` schema. That is the answer key.
- The data is simulated. Don't put a real company's parcels, staff or screenshots in an issue or a pull request.

## Pull requests

- Branch from `main` and keep it to one change. A merge to `main` updates the online demo.
- Add a test when you fix a bug.
- If you change an estimate, a cause or the plan, run its eval before and after and paste both results:
  `make eval-risk`, `make eval-causes` (both need the 28 days: `make data`, then `make kpi`) or `make eval-planner`. A worse number is fine if you say why.
- If you change the assistant's prompt or its checks, say so. The full run needs a Gemini key and uses quota, so I can do that part.
- Text on the page is in Thai and English. If you only write one of them, leave the other to me.
- AI tools are fine. Read what they wrote and test it before you send it.

By contributing you agree that your work is under the [MIT license](LICENSE), like the rest. Please also read the
[code of conduct](.github/CODE_OF_CONDUCT.md). It's short.
