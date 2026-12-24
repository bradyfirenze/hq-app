// How the Mac is doing: processor, memory, disk, and what is using the most. Read only, nothing is kept.
import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';

const run = (cmd, args) => new Promise(res => execFile(cmd, args, { timeout: 5000, maxBuffer: 4e6, env: { LC_ALL: 'C' } }, (e, out) => res(e ? '' : String(out))));
const GB = 1024 ** 3;
const round = (n, p = 0) => Math.round(n * 10 ** p) / 10 ** p;

// used the way Activity Monitor counts it: apps, wired and compressed
export function memUsed(vm) {
  const page = +(vm.match(/page size of (\d+)/) || [])[1] || 4096;
  const n = name => +(vm.match(new RegExp(`${name}:\\s+(\\d+)`)) || [])[1] || 0;
  const pages = Math.max(0, n('Anonymous pages') - n('Pages purgeable')) + n('Pages wired down') + n('Pages occupied by compressor');
  return pages * page;
}
export function swapUsed(out) {
  const m = out.match(/used = ([\d.]+)([MG])/);
  return m ? +m[1] * (m[2] === 'G' ? GB : 1024 ** 2) : 0;
}
// one row per program name, busiest first
export function topOf(ps, cores, total) {
  const by = new Map();
  for (const line of ps.split('\n')) {
    const m = line.match(/^\s*([\d.]+)\s+(\d+)\s+(.+?)\s*$/); if (!m) continue;
    const r = by.get(m[3]) || { name: m[3], cpu: 0, kb: 0 };
    r.cpu += +m[1]; r.kb += +m[2]; by.set(m[3], r);
  }
  return [...by.values()]
    .map(r => ({ name: r.name, cpu: Math.round(r.cpu), gb: round(r.kb * 1024 / GB, 1), share: Math.max(r.cpu / (cores * 100), r.kb * 1024 / total) }))
    .filter(r => r.cpu >= 20 || r.gb >= 0.5).sort((a, b) => b.share - a.share).slice(0, 5);
}

let cache = null, pending = null;
async function measure() {
  const cores = os.cpus().length || 1, total = os.totalmem();
  const [vm, sw, ps] = await Promise.all([run('/usr/bin/vm_stat', []), run('/usr/sbin/sysctl', ['vm.swapusage']), run('/bin/ps', ['-Aceo', 'pcpu=,rss=,comm='])]);
  let disk = null; try { const s = fs.statfsSync(os.homedir()); disk = { free: Math.round(s.bavail * s.bsize / GB), total: Math.round(s.blocks * s.bsize / GB) }; } catch {}
  return { at: Date.now(), cores, load: round(os.loadavg()[0], 1), mem: vm ? { used: Math.round(memUsed(vm) / GB), total: Math.round(total / GB) } : null, swap: round(swapUsed(sw) / GB, 1), disk, top: topOf(ps, cores, total) };
}
export function read() {
  if (cache && Date.now() - cache.at < 4000) return Promise.resolve(cache);
  return pending ||= measure().then(r => (cache = r)).finally(() => { pending = null; });
}
