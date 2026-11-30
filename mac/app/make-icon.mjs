// Regenerates mac/app/AppIcon.icns: PW_CHROMIUM=/path/to/chromium node mac/app/make-icon.mjs $PWD/mac/app/AppIcon.icns
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
const out = process.argv[2];
const html = (s) => `<html><body style="margin:0;background:transparent">
<div style="width:${s}px;height:${s}px;display:flex;align-items:center;justify-content:center">
<div style="width:${s*0.805}px;height:${s*0.805}px;border-radius:${s*0.18}px;background:radial-gradient(circle at 50% 35%,#1c2130,#09090b 75%);display:flex;align-items:center;justify-content:center;box-shadow:0 ${s*0.01}px ${s*0.03}px rgba(0,0,0,.35)">
<div style="width:${s*0.42}px;height:${s*0.42}px;border-radius:50%;background:radial-gradient(circle at 38% 32%,#e0fbff 0%,#67e8f9 22%,#0891b2 58%,#083344 100%);box-shadow:0 0 ${s*0.08}px ${s*0.02}px rgba(34,211,238,.55),0 0 ${s*0.2}px ${s*0.05}px rgba(34,211,238,.25)"></div>
</div></div></body></html>`;
const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
const pngs = {};
for (const [type, s] of [['ic07',128],['ic08',256],['ic09',512],['ic10',1024]]) {
  const p = await b.newPage({ viewport: { width: s, height: s } });
  await p.setContent(html(s));
  pngs[type] = await p.screenshot({ omitBackground: true });
  if (s === 1024) writeFileSync(out.replace(/\.icns$/, '.png'), pngs[type]);
}
await b.close();
const parts = Object.entries(pngs).map(([t, d]) => { const h = Buffer.alloc(8); h.write(t, 0, 'ascii'); h.writeUInt32BE(d.length + 8, 4); return Buffer.concat([h, d]); });
const body = Buffer.concat(parts); const head = Buffer.alloc(8); head.write('icns', 0, 'ascii'); head.writeUInt32BE(body.length + 8, 4);
writeFileSync(out, Buffer.concat([head, body]));
