// Whose HQ this is and where their folders live (data/home.json + data/projects.json).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DATA } from './prefs.mjs';

const HOME = os.homedir();
const HOME_FILE = path.join(DATA, 'home.json');
const PROJECTS_FILE = path.join(DATA, 'projects.json');
const readJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJ = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
export const tilde = p => String(p || '').replace(/^~(?=\/|$)/, HOME);

// a new install starts empty; the first-run setup fills home.json, projects.json and sections.json
if (!fs.existsSync(HOME_FILE)) writeJ(HOME_FILE, { setupDone: false, owner: '', ownerFull: '', root: `${HOME}/HQ`, agentsMd: null, globalRules: false, words: [] });

export const home = () => readJ(HOME_FILE, { setupDone: false, owner: '', root: `${HOME}/HQ`, words: [] });
export function setHome(patch) { const h = { ...home(), ...patch }; writeJ(HOME_FILE, h); return h; }
// the name chats call the owner ("you" until setup knows it)
export const owner = () => home().owner || 'the owner';
export const root = () => tilde(home().root || `${HOME}/HQ`);

export const PROJECTS = [];
export function loadProjects() {
  PROJECTS.length = 0;
  for (const p of readJ(PROJECTS_FILE, [])) if (p?.id && p.dir && fs.existsSync(tilde(p.dir))) PROJECTS.push({ ...p, dir: tilde(p.dir) });
  return PROJECTS;
}
export function addProject(p) {
  const list = readJ(PROJECTS_FILE, []).filter(x => x.id !== p.id);
  list.push({ id: p.id, name: p.name, dir: p.dir });
  writeJ(PROJECTS_FILE, list); loadProjects();
}
loadProjects();

// names the mic should spell right: owner, folders, sections and anything setup learned
export const words = sections => [...new Set([home().owner, ...(home().words || []), 'HQ', 'Claude', ...PROJECTS.map(p => p.name), ...(sections || []).map(s => s.name)].filter(Boolean))].slice(0, 80);

// a folder chats remember things in: START.md + memory/ (+ roles/)
export function makeProjectDir(dir, name, about) {
  fs.mkdirSync(path.join(dir, 'memory'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'roles'), { recursive: true });
  const start = path.join(dir, 'START.md');
  if (!fs.existsSync(start)) fs.writeFileSync(start, `# ${name}\n\nMade by HQ on ${new Date().toISOString().slice(0, 10)}.\n\n## What this is\n\n${about || '(Fill in as you go.)'}\n\n## Decisions\n\n`);
  const mem = path.join(dir, 'memory', 'MEMORY.md');
  if (!fs.existsSync(mem)) fs.writeFileSync(mem, `# ${name} memory\n\nOne line per fact worth keeping. Newest at the bottom.\n`);
}
