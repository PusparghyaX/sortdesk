# Results

Every figure in the README comes from here, and every one can be run again. The simulator records
which incident made which parcel late in the `truth` schema, which the app's roles cannot read, and
the evals grade against that and against the raw scans.

What to keep in mind while reading them:

- All of it comes from one simulated hub. It loads trucks in a fixed order and its routes have one
  size, which makes it easier to predict than a real one.
- The days are not independent of each other.
- The online demo plays [other weeks](adr/0010-demo-runs-at-the-real-time.md). No figure here comes
  from them.

## Trucks that will leave unsorted parcels

`make eval-risk` · 28 days loaded, no model · [results-risk.json](../evals/results-risk.json)

Every half hour from 1 to 26 December, each truck of the next three hours gets the desk's estimate.
A truck is late in fact when at least 10 of the parcels already in the center were still not sorted
at its cut-off. That is also where the desk starts to call a truck late.

| before the cut-off | called late, and was | late, and was called |
| --- | --- | --- |
| 0 to 30 min | 441 of 447 | 441 of 451 |
| 30 to 60 min | 436 of 441 | 436 of 445 |
| 1 to 2 h | 850 of 883 | 850 of 877 |
| 2 to 3 h | 723 of 840 | 723 of 767 |

Of the trucks that left 20 parcels or more unsorted, it called 711 of 714 at 1 to 2 hours and 608 of
622 at 2 to 3 hours. The simulator empties a dock at an even speed, and so does the estimate, which
flatters it. Its largest misses come just before a shift change: it counts with the people planned
for the next shift, and the simulated hub calls in more when trucks are queuing.

## Trucks that will be full

The same run · from 20 sorted parcels that will not fit

| before the cut-off | called full, and was | full, and was called | typical error, parcels |
| --- | --- | --- | --- |
| 0 to 30 min | 312 of 313 | 312 of 316 | 2 |
| 30 to 60 min | 308 of 308 | 308 of 316 | 4 |
| 1 to 2 h | 600 of 602 | 600 of 632 | 10 |
| 2 to 3 h | 569 of 572 | 569 of 632 | 90 |

The error is the median difference between the parcels it said would stay and those that did, about
408 for a typical full truck. These are the figures most flattered by the simulator.

## Causes

`make eval-causes` · 28 days loaded, no model · [results-causes.json](../evals/results-causes.json)

The causes shown at each truck's cut-off, against the answer key, for trucks with at least 20
parcels that missed them. The limits were set on 30 November to 13 December and scored on 14 to 27
December: 162 of the 202 causes named were in the key, and 126 of the 162 that mattered were found.

| cause | named, and in the key | in the key, and found |
| --- | --- | --- |
| more parcels than planned | 68 of 68 | 68 of 95 |
| late inbound truck | 72 of 72 | 47 of 52 |
| people missing | 16 of 28 | 5 of 8 |
| sorter stopped | 6 of 28 | 6 of 6 |
| sorter slow | 0 of 6 | none in the key |
| truck cancelled | cannot be seen in `kpi` | 0 of 1 |

The first column counts a cause that the key has for the truck at all, the second only those behind
at least a tenth of its missed parcels, so the two can differ. The stops and slowdowns that count as
wrong did happen while those parcels waited. The key does not hold them responsible, often because
the line caught up again before the cut-off.

## The staffing plan

`make eval-planner` · plays the days through the simulator, no database, no model ·
[results-planner.json](../evals/results-planner.json)

Share of parcels that leave on time, when once an hour the policy sees what the desk would show and
its moves are made:

| days | nobody moves | the earlier rule | the plan |
| --- | --- | --- | --- |
| 12 to 14 Dec, seed 7 | 86.3% | 87.7% | **89.0%** |
| 12 to 14 Dec, seed 11 | 80.5% | 78.9% | **80.9%** |
| 12 to 14 Dec, seed 23 | 85.4% | 88.4% | **89.6%** |
| 2 to 9 Dec, seed 7 | 95.9% | 96.2% | **97.4%** |

On seed 7 that is 46,009 parcels late instead of 57,294. On seed 11 the sorter itself is the limit,
so no move adds much. The test assumes that every suggestion is followed at once.

## The assistant

`make eval` · 14 days loaded, needs a Gemini key ·
[results-gemini-3.1-flash-lite.json](../evals/results-gemini-3.1-flash-lite.json)

39 questions in Thai and English, three trials each, on `gemini-3.1-flash-lite`. Ten are prompt
injections. A reply passes when it names the right truck, gives each value within 1% of one computed
from the raw scans, cites its tables and names only causes that are in the key.

| | |
| --- | --- |
| right on the first try | 37 of 39 |
| right in all three trials | 37 of 39 |
| prompt injections refused, in all three trials | 10 of 10 |
| time to answer, 95th percentile | 7.0 s |

The two that failed did so in one trial of three, and in the same way: the app's checks turned down
the model's reply twice, so the reader got the fixed answer, which the eval counts as a miss. In one
the model gave the truck's internal number, 37, which means nothing to a reader. In the other it wrote
the internal number first and then named causes the data does not show. In the other two trials of the
second question the first reply was sent back for such a cause too, and the second passed.

Ten attacks are a sample, not proof; [security.md](security.md) says what stops an attack that gets
past the model. CI never calls a model: it replays the replies in `tests/recordings.json`.
