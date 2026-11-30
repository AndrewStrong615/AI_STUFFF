import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Section 10.5 / R18: bin/check-zero-cost.sh, run with fixture files instead of the box's.

const SCRIPT = fileURLToPath(new URL('../../bin/check-zero-cost.sh', import.meta.url));
const FIX = fileURLToPath(new URL('../fixtures/zero-cost/', import.meta.url));
const SECRET = 'sk-ant-api03-DO-NOT-PRINT-ME';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'zero-cost-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function file(name: string, body: string): string {
  const p = join(dir, name);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, body);
  return p;
}

function check(o: { files?: string[]; units?: string[]; env?: Record<string, string>; cpu?: string; mem?: string } = {}) {
  const r = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH ?? '',
      HOME: dir,
      ZERO_COST_FILES: (o.files ?? []).join(':'),
      ZERO_COST_UNITS: (o.units ?? []).join(':'),
      ZERO_COST_PLATFORM: 'Linux',
      ZERO_COST_PLISTS: '',
      ZERO_COST_LAUNCHCTL: '0',
      ZERO_COST_CPUINFO: join(FIX, o.cpu ?? 'cpuinfo-2'),
      ZERO_COST_MEMINFO: join(FIX, o.mem ?? 'meminfo-12g'),
      ...o.env,
    },
  });
  return { code: r.status, out: r.stdout + r.stderr };
}

describe('check-zero-cost.sh', () => {
  it('passes on a clean free-shape box and prints the manual checklist', () => {
    const bashrc = file('.bashrc', 'export PATH="$HOME/bin:$PATH"\nalias ll="ls -l"\n');
    const r = check({ files: [bashrc] });
    expect(r.code).toBe(0);
    expect(r.out).not.toMatch(/FAIL|WARN/);
    expect(r.out).toContain('Result: PASS');
    expect(r.out).toContain('Extra usage is off in Claude → Settings → Usage');
    expect(r.out).toContain('Always Free');
    expect(r.out).toContain('Tailscale is on the free Personal plan');
  });

  it('fails when ANTHROPIC_API_KEY is in the current environment', () => {
    const r = check({ env: { ANTHROPIC_API_KEY: SECRET } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL\s+ANTHROPIC_API_KEY is set in the current environment/);
    expect(r.out).not.toContain(SECRET);
  });

  it.each([
    ['jarvis.env', `ANTHROPIC_API_KEY=${SECRET}\n`],
    ['.bashrc', `# my stuff\nexport ANTHROPIC_API_KEY="${SECRET}"\n`],
    ['.profile', `  export ANTHROPIC_API_KEY='${SECRET}'\n`],
    ['.bash_profile', `ANTHROPIC_API_KEY=$(cat ~/.key)\n`],
    ['.zshrc', `export FOO=1 ANTHROPIC_API_KEY=${SECRET}\n`],
    ['environment', `PATH="/usr/bin"\nANTHROPIC_API_KEY="${SECRET}"\n`],
  ])('fails when %s sets ANTHROPIC_API_KEY, without printing it', (name, body) => {
    const f = file(name, body);
    const r = check({ files: [f] });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`FAIL  ANTHROPIC_API_KEY is set in ${f}`);
    expect(r.out).toContain('Result: FAIL');
    expect(r.out).not.toContain(SECRET);
  });

  it('ignores comments, empty values and look-alike names', () => {
    const f = file(
      '.bashrc',
      [
        `# export ANTHROPIC_API_KEY=${SECRET}`,
        'export ANTHROPIC_API_KEY=',
        'ANTHROPIC_API_KEY=""',
        'unset ANTHROPIC_API_KEY',
        `MY_ANTHROPIC_API_KEY_BACKUP=${SECRET}`,
      ].join('\n') + '\n',
    );
    const r = check({ files: [f] });
    expect(r.code).toBe(0);
    expect(r.out).toContain('OK    ANTHROPIC_API_KEY is not set anywhere checked');
  });

  it('fails when the jarvis systemd unit sets it (Environment=, drop-in, EnvironmentFile=)', () => {
    const unit = file('systemd/jarvis.service', '[Service]\nEnvironment=NODE_ENV=production\nExecStart=/usr/bin/node x\n');
    const clean = check({ units: [unit] });
    expect(clean.code).toBe(0);

    writeFileSync(unit, `[Service]\nEnvironment="NODE_ENV=production" "ANTHROPIC_API_KEY=${SECRET}"\n`);
    let r = check({ units: [unit] });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`ANTHROPIC_API_KEY is set in ${unit}`);

    writeFileSync(unit, '[Service]\nExecStart=/usr/bin/node x\n');
    const dropIn = file('systemd/jarvis.service.d/override.conf', `[Service]\nEnvironment=ANTHROPIC_API_KEY=${SECRET}\n`);
    r = check({ units: [unit] });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`ANTHROPIC_API_KEY is set in ${dropIn}`);

    rmSync(dropIn);
    const envFile = file('secrets.env', `ANTHROPIC_API_KEY=${SECRET}\n`);
    writeFileSync(unit, `[Service]\nEnvironmentFile=-${envFile}\n`);
    r = check({ units: [unit] });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`ANTHROPIC_API_KEY is set in ${envFile}`);
    expect(r.out).not.toContain(SECRET);
  });

  it.each([
    'OPENAI_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'AWS_SECRET_ACCESS_KEY',
    'AZURE_OPENAI_API_KEY',
    'MISTRAL_API_KEY',
    'COHERE_API_KEY',
    'GROQ_API_KEY',
    'ELEVENLABS_API_KEY',
    'DEEPGRAM_API_KEY',
  ])('warns but passes for %s', (key) => {
    const f = file('jarvis.env', `${key}=${SECRET}\n`);
    const r = check({ files: [f], env: { [key]: SECRET } });
    expect(r.code).toBe(0);
    expect(r.out).toContain(`WARN  ${key} is set in the current environment`);
    expect(r.out).toContain(`WARN  ${key} is set in ${f}`);
    expect(r.out).toContain('Result: PASS');
    expect(r.out).not.toContain(SECRET);
  });

  it('warns when the box is bigger than 2 cores / 12 GB', () => {
    const r = check({ cpu: 'cpuinfo-4', mem: 'meminfo-24g' });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/WARN\s+This box has 4 cores, over the free shape of 2/);
    expect(r.out).toMatch(/WARN\s+This box has 23\.4 GB of memory, over the free shape of 12 GB/);
  });

  it('does not warn at exactly the free shape', () => {
    const r = check({ cpu: 'cpuinfo-2', mem: 'meminfo-12g' });
    expect(r.out).toContain('OK    Cores: 2');
    expect(r.out).toMatch(/OK\s+Memory: 11\.4 GB/);
  });

  it('skips files that do not exist', () => {
    const r = check({ files: [join(dir, 'nope'), '/definitely/not/here'], units: [join(dir, 'none.service')] });
    expect(r.code).toBe(0);
  });

  describe('on a Mac (Darwin)', () => {
    const plist = (env: string) =>
      `<?xml version="1.0"?>\n<plist version="1.0"><dict><key>Label</key><string>com.jarvis.server</string>` +
      `<key>EnvironmentVariables</key><dict>${env}</dict></dict></plist>\n`;

    it('skips the box-size check and the Oracle line, and passes when clean', () => {
      const env = file('.jarvis/jarvis.env', 'PORT=8080\nGITHUB_TOKEN=ghp_x\n');
      const p = file('LaunchAgents/com.jarvis.server.plist', plist('<key>PATH</key><string>/usr/bin</string>'));
      const r = check({ files: [env], env: { ZERO_COST_PLATFORM: 'Darwin', ZERO_COST_PLISTS: p, ZERO_COST_CPUINFO: '/nope' } });
      expect(r.code).toBe(0);
      expect(r.out).not.toMatch(/FAIL|WARN/);
      expect(r.out).toContain('Running on your own Mac');
      expect(r.out).not.toContain('Always Free');
      expect(r.out).toContain('Extra usage is off');
    });

    it('fails when a launchd plist sets ANTHROPIC_API_KEY, without printing it', () => {
      const p = file('LaunchAgents/com.jarvis.server.plist', plist(`<key>ANTHROPIC_API_KEY</key><string>${SECRET}</string>`));
      const r = check({ env: { ZERO_COST_PLATFORM: 'Darwin', ZERO_COST_PLISTS: p } });
      expect(r.code).toBe(1);
      expect(r.out).toContain(`FAIL  ANTHROPIC_API_KEY is set in ${p}`);
      expect(r.out).not.toContain(SECRET);
    });

    it('warns for another paid key in a plist', () => {
      const p = file('LaunchAgents/com.jarvis.awake.plist', plist('<key>OPENAI_API_KEY</key><string>sk-x</string>'));
      const r = check({ env: { ZERO_COST_PLATFORM: 'Darwin', ZERO_COST_PLISTS: p } });
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/WARN\s+OPENAI_API_KEY is set in .*com\.jarvis\.awake\.plist/);
    });

    it('finds the key in the Mac env file and in ~/.zprofile by default', () => {
      file('.jarvis/jarvis.env', `ANTHROPIC_API_KEY='${SECRET}'\n`);
      file('.zprofile', `export ANTHROPIC_API_KEY=${SECRET}\n`);
      const r = spawnSync('bash', [SCRIPT], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH ?? '', HOME: dir, ZERO_COST_PLATFORM: 'Darwin', ZERO_COST_PLISTS: '', ZERO_COST_LAUNCHCTL: '0' },
      });
      expect(r.status).toBe(1);
      expect(r.stdout).toContain(`${dir}/.jarvis/jarvis.env`);
      expect(r.stdout).toContain(`${dir}/.zprofile`);
      expect(r.stdout).not.toContain(SECRET);
    });
  });

  it('on WSL (Windows) skips the box-size check and scans ~/.jarvis/jarvis.env', () => {
    file('.jarvis/jarvis.env', `ANTHROPIC_API_KEY=${SECRET}\n`);
    const r = spawnSync('bash', [SCRIPT], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', HOME: dir, ZERO_COST_PLATFORM: 'WSL', ZERO_COST_CPUINFO: '/nope' },
    });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('Running on your own Windows PC');
    expect(r.stdout).toContain(`${dir}/.jarvis/jarvis.env`);
    expect(r.stdout).not.toContain('Always Free');
    expect(r.stdout).not.toContain(SECRET);
  });
});
