'use strict';
// LearnHub server: no npm dependencies. Needs Node 22.13+ (built-in node:sqlite).
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite'), net = require('net'), { promisify } = require('util');
const PORT = process.env.PORT || 3000, PUB = path.join(__dirname, 'public');
const DB_PATH = process.env.DB_FILE || path.join(__dirname, 'lms.db'), db = new DatabaseSync(DB_PATH);
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, email TEXT UNIQUE, role TEXT, salt TEXT, hash TEXT, photo TEXT);
CREATE TABLE IF NOT EXISTS courses(id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER, body TEXT);
CREATE TABLE IF NOT EXISTS enrolments(student_id INTEGER, course_id INTEGER, done TEXT DEFAULT '[]', last INTEGER, rating INTEGER,
  passed INTEGER DEFAULT 0, score INTEGER, total INTEGER, attempts INTEGER DEFAULT 0, best INTEGER DEFAULT 0, completed_at INTEGER, quiz_started INTEGER, quiz_order TEXT,
  PRIMARY KEY(student_id, course_id));
CREATE TABLE IF NOT EXISTS kept_attempts(student_id INTEGER, course_id INTEGER, attempts INTEGER, PRIMARY KEY(student_id, course_id));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER, expires INTEGER);
CREATE INDEX IF NOT EXISTS enrol_by_course ON enrolments(course_id);
CREATE TABLE IF NOT EXISTS live_classes(id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, owner_id INTEGER NOT NULL, title TEXT NOT NULL, starts_at INTEGER NOT NULL, duration INTEGER NOT NULL DEFAULT 60, meeting_url TEXT DEFAULT '', notes TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS course_messages(id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS discussions(id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, user_id INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS discussion_replies(id INTEGER PRIMARY KEY AUTOINCREMENT, discussion_id INTEGER NOT NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS chat_course_time ON course_messages(course_id, created_at);
CREATE INDEX IF NOT EXISTS discussion_course_time ON discussions(course_id, created_at);`);
try { db.exec('ALTER TABLE enrolments ADD COLUMN quiz_order TEXT'); } catch (e) { /* already there */ }
const all = (s, ...p) => db.prepare(s).all(...p), get = (s, ...p) => db.prepare(s).get(...p), run = (s, ...p) => db.prepare(s).run(...p);

// ---------- helpers ----------
const E = (status, error) => Object.assign(new Error(error), { status });
const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const okEmail = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 200;
const MINPW = 8;
const sameAs = (pw, confirm) => { if (String(confirm === undefined || confirm === null ? '' : confirm) !== pw) throw E(400, 'The passwords do not match.'); };
const scrypt = require('util').promisify(crypto.scrypt);
// v2.9.13: at most 4 password checks run at once; the rest wait their turn (up to 15 s) instead of being refused,
// so a whole class can sign in together. A hard cap on the queue still protects the server from floods.
let activeScryptJobs = 0;
const MAX_SCRYPT_JOBS = 4, MAX_SCRYPT_QUEUE = 500, SCRYPT_WAIT_MS = 15000, scryptQueue = [];
function scryptSlot() {
  if (activeScryptJobs < MAX_SCRYPT_JOBS) { activeScryptJobs++; return Promise.resolve(); }
  if (scryptQueue.length >= MAX_SCRYPT_QUEUE) return Promise.reject(E(429, 'The server is busy verifying passwords. Please try again shortly.'));
  return new Promise((resolve, reject) => {
    const w = { resolve, timer: setTimeout(() => { const i = scryptQueue.indexOf(w); if (i >= 0) scryptQueue.splice(i, 1);
      reject(E(429, 'The server is busy verifying passwords. Please try again shortly.')); }, SCRYPT_WAIT_MS) };
    scryptQueue.push(w);
  });
}
function scryptDone() {
  const w = scryptQueue.shift();
  if (w) { clearTimeout(w.timer); w.resolve(); } else activeScryptJobs--;   // the slot passes straight to the next one waiting
}
const hashPw = async (pw, salt) => {
  await scryptSlot();
  try { return (await scrypt(String(pw), salt, 64)).toString('hex'); }
  finally { scryptDone(); }
};
const makePw = async pw => { const salt = crypto.randomBytes(16).toString('hex'); return { salt, hash: await hashPw(pw, salt) }; };
const makePwSync = pw => { const salt = crypto.randomBytes(16).toString('hex'); return { salt, hash: crypto.scryptSync(pw, salt, 64).toString('hex') }; };
async function checkPw(u, pw) {
  const salt = u ? u.salt : 'x', h = Buffer.from(await hashPw(String(pw || ''), salt), 'hex');   // always hash: same timing for unknown emails
  if (!u || !u.hash) return false;
  const k = Buffer.from(u.hash, 'hex'); return k.length === h.length && crypto.timingSafeEqual(k, h);
}
// v2.9.13: SECURE=1 forces Secure cookies + HSTS, SECURE=0 turns them off (plain-HTTP testing), empty follows NODE_ENV.
const SECURE_ON = process.env.SECURE === '1' || (process.env.SECURE !== '0' && process.env.NODE_ENV === 'production');
const cookie = (v, age) => `sid=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}` + (SECURE_ON ? '; Secure' : '');
const sessionKey = token => crypto.createHash('sha256').update(token).digest('hex');
function startSession(res, uid) {
  const t = crypto.randomBytes(32).toString('hex');
  run('INSERT INTO sessions VALUES(?,?,?)', sessionKey(t), uid, Date.now() + 7 * 864e5);
  res.setHeader('Set-Cookie', cookie(t, 604800));
}
const tokenOf = req => (/(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie || '') || [])[1];
function authUser(req) {
  const t = tokenOf(req); if (!t) return null;
  const key = sessionKey(t);
  let s = get('SELECT * FROM sessions WHERE token=?', key);
  if (!s) { // one-time migration for sessions created before token hashing
    s = get('SELECT * FROM sessions WHERE token=?', t);
    if (s) { run('UPDATE sessions SET token=? WHERE token=?', key, t); s.token = key; }
  }
  if (!s || s.expires < Date.now()) return null;
  return get('SELECT * FROM users WHERE id=?', s.user_id) || null;
}
const fails = new Map(), emailFails = new Map(), loginRate = new Map(), registerRate = new Map();
const MAX_AUTH_BUCKETS = 20000;
function bucketAvailable(map, key) {
  if (map.has(key) || map.size < MAX_AUTH_BUCKETS) return true;
  const now = Date.now();
  for (const [k, value] of map) if (now >= value.until) map.delete(k);
  return map.has(key) || map.size < MAX_AUTH_BUCKETS;
}
const throttled = k => { const f = fails.get(k); return !!(f && f.n >= 8 && Date.now() < f.until); };
const noteFail = (map, k, limit) => { if (!bucketAvailable(map, k)) return true; const f = map.get(k) || { n: 0 }; f.n++; f.until = Date.now() + 15 * 60e3; map.set(k, f); return f.n >= limit; };
function rateLimited(map, key, max, windowMs) {
  const now = Date.now(), r = map.get(key);
  if (!r || now >= r.until) {
    if (!bucketAvailable(map, key)) return true;
    map.set(key, { n: 1, until: now + windowMs }); return false;
  }
  r.n++; return r.n > max;
}
const proxyHops = Number.isInteger(Number(process.env.TRUST_PROXY_HOPS)) && Number(process.env.TRUST_PROXY_HOPS) > 0
  ? Number(process.env.TRUST_PROXY_HOPS) : (process.env.TRUST_PROXY === '1' ? 1 : 0);
function clientIp(req) {
  const remote = req.socket.remoteAddress || 'unknown';
  if (!proxyHops) return remote;
  const chain = String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean);
  // Select relative to trusted proxy hops; never trust the leftmost client-supplied value by default.
  const candidate = chain.length ? chain[Math.max(0, chain.length - proxyHops)] : '';
  return candidate && net.isIP(candidate) ? candidate.toLowerCase() : remote;
}
const tidy = () => {
  run('DELETE FROM sessions WHERE expires < ?', Date.now());
  for (const map of [fails, emailFails, loginRate, registerRate]) for (const [k, f] of map) if (Date.now() > f.until) map.delete(k);
};
tidy(); setInterval(tidy, 60e3).unref();   // expired sessions and old throttle entries do not pile up
const need = u => { if (!u) throw E(401, 'Please sign in.'); return u; };
const staffOnly = u => { if (need(u).role === 'student') throw E(403, 'Not allowed.'); return u; };
const adminOnly = u => { if (need(u).role !== 'admin') throw E(403, 'Not allowed.'); return u; };
const ownerAdminId = () => get("SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1").id;
// v2.9.13: photos are served from /api/photo/:id; ?v= changes when the photo changes, so browsers can cache it.
const photoVersion = key => crypto.createHash('sha1').update(String(key)).digest('hex').slice(0, 12);
const PHOTO_KEY_SQL = "CASE WHEN photo IS NULL THEN NULL ELSE length(photo) || ':' || substr(photo, -48) END";
const pubUser = u => {
  const o = { id: u.id, name: u.name, email: u.email, role: u.role };
  const key = u.photoKey !== undefined ? u.photoKey : (u.photo ? u.photo.length + ':' + u.photo.slice(-48) : null);
  if (key) o.photo = `/api/photo/${u.id}?v=${photoVersion(key)}`;
  return o;
};
// Quiz settings per course. Empty (null) time limit or attempts means "no limit". Older courses get the defaults.
const quizCfg = b => ({ quizMinutes: b.quizMinutes === undefined ? 10 : b.quizMinutes, maxAttempts: b.maxAttempts === undefined ? 3 : b.maxAttempts, shuffle: b.shuffle !== false });
const getCourse = id => { if (!Number.isInteger(id)) return null; const r = get('SELECT * FROM courses WHERE id=?', id); if (!r) return null; const b = JSON.parse(r.body); return { id: r.id, ownerId: r.owner_id, ...b, ...quizCfg(b) }; };
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const whole = (v, lo, hi, what) => {
  if (v === null || v === undefined || v === '') return null;
  if (!Number.isInteger(v) || v < lo || v > hi) throw E(400, `${what} must be a whole number from ${lo} to ${hi}, or empty.`);
  return v;
};

function cleanCourse(d) {
  d = d || {};
  // v2.9.14: an unknown level (for example "Advanced") is refused instead of quietly becoming Beginner; empty still means Beginner
  if (d.level != null && String(d.level).trim() && !['Beginner', 'Intermediate'].includes(String(d.level).trim())) throw E(400, 'Choose Beginner or Intermediate as the level.');
  d.level = String(d.level || '').trim();
  const b = { title: str(d.title, 120), category: str(d.category, 40), level: d.level === 'Intermediate' ? 'Intermediate' : 'Beginner',
              description: str(d.description, 300), instructorName: str(d.instructorName, 80), instructorBio: str(d.instructorBio, 200) };
  if (!b.title || !b.category || !b.description) throw E(400, 'Enter a title, a subject and a short description.');
  b.lessons = (Array.isArray(d.lessons) ? d.lessons : []).filter(Boolean).slice(0, 60)
    .map(l => ({ title: str(l.title, 120), text: str(l.text, 5000), code: typeof l.code === 'string' ? l.code.slice(0, 5000) : '', key: l.key }))   // v2.2: key, see keyLessons()
    .filter(l => l.title && l.text);
  if (!b.lessons.length) throw E(400, 'Add at least one lesson with a title and text.');
  b.quizMinutes = whole(d.quizMinutes, 1, 240, 'The time limit'); b.maxAttempts = whole(d.maxAttempts, 1, 20, 'Attempts'); b.shuffle = d.shuffle !== false;
  b.questions = (Array.isArray(d.questions) ? d.questions : []).filter(x => x && str(x.q, 300)).slice(0, 60)
    .map(x => ({ q: str(x.q, 300), options: (Array.isArray(x.options) ? x.options : []).slice(0, 4).map(o => str(o, 200)), answer: x.answer }));
  if (!b.questions.length || b.questions.some(x => x.options.length !== 4 || x.options.some(o => !o) || ![0, 1, 2, 3].includes(x.answer)))
    throw E(400, 'Add at least one quiz question and fill in all four answers.');
  return b;
}

// ---------- state: what each user is allowed to see ----------
function state(u) {
  if (!u) return { user: null };
  const rate = {}; all('SELECT course_id c, AVG(rating) a, COUNT(rating) n FROM enrolments WHERE rating IS NOT NULL GROUP BY course_id').forEach(r => rate[r.c] = r);
  const owners = {}; all('SELECT id, name FROM users WHERE id IN (SELECT DISTINCT owner_id FROM courses)').forEach(r => owners[r.id] = r.name);
  const enrolledIn = new Set(all('SELECT course_id c FROM enrolments WHERE student_id=?', u.id).map(r => r.c));
  const courses = all('SELECT * FROM courses').map(r => {
    const b = JSON.parse(r.body), c = { id: r.id, ownerId: r.owner_id, ...b, ...quizCfg(b) };
    if (!c.instructorName) c.instructorName = owners[r.owner_id] || 'Instructor';
    c.questionCount = c.questions.length;
    const manages = r.owner_id === u.id || u.role === 'admin';   // v2.9.13: admins can edit any course, so they get its quiz too
    if (!manages) c.questions = [];   // quiz content only goes to the course manager; students get their questions from /api/quiz/start
    if (!manages && !enrolledIn.has(r.id)) c.lessons = c.lessons.map(l => ({ title: l.title }));   // lesson text is for enrolled students and the owner
    const g = rate[r.id]; c.ratingCount = g ? g.n : 0; c.ratingAvg = g ? Math.round(g.a * 10) / 10 : 0;
    return c;
  });
  const mine = new Set(courses.filter(c => c.ownerId === u.id).map(c => c.id));
  const enrolRows = u.role === 'admin' ? all('SELECT * FROM enrolments')   // v2.9.13: filtered in SQL, not in JavaScript
    : all('SELECT * FROM enrolments WHERE student_id=? OR course_id IN (SELECT value FROM json_each(?))', u.id, JSON.stringify([...mine]));
  const enrolments = enrolRows.map(e => {
    const o = { studentId: e.student_id, courseId: e.course_id, done: JSON.parse(e.done), attempts: e.attempts, best: e.best };
    if (e.last !== null) o.last = e.last; if (e.rating) o.rating = e.rating; if (e.quiz_started && e.quiz_order) o.inProgress = true;
    if (e.passed) { o.passed = true; o.score = e.score; o.total = e.total; o.completedAt = e.completed_at; }
    return o;
  });
  const ids = new Set(enrolments.map(e => e.studentId)); ids.add(u.id);
  const cols = `id, name, email, role, ${PHOTO_KEY_SQL} photoKey`;
  const users = (u.role === 'admin' ? all(`SELECT ${cols} FROM users`) : all(`SELECT ${cols} FROM users WHERE id IN (SELECT value FROM json_each(?))`, JSON.stringify([...ids]))).map(pubUser);
  return { user: pubUser(u), students: users, enrolments, courses };
}

// ---------- routes ----------
const routes = [], route = (m, p, fn) => routes.push([m, new RegExp('^' + p + '$'), fn]);
const enrolment = (u, cid) => { if (!Number.isInteger(cid)) throw E(404, 'You are not enrolled in that course.'); const e = get('SELECT * FROM enrolments WHERE student_id=? AND course_id=?', u.id, cid); if (!e) throw E(404, 'You are not enrolled in that course.'); return e; };

route('GET', '/api/feature-data', c => {
  const u = need(c.u);
  // v2.9.13: filtered by course before the limit (busy courses no longer crowd out a student's own), one query each,
  // and classes that ended more than a week ago are left out.
  const visible = u.role === 'admin' ? 'SELECT id FROM courses'
    : 'SELECT course_id FROM enrolments WHERE student_id=:uid UNION SELECT id FROM courses WHERE owner_id=:uid';
  const classes = db.prepare(`SELECT l.*, COALESCE(json_extract(c.body, '$.title'), 'Course') courseTitle FROM live_classes l LEFT JOIN courses c ON c.id=l.course_id
    WHERE l.course_id IN (${visible}) AND l.starts_at + l.duration * 60000 > :since ORDER BY l.starts_at ASC LIMIT 200`).all({ uid: u.id, since: Date.now() - 7 * 864e5 });
  const discussions = db.prepare(`SELECT d.*, u.name userName, (SELECT COUNT(*) FROM discussion_replies r WHERE r.discussion_id=d.id) replies
    FROM discussions d JOIN users u ON u.id=d.user_id WHERE d.course_id IN (${visible}) ORDER BY d.created_at DESC LIMIT 100`).all({ uid: u.id });
  return { classes, discussions };
});
function courseParticipant(u, cid) {
  const course = getCourse(cid); if (!course) throw E(404, 'Course not found.');
  const enrolled = !!get('SELECT 1 FROM enrolments WHERE student_id=? AND course_id=?', u.id, cid);
  if (u.role !== 'admin' && course.ownerId !== u.id && !enrolled) throw E(403, 'Enrol in this course to access its learning community.');
  return course;
}
route('GET', '/api/chat/(\\d+)', c => {
  const u=need(c.u), cid=Number(c.m[1]); courseParticipant(u,cid);
  return { messages: all('SELECT m.id,m.course_id courseId,m.user_id userId,u.name userName,m.body,m.created_at createdAt FROM course_messages m JOIN users u ON u.id=m.user_id WHERE m.course_id=? ORDER BY m.created_at DESC LIMIT 100',cid).reverse() };
});
route('POST', '/api/chat/(\\d+)', c => {
  const u=need(c.u), cid=Number(c.m[1]), course=courseParticipant(u,cid);
  const body=str(c.body.body,1500); if(!body) throw E(400,'Write a message first.');
  const at=Date.now(); run('INSERT INTO course_messages(course_id,user_id,body,created_at) VALUES(?,?,?,?)',cid,u.id,body,at);
  // v2.9.13: one unread chat notice per course is enough; nobody gets a new one until they have read the last.
  const tail = ` sent a message in "${course.title}".`.slice(-300);
  const waiting = new Set(all("SELECT user_id FROM notifications WHERE read_at IS NULL AND link='#/community' AND substr(text, -length(?))=?", tail, tail).map(r => r.user_id));
  const recipients = [...enrolledIds(cid), course.ownerId].filter(id => id !== u.id && !waiting.has(id));
  notify(recipients, `${u.name} sent a message in \"${course.title}\".`, '#/community');
  return {ok:true, message:{userId:u.id,userName:u.name,body,createdAt:at}};
});
route('POST', '/api/classes', c => {
  const u=staffOnly(c.u), cid=Number(c.body.courseId); const course=courseParticipant(u,cid);
  if(course.ownerId!==u.id && u.role!=='admin') throw E(403,'Only the course instructor or admin can schedule a class.');
  const title=str(c.body.title,120), startsAt=Number(c.body.startsAt), duration=Number(c.body.duration||60), meetingUrl=str(c.body.meetingUrl,500), notes=str(c.body.notes,1000);
  if(!title || !Number.isFinite(startsAt) || startsAt<Date.now()-60000) throw E(400,'Enter a title and a future start time.');
  if(!Number.isInteger(duration)||duration<10||duration>360) throw E(400,'Duration must be 10–360 minutes.');
  if(meetingUrl && !/^https:\/\//i.test(meetingUrl)) throw E(400,'Meeting link must begin with https://');
  run('INSERT INTO live_classes(course_id,owner_id,title,starts_at,duration,meeting_url,notes,created_at) VALUES(?,?,?,?,?,?,?,?)',cid,u.id,title,startsAt,duration,meetingUrl,notes,Date.now());
  notify(enrolledIds(cid), `New live class scheduled for \"${course.title}\": ${title}`, '#/community'); return {ok:true};
});
route('DELETE', '/api/classes/(\\d+)', c => { const u=staffOnly(c.u), id=Number(c.m[1]), row=get('SELECT * FROM live_classes WHERE id=?',id); if(!row) throw E(404,'Class not found.'); if(u.role!=='admin'&&row.owner_id!==u.id) throw E(403,'Not allowed.'); run('DELETE FROM live_classes WHERE id=?',id); return {ok:true}; });
route('POST', '/api/discussions', c => {
  const u=need(c.u), cid=Number(c.body.courseId); courseParticipant(u,cid);
  const title=str(c.body.title,140), body=str(c.body.body,4000); if(!title||!body) throw E(400,'Add a topic title and message.');
  run('INSERT INTO discussions(course_id,user_id,title,body,created_at) VALUES(?,?,?,?,?)',cid,u.id,title,body,Date.now());
  const course = getCourse(cid); if (course.ownerId !== u.id) notify([course.ownerId], `${u.name} started a discussion in \"${course.title}\": ${title}`, '#/community');
  return {ok:true};
});
route('GET', '/api/discussions/(\\d+)', c => {
  const u=need(c.u), id=Number(c.m[1]), d=get('SELECT * FROM discussions WHERE id=?',id); if(!d) throw E(404,'Discussion not found.'); courseParticipant(u,d.course_id);
  return { discussion:{...d,courseId:d.course_id,userId:d.user_id,createdAt:d.created_at}, replies:all('SELECT r.id,r.user_id userId,u.name userName,r.body,r.created_at createdAt FROM discussion_replies r JOIN users u ON u.id=r.user_id WHERE r.discussion_id=? ORDER BY r.created_at',id) };
});
route('POST', '/api/discussions/(\\d+)/replies', c => {
  const u=need(c.u), id=Number(c.m[1]), d=get('SELECT * FROM discussions WHERE id=?',id); if(!d) throw E(404,'Discussion not found.'); courseParticipant(u,d.course_id);
  const body=str(c.body.body,3000); if(!body) throw E(400,'Write a reply first.'); run('INSERT INTO discussion_replies(discussion_id,user_id,body,created_at) VALUES(?,?,?,?)',id,u.id,body,Date.now());
  const course = getCourse(d.course_id); const recipients = [...new Set([d.user_id, course.ownerId])].filter(uid => uid !== u.id);
  notify(recipients, `${u.name} replied to the discussion \"${d.title}\".`, '#/community'); return {ok:true};
});
route('POST', '/api/tutor', c => {
  const u=need(c.u), cid=Number(c.body.courseId), course=courseParticipant(u,cid), q=str(c.body.question,1000); if(!q) throw E(400,'Ask a question to get help.');
  const text=(course.lessons||[]).map((l,i)=>'Lesson '+(i+1)+': '+l.title+'\n'+l.text).join('\n\n');
  const terms=q.toLowerCase().split(/[^a-z0-9]+/).filter(x=>x.length>3);
  const paragraphs=text.split(/\n\n+/).filter(Boolean).map(t=>({t,score:terms.reduce((n,w)=>n+(t.toLowerCase().includes(w)?1:0),0)})).sort((a,b)=>b.score-a.score).slice(0,3);
  let answer;
  if(!text) answer='This course does not have lesson notes available yet. Ask your instructor to add learning material, then try again.';
  else if(/quiz|test|exam|answer/i.test(q)) answer='Let’s work it out rather than just give you an answer. Review the related lesson notes below, explain what you think the answer is, and I’ll help you reason through it.\n\n'+paragraphs.map(x=>x.t).join('\n\n');
  else if(paragraphs[0] && paragraphs[0].score>0) answer='Here is a course-grounded starting point.\n\n'+paragraphs.map(x=>x.t).join('\n\n')+'\n\nStudy tip: put the main idea into your own words, then try a concrete example. If you tell me which part is confusing, I can narrow it down.';
  else answer='I could not find a direct match in this course’s lesson notes. Try naming the lesson or using a key term from it. I can help explain material that your instructor has added, but I do not want to invent course-specific facts.';
  return {answer, source:paragraphs[0]&&paragraphs[0].score>0?'course lessons':'no direct lesson match'};
});

route('GET', '/api/state', c => state(c.u));
route('POST', '/api/register', async c => {
  const ip = clientIp(c.req);
  if (rateLimited(registerRate, ip, 20, 60 * 60e3)) throw E(429, 'Too many registrations from this network. Try again later.');
  const name = str(c.body.name, 80), email = str(c.body.email, 200).toLowerCase(), pw = String(c.body.password || '');
  if (!name || !okEmail(email)) throw E(400, 'Enter your name and a valid email.');
  if (pw.length < MINPW) throw E(400, `The password needs at least ${MINPW} characters.`);
  sameAs(pw, c.body.confirm);
  if (get('SELECT 1 FROM users WHERE email=?', email)) throw E(409, 'That email is already registered. Sign in instead.');
  const p = await makePw(pw), id = Number(run('INSERT INTO users(name,email,role,salt,hash) VALUES(?,?,?,?,?)', name, email, 'student', p.salt, p.hash).lastInsertRowid);
  startSession(c.res, id); return { ok: true };
});
route('POST', '/api/login', async c => {
  const email = str(c.body.email, 200).toLowerCase(), ip = clientIp(c.req), key = ip + '|' + email;
  if (rateLimited(loginRate, ip, 120, 60 * 1e3)) throw E(429, 'Too many sign-in requests. Please try again in a minute.');
  if (throttled(key) || (emailFails.get(email) && emailFails.get(email).n >= 12 && Date.now() < emailFails.get(email).until))
    throw E(429, 'Too many attempts. Try again in a few minutes.');
  if (!bucketAvailable(fails, key) || !bucketAvailable(emailFails, email)) throw E(429, 'The sign-in service is busy. Please try again shortly.');
  const u = get('SELECT * FROM users WHERE email=?', email);
  if (!await checkPw(u, c.body.password)) {
    noteFail(fails, key, 8); noteFail(emailFails, email, 12);
    throw E(401, 'Email or password is wrong.');
  }
  fails.delete(key); emailFails.delete(email); startSession(c.res, u.id); return { ok: true };
});
route('POST', '/api/logout', c => {
  const t = tokenOf(c.req); if (t) { run('DELETE FROM sessions WHERE token=?', sessionKey(t)); run('DELETE FROM sessions WHERE token=?', t); }
  c.res.setHeader('Set-Cookie', cookie('', 0)); return { ok: true };
});
route('PUT', '/api/profile', async c => {
  const u = need(c.u), name = str(c.body.name, 80), email = str(c.body.email, 200).toLowerCase();
  if (!name || !okEmail(email)) throw E(400, 'Enter your name and a valid email.');
  if (get('SELECT 1 FROM users WHERE email=? AND id<>?', email, u.id)) throw E(409, 'Another user already uses that email.');
  const changesEmail = email !== u.email;
  if ((changesEmail || c.body.newPw) && !await checkPw(u, c.body.current)) throw E(400, 'Enter your current password to change your email or password.');
  let p = { salt: u.salt, hash: u.hash };
  if (c.body.newPw) {
    if (String(c.body.newPw).length < MINPW) throw E(400, `The new password needs at least ${MINPW} characters.`);
    sameAs(String(c.body.newPw), c.body.confirm);
    p = await makePw(String(c.body.newPw));
  }
  run('UPDATE users SET name=?, email=?, salt=?, hash=? WHERE id=?', name, email, p.salt, p.hash, u.id);
  if (c.body.newPw || changesEmail) run('DELETE FROM sessions WHERE user_id=? AND token<>?', u.id, sessionKey(tokenOf(c.req)));   // sign out other devices
  return { ok: true };
});
route('PUT', '/api/photo', c => {
  const u = need(c.u), p = c.body.photo;
  if (p !== null && !(typeof p === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p) && p.length < 200000)) throw E(400, 'Invalid photo.');
  run('UPDATE users SET photo=? WHERE id=?', p, u.id); return { ok: true };
});
route('GET', '/api/photo/(\\d+)', c => {   // v2.9.13: same people who see the user in /api/state
  const u = need(c.u), id = +c.m[1];
  const allowed = id === u.id || u.role === 'admin' ||
    !!get('SELECT 1 FROM enrolments e JOIN courses c ON c.id=e.course_id WHERE (e.student_id=? AND c.owner_id=?) OR (e.student_id=? AND c.owner_id=?) LIMIT 1', id, u.id, u.id, id);
  const row = allowed ? get('SELECT photo FROM users WHERE id=?', id) : null;
  if (!row || !row.photo) throw E(404, 'Photo not found.');
  const bytes = Buffer.from(row.photo.slice(row.photo.indexOf(',') + 1), 'base64');
  c.res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': bytes.length, 'Cache-Control': 'private, max-age=86400' });
  c.res.end(bytes); return RAW;
});
route('POST', '/api/enrol', c => {
  const u = need(c.u); if (u.role !== 'student') throw E(403, 'Only students enrol in courses.');
  if (!getCourse(c.body.courseId)) throw E(404, 'Course not found.');
  const kept = get('SELECT attempts FROM kept_attempts WHERE student_id=? AND course_id=?', u.id, c.body.courseId);   // tries used before leaving the course still count
  run('INSERT OR IGNORE INTO enrolments(student_id, course_id, attempts) VALUES(?,?,?)', u.id, c.body.courseId, kept ? kept.attempts : 0); return { ok: true };
});
route('DELETE', '/api/enrol/(\\d+)', c => {
  const u = need(c.u), cid = +c.m[1];
  run('INSERT OR REPLACE INTO kept_attempts SELECT student_id, course_id, attempts FROM enrolments WHERE student_id=? AND course_id=? AND passed=0 AND attempts>0', u.id, cid);
  run('DELETE FROM kept_attempts WHERE student_id=? AND course_id=? AND EXISTS(SELECT 1 FROM enrolments WHERE student_id=? AND course_id=? AND passed=1)', u.id, cid, u.id, cid);
  run('DELETE FROM enrolments WHERE student_id=? AND course_id=?', u.id, cid); return { ok: true };
});
route('POST', '/api/progress', c => {
  const u = need(c.u), e = enrolment(u, c.body.courseId), course = getCourse(c.body.courseId), i = c.body.index;
  if (!Number.isInteger(i) || i < 0 || i >= course.lessons.length) throw E(400, 'No such lesson.');
  const done = JSON.parse(e.done); if (!done.includes(i)) done.push(i);
  run('UPDATE enrolments SET done=?, last=? WHERE student_id=? AND course_id=?', JSON.stringify(done), i, u.id, e.course_id); return { ok: true };
});
route('POST', '/api/last', c => {
  const u = need(c.u), e = enrolment(u, c.body.courseId), course = getCourse(c.body.courseId), i = c.body.index;
  if (Number.isInteger(i) && i >= 0 && i < course.lessons.length) run('UPDATE enrolments SET last=? WHERE student_id=? AND course_id=?', i, u.id, e.course_id);
  return { ok: true };
});
route('POST', '/api/rate', c => {
  const u = need(c.u), e = enrolment(u, c.body.courseId), n = c.body.rating;
  if (!e.passed) throw E(403, 'Pass the quiz before rating the course.');
  if (![1, 2, 3, 4, 5].includes(n)) throw E(400, 'Rating must be 1 to 5.');
  run('UPDATE enrolments SET rating=? WHERE student_id=? AND course_id=?', n, u.id, e.course_id); return { ok: true };
});

// ---------- quiz: the server keeps the answers, the clock, the attempts and the score ----------
const GRACE_MS = 10000, limitMs = course => course.quizMinutes ? course.quizMinutes * 60000 : 0;
route('POST', '/api/quiz/start', c => {
  const u = need(c.u), e = enrolment(u, c.body.courseId), course = getCourse(c.body.courseId), done = JSON.parse(e.done), qs = course.questions;
  if (e.passed) throw E(400, 'You already passed this quiz.');
  if (!course.lessons.every((_, i) => done.includes(i))) throw E(403, 'Finish all lessons before the quiz.');
  const limit = limitMs(course);
  let order = e.quiz_started && e.quiz_order ? JSON.parse(e.quiz_order) : null, started = e.quiz_started;   // an unfinished quiz is resumed, not restarted
  if (order && ((limit && Date.now() - started > limit + GRACE_MS) || order.length !== qs.length)) order = null;
  if (!order) {
    if (course.maxAttempts && e.attempts >= course.maxAttempts)
      throw E(403, `You have used all ${course.maxAttempts} attempts. Ask your instructor for another try.`);
    order = qs.map((_, i) => i); if (course.shuffle) shuffle(order);
    order = order.map(qi => { const o = [0, 1, 2, 3]; if (course.shuffle) shuffle(o); return { qi, opts: o }; });
    started = Date.now();   // an attempt is used up when it starts
    run('UPDATE enrolments SET quiz_started=?, quiz_order=?, attempts=attempts+1 WHERE student_id=? AND course_id=?', started, JSON.stringify(order), u.id, e.course_id);
  }
  return {
    seconds: limit ? Math.max(1, Math.ceil((started + limit - Date.now()) / 1000)) : null,
    questions: order.map(o => ({ q: qs[o.qi].q, options: o.opts.map(k => qs[o.qi].options[k]) }))   // no answers
  };
});
route('POST', '/api/quiz/submit', c => {
  const u = need(c.u), e = enrolment(u, c.body.courseId), course = getCourse(c.body.courseId), qs = course.questions;
  const order = e.quiz_order ? JSON.parse(e.quiz_order) : null, clear = () => run('UPDATE enrolments SET quiz_started=NULL, quiz_order=NULL WHERE student_id=? AND course_id=?', u.id, e.course_id);
  if (!e.quiz_started || !order) throw E(400, 'Start the quiz first.');
  if (order.length !== qs.length) { clear(); throw E(400, 'This quiz was changed by the instructor. Start it again.'); }
  if (limitMs(course) && Date.now() - e.quiz_started > limitMs(course) + GRACE_MS) { clear(); throw E(400, 'Time ran out before the answers arrived.'); }
  const a = c.body.answers || {}, correct = []; let score = 0;
  order.forEach((o, i) => { const shown = o.opts.indexOf(qs[o.qi].answer); correct.push(shown); if (a[i] === shown) score++; });
  const total = order.length, passMark = Math.ceil(total * 0.75), passed = score >= passMark;
  run('UPDATE enrolments SET best=MAX(best,?), quiz_started=NULL, quiz_order=NULL WHERE student_id=? AND course_id=?', score, u.id, e.course_id);
  if (passed) {
    run('UPDATE enrolments SET passed=1, score=?, total=?, completed_at=COALESCE(completed_at,?) WHERE student_id=? AND course_id=?', score, total, Date.now(), u.id, e.course_id);
    run('DELETE FROM kept_attempts WHERE student_id=? AND course_id=?', u.id, e.course_id);   // a pass wipes old counts, so leaving and re-enrolling starts fresh
  }
  return { score, total, passMark, passed, correct: passed ? correct : null };   // answers are revealed only after a pass
});
route('POST', '/api/attempts/reset', c => {   // the course manager can give a student more tries
  const u = staffOnly(c.u), course = getCourse(c.body.courseId);
  if (!course || (course.ownerId !== u.id && u.role !== 'admin')) throw E(403, 'Only the course manager can reset attempts.');
  if (!Number.isInteger(c.body.studentId)) throw E(400, 'Bad request.');
  run('DELETE FROM kept_attempts WHERE student_id=? AND course_id=?', c.body.studentId, course.id);
  const reset = run('UPDATE enrolments SET attempts=0, quiz_started=NULL, quiz_order=NULL WHERE student_id=? AND course_id=? AND passed=0', c.body.studentId, course.id);
  if (reset.changes) notify([c.body.studentId], `Your quiz attempts for "${course.title}" were reset. You can take the quiz again.`, `#/learn/${course.id}`);
  return { ok: true };
});

// ---------- courses ----------
function saveCourse(c, id) {
  const u = staffOnly(c.u);
  if (id) {   // check who may edit before looking at what they sent
    const old = getCourse(id); if (!old) throw E(404, 'Course not found.');
    if (old.ownerId !== u.id && u.role !== 'admin') throw E(403, 'Only the course manager can edit this course.');
  }
  const body = cleanCourse(c.body);
  keyLessons(body.lessons, id ? getCourse(id).lessons.map(l => l.key) : []);   // v2.2: every lesson keeps a permanent key
  let owner = id ? getCourse(id).ownerId : u.id;   // v2.9.13: editing never changes who manages the course...
  if (u.role === 'admin' && Number.isInteger(c.body.ownerId)) { const o = get('SELECT * FROM users WHERE id=?', c.body.ownerId); if (o && o.role !== 'student') owner = o.id; }   // ...unless an admin picks a new manager
  if (id) {
    run('UPDATE courses SET owner_id=?, body=? WHERE id=?', owner, JSON.stringify(body), id);
    all('SELECT * FROM enrolments WHERE course_id=?', id).forEach(e => {
      const done = JSON.parse(e.done).filter(i => i < body.lessons.length);
      run('UPDATE enrolments SET done=?, last=? WHERE student_id=? AND course_id=?', JSON.stringify(done), e.last >= body.lessons.length ? null : e.last, e.student_id, id);
    });
    unhookRemovedLessons(id, body.lessons);   // v2.2: files and links of a removed lesson move to the Materials tab
  } else id = Number(run('INSERT INTO courses(owner_id, body) VALUES(?,?)', owner, JSON.stringify(body)).lastInsertRowid);
  return { ok: true, id };   // v2.2: the id lets the course editor attach lesson files to a course it has just created
}
route('POST', '/api/courses', c => saveCourse(c));
route('PUT', '/api/courses/(\\d+)', c => saveCourse(c, +c.m[1]));
route('DELETE', '/api/courses/(\\d+)', c => {
  const u = staffOnly(c.u), course = getCourse(+c.m[1]);
  if (!course) throw E(404, 'Course not found.');
  if (course.ownerId !== u.id && u.role !== 'admin') throw E(403, 'Only the course manager can delete this course.');
  purgeCourseExtras(course.id);   // v2.1: materials, assignments, hand-ins, announcements and their files
  run('DELETE FROM enrolments WHERE course_id=?', course.id); run('DELETE FROM kept_attempts WHERE course_id=?', course.id); run('DELETE FROM courses WHERE id=?', course.id); return { ok: true };
});

// ---------- admin: users ----------
route('POST', '/api/users', async c => {
  const u = adminOnly(c.u), name = str(c.body.name, 80), email = str(c.body.email, 200).toLowerCase(), role = c.body.role, pw = String(c.body.password || '');
  if (!['instructor', 'admin'].includes(role)) throw E(400, 'Role must be instructor or admin.');
  if (role === 'admin' && u.id !== ownerAdminId()) throw E(403, 'Only the main admin can add admins.');
  if (!name || !okEmail(email)) throw E(400, 'Enter a name and a valid email.');
  if (pw.length < MINPW) throw E(400, `The password needs at least ${MINPW} characters.`);
  sameAs(pw, c.body.confirm);
  if (get('SELECT 1 FROM users WHERE email=?', email)) throw E(409, 'That email is already registered.');
  const p = await makePw(pw); run('INSERT INTO users(name,email,role,salt,hash) VALUES(?,?,?,?,?)', name, email, role, p.salt, p.hash); return { ok: true };
});
route('DELETE', '/api/users/(\\d+)', c => {
  const u = adminOnly(c.u), t = get('SELECT * FROM users WHERE id=?', +c.m[1]);
  if (!t) throw E(404, 'User not found.');
  if (t.id === u.id || t.id === ownerAdminId() || (t.role === 'admin' && u.id !== ownerAdminId())) throw E(403, 'You cannot remove that user.');
  all('SELECT * FROM courses WHERE owner_id=?', t.id).forEach(r => {   // their courses move to the admin who removed them
    const b = JSON.parse(r.body); b.instructorName = b.instructorName || t.name;
    run('UPDATE courses SET owner_id=?, body=? WHERE id=?', u.id, JSON.stringify(b), r.id);
    run('UPDATE live_classes SET owner_id=? WHERE owner_id=? AND course_id=?', u.id, t.id, r.id);   // v2.9.13: their scheduled classes stay
  });
  purgeUserExtras(t.id);   // v2.1: their hand-ins, unattached uploads and notifications
  run('DELETE FROM enrolments WHERE student_id=?', t.id); run('DELETE FROM kept_attempts WHERE student_id=?', t.id); run('DELETE FROM sessions WHERE user_id=?', t.id); run('DELETE FROM users WHERE id=?', t.id);
  return { ok: true };
});
// v2.4: an admin gives a user who forgot their password a new one (the admin passes it on). Same rules as removing a
// user: not yourself (use Edit profile), never the main admin, and other admins only by the main admin.
route('PUT', '/api/users/(\\d+)/password', async c => {
  const u = adminOnly(c.u), t = get('SELECT * FROM users WHERE id=?', +c.m[1]), pw = String(c.body.password || '');
  if (!t) throw E(404, 'User not found.');
  if (t.id === u.id) throw E(400, 'Change your own password under Edit profile.');
  if (t.id === ownerAdminId() || (t.role === 'admin' && u.id !== ownerAdminId())) throw E(403, 'You cannot change the password of that user.');
  if (pw.length < MINPW) throw E(400, `The password needs at least ${MINPW} characters.`);
  sameAs(pw, c.body.confirm);
  const p = await makePw(pw);
  run('UPDATE users SET salt=?, hash=? WHERE id=?', p.salt, p.hash, t.id);
  run('DELETE FROM sessions WHERE user_id=?', t.id);   // signed out everywhere; they sign in with the new password
  for (const k of fails.keys()) if (k.endsWith('|' + t.email)) fails.delete(k);
  emailFails.delete(t.email);   // the user is not kept out by earlier wrong tries
  return { ok: true };
});

// =====================================================================================================================
// v2.1 additions: learning materials, assignments, grading, announcements, notifications and backups.
// Everything below only adds new tables and routes; the tables above and GET /api/state are unchanged.
// =====================================================================================================================
const DATA_DIR = path.dirname(path.resolve(DB_PATH));
// Uploaded files live outside public/, so the only way to fetch one is GET /api/files/:id, which checks permissions.
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(DATA_DIR, 'uploads'));
const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || path.join(DATA_DIR, 'backups'));
const UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) > 0 ? Number(process.env.MAX_UPLOAD_MB) : 25, MAX_UPLOAD = Math.round(UPLOAD_MB * 1048576);
const BACKUP_KEEP = parseInt(process.env.BACKUP_KEEP, 10) > 0 ? parseInt(process.env.BACKUP_KEEP, 10) : 14;
const BACKUP_HOURS = process.env.BACKUP_HOURS ? Number(process.env.BACKUP_HOURS) : 24;   // 0 turns automatic backups off
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

db.exec(`
CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY AUTOINCREMENT, stored TEXT UNIQUE, name TEXT, type TEXT, size INTEGER,
  owner_id INTEGER, course_id INTEGER, purpose TEXT, used INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS materials(id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER, title TEXT, note TEXT, file_id INTEGER,
  url TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS assignments(id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER, title TEXT, instructions TEXT,
  due_at INTEGER, points INTEGER, file_id INTEGER, created_at INTEGER, reminded INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS submissions(id INTEGER PRIMARY KEY AUTOINCREMENT, assignment_id INTEGER, student_id INTEGER, text TEXT,
  file_id INTEGER, submitted_at INTEGER, grade REAL, feedback TEXT, graded_at INTEGER, UNIQUE(assignment_id, student_id));
CREATE TABLE IF NOT EXISTS announcements(id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER, audience TEXT, author_id INTEGER,
  author_name TEXT, title TEXT, body TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, text TEXT, link TEXT,
  created_at INTEGER, read_at INTEGER);
CREATE TABLE IF NOT EXISTS removed_files(stored TEXT PRIMARY KEY, removed_at INTEGER);
CREATE INDEX IF NOT EXISTS materials_by_course ON materials(course_id);
CREATE INDEX IF NOT EXISTS assignments_by_course ON assignments(course_id);
CREATE INDEX IF NOT EXISTS submissions_by_student ON submissions(student_id);
CREATE INDEX IF NOT EXISTS announcements_by_course ON announcements(course_id);
CREATE INDEX IF NOT EXISTS notifications_by_user ON notifications(user_id, read_at);
CREATE INDEX IF NOT EXISTS enrolments_by_student ON enrolments(student_id);`);

// ---------- helpers ----------
let txDepth = 0;
function tx(fn) {   // runs several writes as one unit (all or nothing); a nested call joins the outer unit
  if (txDepth) return fn();
  db.exec('BEGIN'); txDepth++;
  try { const r = fn(); txDepth--; db.exec('COMMIT'); return r; }
  catch (e) { txDepth--; try { db.exec('ROLLBACK'); } catch (_) { /* already rolled back */ } throw e; }
}
const RAW = Symbol('raw');   // a route returns RAW when it has written the response itself (file downloads)
const isEnrolled = (uid, cid) => !!get('SELECT 1 FROM enrolments WHERE student_id=? AND course_id=?', uid, cid);
const enrolledIds = cid => all('SELECT student_id s FROM enrolments WHERE course_id=?', cid).map(r => r.s);
const isSet = v => v !== undefined && v !== null && v !== '';
function titleCache() { const t = {}; return cid => t[cid] !== undefined ? t[cid] : (t[cid] = (getCourse(cid) || { title: '(deleted course)' }).title); }

// Who may use a course's materials, assignments and announcements:
//   manage = the course manager (owner).  view = the manager, an admin, or an enrolled student.
function courseAccess(u, cid, manageOnly) {
  need(u);
  const course = Number.isInteger(cid) ? getCourse(cid) : null;
  if (!course) throw E(404, 'Course not found.');
  const manage = course.ownerId === u.id;
  const view = manage || u.role === 'admin' || (u.role === 'student' && isEnrolled(u.id, course.id));
  if (manageOnly ? !manage : !view) throw E(403, manageOnly ? 'Only the course manager can do that.' : 'Enrol in this course first.');
  return { course, manage };
}
function notify(userIds, text, link) {
  const ids = [...new Set(userIds)].filter(Number.isInteger);
  if (!ids.length) return;
  const st = db.prepare('INSERT INTO notifications(user_id, text, link, created_at) VALUES(?,?,?,?)'), t = Date.now();
  tx(() => ids.forEach(id => st.run(id, String(text).slice(0, 300), link || '', t)));
}

// ---------- files ----------
// Programs, scripts and installers are refused (they can still be shared inside a .zip): every type Gmail blocks
// (support.google.com/mail/answer/6590), plus Mac, Linux and phone installers and a few more Windows types that run when opened.
const BLOCKED_TYPES = ('ade adp apk appinstaller application appref-ms appx appxbundle bat cab chm cmd com command cpl deb ' +
  'diagcab diagcfg diagpack diagpkg dll dmg ex ex_ exe hta img ins iso isp jar jnlp js jse lib lnk mde mjs mobileconfig mpkg msc msi ' +
  'msix msixbundle msp mst nsh pif pkg ps1 psm1 reg rpm scf scr sct shb sys url vb vbe vbs vhd vhdx vxd wsc wsf wsh xll').split(' ');
const BLOCKED = new RegExp('\\.(' + BLOCKED_TYPES.join('|') + ')$', 'i');
const INLINE = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.txt': 'text/plain; charset=utf-8' };   // shown in the browser; every other type is downloaded
const cleanName = n => String(n).split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').trim()
  .replace(/[\s.]+$/, '').slice(-150);   // dots and spaces at the end are dropped, as Windows does ("setup.exe." is setup.exe)
const fileOut = id => { const f = id ? get('SELECT id, name, size FROM files WHERE id=?', id) : null; return f ? { id: f.id, name: f.name, size: f.size } : null; };
function useFile(u, fileId, cid, purpose) {   // attaches a file the user has just uploaded; returns its id
  const f = Number.isInteger(fileId) ? get('SELECT * FROM files WHERE id=?', fileId) : null;
  if (!f || f.owner_id !== u.id || f.used || f.course_id !== cid || f.purpose !== purpose) throw E(400, 'Please choose the file again.');
  run('UPDATE files SET used=1 WHERE id=?', f.id);
  return f.id;
}
function dropFile(id) {   // deletes an uploaded file (backups keep their own copy until no kept backup needs it)
  const f = id ? get('SELECT * FROM files WHERE id=?', id) : null;
  if (!f) return;
  run('DELETE FROM files WHERE id=?', f.id);
  run('INSERT OR REPLACE INTO removed_files(stored, removed_at) VALUES(?,?)', f.stored, Date.now());
  fs.rm(path.join(UPLOAD_DIR, f.stored), { force: true }, () => {});
}
function canSeeFile(u, f) {
  if (!f.used) return f.owner_id === u.id;                         // uploaded but not attached yet
  const course = getCourse(f.course_id);
  if (!course) return false;
  if (course.ownerId === u.id || u.role === 'admin') return true;
  if (f.purpose === 'submission') return f.owner_id === u.id;       // students only see their own hand-ins
  return u.role === 'student' && isEnrolled(u.id, course.id);       // materials and assignment sheets
}
const disposition = (inline, name) => `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; ` +
  `filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase())}`;

const MAX_LOOSE_FILES = 60, MAX_LOOSE_BYTES = 250 * 1048576, MAX_UPLOADS_PER_HOUR = 120, uploadRate = new Map();
setInterval(() => { const now = Date.now(); for (const [k, r] of uploadRate) if (now >= r.until) uploadRate.delete(k); }, 10 * 60e3).unref();
// POST /api/upload?course=ID&for=material|assignment|submission   (raw file body, file name in the X-File-Name header)
// Step 1 of 2: the file is stored and its id returned; step 2 is the normal JSON request that attaches it (fileId).
function handleUpload(req, res, url) {
  const reply = (status, obj, close) => {
    if (res.headersSent) return;
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(close ? { Connection: 'close' } : {}) });
    res.end(JSON.stringify(obj), close ? () => req.destroy() : undefined);
  };
  let info;
  try {
    const u = need(authUser(req)), purpose = url.searchParams.get('for'), cid = Number(url.searchParams.get('course'));
    if (!['material', 'assignment', 'submission'].includes(purpose)) throw E(400, 'Bad request.');
    const { course } = courseAccess(u, cid, purpose !== 'submission');
    if (purpose === 'submission' && (u.role !== 'student' || !isEnrolled(u.id, course.id))) throw E(403, 'Only enrolled students can hand in work.');
    let name = '';
    try { name = cleanName(decodeURIComponent(String(req.headers['x-file-name'] || ''))); } catch (e) { name = ''; }
    if (!name) throw E(400, 'The file needs a name.');
    if (BLOCKED.test(name)) throw E(400, 'Programs and scripts (.exe, .bat, .msi ...) cannot be uploaded. Put them in a .zip file instead.');
    if (Number(req.headers['content-length']) > MAX_UPLOAD) throw E(413, `Files can be up to ${UPLOAD_MB} MB.`);
    // v2.9.13: limits per person, so one account cannot fill the server's disk
    const loose = get('SELECT COUNT(*) n, COALESCE(SUM(size), 0) bytes FROM files WHERE owner_id=? AND used=0', u.id);
    if (loose.n >= MAX_LOOSE_FILES || loose.bytes + (Number(req.headers['content-length']) || 0) > MAX_LOOSE_BYTES)
      throw E(429, 'You have too many files waiting to be saved. Save or cancel what you are working on, then try again.');
    if (rateLimited(uploadRate, u.id, MAX_UPLOADS_PER_HOUR, 3600e3)) throw E(429, 'You have uploaded a lot of files in the last hour. Please try again later.');
    info = { u, course, purpose, name };
  } catch (err) {
    if (!err.status) console.error(err);
    return reply(err.status || 500, { error: err.status ? err.message : 'Server error.' }, true);
  }
  const stored = crypto.randomBytes(16).toString('hex'), dest = path.join(UPLOAD_DIR, stored), tmp = dest + '.part';
  const out = fs.createWriteStream(tmp, { flags: 'wx' });
  let size = 0, finished = false;
  const stop = (status, error) => {
    if (finished) return;
    finished = true; req.unpipe(out); out.destroy(); fs.rm(tmp, { force: true }, () => {});
    if (status) reply(status, { error }, true);
  };
  req.on('data', d => { size += d.length; if (size > MAX_UPLOAD) stop(413, `Files can be up to ${UPLOAD_MB} MB.`); });
  req.on('close', () => { if (!req.complete) stop(0); });
  req.on('error', () => stop(0));
  out.on('error', err => { console.error('Upload could not be saved:', err.message); stop(500, 'The file could not be saved.'); });
  out.on('finish', () => {
    if (finished) return;
    finished = true;
    if (!size) { fs.rm(tmp, { force: true }, () => {}); return reply(400, { error: 'The file is empty.' }); }
    try {
      fs.renameSync(tmp, dest);
      const r = run('INSERT INTO files(stored, name, type, size, owner_id, course_id, purpose, used, created_at) VALUES(?,?,?,?,?,?,?,0,?)',
        stored, info.name, String(req.headers['content-type'] || '').slice(0, 100), size, info.u.id, info.course.id, info.purpose, Date.now());
      reply(200, { id: Number(r.lastInsertRowid), name: info.name, size });
    } catch (err) {
      console.error(err); fs.rm(tmp, { force: true }, () => {}); fs.rm(dest, { force: true }, () => {});
      reply(500, { error: 'Server error.' });
    }
  });
  req.pipe(out);
}

route('GET', '/api/files/(\\d+)', c => {
  const u = need(c.u), f = get('SELECT * FROM files WHERE id=?', +c.m[1]);
  if (!f || !canSeeFile(u, f)) throw E(404, 'File not found.');
  const p = path.join(UPLOAD_DIR, f.stored);
  let st;
  try { st = fs.statSync(p); } catch (e) { throw E(404, 'This file is missing on the server. An admin can restore it from a backup.'); }
  const type = INLINE[path.extname(f.name).toLowerCase()], inline = !!type && !c.url.searchParams.has('download');
  const head = { 'Content-Type': inline ? type : 'application/octet-stream', 'Content-Disposition': disposition(inline, f.name),
    'Cache-Control': 'private, no-cache', 'Accept-Ranges': 'bytes',
    // v2.9.13: uploaded files can never run scripts on this site. PDFs skip "sandbox" because browsers' PDF viewers refuse to open sandboxed files.
    'Content-Security-Policy': inline && type === 'application/pdf' ? "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'"
      : "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'" };
  let start = 0, end = st.size - 1, status = 200;
  const range = inline && /^bytes=(\d*)-(\d*)$/.exec(c.req.headers.range || '');   // lets videos skip ahead
  if (range && (range[1] || range[2])) {
    if (range[1]) { start = +range[1]; if (range[2]) end = Math.min(+range[2], end); } else start = Math.max(0, st.size - +range[2]);
    if (start > end) { c.res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); c.res.end(); return RAW; }
    status = 206; head['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
  }
  head['Content-Length'] = st.size ? end - start + 1 : 0;
  c.res.writeHead(status, head);
  if (!st.size) { c.res.end(); return RAW; }
  const s = fs.createReadStream(p, { start, end });
  s.on('error', () => c.res.destroy());
  s.pipe(c.res);
  return RAW;
});

// ---------- course page data (materials, assignments, announcements) ----------
const assignmentOut = a => ({ id: a.id, title: a.title, instructions: a.instructions, dueAt: a.due_at, points: a.points,
  file: fileOut(a.file_id), createdAt: a.created_at });
const submissionOut = (s, a) => ({ id: s.id, text: s.text, file: fileOut(s.file_id), submittedAt: s.submitted_at,
  late: !!(s.submitted_at && a.due_at && s.submitted_at > a.due_at), grade: s.grade, feedback: s.feedback || '', gradedAt: s.graded_at });
const announcementOut = r => ({ id: r.id, courseId: r.course_id, audience: r.audience, authorId: r.author_id, author: r.author_name,
  title: r.title, body: r.body, createdAt: r.created_at });

route('GET', '/api/courses/(\\d+)/hub', c => {
  const u = need(c.u), { course, manage } = courseAccess(u, +c.m[1]), staffView = manage || u.role === 'admin';
  const materials = all('SELECT * FROM materials WHERE course_id=? ORDER BY id DESC', course.id).map(m => ({
    id: m.id, title: m.title, note: m.note, url: m.url || null, file: fileOut(m.file_id), createdAt: m.created_at,
    lessonKey: m.lesson_key || null }));   // v2.2: set when the material is shown inside a lesson
  const assignments = all('SELECT * FROM assignments WHERE course_id=? ORDER BY due_at IS NULL, due_at, id', course.id).map(a => {
    const o = assignmentOut(a);
    if (staffView) {
      const n = get('SELECT SUM(submitted_at IS NOT NULL) handed, SUM(grade IS NOT NULL) graded FROM submissions WHERE assignment_id=?', a.id);
      o.submitted = n.handed || 0; o.graded = n.graded || 0;
    } else {
      const s = get('SELECT * FROM submissions WHERE assignment_id=? AND student_id=?', a.id, u.id);
      o.mine = s ? submissionOut(s, a) : null;
    }
    return o;
  });
  const out = { course: { id: course.id, title: course.title, ownerId: course.ownerId, lessons: course.lessons.map(l => ({ key: l.key, title: l.title })) }, manage, materials, assignments,
    announcements: all('SELECT * FROM announcements WHERE course_id=? ORDER BY id DESC LIMIT 50', course.id).map(announcementOut),
    enrolled: get('SELECT COUNT(*) n FROM enrolments WHERE course_id=?', course.id).n, limits: { uploadMB: UPLOAD_MB } };
  if (!staffView) {
    const e = get('SELECT * FROM enrolments WHERE student_id=? AND course_id=?', u.id, course.id);
    out.quiz = { passed: !!e.passed, score: e.score, total: e.total, best: e.best, attempts: e.attempts, questions: course.questions.length };
  }
  return out;
});

// ---------- learning materials ----------
route('POST', '/api/courses/(\\d+)/materials', c => {
  const u = need(c.u), { course } = courseAccess(u, +c.m[1], true);
  const title = str(c.body.title, 150), note = str(c.body.note, 500), url = str(c.body.url, 1000), hasFile = isSet(c.body.fileId);
  const lessonKey = isSet(c.body.lessonKey) ? c.body.lessonKey : null, li = lessonKey === null ? -1 : course.lessons.findIndex(l => l.key === lessonKey);   // v2.2: optional
  if (!title) throw E(400, 'Give the material a title.');
  if (!url && !hasFile) throw E(400, 'Choose a file or enter a link.');
  if (url && hasFile) throw E(400, 'Add a file or a link, not both.');
  if (url && !/^https?:\/\/\S+$/i.test(url)) throw E(400, 'Links must start with http:// or https://');
  if (lessonKey !== null && li < 0) throw E(400, 'That lesson was not found. Reload the page and try again.');
  let id;
  tx(() => {
    const fileId = hasFile ? useFile(u, c.body.fileId, course.id, 'material') : null;
    id = Number(run('INSERT INTO materials(course_id, title, note, file_id, url, created_at, lesson_key) VALUES(?,?,?,?,?,?,?)',
      course.id, title, note, fileId, url, Date.now(), li < 0 ? null : lessonKey).lastInsertRowid);
  });
  if (li < 0) notify(enrolledIds(course.id), `New material in "${course.title}": ${title}`, `#/learn/${course.id}/materials`);
  else notify(enrolledIds(course.id), `New in "${course.title}", lesson ${li + 1} (${course.lessons[li].title}): ${title}`, `#/learn/${course.id}/lessons/${lessonKey}`);
  return { ok: true, id };
});
route('DELETE', '/api/materials/(\\d+)', c => {
  const u = need(c.u), m = get('SELECT * FROM materials WHERE id=?', +c.m[1]);
  if (!m) throw E(404, 'Material not found.');
  const { manage } = courseAccess(u, m.course_id);
  if (!manage && u.role !== 'admin') throw E(403, 'Only the course manager can do that.');
  tx(() => { run('DELETE FROM materials WHERE id=?', m.id); dropFile(m.file_id); });
  return { ok: true };
});

// ---------- assignments and hand-ins ----------
function assignmentFields(d) {
  const a = { title: str(d.title, 150), instructions: str(d.instructions, 5000), dueAt: isSet(d.dueAt) ? d.dueAt : null, points: isSet(d.points) ? d.points : 100 };
  if (!a.title || !a.instructions) throw E(400, 'Enter a title and instructions.');
  if (a.dueAt !== null && !(Number.isInteger(a.dueAt) && a.dueAt > 0 && a.dueAt < 4102444800000)) throw E(400, 'Enter a valid due date.');
  if (!Number.isInteger(a.points) || a.points < 1 || a.points > 1000) throw E(400, 'Points must be a whole number from 1 to 1000.');
  return a;
}
const dueSoon = dueAt => dueAt !== null && dueAt - Date.now() < 864e5;   // no separate 24-hour reminder when it is already that close
route('POST', '/api/courses/(\\d+)/assignments', c => {
  const u = need(c.u), { course } = courseAccess(u, +c.m[1], true), a = assignmentFields(c.body);
  tx(() => {
    const fileId = isSet(c.body.fileId) ? useFile(u, c.body.fileId, course.id, 'assignment') : null;
    run('INSERT INTO assignments(course_id, title, instructions, due_at, points, file_id, created_at, reminded) VALUES(?,?,?,?,?,?,?,?)',
      course.id, a.title, a.instructions, a.dueAt, a.points, fileId, Date.now(), dueSoon(a.dueAt) ? 1 : 0);
  });
  notify(enrolledIds(course.id), `New assignment in "${course.title}": ${a.title}`, `#/learn/${course.id}/assignments`);
  return { ok: true };
});
route('PUT', '/api/assignments/(\\d+)', c => {
  const u = need(c.u), old = get('SELECT * FROM assignments WHERE id=?', +c.m[1]);
  if (!old) throw E(404, 'Assignment not found.');
  const { course } = courseAccess(u, old.course_id, true), a = assignmentFields(c.body);
  const top = get('SELECT MAX(grade) g FROM submissions WHERE assignment_id=?', old.id).g;
  if (top !== null && top > a.points) throw E(400, `A student already has ${top} points, so the assignment cannot be worth less than that.`);
  tx(() => {
    let fileId = old.file_id;
    if (isSet(c.body.fileId) && c.body.fileId !== old.file_id) { fileId = useFile(u, c.body.fileId, course.id, 'assignment'); dropFile(old.file_id); }
    else if (c.body.removeFile === true) { dropFile(old.file_id); fileId = null; }
    const reminded = a.dueAt === old.due_at ? old.reminded : dueSoon(a.dueAt) ? 1 : 0;
    run('UPDATE assignments SET title=?, instructions=?, due_at=?, points=?, file_id=?, reminded=? WHERE id=?',
      a.title, a.instructions, a.dueAt, a.points, fileId, reminded, old.id);
  });
  return { ok: true };
});
route('DELETE', '/api/assignments/(\\d+)', c => {
  const u = need(c.u), a = get('SELECT * FROM assignments WHERE id=?', +c.m[1]);
  if (!a) throw E(404, 'Assignment not found.');
  courseAccess(u, a.course_id, true);
  tx(() => {
    all('SELECT file_id FROM submissions WHERE assignment_id=?', a.id).forEach(s => dropFile(s.file_id));
    run('DELETE FROM submissions WHERE assignment_id=?', a.id);
    dropFile(a.file_id);
    run('DELETE FROM assignments WHERE id=?', a.id);
  });
  return { ok: true };
});
route('POST', '/api/assignments/(\\d+)/submit', c => {
  const u = need(c.u), a = get('SELECT * FROM assignments WHERE id=?', +c.m[1]);
  if (!a) throw E(404, 'Assignment not found.');
  if (u.role !== 'student' || !isEnrolled(u.id, a.course_id)) throw E(403, 'Only enrolled students can hand in work.');
  const old = get('SELECT * FROM submissions WHERE assignment_id=? AND student_id=?', a.id, u.id), text = str(c.body.text, 20000);
  if (old && old.grade !== null) throw E(403, 'This work has already been graded. Ask your instructor if it needs to change.');
  const newFile = isSet(c.body.fileId), keepFile = !!(old && old.file_id && !newFile && c.body.removeFile !== true);
  if (!text && !newFile && !keepFile) throw E(400, 'Write an answer or attach a file.');
  tx(() => {
    const fileId = newFile ? useFile(u, c.body.fileId, a.course_id, 'submission') : keepFile ? old.file_id : null;
    if (old && old.file_id && old.file_id !== fileId) dropFile(old.file_id);
    if (old) run('UPDATE submissions SET text=?, file_id=?, submitted_at=? WHERE id=?', text, fileId, Date.now(), old.id);
    else run('INSERT INTO submissions(assignment_id, student_id, text, file_id, submitted_at) VALUES(?,?,?,?,?)', a.id, u.id, text, fileId, Date.now());
  });
  const course = getCourse(a.course_id);
  notify([course.ownerId], `${u.name} ${old && old.submitted_at ? 'updated their hand-in for' : 'handed in'} "${a.title}" (${course.title})`, `#/manage/${course.id}/assignments`);
  return { ok: true };
});
route('GET', '/api/assignments/(\\d+)/submissions', c => {
  const u = need(c.u), a = get('SELECT * FROM assignments WHERE id=?', +c.m[1]);
  if (!a) throw E(404, 'Assignment not found.');
  const { manage } = courseAccess(u, a.course_id);
  if (!manage && u.role !== 'admin') throw E(403, 'Only the course manager can see hand-ins.');
  const subs = {};
  all('SELECT * FROM submissions WHERE assignment_id=?', a.id).forEach(s => { subs[s.student_id] = s; });
  const rows = all('SELECT u.id, u.name, u.email FROM enrolments e JOIN users u ON u.id=e.student_id WHERE e.course_id=? ORDER BY u.name COLLATE NOCASE', a.course_id)
    .map(s => ({ studentId: s.id, name: s.name, email: s.email, submission: subs[s.id] ? submissionOut(subs[s.id], a) : null }));
  return { assignment: assignmentOut(a), rows };
});

// ---------- grading ----------
// PUT /api/assignments/:id/grades/:studentId  {grade, feedback}.  grade null clears the grade (the student may hand in again).
route('PUT', '/api/assignments/(\\d+)/grades/(\\d+)', c => {
  const u = need(c.u), a = get('SELECT * FROM assignments WHERE id=?', +c.m[1]), sid = +c.m[2];
  if (!a) throw E(404, 'Assignment not found.');
  const { course } = courseAccess(u, a.course_id, true);
  const old = get('SELECT * FROM submissions WHERE assignment_id=? AND student_id=?', a.id, sid);
  if (!old && !isEnrolled(sid, a.course_id)) throw E(404, 'This student is not enrolled in the course.');
  const feedback = str(c.body.feedback, 2000);
  if (c.body.grade === null) {
    if (old && !old.submitted_at) run('DELETE FROM submissions WHERE id=?', old.id);
    else if (old) run('UPDATE submissions SET grade=NULL, graded_at=NULL, feedback=? WHERE id=?', feedback, old.id);
    if (old && old.grade !== null) notify([sid], `Your grade for "${a.title}" (${course.title}) was cleared. You can hand in again.`, `#/learn/${course.id}/assignments`);
    return { ok: true };
  }
  const g = c.body.grade;
  if (typeof g !== 'number' || !Number.isFinite(g) || g < 0 || g > a.points) throw E(400, `The grade must be a number from 0 to ${a.points}.`);
  const grade = Math.round(g * 10) / 10;
  if (old) run('UPDATE submissions SET grade=?, feedback=?, graded_at=? WHERE id=?', grade, feedback, Date.now(), old.id);
  else run('INSERT INTO submissions(assignment_id, student_id, text, grade, feedback, graded_at) VALUES(?,?,?,?,?,?)', a.id, sid, '', grade, feedback, Date.now());
  if (!old || old.grade !== grade || (old.feedback || '') !== feedback) {
    notify([sid], `${old && old.grade !== null ? 'Your grade was updated' : 'Your work was graded'}: "${a.title}" ${grade}/${a.points} (${course.title})`, `#/learn/${course.id}/grades`);
  }
  return { ok: true };
});
route('GET', '/api/courses/(\\d+)/gradebook', c => {
  const u = need(c.u), { course, manage } = courseAccess(u, +c.m[1]);
  if (!manage && u.role !== 'admin') throw E(403, 'Only the course manager can see the gradebook.');
  const list = all('SELECT * FROM assignments WHERE course_id=? ORDER BY due_at IS NULL, due_at, id', course.id), subs = {};
  all('SELECT s.* FROM submissions s JOIN assignments a ON a.id=s.assignment_id WHERE a.course_id=?', course.id).forEach(s => { subs[s.assignment_id + ':' + s.student_id] = s; });
  const students = all('SELECT u.id, u.name, u.email, e.done, e.passed, e.score, e.total, e.best, e.attempts FROM enrolments e JOIN users u ON u.id=e.student_id ' +
    'WHERE e.course_id=? ORDER BY u.name COLLATE NOCASE', course.id);
  return {
    course: { id: course.id, title: course.title }, lessonCount: course.lessons.length, questionCount: course.questions.length,
    assignments: list.map(a => ({ id: a.id, title: a.title, points: a.points, dueAt: a.due_at })),
    rows: students.map(s => ({
      studentId: s.id, name: s.name, email: s.email, lessonsDone: JSON.parse(s.done || '[]').length,
      quiz: { passed: !!s.passed, score: s.score, total: s.total, best: s.best, attempts: s.attempts },
      cells: list.map(a => {
        const x = subs[a.id + ':' + s.id];
        if (!x) return { status: 'none' };
        return { status: x.grade !== null ? 'graded' : 'submitted', grade: x.grade, late: !!(x.submitted_at && a.due_at && x.submitted_at > a.due_at) };
      })
    }))
  };
});
route('GET', '/api/my/assignments', c => {
  const u = need(c.u);
  if (u.role !== 'student') return { items: [] };
  const title = titleCache();
  const rows = all('SELECT a.*, s.submitted_at, s.grade FROM assignments a JOIN enrolments e ON e.course_id=a.course_id AND e.student_id=? ' +
    'LEFT JOIN submissions s ON s.assignment_id=a.id AND s.student_id=? ORDER BY a.due_at IS NULL, a.due_at, a.id', u.id, u.id);
  return { items: rows.map(r => ({ id: r.id, courseId: r.course_id, courseTitle: title(r.course_id), title: r.title, dueAt: r.due_at, points: r.points,
    status: r.grade !== null ? 'graded' : r.submitted_at ? 'submitted' : 'todo', grade: r.grade,
    late: !!(r.submitted_at && r.due_at && r.submitted_at > r.due_at) })) };
});

// ---------- announcements ----------
route('GET', '/api/announcements', c => {
  const u = need(c.u), title = titleCache();
  let rows;
  if (u.role === 'admin') rows = all('SELECT * FROM announcements ORDER BY id DESC LIMIT 100');
  else {
    const mine = u.role === 'student' ? all('SELECT course_id c FROM enrolments WHERE student_id=?', u.id) : all('SELECT id c FROM courses WHERE owner_id=?', u.id);
    rows = all("SELECT * FROM announcements WHERE (course_id IS NULL AND audience IN ('all', ?)) OR course_id IN (SELECT value FROM json_each(?)) ORDER BY id DESC LIMIT 100",
      u.role, JSON.stringify(mine.map(r => r.c)));
  }
  return { items: rows.map(r => ({ ...announcementOut(r), courseTitle: r.course_id ? title(r.course_id) : null })) };
});
route('POST', '/api/announcements', c => {
  const u = need(c.u), title = str(c.body.title, 150), body = str(c.body.body, 5000);
  if (isSet(c.body.courseId)) {   // course announcement: the course manager, for its enrolled students
    const { course } = courseAccess(u, c.body.courseId, true);
    if (!title || !body) throw E(400, 'Enter a title and a message.');
    run('INSERT INTO announcements(course_id, audience, author_id, author_name, title, body, created_at) VALUES(?,?,?,?,?,?,?)',
      course.id, 'course', u.id, u.name, title, body, Date.now());
    notify(enrolledIds(course.id), `Announcement in "${course.title}": ${title}`, `#/learn/${course.id}/announcements`);
    return { ok: true };
  }
  adminOnly(u);   // site-wide announcement: admins only
  if (!title || !body) throw E(400, 'Enter a title and a message.');
  const audience = ['student', 'instructor'].includes(c.body.audience) ? c.body.audience : 'all';
  run('INSERT INTO announcements(course_id, audience, author_id, author_name, title, body, created_at) VALUES(NULL,?,?,?,?,?,?)',
    audience, u.id, u.name, title, body, Date.now());
  const ids = audience === 'all' ? all('SELECT id FROM users WHERE id<>?', u.id) : all('SELECT id FROM users WHERE id<>? AND role=?', u.id, audience);
  notify(ids.map(r => r.id), `Announcement: ${title}`, '#/dashboard');
  return { ok: true };
});
route('DELETE', '/api/announcements/(\\d+)', c => {
  const u = need(c.u), r = get('SELECT * FROM announcements WHERE id=?', +c.m[1]);
  if (!r) throw E(404, 'Announcement not found.');
  const course = r.course_id ? getCourse(r.course_id) : null;
  if (!(u.role === 'admin' || r.author_id === u.id || (course && course.ownerId === u.id))) throw E(403, 'You can only delete your own announcements.');
  run('DELETE FROM announcements WHERE id=?', r.id);
  return { ok: true };
});

// ---------- notifications (shown under the bell in the top bar) ----------
route('GET', '/api/notifications', c => {
  const u = need(c.u);
  return { unread: get('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at IS NULL', u.id).n,
    items: all('SELECT id, text, link, created_at AS createdAt, read_at AS readAt FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 30', u.id) };
});
route('POST', '/api/notifications/read', c => {   // {ids:[...]} marks those; no ids marks all
  const u = need(c.u), t = Date.now();
  if (Array.isArray(c.body.ids)) c.body.ids.filter(Number.isInteger).slice(0, 100)
    .forEach(id => run('UPDATE notifications SET read_at=? WHERE id=? AND user_id=? AND read_at IS NULL', t, id, u.id));
  else run('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL', t, u.id);
  return { ok: true };
});
function remindDue() {   // one reminder per assignment, about 24 hours before it is due, to students who have not handed in
  all('SELECT * FROM assignments WHERE reminded=0 AND due_at IS NOT NULL AND due_at > ? AND due_at <= ?', Date.now(), Date.now() + 864e5).forEach(a => {
    const course = getCourse(a.course_id);
    run('UPDATE assignments SET reminded=1 WHERE id=?', a.id);
    if (!course) return;
    const handed = new Set(all('SELECT student_id s FROM submissions WHERE assignment_id=? AND (submitted_at IS NOT NULL OR grade IS NOT NULL)', a.id).map(r => r.s));
    notify(enrolledIds(a.course_id).filter(id => !handed.has(id)), `Reminder: "${a.title}" (${course.title}) is due within 24 hours.`, `#/learn/${a.course_id}/assignments`);
  });
}

// ---------- clean-up when a course or user is deleted (called from the existing delete routes) ----------
function purgeCourseExtras(cid) {
  tx(() => {
    all('SELECT id FROM files WHERE course_id=?', cid).forEach(f => dropFile(f.id));
    run('DELETE FROM submissions WHERE assignment_id IN (SELECT id FROM assignments WHERE course_id=?)', cid);
    run('DELETE FROM assignments WHERE course_id=?', cid);
    run('DELETE FROM materials WHERE course_id=?', cid);
    run('DELETE FROM announcements WHERE course_id=?', cid);
    run('DELETE FROM discussion_replies WHERE discussion_id IN (SELECT id FROM discussions WHERE course_id=?)', cid);
    run('DELETE FROM discussions WHERE course_id=?', cid);
    run('DELETE FROM course_messages WHERE course_id=?', cid);
    run('DELETE FROM live_classes WHERE course_id=?', cid);
  });
}
function purgeUserExtras(uid) {
  tx(() => {
    all('SELECT file_id FROM submissions WHERE student_id=?', uid).forEach(s => dropFile(s.file_id));
    run('DELETE FROM submissions WHERE student_id=?', uid);
    all('SELECT id FROM files WHERE owner_id=? AND used=0', uid).forEach(f => dropFile(f.id));
    run('DELETE FROM notifications WHERE user_id=?', uid);
    run('DELETE FROM discussion_replies WHERE user_id=? OR discussion_id IN (SELECT id FROM discussions WHERE user_id=?)', uid, uid);
    run('DELETE FROM discussions WHERE user_id=?', uid);
    run('DELETE FROM course_messages WHERE user_id=?', uid);
    run('DELETE FROM live_classes WHERE owner_id=?', uid);
  });
}
function tidyExtras() {
  all('SELECT id FROM files WHERE used=0 AND created_at < ?', Date.now() - 6 * 3600e3).forEach(f => dropFile(f.id));   // uploads never attached
  run('DELETE FROM notifications WHERE created_at < ? OR read_at < ?', Date.now() - 180 * 864e5, Date.now() - 60 * 864e5);
  for (const f of fs.readdirSync(UPLOAD_DIR)) {   // pieces of uploads cut off by a crash
    const p = path.join(UPLOAD_DIR, f);
    if (f.endsWith('.part') && Date.now() - fs.statSync(p).mtimeMs > 864e5) fs.rmSync(p, { force: true });
  }
}

// ---------- backups ----------
// A backup is a consistent copy of the database made with SQLite's VACUUM INTO, plus a copy of every uploaded file.
// Restore with:  npm run restore -- <backup name>   (see restore.js and the README)
const stamp = d => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
function listBackups() {
  let names = [];
  try { names = fs.readdirSync(BACKUP_DIR); } catch (e) { return []; }
  return names.filter(n => /^lms-\d{8}-\d{6}(-\d+)?\.db$/.test(n))
    .map(n => { const s = fs.statSync(path.join(BACKUP_DIR, n)); return { name: n, size: s.size, at: s.mtimeMs }; })
    .sort((a, b) => b.at - a.at || (a.name < b.name ? 1 : -1));
}
let backupBusy = false, lastBackupError = null;
async function backupNow() {   // v2.9.13: upload files are copied without blocking other requests
  if (backupBusy) throw E(409, 'A backup is already running.');
  backupBusy = true;
  try {
    const t = Date.now(), filesDir = path.join(BACKUP_DIR, 'files');
    fs.mkdirSync(filesDir, { recursive: true });
    let name = `lms-${stamp(new Date())}.db`;
    for (let i = 2; fs.existsSync(path.join(BACKUP_DIR, name)); i++) name = `lms-${stamp(new Date())}-${i}.db`;
    db.prepare('VACUUM INTO ?').run(path.join(BACKUP_DIR, name));
    let copied = 0;
    for (const f of fs.readdirSync(UPLOAD_DIR)) {   // uploaded files never change, so each one is copied only once
      if (f.endsWith('.part') || fs.existsSync(path.join(filesDir, f))) continue;
      await fs.promises.copyFile(path.join(UPLOAD_DIR, f), path.join(filesDir, f)); copied++;
    }
    const kept = listBackups();
    kept.slice(BACKUP_KEEP).forEach(b => fs.rmSync(path.join(BACKUP_DIR, b.name), { force: true }));
    const oldest = Math.min(...kept.slice(0, BACKUP_KEEP).map(b => b.at));   // files removed before the oldest kept backup are no longer needed
    all('SELECT stored FROM removed_files WHERE removed_at < ?', oldest).forEach(r => {
      fs.rmSync(path.join(filesDir, r.stored), { force: true });
      run('DELETE FROM removed_files WHERE stored=?', r.stored);
    });
    lastBackupError = null;
    console.log(`Backup saved: ${name} (${Date.now() - t} ms, ${copied} new upload(s) copied)`);
    return { name };
  } catch (e) {
    lastBackupError = e.message;
    console.error('Backup failed:', e.message);
    throw E(500, 'The backup failed: ' + e.message);
  } finally { backupBusy = false; }
}
function autoBackup() {
  const last = listBackups()[0];
  if (!last || Date.now() - last.at >= BACKUP_HOURS * 3600e3 - 60e3) backupNow().catch(() => { /* already logged */ });
}
route('GET', '/api/backups', c => {
  adminOnly(c.u);
  const up = get('SELECT COUNT(*) n, COALESCE(SUM(size), 0) bytes FROM files WHERE used=1');
  return { items: listBackups().slice(0, 30), keep: BACKUP_KEEP, hours: BACKUP_HOURS, dir: BACKUP_DIR, lastError: lastBackupError,
    uploads: { count: up.n, bytes: up.bytes } };
});
route('POST', '/api/backups', async c => { adminOnly(c.u); return backupNow(); });

// ---------- timers (errors are logged and never stop the server) ----------
const safely = fn => () => { try { fn(); } catch (e) { console.error(e); } };
setTimeout(safely(remindDue), 5000).unref(); setInterval(safely(remindDue), 10 * 60e3).unref();
setTimeout(safely(tidyExtras), 15000).unref(); setInterval(safely(tidyExtras), 3600e3).unref();
if (BACKUP_HOURS > 0) { setTimeout(safely(autoBackup), 60e3).unref(); setInterval(safely(autoBackup), 30 * 60e3).unref(); }

// =====================================================================================================================
// v2.2 additions: files and links inside a lesson. A material can belong to one lesson (materials.lesson_key); students
// then see it on that lesson's page (and in the Materials tab). Lessons are still saved inside the course, as before.
// =====================================================================================================================
// Every lesson has a short permanent key, so its files stay with it when other lessons are added or removed.
const LESSON_KEY = /^[a-z0-9]{6,24}$/;
function keyLessons(lessons, oldKeys) {   // keeps valid keys; a lesson sent without one (older API clients) gets the old key at its position, else a new one
  const ok = k => typeof k === 'string' && LESSON_KEY.test(k), used = new Set();
  for (const l of lessons) { if (ok(l.key) && !used.has(l.key)) used.add(l.key); else l.key = null; }
  lessons.forEach((l, i) => {
    if (l.key) return;
    let k = oldKeys && oldKeys[i];
    while (!ok(k) || used.has(k)) k = crypto.randomBytes(6).toString('hex');
    l.key = k; used.add(k);
  });
  return lessons;
}
function unhookRemovedLessons(cid, lessons) {   // nothing is deleted: files and links of a lesson that is gone are kept in the Materials tab
  run('UPDATE materials SET lesson_key=NULL WHERE course_id=? AND lesson_key IS NOT NULL AND lesson_key NOT IN (SELECT value FROM json_each(?))',
    cid, JSON.stringify(lessons.map(l => l.key)));
}
try { db.exec('ALTER TABLE materials ADD COLUMN lesson_key TEXT'); } catch (e) { /* already there */ }
tx(() => all('SELECT id, body FROM courses').forEach(r => {   // lessons saved before 2.2 get their keys; nothing else in the course changes
  const b = JSON.parse(r.body);
  if (!Array.isArray(b.lessons)) return;
  const before = b.lessons.map(l => l.key).join();
  keyLessons(b.lessons, []);
  if (b.lessons.map(l => l.key).join() !== before) run('UPDATE courses SET body=? WHERE id=?', JSON.stringify(b), r.id);
  unhookRemovedLessons(r.id, b.lessons);
}));
route('GET', '/api/upload-rules', c => { need(c.u); return { maxMB: UPLOAD_MB, blocked: BLOCKED_TYPES }; });   // lets the course editor check a file as soon as it is chosen

// ---------- first run: only the admin account is created. There are no demo courses and no demo instructors. ----------
// The admin adds instructors in the Admin panel, and instructors create the courses.
// v2.9.13: emails are always compared in lower case, so accounts saved with capitals (older first runs) are fixed here.
all("SELECT id, email FROM users WHERE email <> lower(email)").forEach(r => {
  if (get('SELECT 1 FROM users WHERE email=? AND id<>?', r.email.toLowerCase(), r.id)) console.warn(`Could not lower-case the email of user ${r.id}: another account already uses ${r.email.toLowerCase()}.`);
  else run('UPDATE users SET email=? WHERE id=?', r.email.toLowerCase(), r.id);
});
if (!get('SELECT 1 FROM users LIMIT 1')) {
  const email = String(process.env.ADMIN_EMAIL || 'admin@learnhub.com').trim().toLowerCase(), fromEnv = !!process.env.ADMIN_PASSWORD;
  const stop = msg => { console.error(`\nLearnHub stopped: ${msg}\n`); process.exit(1); };
  if (!okEmail(email)) stop(`ADMIN_EMAIL "${process.env.ADMIN_EMAIL}" is not a valid email address.`);
  if (fromEnv && process.env.ADMIN_PASSWORD.length < 12) stop('ADMIN_PASSWORD must be at least 12 characters long.');
  const pw = process.env.ADMIN_PASSWORD || crypto.randomBytes(12).toString('base64url'), p = makePwSync(pw);
  run('INSERT INTO users(name,email,role,salt,hash) VALUES(?,?,?,?,?)', 'Administrator', email, 'admin', p.salt, p.hash);
  console.log(`\nFirst run: admin account created.\n  email:    ${email}\n  password: ${fromEnv ? '(the one in ADMIN_PASSWORD)' : pw + '  (random, shown only once)'}\n`);
}

// ---------- http ----------
const MAX_BODY = 1500000;   // characters; the largest valid course (60 lessons of 5000 + 5000) is about 600 000
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon'
};
// v2.9.13: browsers say where a request comes from. A change sent by another website is refused, on top of SameSite cookies.
// ALLOWED_ORIGINS (comma separated) is for proxies that rewrite the Host header.
const ALLOWED_ORIGINS = new Set(String(process.env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim().replace(/\/+$/, '').toLowerCase()).filter(Boolean));
function sameSite(req) {
  if (String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') return false;
  const origin = req.headers.origin;
  if (!origin) return true;   // older browsers and non-browser clients; the SameSite=Strict cookie still applies
  if (ALLOWED_ORIGINS.has(origin.toLowerCase())) return true;
  try { return new URL(origin).host.toLowerCase() === String(req.headers.host || '').toLowerCase(); } catch (e) { return false; }
}
function send(res, status, obj) { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }
http.createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
  if (SECURE_ON) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.startsWith('/api/')) {
    const f = path.join(PUB, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
    if (!f.startsWith(PUB + path.sep) || !MIME[path.extname(f)] || !fs.existsSync(f)) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] }); return fs.createReadStream(f).pipe(res);
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !sameSite(req)) {   // v2.9.13: changes must come from this site
    res.writeHead(403, { 'Content-Type': 'application/json', Connection: 'close' });
    return res.end(JSON.stringify({ error: 'This request came from another website and was refused.' }), () => req.destroy());
  }
  if (req.method === 'POST' && url.pathname === '/api/upload') return handleUpload(req, res, url);   // v2.1: file bodies are binary, not JSON
  let raw = '', big = false;
  req.setEncoding('utf8');   // decode whole characters, so text in any language survives chunk boundaries
  req.on('data', d => {
    if (big) return;
    raw += d;
    if (raw.length > MAX_BODY) { big = true; raw = ''; res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' }); res.end(JSON.stringify({ error: 'That is too large to save.' }), () => req.destroy()); }
  });
  req.on('end', async () => {
    if (big) return;
    try {
      let body = {}; if (raw) { try { body = JSON.parse(raw); } catch (e) { throw E(400, 'Bad request.'); } }
      for (const [m, re, fn] of routes) {
        const mt = re.exec(url.pathname);
        if (m === req.method && mt) { const out = await fn({ req, res, url, body: body || {}, m: mt, u: authUser(req) }); return out === RAW ? undefined : send(res, 200, out || { ok: true }); }
      }
      throw E(404, 'Not found.');
    } catch (err) {
      if (!err.status) console.error(err);
      if (res.headersSent) return res.destroy();   // a file download failed part-way
      send(res, err.status || 500, { error: err.status ? err.message : 'Server error.' });
    }
  });
}).listen(PORT, () => console.log(`LearnHub running at http://localhost:${PORT}`));
