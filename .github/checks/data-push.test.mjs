// Guards the data robot's push to main (see SPEC.md, R1-R7).
//
// Static part: the only job that pushes checks out with the deploy key, keeps
// the credentials for its push, marks its commit [skip ci], and no token has
// write access to the repository contents.
// Simulation part: runs the real `run:` script of the commit step against a
// throwaway bare remote (file://), with no global git config.
//
// DATA_PUSH_WORKFLOW=<file> replaces update-data.yml in the set that is read
// (used to prove the test is red on the previous version).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const WORKFLOWS_DIR = path.join(ROOT, '.github', 'workflows');
const DATA_WORKFLOW = 'update-data.yml';
const PUSH_JOB = 'update-and-deploy';
const COMMIT_STEP = 'Commit brands cache and country history if changed';
const SECRET_NAME = 'DATA_PUSH_KEY';
const SECRET_EXPR = '${{ secrets.DATA_PUSH_KEY }}';
const COMMIT_SUBJECT = 'chore: update brands cache & country history $(date -u +%Y-%m-%dT%H:%M:%SZ)';
const COMMIT_LINE = `git commit -m "${COMMIT_SUBJECT}" -m "[skip ci]"`;

function loadYaml() {
  try {
    return createRequire(new URL('../../apps/web/package.json', import.meta.url))('js-yaml');
  } catch {
    return assert.fail('js-yaml introuvable : lancer npm ci dans apps/web');
  }
}
const yaml = loadYaml();

// { file: { text, doc } } for every workflow, with update-data.yml optionally replaced.
function readWorkflows() {
  const files = readdirSync(WORKFLOWS_DIR).filter((f) => /\.ya?ml$/.test(f));
  const out = {};
  for (const file of files) {
    const source =
      file === DATA_WORKFLOW && process.env.DATA_PUSH_WORKFLOW
        ? path.resolve(process.env.DATA_PUSH_WORKFLOW)
        : path.join(WORKFLOWS_DIR, file);
    const text = readFileSync(source, 'utf8');
    out[file] = { text, doc: yaml.load(text) };
  }
  assert.ok(out[DATA_WORKFLOW], `${DATA_WORKFLOW} absent de .github/workflows`);
  return out;
}
const workflows = readWorkflows();
const dataDoc = workflows[DATA_WORKFLOW].doc;
const pushJob = dataDoc?.jobs?.[PUSH_JOB];

function steps(job) {
  return Array.isArray(job?.steps) ? job.steps : [];
}
const isCheckout = (st) => typeof st.uses === 'string' && st.uses.startsWith('actions/checkout@');
function checkoutStep() {
  const all = steps(pushJob).filter(isCheckout);
  assert.equal(all.length, 1, `R1 : un seul step actions/checkout attendu dans le job ${PUSH_JOB} (trouvé : ${all.length})`);
  return all[0];
}
function commitStep() {
  const s = steps(pushJob).find((st) => st.name === COMMIT_STEP);
  assert.ok(s && typeof s.run === 'string', `step « ${COMMIT_STEP} » introuvable dans ${PUSH_JOB}`);
  return s;
}

// Every string value of a parsed document, with its path.
function* strings(value, at = []) {
  if (typeof value === 'string') yield [at, value];
  else if (Array.isArray(value)) for (const [i, v] of value.entries()) yield* strings(v, [...at, i]);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) yield* strings(v, [...at, k]);
}

// ---------------------------------------------------------------- static ----

test('S1 : un seul step fait git push, dans update-data.yml › update-and-deploy', () => {
  const pushers = [];
  for (const [file, { doc }] of Object.entries(workflows)) {
    for (const [jobName, job] of Object.entries(doc?.jobs ?? {})) {
      for (const st of steps(job)) {
        if (typeof st.run === 'string' && /\bgit\s+push\b/.test(st.run)) pushers.push(`${file} › ${jobName} › ${st.name}`);
      }
    }
  }
  assert.deepEqual(pushers, [`${DATA_WORKFLOW} › ${PUSH_JOB} › ${COMMIT_STEP}`], 'S1 : steps qui poussent');
});

test('R1 ssh-key : le checkout du job qui pousse utilise la clé de déploiement', () => {
  assert.equal(checkoutStep().with?.['ssh-key'], SECRET_EXPR, `R1 : with.ssh-key doit valoir ${SECRET_EXPR}`);
});

test('R1 persist-credentials : true écrit explicitement (le push final en dépend)', () => {
  assert.equal(
    checkoutStep().with?.['persist-credentials'],
    true,
    'R1 : with.persist-credentials doit être true (sinon le git push final perd la clé)',
  );
});

test('R1 transport : rien ne remplace le remote SSH entre le checkout et le push', () => {
  const all = steps(pushJob);
  const [from, to] = [all.indexOf(checkoutStep()), all.indexOf(commitStep())];
  assert.ok(from < to, 'R1 transport : le checkout doit précéder le step de commit');
  const between = all.slice(from + 1, to + 1);
  const rewrites = between
    .filter((st) => typeof st.run === 'string' && /remote\s+set-url|url\.[^\s]*\.insteadOf|core\.sshCommand|GIT_SSH/i.test(st.run))
    .map((st) => st.name);
  assert.deepEqual(rewrites, [], 'R1 transport : un step réécrit le remote ou la commande SSH (le push retomberait sur le jeton)');
  // GIT_SSH_COMMAND & co. override core.sshCommand written by checkout.
  const envs = [['workflow', dataDoc.env], ['job', pushJob.env], ...between.map((st) => [st.name, st.env])];
  const gitEnv = envs.flatMap(([where, env]) =>
    Object.keys(env ?? {}).filter((k) => /^GIT_(SSH|CONFIG_)/i.test(k)).map((k) => `${where}: ${k}`),
  );
  assert.deepEqual(gitEnv, [], 'R1 transport : une variable env remplace la configuration SSH du checkout');
});

test('R5 secret 3a : DATA_PUSH_KEY référencé une seule fois, sous with.ssh-key', () => {
  const textHits = Object.entries(workflows).flatMap(([file, { text }]) =>
    text.split('\n').flatMap((line, i) => (line.includes(SECRET_NAME) ? [`${file}:${i + 1}`] : [])),
  );
  assert.equal(textHits.length, 1, `R5 secret 3a : ${SECRET_NAME} doit apparaître exactement une fois (trouvé : ${textHits.join(', ') || 'aucune'})`);
  const idx = steps(pushJob).indexOf(checkoutStep());
  const valueHits = Object.entries(workflows).flatMap(([file, { doc }]) =>
    [...strings(doc)].filter(([, v]) => v.includes(SECRET_NAME)).map(([at]) => `${file}:${at.join('.')}`),
  );
  assert.deepEqual(valueHits, [`${DATA_WORKFLOW}:jobs.${PUSH_JOB}.steps.${idx}.with.ssh-key`], 'R5 secret 3a : seule place autorisée');
});

test('R5 secret 3b : DATA_PUSH_KEY jamais dans un run ni un env', () => {
  const leaks = [];
  for (const [file, { doc }] of Object.entries(workflows)) {
    for (const [at, v] of strings(doc)) {
      if (v.includes(SECRET_NAME) && (at.includes('run') || at.includes('env'))) leaks.push(`${file}:${at.join('.')}`);
    }
  }
  assert.deepEqual(leaks, [], `R5 secret 3b : ${SECRET_NAME} exposé dans un run ou un env`);
});

test('R4 contents : read ; pages, id-token et actions inchangés', () => {
  assert.equal(dataDoc?.permissions?.contents, 'read', 'R4 : permissions.contents doit être read (aucun jeton en écriture)');
  assert.equal(dataDoc.permissions.pages, 'write', 'R4 : permissions.pages');
  assert.equal(dataDoc.permissions['id-token'], 'write', 'R4 : permissions.id-token');
  assert.equal(dataDoc.permissions.actions, 'read', 'R4 : permissions.actions');
  for (const [name, job] of Object.entries(dataDoc.jobs ?? {})) {
    const p = job?.permissions;
    const contents = typeof p === 'string' ? p : p?.contents;
    assert.ok(
      contents === undefined || contents === 'read' || contents === 'none',
      `R4 contents : le job ${name} redonne contents: ${contents} au jeton`,
    );
  }
});

test('R2 [skip ci] : sujet du commit inchangé, [skip ci] dans le corps', () => {
  const lines = commitStep().run.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('git commit'));
  assert.deepEqual(lines, [COMMIT_LINE], 'R2 [skip ci] : ligne git commit attendue');
});

// ------------------------------------------------------------ simulation ----

const TMP = mkdtempSync(path.join(tmpdir(), 'data-push-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

// Inherited GIT_* variables (hooks, GIT_DIR, GIT_INDEX_FILE…) would make the
// spawned git act on the real worktree: drop them all, then isolate.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && k !== 'BASH_ENV'));
Object.assign(ENV, {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  HOME: path.join(TMP, 'home'),
  LC_ALL: 'C',
});
mkdirSync(ENV.HOME);

const HUMAN = ['-c', 'user.name=Human', '-c', 'user.email=human@example.invalid'];
const BRANDS = 'apps/web/brands-cache.json';
const HISTORY = 'apps/web/public/data/history-countries.json';
const PRICES = 'apps/web/public/data/prices.json'; // tracked, regenerated, never committed by the step
const OTHER = 'apps/web/other.txt';

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, env: ENV, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')} (${cwd}) : ${r.stderr}`);
  return r.stdout.trim();
}
function write(repo, rel, content) {
  mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  writeFileSync(path.join(repo, rel), content);
}

let caseNo = 0;
// Bare remote with one commit on main, the robot's clone, and a human's clone.
function setup() {
  const dir = path.join(TMP, `case-${++caseNo}`);
  const remote = path.join(dir, 'remote.git');
  const url = `file://${remote}`;
  mkdirSync(dir);
  git(dir, 'init', '--quiet', '--bare', '-b', 'main', remote);
  const seed = path.join(dir, 'seed');
  git(dir, 'init', '--quiet', '-b', 'main', seed);
  write(seed, BRANDS, '{"brands":1}\n');
  write(seed, HISTORY, '{"points":1}\n');
  write(seed, PRICES, '{"prices":1}\n');
  write(seed, OTHER, 'one\n');
  git(seed, 'add', '-A');
  git(seed, ...HUMAN, 'commit', '--quiet', '-m', 'seed');
  git(seed, 'push', '--quiet', url, 'main');
  const robot = path.join(dir, 'robot');
  const human = path.join(dir, 'human');
  git(dir, 'clone', '--quiet', url, robot);
  git(dir, 'clone', '--quiet', url, human);
  return { dir, remote, robot, human };
}
function humanPushes(human, rel, content) {
  write(human, rel, content);
  git(human, 'add', rel);
  git(human, ...HUMAN, 'commit', '--quiet', '-m', `human: ${rel}`);
  git(human, 'push', '--quiet');
  return git(human, 'rev-parse', 'HEAD');
}
// Runs the step as GitHub does for a `run:` without `shell:` on Linux
// (`bash -e {0}`), in the job's working-directory (apps/web).
function runCommitStep({ dir, robot }) {
  const script = path.join(dir, 'commit-step.sh');
  writeFileSync(script, commitStep().run);
  // Most specific wins, as on GitHub: step, then job defaults, then workflow defaults.
  const workdir =
    commitStep()['working-directory'] ??
    pushJob?.defaults?.run?.['working-directory'] ??
    dataDoc?.defaults?.run?.['working-directory'] ??
    '.';
  const r = spawnSync('bash', ['-e', script], { cwd: path.join(robot, workdir), env: ENV, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
const remoteHead = (remote) => git(remote, 'rev-parse', 'main');

test('simulation 1 : push direct, sujet conforme et [skip ci] dans le corps', () => {
  const ctx = setup();
  const before = remoteHead(ctx.remote);
  write(ctx.robot, BRANDS, '{"brands":2}\n');
  const { status, out } = runCommitStep(ctx);
  assert.equal(status, 0, out);
  assert.equal(git(ctx.remote, 'rev-parse', 'main~1'), before, 'un commit de plus sur le remote');
  assert.match(
    git(ctx.remote, 'log', '-1', '--format=%s', 'main'),
    /^chore: update brands cache & country history \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,
    'S6 : sujet du commit',
  );
  assert.equal(git(ctx.remote, 'log', '-1', '--format=%an <%ae>', 'main'), 'github-actions[bot] <github-actions[bot]@users.noreply.github.com>');
  assert.ok(git(ctx.remote, 'log', '-1', '--format=%b', 'main').includes('[skip ci]'), 'S6 [skip ci] : absent du corps du commit');
});

test('simulation 2 : push rejeté → rebase (autostash) → relance acceptée', () => {
  const ctx = setup();
  const humanHead = humanPushes(ctx.human, OTHER, 'two\n');
  write(ctx.robot, BRANDS, '{"brands":2}\n');
  write(ctx.robot, PRICES, '{"prices":2}\n'); // tracked, modified, not staged by the step
  const { status, out } = runCommitStep(ctx);
  assert.equal(status, 0, out);
  assert.match(out, /Push rejected — rebasing on the remote branch \(attempt 2\)/);
  assert.equal(git(ctx.remote, 'rev-parse', 'main~1'), humanHead, 'S7 : le commit humain reste sous celui du robot');
  assert.match(git(ctx.remote, 'log', '-1', '--format=%s', 'main'), /^chore: update brands cache/);
  assert.equal(git(ctx.robot, 'rev-parse', 'HEAD'), remoteHead(ctx.remote));
  assert.equal(readFileSync(path.join(ctx.robot, PRICES), 'utf8'), '{"prices":2}\n', '--autostash : fichier non commité conservé');
  assert.equal(git(ctx.robot, 'status', '--porcelain', '--', PRICES), `M ${PRICES}`);
});

test('simulation 3 : conflit de rebase → avertissement, sortie 1, rebase annulé', () => {
  const ctx = setup();
  const humanHead = humanPushes(ctx.human, HISTORY, '{"points":"human"}\n');
  write(ctx.robot, HISTORY, '{"points":"robot"}\n');
  const { status, out } = runCommitStep(ctx);
  assert.equal(status, 1, out);
  assert.match(out, /::warning::Could not push the brands cache \/ country history; the next run will retry\./);
  assert.equal(existsSync(path.join(ctx.robot, '.git', 'rebase-merge')), false, 'rebase-merge restant');
  assert.equal(existsSync(path.join(ctx.robot, '.git', 'rebase-apply')), false, 'rebase-apply restant');
  assert.equal(remoteHead(ctx.remote), humanHead, 'remote inchangé');
});

test('simulation 4 : rien à committer → sortie 0, aucun commit', () => {
  const ctx = setup();
  const before = remoteHead(ctx.remote);
  write(ctx.robot, PRICES, '{"prices":2}\n'); // not one of the committed files
  const { status, out } = runCommitStep(ctx);
  assert.equal(status, 0, out);
  assert.match(out, /No brand or history changes/);
  assert.equal(remoteHead(ctx.remote), before, 'S8 : remote inchangé');
  assert.equal(git(ctx.robot, 'rev-parse', 'HEAD'), before, 'S8 : aucun commit local');
});
