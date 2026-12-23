# 7. Commit straight to main, CI on every push

Status: accepted (my call, Dec 2026)

One person works on this repo, so pull requests would only add steps. CI runs lint,
types, the dbt build and all tests on every push. Switch to pull requests when someone
else starts contributing.

Changed 22 Dec 2026: every merge to `main` now deploys the online demo, so changes go through a pull
request and are merged once CI is green.
