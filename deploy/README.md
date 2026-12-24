# Running OneNetLab

## Settings
`docker compose` stops at once when `POSTGRES_PASSWORD`, `ACADEMY_JWT_SECRET` or `GRADER_SHARED_SECRET` is missing from `.env`. See `.env.example`.

## A release
```bash
b=$(deploy/release/prepare.sh)          # saves database, settings and images, builds from the commit
deploy/release/check-release.sh "$b"    # runs it on a copy of the data, cut off from the network
deploy/release/switch.sh "$b"           # goes live; returns to the old images by itself if the site does not answer
deploy/release/switch.sh "$b" --rollback
```
The release folder holds the settings and personal data: it stays under `/var/backups/onenetlab`, readable by root only.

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
