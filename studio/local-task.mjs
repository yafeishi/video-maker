// The studio starts this helper in the job's own process group. No shell parsing.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../core/', import.meta.url));
const [task, dir, python, step, duration] = process.argv.slice(2);
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' });
if (task === 'asr') {
  run(python, path.join(root, 'tts/asr_check.py'), path.join(dir, 'lines.json'), path.join(dir, 'voices'));
  run(
    python,
    path.join(root, 'tts/asr_mix.py'),
    path.join(dir, 'out/mix.wav'),
    path.join(dir, 'events.json'),
  );
} else if (task === 'sheet') {
  const stills = path.join(dir, 'stills');
  fs.mkdirSync(stills, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(stills, '.sheet-'));
  try {
    run(
      process.execPath,
      path.join(root, 'render/still.mjs'),
      dir,
      '--range',
      '0:' + Math.max(0, Number(duration) - 0.05).toFixed(2) + ':' + step,
      '--prefix',
      'sheet_',
      '--out',
      tmp,
    );
    const frames = fs
      .readdirSync(tmp)
      .filter((f) => f.endsWith('.jpg'))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (!frames.length) throw Error('未生成静帧');
    const result = path.join(tmp, 'contact.jpg');
    run(
      python,
      path.join(root, 'render/sheet.py'),
      result,
      ...frames.map((f) => path.join(tmp, f)),
      '--cols',
      '5',
      '--w',
      '384',
    );
    const old = fs.readdirSync(stills).filter((f) => /^sheet_\d+\.jpg$/.test(f));
    const name = 'sheet_' + Date.now() + '.jpg';
    fs.renameSync(result, path.join(stills, name));
    for (const f of old) if (f !== name) fs.rmSync(path.join(stills, f));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
} else throw Error('未知任务');
