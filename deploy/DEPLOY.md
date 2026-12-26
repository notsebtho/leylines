# Deploying Leylines on DigitalOcean (`leylines.rest`)

This setup runs Leylines as a `systemd` service bound to `127.0.0.1:8787`, fronted by **Caddy** for automatic Let's Encrypt HTTPS on `leylines.rest` and instant SSE streaming.

## 1. Point DNS to your droplet

At your DNS provider for `leylines.rest`, create:

- `A` record: `@` → `<your-droplet-ipv4>`
- *(Optional)* `AAAA` record: `@` → `<your-droplet-ipv6>` (if IPv6 is enabled on the droplet)

Verify DNS resolves before starting Caddy:

```bash
dig +short leylines.rest
```

## 2. Firewall + packages (Ubuntu 24.04 / 22.04)

SSH into your droplet as `root` (or a `sudo` user):

```bash
# Firewall: SSH, HTTP (ACME challenge + redirect), HTTPS
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

# Node.js 22 LTS + build tools (for better-sqlite3 if needed) + git
apt-get update
apt-get install -y ca-certificates curl gnupg git build-essential python3
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs

# Caddy (automatic HTTPS)
apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
apt-get update
apt-get install -y caddy
```

## 3. Create service user and clone the repo

```bash
useradd --system --home-dir /opt/leylines --shell /usr/sbin/nologin leylines
mkdir -p /opt/leylines /var/lib/leylines
chown leylines:leylines /opt/leylines /var/lib/leylines

sudo -u leylines git clone https://github.com/notsebtho/leylines.git /opt/leylines
cd /opt/leylines
sudo -u leylines npm ci
sudo -u leylines npm run build
```

*(If your GitHub repo is private, add a read-only deploy key for the `leylines` user or use an SSH URL.)*

## 4. Configure Discord OAuth2 & `/etc/leylines.env`

1. Open **https://discord.com/developers/applications** → **New Application** (e.g. `Leylines`).
2. Under **OAuth2**:
   - Copy **Client ID** and **Client Secret**.
   - Add Redirect URI: `https://leylines.rest/api/auth/discord/callback`
   - Save Changes.
3. In Discord (with Developer Mode enabled in User Settings → Advanced), right-click your server icon → **Copy Server ID** (and optionally copy any role or user IDs).
4. Create `/etc/leylines.env`:

```bash
cp /opt/leylines/.env.example /etc/leylines.env
chown root:leylines /etc/leylines.env
chmod 640 /etc/leylines.env
nano /etc/leylines.env
```

Fill in at minimum:

```env
HOST=127.0.0.1
PORT=8787
DB_FILE=/var/lib/leylines/leylines.db
PUBLIC_URL=https://leylines.rest

DISCORD_CLIENT_ID=...
DISCORD_CLIENT_SECRET=...
DISCORD_GUILD_ID=...
```

Optionally set `DISCORD_VIEW_ROLE_IDS`, `DISCORD_EDIT_ROLE_IDS`, `DISCORD_ADMIN_ROLE_IDS`, or `DISCORD_ADMIN_USER_IDS`.
Set `DISCORD_MANAGER_USER_IDS` to change who can edit rewards, the default home and silver balances (blank = the built-in list in `src/server/auth.ts`).

## 5. Enable systemd service and Caddy

```bash
cp /opt/leylines/deploy/leylines.service /etc/systemd/system/leylines.service
systemctl daemon-reload
systemctl enable --now leylines
systemctl status leylines --no-pager

cp /opt/leylines/deploy/Caddyfile /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy
```

Visit **https://leylines.rest** — Caddy will automatically obtain and renew the TLS certificate on first startup.

## 6. Updating later & logs

```bash
# Redeploy latest main
sudo /opt/leylines/deploy/update.sh

# Tail app logs
journalctl -u leylines -f

# Tail Caddy logs
journalctl -u caddy -f
```

## 7. Automatic deploys (GitHub Actions)

`.github/workflows/deploy.yml` runs the tests and build on every push to `main`, then SSHes into the droplet and runs `deploy/update.sh`. It can also be run by hand from the Actions tab.

Setup, once:

1. Make a key pair just for deploys: `ssh-keygen -t ed25519 -N '' -C leylines-gh-actions -f leylines-deploy`
2. On the droplet, allow that key to run the update script and nothing else:

   ```bash
   echo 'command="/opt/leylines/deploy/update.sh",restrict ssh-ed25519 AAAA... leylines-gh-actions' >> /root/.ssh/authorized_keys
   ```

3. In GitHub → repo **Settings → Secrets and variables → Actions**, add:
   - `DEPLOY_SSH_KEY`: the whole private key file (`leylines-deploy`)
   - `DEPLOY_HOST`: the droplet's IP

To stop automatic deploys, delete that line from `authorized_keys`.
