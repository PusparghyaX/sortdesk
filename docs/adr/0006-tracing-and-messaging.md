# 6. Langfuse only for eval runs; an outbox table before LINE

Status: accepted (my call, Dec 2026)

Self-hosted Langfuse is too heavy to keep running on a laptop, so tracing is off by
default and points at Langfuse Cloud during eval runs.

Confirmed staff moves go into an outbox table first. Sending them to LINE through n8n
comes after jobs 1 to 3 pass.

Added later in Dec 2026: n8n now pushes the rows of `app.outbox` to LINE and marks them sent. Each
push carries the same LINE retry key every time, so a crash between the two steps does not send a
message twice.
