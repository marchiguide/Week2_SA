// node summarize.js results.json → prints passed/failed and failed TC ids + first error line
const r = require(require('path').resolve(process.argv[2]));
const out = [];
(function walk(s){ for (const sp of s.specs||[]) for (const t of sp.tests) { const res=t.results[t.results.length-1]||{}; out.push({title:sp.title, status:res.status, err:(res.error&&res.error.message||'').replace(/\u001b\[[0-9;]*m/g,'')}); } for (const c of s.suites||[]) walk(c); })({suites:r.suites});
const failed = out.filter(o=>o.status!=='passed');
console.log(`passed=${out.length-failed.length} failed=${failed.length} total=${out.length}`);
for (const f of failed) console.log(' FAIL', (f.title.match(/TC-[A-Z]+-\d+/)||[f.title])[0], '|', f.status, '|', f.err.split('\n').filter(Boolean).slice(0,3).join(' / ').slice(0,400));
