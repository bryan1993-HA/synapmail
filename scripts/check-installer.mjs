#!/usr/bin/env node
/**
 * Bench for `scripts/install.sh`, the one installer behind both deployment modes.
 *
 * PURE: no Docker, no systemd, no root, no network. Every run uses `--dry-run`, which
 * prints the plan instead of executing it and writes the systemd unit into a temporary
 * directory. The bench reads that plan and that file and checks:
 *
 *  docker : `docker compose up -d --build`, then the two bounded prunes (image, builder),
 *           and NEVER a volume prune — volumes hold the database.
 *  server : `npm ci` + `npm run build`, a release assembled from the SAME copy list as the
 *           `Dockerfile` runner stage (the bench reads the Dockerfile, the script too — one
 *           source), `--max-old-space-size` equal to the Dockerfile's, an atomic `current`
 *           switch (`ln -sfn` + `mv -T`), retention of the 3 newest releases, a systemd unit
 *           with the expected keys, a wait on `GET /login`, and no secret echoed. The unit's
 *           `MemoryMax=` equals the `synapmail` service memory limit in `docker-compose.yml`
 *           (same ceiling in both modes; compose `1g` -> systemd `1G`), and the script refuses a
 *           compose file without that limit. `postgres` is capped too.
 *  refusals: unknown option, docker-only/server-only option mixes, `--rollback` with no
 *           previous release, no `--mode` without a terminal.
 *
 *   node scripts/check-installer.mjs
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const SCRIPT = join(ROOT, 'scripts', 'install.sh')
const DOCKERFILE = readFileSync(join(ROOT, 'Dockerfile'), 'utf8')
const COMPOSE = readFileSync(join(ROOT, 'docker-compose.yml'), 'utf8')
const SECRET = 'bench-secret-do-not-print-7f3a'

const failures = []
const check = (label, ok, detail = '') => {
  if (ok) { console.log(`  ok   ${label}`); return }
  console.error(`  FAIL ${label}${detail ? `\n       ${detail}` : ''}`)
  failures.push(label)
}

if (!existsSync(SCRIPT)) {
  console.error(`  FAIL scripts/install.sh is absent (${SCRIPT})`)
  process.exit(1)
}

const run = (args, input = '', script = SCRIPT) => {
  const r = spawnSync('bash', [script, ...args], { encoding: 'utf8', input, env: { ...process.env, LC_ALL: 'C' } })
  return { code: r.status, out: r.stdout ?? '', err: r.stderr ?? '', all: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}

// The Dockerfile runner stage is the contract: `COPY --from=<stage> /app/<src> <dst>`.
const runnerStage = DOCKERFILE.slice(DOCKERFILE.search(/^FROM .* AS runner$/m))
const copies = [...runnerStage.matchAll(/^COPY --from=\S+(?: --chown=\S+)? \/app\/(\S+) (\S+)$/gm)]
  .map(([, src, dst]) => [src, dst.replace(/^\.\/?/, '') || '.'])
const heapMb = DOCKERFILE.match(/--max-old-space-size=(\d+)/)?.[1]
check('Dockerfile runner stage lists at least 4 copies', copies.length >= 4, JSON.stringify(copies))
check('Dockerfile pins --max-old-space-size', Boolean(heapMb), 'no --max-old-space-size in the Dockerfile CMD')

// docker-compose.yml is the single source of the memory ceiling: `services.<name>.deploy.resources.limits.memory`.
const composeMemoryLimit = (name) => {
  const block = COMPOSE.match(new RegExp(`^  ${name}:\\n((?:(?!^  \\S|^\\S)[\\s\\S])*)`, 'm'))?.[1] ?? ''
  return block.match(/^\s+limits:\n\s+memory:[ \t]*(\S+)/m)?.[1]
}
// compose takes `1g` / `512m` (optionally `1gb`); systemd wants `1G` / `512M`.
const toSystemdMemory = (v) => v.replace(/^(\d+)([kmg])?b?$/i, (_, n, u = '') => n + u.toUpperCase())
const appLimit = composeMemoryLimit('synapmail')
check('compose: synapmail has a memory limit', Boolean(appLimit), 'no deploy.resources.limits.memory under services.synapmail')
check('compose: postgres has a memory limit', Boolean(composeMemoryLimit('postgres')), 'no deploy.resources.limits.memory under services.postgres')

const tmp = mkdtempSync(join(tmpdir(), 'synapmail-installer-'))
try {
  // ── docker mode ──────────────────────────────────────────────────────────────
  {
    const r = run(['--mode=docker', '--dry-run'])
    check('docker: exits 0', r.code === 0, r.all)
    check('docker: builds with compose', /docker compose up -d --build/.test(r.out), r.out)
    check('docker: prunes images', /docker image prune -a -f/.test(r.out), r.out)
    check('docker: prunes the builder cache (bounded)',
      /docker builder prune -f (--reserved-space=\S+|--keep-storage=\S+|--filter until=\S+)/.test(r.out), r.out)
    check('docker: never touches volumes', !/volume prune|--volumes/.test(r.all), r.all)
    const order = ['docker compose up -d --build', 'docker image prune', 'docker builder prune'].map(s => r.out.indexOf(s))
    check('docker: build, then image prune, then builder prune', order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1])), order.join(','))
    for (const opt of ['--port=3501', '--prefix=/opt/x', '--name=x', '--env-file=/tmp/x', '--rollback']) {
      const bad = run(['--mode=docker', '--dry-run', opt])
      check(`docker: refuses ${opt.split('=')[0]}`, bad.code !== 0 && bad.err.includes(opt.split('=')[0]), bad.all)
    }
  }

  // ── server mode ──────────────────────────────────────────────────────────────
  {
    const prefix = join(tmp, 'srv')
    const envFile = join(tmp, 'srv.env')
    mkdirSync(join(prefix, 'releases'), { recursive: true })
    writeFileSync(envFile, `NEXTAUTH_SECRET=${SECRET}\nDATABASE_URL=postgresql://u:${SECRET}@127.0.0.1:5432/db\n`)
    // Three older releases already there: after the new one, only the oldest must go.
    const old = ['20250101-000000-aaaaaaa', '20250102-000000-bbbbbbb', '20250103-000000-ccccccc']
    for (const d of old) mkdirSync(join(prefix, 'releases', d))
    symlinkSync(join(prefix, 'releases', old[2]), join(prefix, 'current'))

    const r = run(['--mode=server', '--dry-run', '--name=synapmail-bench', '--port=3501', `--prefix=${prefix}`, `--env-file=${envFile}`])
    check('server: exits 0', r.code === 0, r.all)
    check('server: npm ci then npm run build', /npm ci[\s\S]*npm run build/.test(r.out), r.out)
    const release = r.out.match(/releases\/(\d{8}-\d{6}-[0-9a-z]+)/)?.[1]
    check('server: a timestamped release directory', Boolean(release), r.out)
    for (const [src, dst] of copies) {
      const re = new RegExp(`cp -a \\S*/${src.replace(/[.]/g, '\\.')}/\\. \\S*/releases/${release}/${dst === '.' ? '' : dst.replace(/[.]/g, '\\.') + '/'}`)
      check(`server: copies ${src} -> ${dst} like the Dockerfile`, re.test(r.out), r.out)
    }
    const copyLines = r.out.split('\n').filter(l => /\bcp -a /.test(l))
    check('server: no copy beyond the Dockerfile list', copyLines.length === copies.length, copyLines.join('\n'))
    check('server: current switched atomically (ln -sfn + mv -T)',
      new RegExp(`ln -sfn \\S*/releases/${release} (\\S+)\\n[\\s\\S]*mv -T \\1 \\S*/current`).test(r.out), r.out)
    check('server: removes only the oldest release', r.out.includes(`rm -rf ${join(prefix, 'releases', old[0])}`)
      && !r.out.includes(old[1]) && !r.out.includes(old[2]), r.out)
    check('server: waits for GET /login = 200 on the given port', /127\.0\.0\.1:3501\/login[\s\S]*200/.test(r.out), r.out)
    check('server: shows journalctl on failure', /journalctl -u synapmail-bench -n 50/.test(r.out), r.out)
    check('server: restarts the unit', /systemctl restart synapmail-bench/.test(r.out), r.out)
    check('server: env file is 600, root-owned, never copied', /chmod 600 \S*srv\.env/.test(r.out) && /chown root:root \S*srv\.env/.test(r.out)
      && !new RegExp(`cp \\S*srv\\.env|releases/${release}/\\.env`).test(r.out), r.out)
    check('server: no secret printed', !r.all.includes(SECRET), r.all)
    check('server: creates the system user without a shell', /useradd[^\n]*--system[^\n]*nologin/.test(r.out) || /useradd[^\n]*nologin[^\n]*--system/.test(r.out), r.out)

    const unitPath = r.out.match(/systemd unit \(preview\): (\S+)/)?.[1]
    check('server: unit preview written to a temporary file', Boolean(unitPath) && existsSync(unitPath), r.out)
    const unit = unitPath && existsSync(unitPath) ? readFileSync(unitPath, 'utf8') : ''
    const expectUnit = {
      'User=synapmail': /^User=synapmail$/m,
      [`EnvironmentFile=${envFile}`]: new RegExp(`^EnvironmentFile=${envFile.replace(/[.]/g, '\\.')}$`, 'm'),
      'Environment=PORT=3501': /^Environment=PORT=3501$/m,
      'Environment=HOSTNAME=localhost': /^Environment=HOSTNAME=localhost$/m,
      'Environment=NODE_OPTIONS=--dns-result-order=ipv4first': /^Environment=NODE_OPTIONS=--dns-result-order=ipv4first$/m,
      [`MemoryMax=${toSystemdMemory(appLimit ?? '')} (the compose limit, systemd units)`]: new RegExp(`^MemoryMax=${toSystemdMemory(appLimit ?? '')}$`, 'm'),
      [`ExecStart=... --max-old-space-size=${heapMb} server.js`]: new RegExp(`^ExecStart=/\\S+ --max-old-space-size=${heapMb} server\\.js$`, 'm'),
      [`WorkingDirectory=${prefix}/current`]: new RegExp(`^WorkingDirectory=${prefix}/current$`, 'm'),
      'Restart=always': /^Restart=always$/m,
      'NoNewPrivileges=true': /^NoNewPrivileges=true$/m,
      'ProtectSystem=strict': /^ProtectSystem=strict$/m,
      'ReadWritePaths= (minimal)': new RegExp(`^ReadWritePaths=${prefix}/releases$`, 'm'),
      'PrivateTmp=true': /^PrivateTmp=true$/m,
    }
    for (const [label, re] of Object.entries(expectUnit)) check(`unit: ${label}`, re.test(unit), unit)
    check('unit: no secret inside', !unit.includes(SECRET), unit)
    // Next 14.2 builds middleware req.url from the bind hostname: HOSTNAME=127.0.0.1 turns the unauthenticated
    // redirect into an absolute, wrong Location (https://localhost:<port>/login); only HOSTNAME=localhost keeps it relative.
    check('unit: never binds HOSTNAME=127.0.0.1', !/HOSTNAME=127\.0\.0\.1/.test(unit), unit)
    if (unitPath) rmSync(dirname(unitPath), { recursive: true, force: true })

    // --rollback: current → the release just before it.
    const rb = run(['--rollback', '--dry-run', '--name=synapmail-bench', '--port=3501', `--prefix=${prefix}`])
    check('rollback: exits 0 with a previous release', rb.code === 0, rb.all)
    check('rollback: repoints current to the previous release',
      new RegExp(`ln -sfn ${join(prefix, 'releases', old[1])} (\\S+)\\n[\\s\\S]*mv -T \\1 \\S*/current`).test(rb.out), rb.out)
    check('rollback: restarts and waits for /login', /systemctl restart synapmail-bench[\s\S]*127\.0\.0\.1:3501\/login/.test(rb.out), rb.out)
    check('rollback: does not rebuild', !/npm run build/.test(rb.out), rb.out)

    // --rollback with nothing before current → a clear refusal.
    const lone = join(tmp, 'lone')
    mkdirSync(join(lone, 'releases', old[0]), { recursive: true })
    symlinkSync(join(lone, 'releases', old[0]), join(lone, 'current'))
    const none = run(['--rollback', '--dry-run', `--prefix=${lone}`])
    check('rollback: refuses when no previous release', none.code !== 0 && /no previous release/i.test(none.err), none.all)
    const empty = join(tmp, 'empty')
    mkdirSync(empty)
    const nothing = run(['--rollback', '--dry-run', `--prefix=${empty}`])
    check('rollback: refuses on an empty prefix', nothing.code !== 0 && /no previous release|no release/i.test(nothing.err), nothing.all)

    // systemd's EnvironmentFile= overrides Environment= for the same name: PORT/HOSTNAME in the .env must be refused.
    const clash = join(tmp, 'clash.env')
    writeFileSync(clash, `DATABASE_URL=postgresql://u:${SECRET}@127.0.0.1:5432/db\nPORT=3000\n`)
    const clashed = run(['--mode=server', '--dry-run', `--prefix=${prefix}`, `--env-file=${clash}`])
    check('server: refuses an env file that sets PORT or HOSTNAME', clashed.code !== 0 && /PORT.*--port/.test(clashed.err), clashed.all)

    // A compose file without the synapmail memory limit: the unit cannot carry MemoryMax=, so the script must refuse
    // and say where the value is read from. Same script + Dockerfile, copied next to a stripped docker-compose.yml.
    const fake = join(tmp, 'nolimit')
    mkdirSync(join(fake, 'scripts'), { recursive: true })
    copyFileSync(SCRIPT, join(fake, 'scripts', 'install.sh'))
    copyFileSync(join(ROOT, 'Dockerfile'), join(fake, 'Dockerfile'))
    writeFileSync(join(fake, 'docker-compose.yml'), COMPOSE.replace(/^ +limits:\n +memory:[^\n]*\n/gm, ''))
    const noLimit = run(['--mode=server', '--dry-run', `--prefix=${prefix}`, `--env-file=${envFile}`], '', join(fake, 'scripts', 'install.sh'))
    check('server: refuses a compose file without the synapmail memory limit',
      noLimit.code !== 0 && /limits\.memory/.test(noLimit.err) && /docker-compose\.yml/.test(noLimit.err), noLimit.all)
    check('server: without the compose limit no unit is written', !/MemoryMax=/.test(noLimit.out), noLimit.out)
  }

  // ── refusals ─────────────────────────────────────────────────────────────────
  {
    const bad = run(['--bogus'])
    const valid = ['--mode', '--name', '--port', '--prefix', '--env-file', '--rollback', '--dry-run']
    check('unknown option: refused, exit != 0', bad.code !== 0 && bad.err.includes('--bogus'), bad.all)
    check('unknown option: the refusal lists every valid option', valid.every(o => bad.err.includes(o)), bad.err)
    const badMode = run(['--mode=cloud', '--dry-run'])
    check('invalid --mode value: refused with the two valid values', badMode.code !== 0 && /docker/.test(badMode.err) && /server/.test(badMode.err), badMode.all)
    const badPort = run(['--mode=server', '--dry-run', '--port=abc'])
    check('invalid --port value: refused', badPort.code !== 0 && badPort.err.includes('--port'), badPort.all)
    const noMode = run(['--dry-run'])
    check('no --mode and no terminal: refused, names --mode', noMode.code !== 0 && noMode.err.includes('--mode'), noMode.all)
    const help = run(['--help'])
    check('--help exits 0 and lists the options', help.code === 0 && valid.every(o => help.out.includes(o)), help.all)
  }

  // ── shellcheck (when present on this machine) ────────────────────────────────
  {
    const which = spawnSync('shellcheck', ['--version'], { encoding: 'utf8' })
    if (which.status === 0) {
      const sc = spawnSync('shellcheck', [SCRIPT], { encoding: 'utf8' })
      check('shellcheck: 0 warnings', sc.status === 0, `${sc.stdout}${sc.stderr}`)
    } else {
      console.log('  skip shellcheck (not installed here)')
    }
    const bashN = spawnSync('bash', ['-n', SCRIPT], { encoding: 'utf8' })
    check('bash -n: parses', bashN.status === 0, bashN.stderr)
    check('script: no AI tool mentioned', !/claude|anthropic|openai|copilot/i.test(readFileSync(SCRIPT, 'utf8')))
  }
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

if (failures.length) {
  console.error(`\ncheck-installer: ${failures.length} failure(s)`)
  process.exit(1)
}
console.log('check-installer: OK')
