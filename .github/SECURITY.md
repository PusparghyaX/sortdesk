# Security

Please don't open a public issue for a security problem.

Use [Report a vulnerability](https://github.com/fournarin/sortdesk/security/advisories/new) instead. Only you and I can
see it. Tell me what you did, what happened, and what someone could do with it. A rough report is fine.

One person looks after this project, so an answer may take a few days. Fixes go to `main`, which is the only version there is.

## Trying things out

Test on your own copy (`make demo`), not on [the online demo](https://sortdesk.onrender.com). Other people are using that
one, and it shares a small free AI quota. Please don't load test it, or send messages to the LINE account to find its limits.

## What is already known

[docs/security.md](../docs/security.md) lists the risks, what is done about each one, and what is still open. If yours is
in the "still open" column, a normal issue or a pull request is fine.

Getting the assistant to say something odd is a normal bug. Getting it to send, write or read something it shouldn't is a
security problem.
