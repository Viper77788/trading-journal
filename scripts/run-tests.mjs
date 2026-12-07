import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { readdirSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const testDir = join(process.cwd(), 'src', 'utils', '__tests__');
const outDir = join(process.cwd(), '.tmp-tests');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const files = readdirSync(testDir)
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => join(testDir, f));

const builtFiles = [];
for (const file of files) {
  const outFile = join(
    outDir,
    file.split(/[\\/]/).pop().replace(/\.ts$/, '.mjs')
  );
  await build({
    entryPoints: [file],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    outfile: outFile,
  });
  builtFiles.push(outFile);
}

const res = spawnSync(process.execPath, ['--test', ...builtFiles], {
  stdio: 'inherit',
});

rmSync(outDir, { recursive: true, force: true });
process.exit(res.status ?? 1);
