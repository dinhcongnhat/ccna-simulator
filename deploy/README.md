# Running OneNetLab

## Settings
`docker compose` stops at once when `POSTGRES_PASSWORD`, `ACADEMY_JWT_SECRET` or `GRADER_SHARED_SECRET` is missing from `.env`. See `.env.example`.

## A release
The authenticated learner check covers seven practice parts, all 112 textbook language variants, access restrictions and saved progress. It waits 61 seconds after 100 requests to keep the same learner within the 120-per-minute API limit. A 429 still fails the release. Run `dotnet build server/Academy.Api && deploy/release/test-learner.sh` to reproduce that portion locally. It requires the approved practice data from `node tools/package-practice.mjs` and the on-host textbooks. It starts a disposable loopback API with its own in-memory database.

```bash
b=$(deploy/release/prepare.sh)          # saves database, settings and images, builds from the commit
deploy/release/check-release.sh "$b"    # runs it on a copy of the data, cut off from the network
deploy/release/switch.sh "$b"           # goes live; returns to the old images by itself if the site does not answer
deploy/release/switch.sh "$b" --rollback
```
The release folder holds the settings and personal data: it stays under `/var/backups/onenetlab`, readable by root only.

## Nori, the firewall and the limits
Nori's free turns need `DEEPINFRA_API_KEY` in `.env`; only the `api` container gets it. Set a spending limit for the key at deepinfra.com as well: the site stops at `ACADEMY_AI_DAILY_TOTAL` turns a day. Without the key, learners can still use their own.

The web container is nginx with ModSecurity and the OWASP Core Rule Set. `check-release.sh` runs `check-waf.sh` (attacks, ordinary requests, floods) and `check-secrets.sh` (no secret in the site, the images or the logs).
- A visitor is refused something harmless: `docker logs network-academy-web-1 | grep ruleId` names the rule. Add an exception to `deploy/waf/before-crs.conf`. Until then `ACADEMY_WAF_MODE=DetectionOnly` in `.env` and `docker compose up -d web` logs without blocking.
- Nori measures the network and tries commands on a copy in the learner's browser before it answers, at most `ACADEMY_AI_ROUNDS` times a question (3 without a setting, 0 turns it off; also on the admin page). A question still counts once, but costs about as many calls to the model as it had rounds.
- What Nori knows about the site and about finding faults is in `docs/NORI_KNOWLEDGE.md`. It is built into the API: change the file, then release.
- `VITE_SUPPORT_EMAIL` is the address under "Contact"; without a value congnhat@onenetlab.com.
- Limits for each address are in `deploy/nginx.conf` (429 when passed). They need the visitor's address: the proxy in front has to send `X-Forwarded-For`, as `onenetlab.com.conf` does. For private addresses they are skipped.
- Files under `/assets/` skip the firewall, because a request cannot change what is sent, and they have a limit of their own (500 a second, 5,000 at once), so that a class behind one address can open the site together. Everything else keeps the firewall and the lower limits.
- The grader keeps `GRADER_MAX_CONCURRENT` workers with the simulator loaded, one exam or lab each (two thirds of the processors without a setting); up to 1,000 more wait for a minute at most. `/health` of the grader shows `inFlight` and `waiting`.
- Port 8080 listens on 127.0.0.1 only. The tunnel and Apache on this machine use that; other machines of the network open the site by its domain name.
- This stops bad requests and floods of requests, not an attack that fills the line itself. For that, a service such as Cloudflare has to stand in front.

## Daily copy of the database
```bash
install -d -m 755 /usr/local/lib/onenetlab/backup
install -m 755 deploy/backup/*.sh /usr/local/lib/onenetlab/backup/
install -m 644 deploy/backup/onenetlab-backup.{service,timer} /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now onenetlab-backup.timer
```
Every night at about 02:30 in Vietnam. Each copy is restored into an empty, isolated PostgreSQL before it counts; 14 are kept in `/var/backups/onenetlab/daily`. They are on the same disk as the database: copy them to another machine from time to time.

To restore by hand, stop `api` first, then:
```bash
docker compose exec -T postgres sh -c 'pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < academy-….dump
```

## Health and logs
`docker compose ps` shows `healthy` for all four services; for the API this includes the database. Each container keeps at most 50 MB of log. PostgreSQL takes the log limit the next time its container is made anew.
