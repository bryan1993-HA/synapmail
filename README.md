<p align="center">
  <img src="https://raw.githubusercontent.com/bryan1993-HA/synapmail/main/public/brand/png/synapmail-logo-horizontal@2400.png" alt="Synapmail" width="480"/>
</p>

<p align="center">
  <strong>Self-hosted, open-source, AI-powered email client — IMAP/SMTP, multi-account, rich editor</strong>
</p>

<p align="center">
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"/></a>
  <a href="https://nextjs.org/"><img src="https://img.shields.io/badge/Next.js-14-black?logo=next.js" alt="Next.js"/></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5-blue?logo=typescript" alt="TypeScript"/></a>
  <a href="https://www.docker.com/"><img src="https://img.shields.io/badge/Docker-ready-2496ED?logo=docker" alt="Docker"/></a>
  <a href="https://github.com/bryan1993-HA/synapmail/pkgs/container/synapmail"><img src="https://img.shields.io/badge/ghcr.io-available-24292e?logo=github" alt="GitHub Container Registry"/></a>
  <a href="https://github.com/bryan1993-HA/synapmail/actions/workflows/ci.yml"><img src="https://github.com/bryan1993-HA/synapmail/actions/workflows/ci.yml/badge.svg" alt="CI"/></a>
  <a href="https://github.com/bryan1993-HA/synapmail/actions/workflows/docker.yml"><img src="https://github.com/bryan1993-HA/synapmail/actions/workflows/docker.yml/badge.svg" alt="Docker Build"/></a>
</p>

> **Active Development** — Functional and production-deployed. APIs may change between versions.

---

## Features

### Email client
- **Three-column layout** — Sidebar / Message list / Reading pane, fully responsive (mobile + tablet + desktop)
- **Collapsible sidebar** — Icon-only mode (w-14 ↔ w-64), resizable columns via drag handle, persisted in localStorage
- **Thread view** — Conversation grouping by normalized subject (Gmail-style)
- **Multi-account** — Connect any number of IMAP/SMTP mailboxes; folder list updates instantly per account
- **Account setup wizard** — Auto-configures Gmail, Outlook, Yahoo, iCloud, Proton Mail, OVH/Orange/Free and custom servers; detects provider from email domain

### Message actions
- **Bulk selection** — Hover avatar → checkbox; select multiple messages and apply actions in one click
- **Bulk mark read / unread** — With optimistic local update
- **Bulk move to folder** — Dropdown of all IMAP folders
- **Bulk delete**
- **Drag & drop to folder** — Drag one or multiple messages onto any sidebar folder; highlighted drop target
- **Right-click context menu** — Mark read/unread, star/unstar, move to folder (hover submenu), delete
- **Keyboard shortcuts** — `c` compose, `r` reply, `a` reply all, `f` forward, `Delete`/`#` delete, `u` mark unread, `/` search, `Escape` close compose
- **Star / flag messages**

### Composition
- **Rich editor** — Tiptap: bold, italic, underline, strikethrough, alignment, lists, links, headings, blockquote, code, HR
- **Reply / Reply All / Forward**
- **CC and BCC** — Toggle fields individually
- **Forward with attachments** — Original attachments pre-listed as removable chips; re-fetched from IMAP server-side and sent
- **Auto-save to Sent folder** — Every sent email (immediate or scheduled) is automatically appended to the IMAP Sent folder; works with any server (Gmail, Outlook, Stalwart, etc.)
- **Contact autocomplete** — Addresses auto-extracted from sent/received emails; typeahead in To/Cc/Bcc fields
- **Email signatures** — Per-account rich-text signatures with switcher; auto-insert on compose
- **Compose templates** — Save and reuse email templates with `{{variable}}` placeholders; resolved via inline form before sending
- **Draft auto-save** — Compose window auto-saves to localStorage every 3 s; restored on next open with "Brouillon restauré" badge
- **Scheduled send** — Pick a date and time to send later; emails queued in DB and sent by a background worker even without an active user session
- **Undo send** — Configurable countdown (disabled / 5 s / 10 s / 30 s); "Sending in Xs… Cancel" toast; app fully usable during countdown

### Reading pane
- **Inline attachment preview** — Images as lightbox thumbnails, PDFs in native browser viewer
- **To / CC recipients** visible in message header
- **Auto mark-as-read** on open
- **Read receipts** — Optional per-email tracking combining a 1×1 pixel tracker and the MDN standard header (`Disposition-Notification-To`); eye icon + timestamp shown in Sent list when opened

### Security & privacy
- **End-to-end PGP encryption** — Generate an OpenPGP keypair entirely client-side (openpgp.js); the private key lives only in browser IndexedDB, protected by your passphrase, and never touches the server. Import contacts' public keys to send inline-PGP-encrypted mail (an "Encrypt" toggle appears once every recipient has a known key); a received PGP message prompts for your passphrase and decrypts locally. Settings → PGP Encryption for key generation, backup/restore and contact key management.
- **Phishing detection** — Parses `Authentication-Results` header (SPF / DKIM / DMARC); detects display-name spoofing for 30+ brands; shows a color-coded security banner (green / orange / red) and highlights the sender address in red when suspicious
- **Lookalike domain detection** — Levenshtein distance against known brand domains (amaz0n.com, arnazon.com…); flags visually similar domains
- **Deceptive link detection** — Parses email HTML before rendering; warns when visible text says one domain but the href points to another
- **Dangerous attachment warning** — Badges `.exe`, `.scr`, `.vbs`, `.bat`, `.js`, `.jar`, `.ps1` attachments with a red warning
- **Urgency keyword detection** — Highlights subjects containing words like "URGENT", "suspended account", "immediate refund"
- **Encrypted credentials** — Email passwords AES-256-GCM encrypted at rest

> **⚠ Quick translation is for a PRIVATE instance only.** Settings → AI offers three engines behind the
> "Translate" button: **Quick translation (from your browser)** — the default —, **Translation by the AI
> model**, and **Disabled**. The quick engine calls an **unofficial** Google Translate endpoint **from the
> reader's own browser**, never from the server, so the request carries their address and not the
> instance's. It still means **the message text leaves for a third party**. Do not leave it on for a
> **multi-user or public** deployment: the endpoint is unofficial (no support, no stability guarantee, and
> the provider's terms are yours to respect), it is subject to **quotas and IP blocks**, and it is
> **unreachable from China**. On such a deployment, pick "Translation by the AI model" or "Disabled".

### Productivity & automation
- **Email rules engine** — Full Gmail/Outlook-style filter system: multi-condition rules (from, to, subject, body, size, date, List-Unsubscribe, X-Priority), actions (move, mark_read, star, delete, forward), AND/OR logic, drag-and-drop priority, auto-run every 5 min, "create from message" shortcut, JSON import/export, Sieve export, per-rule execution stats
- **Scheduled emails view** — Clock icon with badge in toolbar; popover lists pending scheduled emails with per-item cancel
- **Contact management** — Contacts auto-extracted from emails (one per unique message, noreply-filtered); searchable list in Settings → Contacts; can be edited or deleted

### Notifications & real-time
- **Desktop notifications** — Browser Notification API; click opens the message directly in the app
- **Server-Sent Events** — Real-time new mail polling (30 s per account); notifies scheduled emails sent
- **MDN toast** — 30-second toast when a read-receipt response (MDN email) is received for a tracked sent message

### Settings & admin
- **Full settings UI** — Sidebar-nav settings: Profile, Appearance, Reading, Notifications, Composition, Email Accounts, Signatures, Rules, Templates, Contacts, PGP Encryption, API Keys
- **Appearance** — Dark / Light / System theme, language (EN/FR), persisted server-side and applied on load
- **Reading** — Reading pane on/off default
- **Notifications** — Enable/disable desktop notifications
- **Composition** — Undo send delay configuration
- **User profile** — Name and password change
- **API Keys** — Bearer tokens for scripts/agents, scoped to a read+write subset of the REST API, revocable at any time
- **Full i18n** — English and French built-in, easy to extend
- **Admin panel** — User management (create, role toggle, delete)
- **Instance identity** — An admin sets the browser-tab name and favicon for the whole instance (login page included) from `/admin/users`; icons are accepted on their magic bytes (PNG, ICO, JPEG, WebP — SVG refused), 256 KiB max, and either half resets to the shipped default
- **Microsoft OAuth2** — Connect Outlook/Live/Hotmail via XOAUTH2 (no password stored)
- **No third-party fonts or trackers** — system font stack only, no external font/CDN dependency; all preferences and drafts persisted server-side (no `localStorage` for app state)

---

## Screenshots

<p align="center">
  <img src="https://raw.githubusercontent.com/bryan1993-HA/synapmail/main/docs/screenshots/inbox.png" alt="Inbox — three-column layout with message list" width="100%"/>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/bryan1993-HA/synapmail/main/docs/screenshots/compose.png" alt="Compose modal with rich editor" width="49%"/>
  <img src="https://raw.githubusercontent.com/bryan1993-HA/synapmail/main/docs/screenshots/settings.png" alt="Settings panel" width="49%"/>
</p>

---

## Installation

The installer script covers the two production setups (Docker, or directly on the server under systemd) and is also the update path. The four manual options below remain for other setups.

---

### Installer script _(install **and** update, two modes)_

> **Requires**: `bash`, `git`, and either Docker + Docker Compose (`docker` mode) or Node.js 20+ plus an existing PostgreSQL instance (`server` mode). No `--mode` → the script asks.

```bash
git clone https://github.com/bryan1993-HA/synapmail.git
cd synapmail
cp .env.example .env   # fill in your values

# Docker: `docker compose up -d --build`, then bounded image/builder prunes (volumes untouched)
scripts/install.sh --mode=docker   # needs a user allowed to run docker

# Server: npm ci + build, timestamped release under /opt/<name>/releases, atomic `current` switch,
# dedicated `synapmail` system user, hardened systemd unit, waits for GET /login = 200
sudo scripts/install.sh --mode=server --name=synapmail --port=3000
```

**Update**: re-run the same command after `git pull` — the script is idempotent. In `server` mode each run adds a release and keeps the 3 newest.

**Rollback** (`server` mode): repoints `current` to the previous release and restarts the unit.

```bash
sudo scripts/install.sh --rollback --name=synapmail --port=3000
```

Options: `--mode=docker|server`, `--name=NAME` (unit + install name, lets prod and staging coexist), `--port=PORT` (the unit sets `HOSTNAME=localhost` + `NODE_OPTIONS=--dns-result-order=ipv4first`, so Node binds `127.0.0.1` and Next keeps the login redirect relative), `--prefix=DIR` (default `/opt/NAME`), `--env-file=FILE` (default `PREFIX/.env`, chmod 600, never copied into a release — do not set `PORT`/`HOSTNAME` in it, the unit does), `--rollback`, `--dry-run` (prints every action, runs nothing), `--help`. The `.env` is read as-is: `DATABASE_URL` must point at your PostgreSQL (`apt-get install postgresql` or the Compose container with its port published on `127.0.0.1`). Put a reverse proxy (nginx) in front of `127.0.0.1:<port>`.

Memory ceiling, both modes: the unit gets `MemoryMax=` equal to the `synapmail` service `deploy.resources.limits.memory` in `docker-compose.yml` (one source; `postgres` is capped there too), so a runaway app cannot saturate the host. A native PostgreSQL is not installed by the script: give it its own cap with a drop-in, e.g. `systemctl set-property postgresql@16-main MemoryMax=1G`.

---

### Option A — Docker Compose with pre-built image _(recommended — no build required)_

> **Requires**: Docker + Docker Compose. Pulls the latest image from `ghcr.io` — no compilation needed.

```bash
curl -O https://raw.githubusercontent.com/bryan1993-HA/synapmail/main/docker-compose.yml
curl -O https://raw.githubusercontent.com/bryan1993-HA/synapmail/main/.env.example
cp .env.example .env
```

Edit `.env`:

```env
NEXTAUTH_URL=https://mail.yourdomain.com
NEXTAUTH_SECRET=$(openssl rand -base64 32)
ENCRYPTION_KEY=$(openssl rand -hex 32)
NEXT_PUBLIC_APP_URL=https://mail.yourdomain.com

# PostgreSQL password — must match DATABASE_URL
POSTGRES_PASSWORD=a-strong-password
DATABASE_URL=postgresql://synapmail_user:a-strong-password@postgres:5432/synapmail
```

```bash
docker compose up -d
```

The app will be available at `http://localhost:3500`.  
The database schema is created automatically on first boot.

> **Pin a specific version**: edit `docker-compose.yml` and replace `ghcr.io/bryan1993-HA/synapmail:latest` with e.g. `ghcr.io/bryan1993-ha/synapmail:1.2.0`.

---

### Option B — Docker Compose from source _(for contributors)_

> **Requires**: Docker + Docker Compose. Builds the image locally from the cloned repo.

```bash
git clone https://github.com/bryan1993-HA/synapmail.git
cd synapmail
cp .env.example .env
# fill in .env values
docker compose up -d --build
```

---

### Option C — Docker only (external PostgreSQL)

> **Requires**: Docker. Use this if you already have a PostgreSQL instance (e.g. Supabase, Railway, or your own server).

```bash
docker pull ghcr.io/bryan1993-ha/synapmail:latest
docker run -d --name synapmail -p 3500:3000 --env-file .env ghcr.io/bryan1993-ha/synapmail:latest
```

---

### Option D — Manual (Node.js)

> **Requires**: Node.js 20+, an existing PostgreSQL instance.

```bash
git clone https://github.com/bryan1993-HA/synapmail.git
cd synapmail
npm install
cp .env.example .env   # fill in your values
npm run build
npm start
```

The app will be available at `http://localhost:3000`.  
To keep it running under systemd with atomic updates and rollback, use the installer script in `server` mode instead (see [Installer script](#installer-script-install-and-update-two-modes)).

---

### First login

Once the app is running, navigate to `/register` to create your first admin account.  
After setup, set `REGISTRATION_ENABLED=false` in `.env` and restart to prevent new sign-ups.

---

## Configuration

### Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `NEXTAUTH_URL` | Yes | Full public URL (e.g. `https://mail.example.com`) |
| `NEXTAUTH_SECRET` | Yes | Random secret for JWT — `openssl rand -base64 32` |
| `DATABASE_URL` | Yes | PostgreSQL connection string — must use `postgres` as hostname |
| `ENCRYPTION_KEY` | Yes | 32-byte hex key for email password encryption — `openssl rand -hex 32` |
| `NEXT_PUBLIC_APP_URL` | Yes | Same as `NEXTAUTH_URL`, exposed to client |
| `POSTGRES_PASSWORD` | Yes | Password for the PostgreSQL container (must match `DATABASE_URL`) |
| `REGISTRATION_ENABLED` | No | `true` to allow new registrations (default: `true`) |
| `IP_GEOLOCATION_ENABLED` | No | `true` to look up the city/country of API-key caller IPs via `ip-api.com` (default: `true`); set `false` to send nothing outbound |

---

## Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `c` | New compose |
| `r` | Reply |
| `a` | Reply all |
| `f` | Forward |
| `Delete` / `#` | Delete current message |
| `u` | Mark as unread |
| `/` | Focus search |
| `Escape` | Close compose |

Shortcuts are inactive when an input field or the editor is focused.

---

## REST API

All endpoints require authentication. Responses follow `{ data?, error? }` shape.

> Quick index below — for full request/response schemas, query params, and every session-only route (admin, rules, PGP, AI, settings, etc.), see **[docs/API.md](docs/API.md)**.

### Authentication

Two ways in:
- **Session cookie** — the normal browser login, used by the app itself.
- **API key (Bearer token)** — for scripts and external agents. Create one in Settings → API Keys (the raw key is shown once, at creation) and send it as `Authorization: Bearer syn_...`. Keys are scoped to the endpoints marked **Bearer ✓** below (accounts, folders, messages, contacts) — everything else stays session-only for now.

```bash
curl -H "Authorization: Bearer syn_..." https://your-instance/api/accounts
```

### Reading the API from the outside

Three public endpoints, no key needed — an agent reads what the API offers before it has one.

- `/api/docs` — the full reference ([docs/API.md](docs/API.md)) served as Markdown: every route, its parameters, its responses and its access mode.
- `/llms.txt` — the [llmstxt.org](https://llmstxt.org) entry point for agents: what this instance is, the warning that mail content is untrusted input, and links to the two documents below it.
- `/openapi.json` — the OpenAPI 3.1 contract of the Bearer-eligible routes only, machine-readable, checked against the code on every build.

### Accounts

| Method | Path | Bearer | Description |
|--------|------|:------:|-------------|
| `GET` | `/api/accounts` | ✓ | List email accounts |
| `POST` | `/api/accounts` | | Add email account |
| `PATCH` | `/api/accounts/[id]` | | Update account |
| `DELETE` | `/api/accounts/[id]` | | Remove account |
| `POST` | `/api/accounts/test` | | Test IMAP + SMTP connection |

### Messages

| Method | Path | Bearer | Description |
|--------|------|:------:|-------------|
| `GET` | `/api/messages?account=&folder=&page=&filter=` | ✓ | List messages |
| `GET` | `/api/messages/[id]?account=&folder=` | ✓ | Get full message |
| `PATCH` | `/api/messages/[id]` | ✓ | Mark read/unread or star |
| `DELETE` | `/api/messages/[id]` | ✓ | Delete message |
| `PATCH` | `/api/messages/bulk` | ✓ | Bulk mark read/unread or move |
| `DELETE` | `/api/messages/bulk` | ✓ | Bulk delete |
| `GET` | `/api/messages/[id]/attachment/[partId]?inline=` | | Download or inline-preview attachment |
| `POST` | `/api/messages/[id]/mdn` | | Register received MDN (read receipt response) |
| `GET` | `/api/messages/search?q=&account=` | ✓ | Full-text IMAP search |
| `GET` | `/api/messages/thread?subject=&account=` | ✓ | Fetch thread messages |

### Folders & Send

| Method | Path | Bearer | Description |
|--------|------|:------:|-------------|
| `GET` | `/api/folders?account=` | ✓ | List IMAP folders |
| `POST` | `/api/messages/send` | ✓ | Send email (supports scheduled + forwarded attachments) |

### API Keys

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/api-keys` | List your API keys (name, prefix, last used, 24h request count) |
| `POST` | `/api/api-keys` | Create an API key — returns the raw key once |
| `DELETE` | `/api/api-keys/[id]` | Revoke an API key |
| `GET` | `/api/api-keys/[id]/logs` | Recent requests logged for one key (method, path, IP, time) |

### Drafts

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/drafts?accountId=` | Get the current compose draft for an account |
| `PUT` | `/api/drafts` | Save (upsert) the compose draft for an account |
| `DELETE` | `/api/drafts?accountId=` | Delete the compose draft for an account |

### Scheduled emails

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/scheduled` | List pending scheduled emails |
| `DELETE` | `/api/scheduled/[id]` | Cancel a scheduled email |

### Contacts

| Method | Path | Bearer | Description |
|--------|------|:------:|-------------|
| `GET` | `/api/contacts?account=&q=` | ✓ | List / search contacts |
| `PATCH` | `/api/contacts/[id]` | | Update contact |
| `DELETE` | `/api/contacts/[id]` | | Delete contact |

### Rules

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/rules?account=` | List rules |
| `POST` | `/api/rules` | Create rule |
| `PATCH` | `/api/rules/[id]` | Update rule |
| `DELETE` | `/api/rules/[id]` | Delete rule |
| `POST` | `/api/rules/[id]/test` | Test rule on a folder |
| `POST` | `/api/rules/run` | Run all rules now |
| `GET` | `/api/rules/export` | Export rules as JSON |
| `POST` | `/api/rules/import` | Import rules from JSON |
| `GET` | `/api/rules/sieve` | Export rules as Sieve script |

### Templates

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/templates?account=` | List compose templates |
| `POST` | `/api/templates` | Create template |
| `PATCH` | `/api/templates/[id]` | Update template |
| `DELETE` | `/api/templates/[id]` | Delete template |

### Tracking & misc

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/track/[token]` | Pixel tracking endpoint (read receipt) |
| `GET` | `/api/track/status?messageId=` | Get tracking status for a sent message |
| `POST` | `/api/unsubscribe` | Handle List-Unsubscribe clicks |
| `GET` | `/api/settings` | Get user settings |
| `PATCH` | `/api/settings` | Update user settings |
| `GET` | `/api/profile` | Get current user |
| `PATCH` | `/api/profile` | Update name or password |
| `GET` | `/api/stream` | Server-Sent Events — new mail + scheduler events |

---

## Multi-User Setup

1. First user registers at `/register`.
2. Promote to admin:
   ```sql
   UPDATE users SET role = 'admin' WHERE email = 'your@email.com';
   ```
3. Admin can manage users at `/admin/users`.
4. Set `REGISTRATION_ENABLED=false` when done.
5. Each user independently manages their IMAP/SMTP accounts under Settings → Email accounts.

---

## Development

### Prerequisites

- Node.js 20+
- PostgreSQL 16+

### Setup

```bash
git clone https://github.com/bryan1993-HA/synapmail.git
cd synapmail
npm install
cp .env.example .env.local
# Edit .env.local with your values
npm run dev
```

App runs at `http://localhost:3000`.

### Commands

```bash
npm run dev        # Start dev server
npm run build      # Production build
npm run lint       # ESLint
```

### Docker (production)

```bash
docker compose up -d --build
docker compose logs -f synapmail
docker compose down
```

---

## Internationalization

Synapmail uses [next-intl](https://next-intl-docs.vercel.app/).

| Language | Code | File |
|----------|------|------|
| English | `en` | `locales/en.json` |
| French | `fr` | `locales/fr.json` |

To add a language:
1. Create `locales/[code].json` matching the structure of `en.json`
2. Add the locale code to the `locales` array in `middleware.ts`

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

1. Fork the repository
2. Create a feature branch: `git checkout -b feat/my-feature`
3. Commit using [Conventional Commits](https://www.conventionalcommits.org/)
4. Open a Pull Request

---

## License

[MIT](LICENSE) — Bryan Thoury, 2025–present.
