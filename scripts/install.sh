#!/usr/bin/env bash
# SynapMail installer and updater — one script, two deployment modes.
#
#   --mode=docker  docker compose up -d --build, then bounded image/builder prunes
#                  (never volumes, never containers).
#   --mode=server  build on this host and run under systemd: timestamped release
#                  directory assembled exactly like the Dockerfile runner stage,
#                  atomic `current` symlink switch, 3 releases kept, dedicated
#                  system user, hardened unit, wait for GET /login = 200.
#
# Re-running the script updates the installation (idempotent). `--rollback` repoints
# `current` to the previous release and restarts. `--dry-run` prints every action
# instead of executing it (the systemd unit goes to a temporary file).
#
# Not done here on purpose: installing Node.js or PostgreSQL (the README says how),
# system packages (the Dockerfile installs none), copying `.env` into a release (it is
# referenced by path, root-owned, mode 600, read by systemd).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOCKERFILE="$REPO_ROOT/Dockerfile"
COMPOSE_FILE="$REPO_ROOT/docker-compose.yml"
APP_SERVICE="synapmail"
SERVICE_USER="synapmail"
KEEP_RELEASES=3
LOGIN_WAIT_SECONDS=60
MIN_NODE_MAJOR=20
BUILDER_CACHE_LIMIT="2GB"
BUILDER_CACHE_AGE="168h"

MODE=""
NAME="synapmail"
PORT="3000"
PREFIX=""
ENV_FILE=""
ROLLBACK=0
DRY_RUN=0
NEW_RELEASE=""

usage() {
  cat <<EOF
Usage: scripts/install.sh [--mode=docker|server] [options]

Installs or updates SynapMail. Without --mode the script asks which mode to use.

Options:
  --mode=docker|server  Deployment mode (asked interactively when omitted).
  --name=NAME           systemd unit and install name (server mode). Default: synapmail.
  --port=PORT           Port the app listens on, bound to 127.0.0.1 (server mode). Default: 3000.
  --prefix=DIR          Install directory (server mode). Default: /opt/NAME.
  --env-file=FILE       Environment file read by systemd (server mode). Default: PREFIX/.env.
  --rollback            Repoint 'current' to the previous release and restart (server mode).
  --dry-run             Print the actions without executing them.
  --help                Show this help.

Examples:
  scripts/install.sh --mode=docker
  scripts/install.sh --mode=server --name=synapmail-staging --port=3501
  scripts/install.sh --rollback --name=synapmail-staging --port=3501
EOF
}

die() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }
usage_error() { printf 'install.sh: %s\n\n' "$*" >&2; usage >&2; exit 2; }
step() { printf '\n== %s ==\n' "$*"; }

# Runs the command, or prints it when --dry-run. Arguments are printed quoted so the
# plan can be pasted back into a shell.
run() {
  if [ "$DRY_RUN" -eq 1 ]; then printf '[dry-run] %s\n' "$*"; else "$@"; fi
}

for arg in "$@"; do
  case "$arg" in
    --mode=*) MODE="${arg#*=}" ;;
    --name=*) NAME="${arg#*=}" ;;
    --port=*) PORT="${arg#*=}" ;;
    --prefix=*) PREFIX="${arg#*=}" ;;
    --env-file=*) ENV_FILE="${arg#*=}" ;;
    --rollback) ROLLBACK=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --help|-h) usage; exit 0 ;;
    *) usage_error "unknown option '$arg'" ;;
  esac
done

if ! [[ "$PORT" =~ ^[0-9]+$ ]] || [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
  usage_error "--port must be a number between 1 and 65535, got '$PORT'"
fi
[[ "$NAME" =~ ^[A-Za-z0-9._-]+$ ]] || usage_error "--name may only contain letters, digits, '.', '_' and '-', got '$NAME'"

if [ "$ROLLBACK" -eq 1 ]; then
  [ -z "$MODE" ] && MODE="server"
  [ "$MODE" = "server" ] || usage_error "--rollback only applies to --mode=server"
fi

if [ -z "$MODE" ]; then
  [ -t 0 ] || usage_error "no --mode given and no terminal to ask: pass --mode=docker or --mode=server"
  read -r -p "Install with Docker or directly on the server? [docker/server] " MODE
fi

case "$MODE" in
  docker)
    for given in "$@"; do
      case "$given" in
        --port=*|--prefix=*|--name=*|--env-file=*) usage_error "${given%%=*} has no effect in docker mode (edit docker-compose.yml instead)" ;;
      esac
    done
    ;;
  server) ;;
  *) usage_error "--mode must be 'docker' or 'server', got '$MODE'" ;;
esac

[ -z "$PREFIX" ] && PREFIX="/opt/$NAME"
[ -z "$ENV_FILE" ] && ENV_FILE="$PREFIX/.env"
RELEASES="$PREFIX/releases"
CURRENT="$PREFIX/current"
UNIT_NAME="$NAME.service"
UNIT_PATH="/etc/systemd/system/$UNIT_NAME"

# ── docker mode ────────────────────────────────────────────────────────────────

# `docker builder prune` learned `--reserved-space` (Docker 28) after `--keep-storage`
# (Docker 18.09); older daemons only take a filter. Detect what this host accepts.
builder_prune_flag() {
  local help
  help="$(docker builder prune --help 2>/dev/null || true)"
  if grep -q -- '--reserved-space' <<<"$help"; then printf -- '--reserved-space=%s' "$BUILDER_CACHE_LIMIT"
  elif grep -q -- '--keep-storage' <<<"$help"; then printf -- '--keep-storage=%s' "$BUILDER_CACHE_LIMIT"
  else printf -- '--filter until=%s' "$BUILDER_CACHE_AGE"
  fi
}

install_docker() {
  command -v docker >/dev/null 2>&1 || [ "$DRY_RUN" -eq 1 ] || die "docker is not installed; see https://docs.docker.com/engine/install/"
  [ -f "$REPO_ROOT/.env" ] || [ "$DRY_RUN" -eq 1 ] || die "$REPO_ROOT/.env is missing: cp .env.example .env and fill it in"
  step "build and (re)start the containers"
  cd "$REPO_ROOT"
  run docker compose up -d --build
  step "reclaim disk: unused images and old build cache (volumes and containers untouched)"
  run docker image prune -a -f
  local flag
  flag="$(builder_prune_flag)"
  # shellcheck disable=SC2086  # the flag may carry a space ("--filter until=168h")
  run docker builder prune -f $flag
}

# ── server mode ────────────────────────────────────────────────────────────────

require_root() {
  [ "$DRY_RUN" -eq 1 ] && return 0
  [ "$(id -u)" -eq 0 ] || die "server mode needs root (sudo): it creates a system user, writes under $PREFIX and /etc/systemd/system"
}

require_node() {
  local major version
  command -v node >/dev/null 2>&1 || die "Node.js >= $MIN_NODE_MAJOR is required and 'node' was not found; install it from https://nodejs.org/en/download or your distribution's packages, then re-run"
  version="$(node --version)"
  major="${version#v}"; major="${major%%.*}"
  [ "$major" -ge "$MIN_NODE_MAJOR" ] || die "Node.js >= $MIN_NODE_MAJOR is required, found $version; upgrade Node.js, then re-run"
  command -v npm >/dev/null 2>&1 || die "npm was not found next to node ($(command -v node)); install it, then re-run"
}

require_env_file() {
  if [ ! -f "$ENV_FILE" ]; then
    [ "$DRY_RUN" -eq 1 ] || die "$ENV_FILE is missing: cp $REPO_ROOT/.env.example $ENV_FILE, fill it in (DATABASE_URL points at your PostgreSQL), then re-run"
    printf '[dry-run] note: %s does not exist here; the real run stops until it does\n' "$ENV_FILE"
  elif grep -Eq '^(PORT|HOSTNAME)=' "$ENV_FILE"; then
    # systemd lets EnvironmentFile= override Environment=, so these lines would silently replace --port / localhost.
    die "$ENV_FILE defines PORT and/or HOSTNAME: remove those lines (the service sets PORT from --port and HOSTNAME=localhost, bound to 127.0.0.1), then re-run"
  fi
  step "lock down the environment file (never copied into a release)"
  run chown root:root "$ENV_FILE"
  run chmod 600 "$ENV_FILE"
}

ensure_user() {
  step "system user $SERVICE_USER (no shell, no home)"
  if id -u "$SERVICE_USER" >/dev/null 2>&1; then
    printf '%s already exists\n' "$SERVICE_USER"
  else
    run useradd --system --no-create-home --shell /usr/sbin/nologin --home-dir "$PREFIX" "$SERVICE_USER"
  fi
}

# The Dockerfile runner stage is the single source of what a running app needs:
# every `COPY --from=<stage> /app/<src> <dst>` becomes one copy into the release.
dockerfile_copies() {
  awk '
    /^FROM .* AS runner$/ { runner = 1 }
    runner && /^COPY --from=/ {
      src = $(NF - 1); dst = $NF
      sub("^/app/", "", src); sub("^\\./?", "", dst)
      if (dst == "") dst = "."
      print src, dst
    }' "$DOCKERFILE"
}

node_heap_mb() {
  sed -n 's/.*--max-old-space-size=\([0-9][0-9]*\).*/\1/p' "$DOCKERFILE" | head -n 1
}

# docker-compose.yml is the single source of the memory ceiling: `services.synapmail.deploy.resources.limits.memory`.
compose_memory_limit() {
  awk -v service="$APP_SERVICE" '
    /^  [A-Za-z0-9_.-]+:[ \t]*$/ { current = $1; sub(/:$/, "", current); in_limits = 0 }
    current != service { next }
    /^[ \t]+limits:[ \t]*$/ { match($0, /^[ \t]*/); limits_indent = RLENGTH; in_limits = 1; next }
    in_limits { match($0, /^[ \t]*/); if (RLENGTH <= limits_indent) in_limits = 0 }
    in_limits && /^[ \t]+memory:/ { print $2; exit }
  ' "$COMPOSE_FILE"
}

# compose writes `1g` / `512m` (a trailing `b` is accepted); systemd wants `1G` / `512M`.
systemd_memory() {
  local value="$1"
  [[ "$value" =~ ^([0-9]+)([kmgKMG])?[bB]?$ ]] || return 1
  printf '%s%s' "${BASH_REMATCH[1]}" "$(printf '%s' "${BASH_REMATCH[2]:-}" | tr '[:lower:]' '[:upper:]')"
}

build_release() {
  local sha release src dst
  step "build ($REPO_ROOT)"
  cd "$REPO_ROOT"
  run npm ci --no-audit --no-fund
  run npm run build
  sha="$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || printf 'nogit')"
  release="$RELEASES/$(date +%Y%m%d-%H%M%S)-$sha"
  step "assemble release $release (same copy list as the Dockerfile)"
  run mkdir -p "$release"
  while read -r src dst; do
    run mkdir -p "$release/$dst"
    run cp -a "$REPO_ROOT/$src/." "$release/$dst/"
  done < <(dockerfile_copies)
  run chown -R "$SERVICE_USER:$SERVICE_USER" "$release"
  NEW_RELEASE="$release"
}

# `ln -sfn` onto a side name, then `mv -T` over `current`: rename(2) is atomic, so the
# service never sees a missing or half-written link.
switch_current() {
  local target="$1"
  step "point current at $target (atomic)"
  run ln -sfn "$target" "$CURRENT.new"
  run mv -T "$CURRENT.new" "$CURRENT"
}

list_releases() {
  find "$RELEASES" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort
}

prune_releases() {
  local live old i=0
  local -a all=()
  step "keep the $KEEP_RELEASES newest releases"
  while IFS= read -r old; do all+=("$old"); done < <(list_releases)
  # Under --dry-run the new release was only announced, never created: count it anyway.
  [ -d "$NEW_RELEASE" ] || all+=("$NEW_RELEASE")
  live="$(readlink -f "$CURRENT" 2>/dev/null || true)"
  while [ $(( ${#all[@]} - i )) -gt "$KEEP_RELEASES" ]; do
    old="${all[$i]}"; i=$((i + 1))
    [ "$(readlink -f "$old")" = "$live" ] && continue
    run rm -rf "$old"
  done
}

write_unit() {
  local heap node_bin unit_file compose_limit memory_max
  heap="$(node_heap_mb)"
  [ -n "$heap" ] || die "could not read --max-old-space-size from $DOCKERFILE"
  compose_limit="$(compose_memory_limit)"
  [ -n "$compose_limit" ] || die "could not read services.$APP_SERVICE.deploy.resources.limits.memory from $COMPOSE_FILE: the unit's MemoryMax= takes that value so both modes share one ceiling; add it (e.g. 'memory: 1g'), then re-run"
  memory_max="$(systemd_memory "$compose_limit")" || die "unsupported memory limit '$compose_limit' under services.$APP_SERVICE in $COMPOSE_FILE: use <number>[k|m|g] (e.g. 1g, 512m), then re-run"
  node_bin="$(command -v node)"
  step "systemd unit $UNIT_NAME"
  if [ "$DRY_RUN" -eq 1 ]; then
    unit_file="$(mktemp -d)/$UNIT_NAME"
    printf '[dry-run] systemd unit (preview): %s\n' "$unit_file"
  else
    unit_file="$UNIT_PATH"
  fi
  cat >"$unit_file" <<EOF
[Unit]
Description=SynapMail ($NAME)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$SERVICE_USER
Group=$SERVICE_USER
WorkingDirectory=$CURRENT
EnvironmentFile=$ENV_FILE
Environment=NODE_ENV=production
Environment=PORT=$PORT
# Next 14.2 builds the middleware req.url from HOSTNAME: with 127.0.0.1 the unauthenticated redirect becomes an
# absolute, wrong Location (https://localhost:$PORT/login); only HOSTNAME=localhost keeps it relative. Node then
# resolves localhost to ::1 first, so ipv4first makes it bind 127.0.0.1 where the reverse proxy expects it.
Environment=HOSTNAME=localhost
Environment=NODE_OPTIONS=--dns-result-order=ipv4first
ExecStart=$node_bin --max-old-space-size=$heap server.js
# Same ceiling as the container (docker-compose.yml limits.memory): a runaway app is killed before it saturates the host.
MemoryMax=$memory_max
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$RELEASES
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
  run systemctl daemon-reload
  run systemctl enable "$NAME"
}

restart_and_wait() {
  local url="http://127.0.0.1:$PORT/login" code waited=0
  step "restart $NAME and wait for GET $url = 200 (up to ${LOGIN_WAIT_SECONDS}s)"
  run systemctl restart "$NAME"
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '[dry-run] curl -s -o /dev/null -w %%{http_code} %s  # until 200, else: journalctl -u %s -n 50 --no-pager and exit 1\n' "$url" "$NAME"
    return 0
  fi
  while [ "$waited" -lt "$LOGIN_WAIT_SECONDS" ]; do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$url" || true)"
    if [ "$code" = "200" ]; then printf '%s answered 200 after %ss\n' "$url" "$waited"; return 0; fi
    sleep 2; waited=$((waited + 2))
  done
  journalctl -u "$NAME" -n 50 --no-pager >&2 || true
  die "$url did not answer 200 within ${LOGIN_WAIT_SECONDS}s (last status: ${code:-none}); the last 50 log lines are above — fix the cause (usually DATABASE_URL or a port already in use) and re-run, or run --rollback to return to the previous release"
}

install_server() {
  require_root
  require_node
  run mkdir -p "$RELEASES"
  require_env_file
  ensure_user
  build_release
  switch_current "$NEW_RELEASE"
  prune_releases
  write_unit
  restart_and_wait
  step "done: $NAME serves http://127.0.0.1:$PORT from $CURRENT -> $NEW_RELEASE"
}

rollback_server() {
  local live previous="" candidate
  local -a all=()
  require_root
  while IFS= read -r candidate; do all+=("$candidate"); done < <(list_releases)
  [ "${#all[@]}" -gt 0 ] || die "no release found under $RELEASES: nothing to roll back to (run --mode=server first)"
  live="$(readlink -f "$CURRENT" 2>/dev/null || true)"
  for candidate in "${all[@]}"; do
    [ "$(readlink -f "$candidate")" = "$live" ] && break
    previous="$candidate"
  done
  [ -n "$previous" ] || die "no previous release before ${live:-<no current link>} under $RELEASES: nothing to roll back to (releases: ${all[*]})"
  switch_current "$previous"
  restart_and_wait
  step "done: $NAME rolled back to $previous"
}

if [ "$MODE" = "docker" ]; then
  install_docker
elif [ "$ROLLBACK" -eq 1 ]; then
  rollback_server
else
  install_server
fi
