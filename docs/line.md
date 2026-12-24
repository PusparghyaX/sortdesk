# LINE

The same agent answers in LINE, and LINE gets a card when trucks start to run late, the messages the
lead confirms on the board and a report after each shift. On your machine n8n sits
between them: it checks that each request really comes from LINE, asks sortdesk, and sends
the answer back. The online demo does without n8n: sortdesk answers LINE itself, and
while it is awake it looks every 20 minutes for news worth a message.

```
online:  LINE ── POST /api/line/webhook ──▶ sortdesk ──▶ agent
                    checks x-line-signature, then replies through LINE's API
         sortdesk, every 20 min while awake ── looks for news
                    └── push ──▶ the chat in LINE_ALERT_TO, only when something is new

LINE ── webhook ──▶ n8n "sortdesk · LINE chat" ── POST /api/line/event ──▶ sortdesk ──▶ agent
                    checks x-line-signature                ◀── LINE messages
                    └── reply ──▶ LINE

n8n "sortdesk · LINE alerts", every 15 min ── GET /api/line/alerts ──▶ sortdesk
                    └── push ──▶ the chat in LINE_ALERT_TO

n8n "sortdesk · LINE confirmed messages", every minute ── GET /api/line/outbox ──▶ sortdesk
                    ├── push ──▶ the chat in LINE_ALERT_TO
                    └── POST /api/line/outbox/<id>/sent ──▶ sortdesk

n8n "sortdesk · LINE shift report", after 07:00, 15:00 and 23:00 ── GET /api/line/summary ──▶ sortdesk
                    └── push ──▶ the chat in LINE_ALERT_TO
```

- **Chat.** Questions are read by the same step as on the page ([`question.py`](../app/sortdesk_app/question.py)),
  so both understand the same words. In a one-to-one chat every message is a question. In a group the bot answers only
  when someone mentions it or starts with `/`, so it stays out of the team's own talk. The
  answer comes as a card: the reply, what it was read from, and a button to the board. `วิธีใช้`
  (`help`) says how to ask, `ไอดี` (`id`) gives the chat's ID.
- **Menu.** Five buttons under the chat: trucks at risk, who to move, the queues, the shift so far
  and the board. They send words a person could also type, and the cards come from fixed queries and
  the planner, so they use none of the model's limits. The app sets the menu when it starts
  ([`line_menu.py`](../app/sortdesk_app/line_menu.py)). The profile picture and the cover are in
  [`docs/brand/line`](brand/line).
- **Alerts.** Each truck at most once a day, between 08:00 and 22:00 Bangkok time, at most six
  pushes a day and 25 minutes apart, five trucks per card. LINE's free plan in Thailand
  includes 300 pushed messages a month. A push counts
  [once for every person it reaches](https://developers.line.biz/en/docs/messaging-api/pricing/), so one card to a
  group of five uses five of them, however many bubbles it has. Replies are free. The n8n workflow does not
  count the people, so give it a chat with one person or a larger plan.
- **Alerts online.** [`line_push.py`](../app/sortdesk_app/line_push.py) sends a card when trucks newly look
  late or full by ten parcels or more (with the cause and who to move), when the sorter has stopped for 5 minutes and
  when it runs again (with the trucks at risk by then), and after each shift. To one person at most six alerts and
  three reports a day, which stays under 300 a month. For a group it asks LINE how many people are in it and sends
  fewer: three alerts and one report a day to two people, one alert a day from five on. Above nine people even that
  can pass 300, and LINE then refuses pushes until the next month; set `LINE_MESSAGES_A_MONTH` to what a larger plan
  includes. Alerts go out only between 08:00 and 22:00; the 23:00 report may come with the first check of the morning. What was sent is kept in `app.outbox`, so nothing is sent
  twice. The check can be up to 20 minutes behind. A free service sleeps after 15 minutes without a
  request and the checks stop with it, so something has to keep it awake
  ([deploy.md](deploy.md)). It is off until
  `LINE_ALERT_TO` is set, and moves confirmed on the public board are never pushed.
- **Confirmed messages.** What the lead confirms on the board is pushed word for word within a
  minute, at most ten a day. n8n can only send rows of `app.outbox`. Each push carries the same retry
  key every time, so LINE drops a repeat if n8n stopped before marking the row as sent. A message
  not sent within 12 hours is dropped. `LINE_SEND_CONFIRMED=0` turns this off, which the public demo
  does because anyone can press confirm there.
- **Shift report.** The end-of-shift summary as one card after each change of shift.
  `LINE_SHIFT_REPORT=0` turns it off.
- **What it can't do.** LINE never approves a move: a draft that waits for the lead stays on the board.
- **Limits.** `/api/line/webhook` answers only LINE: it compares LINE's signature (HMAC-SHA256 of
  the raw body with the channel secret) before anything else and answers 401 to a request that
  doesn't match, as n8n does. The other `/api/line` endpoints answer only n8n, which sends
  `SORTDESK_BOT_TOKEN`. Questions from LINE share the page's model limits, counted per LINE user.
- **Clock.** LINE answers for the same moment as the page: the real time on the online demo, and the
  evening of 13 Dec at 20:40 on your machine unless `SORTDESK_CLOCK` is set.

The workflows are JSON in [`integrations/n8n/workflows`](../integrations/n8n/workflows), loaded
into n8n when it starts. A workflow is loaded again only when its file changes, so the alerts
remember what they already sent. Edits made in the n8n editor are replaced when the file
changes; change the file instead.

## Setting up the LINE side

1. Create a LINE Official Account (free plan) at
   [LINE Official Account Manager](https://manager.line.biz/), then in its settings turn on
   the Messaging API and pick a provider. That creates the channel; the LINE Developers
   Console no longer creates one directly.
2. In the [LINE Developers Console](https://developers.line.biz/console/), open the channel,
   copy the **Channel secret** (Basic settings) and issue a **Channel
   access token (long-lived)** (Messaging API). They go in `.env` locally, or in the
   service's Environment on Render, never in the repository.
3. On the Messaging API tab, set the **Webhook URL** to `https://<n8n address>/webhook/line`, or
   online to `https://<sortdesk address>/api/line/webhook`,
   and press **Verify**. Turn on **Use webhook** and **Webhook redelivery** (a message that
   arrives while the free service is waking is then sent again).
4. In the LINE Official Account Manager, under response settings, turn off the auto-reply
   messages, write a greeting of your own (LINE sends it itself, so it comes even while a free
   server is waking up), and allow the account to join group chats if the team will use one.
5. Add the bot as a friend with the QR code on the Messaging API tab, or invite it to the
   group. Send `ไอดี` and put the answer in `LINE_ALERT_TO`. Without it the chat works and
   nothing is pushed.

## On this machine

Put the LINE values and a `SORTDESK_BOT_TOKEN` (`openssl rand -hex 32`) in `.env` (see
`.env.example`), then:

```bash
make line
```

It starts the app, n8n on http://localhost:5678 and a Cloudflare quick tunnel, then prints
the webhook URL for step 3. The tunnel gets a new address every time it starts, so paste it
again after a restart.

## Online

In the `sortdesk` service on Render, add `LINE_CHANNEL_SECRET` and `LINE_CHANNEL_ACCESS_TOKEN`
to its Environment. The webhook is then at `/api/line/webhook`; without the two keys it answers 404.
For the alerts, send the bot `ไอดี` and put the answer in `LINE_ALERT_TO`; take it away to stop them.
LINE's Verify button gives up after a few seconds, so open the demo first if it is asleep. The first
question after a quiet spell also waits about a minute for the service to wake.

n8n does not run online, because it needs more than the 512 MB of a free service. In a test container of that size it ran out of
memory about a minute after it started.

## The n8n editor

Nobody can take over the n8n editor by opening it first: the image sets the owner itself.
To sign in, set `SORTDESK_N8N_OWNER_EMAIL` and `SORTDESK_N8N_OWNER_PASSWORD`; without them the
owner gets a random password and only the workflows run.

The chat workflow started from the n8n template
[LINE Message API push message and reply](https://n8n.io/workflows/2733) by darrell_tw, which
wires a webhook to LINE's reply and push APIs with HTTP Request nodes. sortdesk added the
signature check, the typing indicator, the group rules, the busy reply, the alerts, the confirmed
messages and the shift report.
