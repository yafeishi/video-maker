import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// Execute only packaged operations. Remote inputs are data, never program text.
export function ego(job, progress = () => {}, onGenerated = () => {}) {
  const source = fs.readFileSync(fileURLToPath(new URL('./driver.txt', import.meta.url)), 'utf8');
  const input = Buffer.from(JSON.stringify(job)).toString('base64');
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.EGO_BIN || 'ego-browser', ['nodejs'], { timeout: 900000 });
    let result;
    for (const stream of [child.stdout, child.stderr]) {
      let line = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        line += chunk;
        while (line.includes('\n')) {
          const at = line.indexOf('\n'),
            current = line.slice(0, at);
          line = line.slice(at + 1);
          if (!current.startsWith('STUDIO_EVENT ')) continue;
          const msg = JSON.parse(current.slice(13));
          if (msg.progress) progress(msg.progress);
          else if (msg.generated) onGenerated(msg);
          else result = msg;
        }
      });
    }
    child.stdin.on('error', () => {});
    child.on('error', () => reject(new Error('浏览器暂不可用')));
    child.on('close', () =>
      result?.ok ? resolve(result) : reject(new Error(result?.error || '后台浏览器未返回结果，请管理员核查')),
    );
    child.stdin.end('const job=JSON.parse(Buffer.from("' + input + '","base64").toString());\n' + source);
  });
}
