const express = require('express'), { Pool } = require('pg'), bcrypt = require('bcryptjs'),
  crypto = require('crypto'), path = require('path');
const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/aglearns' });
const ADMIN = process.env.ADMIN_KEY || 'admin123';
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
const q = (t, p) => pool.query(t, p), key = s => String(s).trim().toLowerCase();
const fail = (res, e) => { console.error(e); res.status(500).json({ error: 'Server error' }); };
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function auth(req, res, next) {
  try {
    const t = (req.headers.authorization || '').replace('Bearer ', '');
    const r = t ? await q('UPDATE sessions SET last_seen = now() WHERE token = $1 RETURNING player_id', [t]) : { rows: [] };
    if (!r.rows.length) return res.status(401).json({ error: 'Please sign in again.' });
    req.pid = r.rows[0].player_id; req.token = t; next();
  } catch (e) { fail(res, e); }
}
async function state(pid) {
  const s = { os: [], java: [], c: [] }, qz = {};
  (await q('SELECT course, item_index FROM progress WHERE player_id = $1', [pid])).rows.forEach(r => { s[r.course][r.item_index] = true; });
  (await q('SELECT course, block FROM quiz_passed WHERE player_id = $1', [pid])).rows.forEach(r => { qz[r.course + r.block] = true; });
  return { s, q: qz, p: (await q('SELECT points FROM players WHERE id = $1', [pid])).rows[0].points };
}

// Step 1: name + password. Tells the page whether this is a returning player.
app.post('/api/check', async (req, res) => {
  try {
    const { name, password } = req.body || {};
    if (!name || name.trim().length < 2 || !password || password.length < 4)
      return res.status(400).json({ error: 'Enter your name and a password of at least 4 characters.' });
    const r = await q('SELECT password_hash FROM players WHERE name_key = $1', [key(name)]);
    if (!r.rows.length) return res.json({ returning: false });
    if (!(await bcrypt.compare(password, r.rows[0].password_hash)))
      return res.status(401).json({ error: 'Wrong password for this name. Try again.' });
    res.json({ returning: true });
  } catch (e) { fail(res, e); }
});

// Step 2: nickname. Creates the player (new) or signs in (returning).
app.post('/api/enter', async (req, res) => {
  try {
    const { name, password, nickname } = req.body || {};
    if (!name || !password || !nickname || nickname.trim().length < 2 || nickname.trim().length > 16)
      return res.status(400).json({ error: 'Enter a nickname of 2 to 16 characters.' });
    let p = (await q('SELECT * FROM players WHERE name_key = $1', [key(name)])).rows[0];
    if (p) {
      if (!(await bcrypt.compare(password, p.password_hash))) return res.status(401).json({ error: 'Wrong password for this name. Try again.' });
      if (key(nickname) !== p.nick_key) return res.status(401).json({ error: 'That nickname does not match this name.' });
    } else {
      try {
        p = (await q('INSERT INTO players(full_name, name_key, nickname, nick_key, password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING *',
          [name.trim(), key(name), nickname.trim(), key(nickname), await bcrypt.hash(password, 10)])).rows[0];
      } catch (e) {
        if (e.code === '23505') return res.status(409).json({ error: 'That name or nickname is already taken. Try another.' });
        throw e;
      }
    }
    const token = crypto.randomBytes(24).toString('hex');
    await q('INSERT INTO sessions(token, player_id) VALUES ($1,$2)', [token, p.id]);
    res.json({ token, nickname: p.nickname, state: await state(p.id) });
  } catch (e) { fail(res, e); }
});

app.get('/api/me', auth, async (req, res) => {
  try {
    const p = (await q('SELECT nickname FROM players WHERE id = $1', [req.pid])).rows[0];
    res.json({ nickname: p.nickname, state: await state(req.pid) });
  } catch (e) { fail(res, e); }
});

app.post('/api/state', auth, async (req, res) => {
  const b = req.body || {}, c = await pool.connect();
  try {
    await c.query('BEGIN');
    const keys = [], rows = {};
    for (const course of ['os', 'java', 'c']) {
      rows[course] = [];
      ((b.s && b.s[course]) || []).forEach((v, i) => { if (v === true) { rows[course].push(i); keys.push(course + ':' + i); } });
    }
    await c.query("DELETE FROM progress WHERE player_id = $1 AND (course || ':' || item_index) <> ALL($2::text[])", [req.pid, keys]);
    for (const course of Object.keys(rows))
      if (rows[course].length)
        await c.query('INSERT INTO progress(player_id, course, item_index) SELECT $1, $2, unnest($3::int[]) ON CONFLICT DO NOTHING', [req.pid, course, rows[course]]);
    await c.query('DELETE FROM quiz_passed WHERE player_id = $1', [req.pid]);
    for (const k of Object.keys(b.q || {})) {
      const m = /^(os|java|c)(\d+)$/.exec(k);
      if (m && b.q[k] === true) await c.query('INSERT INTO quiz_passed(player_id, course, block) VALUES ($1,$2,$3)', [req.pid, m[1], +m[2]]);
    }
    await c.query('UPDATE players SET points = $2 WHERE id = $1', [req.pid, Math.max(0, parseInt(b.p) || 0)]);
    await c.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await c.query('ROLLBACK'); fail(res, e); } finally { c.release(); }
});

app.post('/api/logout', auth, async (req, res) => {
  try { await q('DELETE FROM sessions WHERE token = $1', [req.token]); res.json({ ok: true }); } catch (e) { fail(res, e); }
});

// Owner view: http://localhost:3000/admin?key=YOUR_ADMIN_KEY
app.get('/admin', async (req, res) => {
  if (req.query.key !== ADMIN) return res.status(403).send('Forbidden. Open /admin?key=YOUR_ADMIN_KEY');
  try {
    const r = await q(`SELECT p.id, p.full_name, p.nickname, p.points, p.created_at,
      (SELECT count(*) FROM progress g WHERE g.player_id = p.id AND g.course = 'os') AS os,
      (SELECT count(*) FROM progress g WHERE g.player_id = p.id AND g.course = 'java') AS java,
      (SELECT count(*) FROM progress g WHERE g.player_id = p.id AND g.course = 'c') AS c,
      (SELECT max(last_seen) FROM sessions s WHERE s.player_id = p.id) AS last_seen
      FROM players p ORDER BY p.points DESC`);
    const rows = r.rows.map(x => `<tr><td>${x.id}</td><td>${esc(x.full_name)}</td><td>${esc(x.nickname)}</td><td>${x.points}</td><td>${x.os}</td><td>${x.java}</td><td>${x.c}</td><td>${esc(x.created_at.toISOString().slice(0, 16))}</td><td>${x.last_seen ? esc(x.last_seen.toISOString().slice(0, 16)) : '-'}</td></tr>`).join('');
    res.send(`<!doctype html><meta charset="utf-8"><title>AG Learns admin</title><style>body{font:15px system-ui;margin:24px;background:#0e1222;color:#eef1fb}table{border-collapse:collapse}th,td{border:1px solid #2a3354;padding:6px 12px;text-align:left}th{background:#171d33;color:#ff7a1a}</style><h1>AG Learns players (${r.rows.length})</h1><table><tr><th>ID</th><th>Name</th><th>Nickname</th><th>Points</th><th>OS done</th><th>Java done</th><th>C done</th><th>Joined</th><th>Last seen</th></tr>${rows}</table>`);
  } catch (e) { fail(res, e); }
});

app.listen(process.env.PORT || 3000, () => console.log('AG Learns running at http://localhost:' + (process.env.PORT || 3000)));
