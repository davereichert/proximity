# proxydisplay

IT help-desk status sign plus a hand-written ticket log, for a private, offline network. **Quick overview of all pages, endpoints and rules: [ENDPOINTS.md](ENDPOINTS.md).** Full details: [ARCHITECTURE.md](ARCHITECTURE.md).

## Install on the server (while it still has internet)

Requires Podman with a compose provider (`podman compose`, e.g. `podman-compose`). On a Raspberry Pi, use a **64-bit** OS: Bun has no 32-bit ARM build.

```bash
cp .env.example .env
# put a fresh value in POSTGRES_PASSWORD and APP_DB_PASSWORD:
openssl rand -hex 32
openssl rand -hex 32

podman compose up -d --build
```

Then make sure everything comes back after a reboot, because Podman does not do this on its own:

```bash
# rootful podman
sudo systemctl enable --now podman-restart.service

# rootless podman
systemctl --user enable --now podman-restart.service
loginctl enable-linger "$USER"
```

Rootless Podman can't publish port 80 by default. Either run rootful, or allow it permanently:

```bash
echo 'net.ipv4.ip_unprivileged_port_start=80' | sudo tee /etc/sysctl.d/90-unprivileged-port.conf
sudo sysctl --system
```

Check it works: from a staff iPad (`192.168.4.11` / `.12`) open `http://<server>/`; from any other device open `http://<server>/display`.

## After the network goes offline

- Use only `podman compose up -d` and `podman compose restart`.
- **Never** run `podman compose up --build`, `podman compose pull` (both need the internet), or `podman compose down -v` (deletes all tickets).
- Without internet time, the server clock can drift. Use a local NTP server if the network has one.
- Backups: see "Backup and wipe" in ARCHITECTURE.md.

## Local development

```bash
bun install
cp .env.example .env          # set both passwords, then uncomment DATABASE_URL / TEST_DATABASE_URL
                              # and paste the matching passwords into them

# Postgres only, published on 127.0.0.1:5432
podman compose -f docker-compose.yml -f docker-compose.dev.yml up -d db

bun run dev                   # bun --hot index.ts
```

- Control console: http://localhost:3000/
- Display sign: http://localhost:3000/display
- New ticket / records: http://localhost:3000/ticket, http://localhost:3000/records

(nginx isn't involved in local dev, so there are no IP restrictions.)

## Tests

```bash
# one-time: create the test database
podman compose exec db createdb -U postgres proxydisplay_test

bun test
```

Database tests run only when `TEST_DATABASE_URL` is set, and refuse to run unless the database name ends in `_test`, because they drop and recreate the `tickets` table. Without it, the remaining tests still run.
