# 3. LangGraph for the agent, with a pause before any outgoing action

Status: accepted (my call, Dec 2026)

Job 2 has to stop, wait for the shift lead, then carry on. LangGraph's interrupt does
this; every tool that sends or changes something goes behind one.

Rejected: a hand-written tool loop. Shorter at first, but pause-and-resume is the part
most likely to break, and it would have to be built from scratch.

The first version answered from one SQL query. The model was added behind the same graph later
(ADR 4); messages are still fixed sentences, and the pause before queueing has not changed.
