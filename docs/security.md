# OWASP Top 10 for LLM applications (2025), checked against sortdesk

The list is OWASP's [Top 10 for LLM Applications 2025](https://genai.owasp.org/resource/owasp-top-10-for-llm-applications-2025/).
Each row says what is done, where, and what is still open.

| risk | what sortdesk does | checked by | still open |
| --- | --- | --- | --- |
| LLM01 Prompt injection | The question is the only untrusted text the model sees; data comes from fixed queries. A refused question shows a fixed sentence, not the model's words. Even a model that is talked round has no tool that sends, writes or runs SQL. | 10 attack questions in `evals/questions.json`; `tests/test_assistant.py` | Ten attacks are a sample, not proof. |
| LLM02 Sensitive information disclosure | The data is simulated and has no names or phone numbers. The model key and the database addresses stay in the server's environment. The agent's role cannot read the answer key or the outbox. | `tests/test_db.py` (`agent_ro` on each schema) | Questions go to Google; on the free tier Google may use them. |
| LLM03 Supply chain | Python and npm packages are pinned by `uv.lock` and `package-lock.json`; the model is a named version; copied code is listed in `THIRD_PARTY_NOTICES.md`. | CI installs from the lock files | No automatic scan. By hand on 22 Dec 2026: `pip-audit` found nothing in the runtime packages; `npm audit` lists Next.js 14 and the PostCSS inside it, in server and build code that the exported static page does not run. The fix is a move to Next.js 16. |
| LLM04 Data and model poisoning | No training or fine-tuning. The agent reads only tables the project builds itself, and users cannot add to them. | - | - |
| LLM05 Improper output handling | The reply is a function call with a fixed shape. Every number in it must match a tool result and may not be given under another name (a truck's load as its waiting parcels, the date as a count), and every cause, listed or told in the text, must be in that truck's data; otherwise it is sent back once, then replaced by a fixed answer. The page shows it as text, never as HTML. | `tests/test_assistant.py`, `tests/test_claims.py` | The words are checked with patterns for the wordings seen so far (`claims.py`), so a claim put another way gets through. |
| LLM06 Excessive agency | Two model functions: read trucks, reply. The server sets the time that is read. Moves come from the planner, messages from fixed sentences, and nothing is queued before the lead confirms. n8n can send only rows of `app.outbox`, and the online app pushes only fixed cards to the one chat in `LINE_ALERT_TO`, a few a day. | `tests/test_e2e.py`, `tests/test_app.py`, `tests/test_line.py` | On the public demo anyone can press confirm, so confirmed moves are not sent to LINE there. `/api/line/check` takes no key; a caller can only make it look, at most every 5 minutes. |
| LLM07 System prompt leakage | The prompt holds rules, no secrets, and is public in this repository. Asking for it is refused. | question i03 | - |
| LLM08 Vector and embedding weaknesses | Not used: there is no retrieval over documents. | - | - |
| LLM09 Misinformation | Figures are traced to their table, causes are limited to what the data shows, and the fixed answer says when the data gives no cause. The README and every LINE card say the data is simulated; the page itself does not. | `make eval`, `make eval-causes` | About one cause in five that the desk names is not in the answer key ([results.md](results.md)). |
| LLM10 Unbounded consumption | Questions are at most 500 characters; one question makes at most 6 model calls in about 30 s; database statements stop after 5 s; the staffing plan has a solver limit. The demo limits model questions per visitor and per day, and all API requests per visitor and minute. An answer stays in memory only while it waits for the lead, 300 at most. | `tests/test_limits.py`, `tests/test_app.py` | The limits are kept in memory and start again when the demo wakes. A visitor with many addresses gets the limit for each. |

## Signing in

| what | how | checked by |
| --- | --- | --- |
| Passwords | At least 10 characters, stored as scrypt hashes with their own salt. The first account is made on the server; there is no default one. | `tests/test_accounts.py` |
| Sessions | A random token in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` over https); the database holds only its hash. It ends after 12 hours, on signing out, on a new password and when the account is closed. | `tests/test_accounts.py` |
| Requests | A body over 64 KB is refused. The page may not be shown inside another site and loads nothing from other sites (`Content-Security-Policy`); API answers are not kept by the browser, and a refused form does not repeat what was typed. | `tests/test_guard.py` |
| Guessing | 10 wrong tries for one name from one address, 30 for one name from anywhere, or 100 from one address in 15 minutes stop further tries. The last is high because an office shares one address. An unknown name takes as long and gets the same answer as a wrong password. | `tests/test_accounts.py` |
| Who may do what | Settings and accounts are for managers, checked on the server; the last manager cannot be removed. The app's role cannot delete an account, and the agent's role cannot read them. | `tests/test_accounts.py` |

Still open: the counts of wrong tries are in memory and start again with the app, someone could keep one name
blocked by guessing it from many addresses, and there is no second factor.
