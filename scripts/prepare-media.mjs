import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, '..');
const contentRoot = path.resolve(webRoot, '..');
const stemsDir = path.join(contentRoot, '五轨合奏');
const outDir = path.join(webRoot, 'public', 'media');

fs.mkdirSync(outDir, { recursive: true });

const stemMap = [
  { src: 'P6-人声.m4a', dst: 'p6-vocal.m4a' },
  { src: 'P7-贝斯.m4a', dst: 'p7-bass.m4a' },
  { src: 'P8-鼓.m4a', dst: 'p8-drums.m4a' },
  { src: 'P9-吉他.m4a', dst: 'p9-guitar.m4a' },
  { src: 'P10-键盘.m4a', dst: 'p10-keyboard.m4a' },
];

for (const { src, dst } of stemMap) {
  const srcPath = path.join(stemsDir, src);
  const dstPath = path.join(outDir, dst);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`找不到源音轨: ${srcPath}`);
  }
  const srcStat = fs.statSync(srcPath);
  if (fs.existsSync(dstPath) && fs.statSync(dstPath).size === srcStat.size) {
    console.log(`[跳过] ${dst} (${srcStat.size} bytes)`);
    continue;
  }
  fs.copyFileSync(srcPath, dstPath);
  console.log(`[复制] ${src} -> ${dst} (${srcStat.size} bytes)`);
}

const mvSrc = path.join(contentRoot, '春日影-MV-BV1sbUYBpEGd.mp4');
const mvDst = path.join(outDir, 'haruhikage-mv.mp4');
if (!fs.existsSync(mvSrc)) {
  throw new Error(`找不到源 MV: ${mvSrc}`);
}

const force = process.argv.includes('--force');
if (force || !fs.existsSync(mvDst) || fs.statSync(mvDst).size < 1_000_000) {
  console.log(`[去音轨无损重封装] ${mvSrc} -> ${mvDst}`);
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i', mvSrc,
      '-c:v', 'copy',
      '-an',
      '-movflags', '+faststart',
      mvDst,
    ],
    { stdio: 'inherit' },
  );
  const outStat = fs.statSync(mvDst);
  console.log(`[完成] haruhikage-mv.mp4 (${outStat.size} bytes)`);
} else {
  console.log(`[跳过] haruhikage-mv.mp4 已存在 (${fs.statSync(mvDst).size} bytes)`);
}
