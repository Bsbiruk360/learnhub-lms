'use strict';
// LearnHub restore tool.  The server makes the backups itself: automatically every BACKUP_HOURS (default 24)
// and when an admin clicks "Back up now" in the Admin panel.
//
//   npm run restore                       lists the backups
//   npm run restore -- <backup name>       restores one (stop the server first)
//
// It uses the same settings as the server: DB_FILE, UPLOAD_DIR, BACKUP_DIR and PORT.
const fs = require('fs'), path = require('path'), net = require('net');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = path.resolve(process.env.DB_FILE || path.join(__dirname, 'lms.db')), DATA_DIR = path.dirname(DB_PATH);
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(DATA_DIR, 'uploads'));
const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || path.join(DATA_DIR, 'backups'));
const PORT = Number(process.env.PORT) || 3000;
const args = process.argv.slice(2), force = args.includes('--force'), name = args.find(a => !a.startsWith('--'));
const fail = msg => { console.error('\n' + msg + '\n'); process.exit(1); };
const mb = n => (n / 1048576).toFixed(1) + ' MB';

function listBackups() {
  let names = [];
  try { names = fs.readdirSync(BACKUP_DIR); } catch (e) { /* no backups yet */ }
  return names.filter(n => /^lms-\d{8}-\d{6}(-\d+)?\.db$/.test(n))
    .map(n => { const s = fs.statSync(path.join(BACKUP_DIR, n)); return { name: n, size: s.size, at: s.mtimeMs }; })
    .sort((a, b) => b.at - a.at);
}
function serverRunning() {   // is anything answering on the server's port?
  return new Promise(resolve => {
    const s = net.connect(PORT, '127.0.0.1');
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.setTimeout(1000, () => { s.destroy(); resolve(false); });
  });
}
function check(file) {   // returns record counts if the file is a healthy LearnHub database
  const d = new DatabaseSync(file);
  try {
    const result = Object.values(d.prepare('PRAGMA integrity_check').get())[0];
    if (result !== 'ok') throw new Error('the integrity check failed (' + result + ')');
    const count = t => { try { return d.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n; } catch (e) { return null; } };
    const c = { users: count('users'), courses: count('courses'), enrolments: count('enrolments'), files: count('files') || 0 };
    if (c.users === null || c.courses === null) throw new Error('it is not a LearnHub database');
    return c;
  } finally { d.close(); }
}

(async () => {
  if (!name) {
    const list = listBackups();
    console.log(`\nBackups in ${BACKUP_DIR}:`);
    if (!list.length) console.log('  (none yet)');
    list.forEach(b => console.log(`  ${b.name}   ${new Date(b.at).toLocaleString()}   ${mb(b.size)}`));
    console.log('\nTo restore one: stop the server, then run   npm run restore -- <name>\n');
    return;
  }
  const inDir = path.join(BACKUP_DIR, path.basename(name)), src = fs.existsSync(inDir) ? inDir : path.resolve(name);
  if (!fs.existsSync(src)) fail(`Backup not found: ${name}\nRun "npm run restore" to see the list.`);
  if (path.resolve(src) === DB_PATH) fail('That is the live database, not a backup.');
  if (!force && await serverRunning()) fail(`Something is answering on port ${PORT}. Stop the LearnHub server first.\n(If that is a different program, run the command again with --force.)`);
  let counts;
  try { counts = check(src); } catch (e) { fail(`The backup ${path.basename(src)} cannot be used: ${e.message}. Nothing was changed.`); }

  // 1. keep the current database, just in case
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  let saved = null;
  if (fs.existsSync(DB_PATH)) {
    saved = `${DB_PATH}.before-restore-${stamp}`;
    try { const d = new DatabaseSync(DB_PATH); d.prepare('VACUUM INTO ?').run(saved); d.close(); }
    catch (e) { fs.copyFileSync(DB_PATH, saved); }   // a damaged database is kept exactly as it is
  }
  // 2. put the backup in place (left-over journal files belong to the old database, so they go)
  for (const ext of ['-journal', '-wal', '-shm']) fs.rmSync(DB_PATH + ext, { force: true });
  fs.copyFileSync(src, DB_PATH);
  // 3. copy back any uploaded files that are missing
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  let copied = 0, missing = 0;
  const d = new DatabaseSync(DB_PATH);
  try {
    let rows = [];
    try { rows = d.prepare('SELECT stored FROM files').all(); } catch (e) { /* a backup from before v2.1 has no files */ }
    for (const { stored } of rows) {
      if (!/^[0-9a-f]{32}$/.test(stored) || fs.existsSync(path.join(UPLOAD_DIR, stored))) continue;
      const from = path.join(BACKUP_DIR, 'files', stored);
      if (fs.existsSync(from)) { fs.copyFileSync(from, path.join(UPLOAD_DIR, stored)); copied++; } else missing++;
    }
  } finally { d.close(); }

  console.log(`\nRestored ${path.basename(src)}  ->  ${DB_PATH}`);
  console.log(`  ${counts.users} users, ${counts.courses} courses, ${counts.enrolments} enrolments, ${counts.files} uploaded files`);
  if (copied) console.log(`  ${copied} uploaded file(s) copied back from the backup`);
  if (missing) console.log(`  WARNING: ${missing} uploaded file(s) are not in the backup folder; those downloads will say the file is missing`);
  if (saved) console.log(`  The database you had before is kept as ${saved}`);
  console.log('\nStart the server again with:  npm start\n');
})();
