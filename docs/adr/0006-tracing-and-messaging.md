# 6. Langfuse only for eval runs; an outbox table before LINE

Status: accepted (my call, Dec 2026)

Self-hosted Langfuse is too heavy to keep running on a laptop, so tracing is off by
default and points at Langfuse Cloud during eval runs.

Confirmed staff moves go into an outbox table first. Sending them to LINE through n8n
comes after jobs 1 to 3 pass.

Not built: the evals run without Langfuse. `evals/run.py` keeps every trial's text, sources and rejected
replies in `evals/results-<model>.json`, which has been enough to read a failure.

Added later in Dec 2026: n8n now pushes the rows of `app.outbox` to LINE and marks them sent. Each
push carries the same LINE retry key every time, so a crash between the two steps does not send a
message twice.

Changed 22 Dec 2026: the online demo answers LINE itself (`/api/line/webhook`) instead of through
n8n. On Render's free plan (512 MB, a tenth of a CPU) n8n 2.50 took about eight minutes to start and
then ran out of memory about a minute later, so LINE's calls failed. n8n still does the pushes and the
schedules in `make line`, where it has the memory it needs.
