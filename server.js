'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { Pool, types } = require('pg');

types.setTypeParser(1082, (v) => v); // keep DATE columns as 'YYYY-MM-DD' strings

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || undefined, // otherwise PGHOST/PGUSER/... are used
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : false,
});
const q = (sql, params) => pool.query(sql, params);

async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn((sql, params) => c.query(sql, params));
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/* ---------- session cookie (HMAC-signed, no extra dependency) ---------- */
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.SESSION_SECRET) console.warn('SESSION_SECRET not set: sessions reset on every restart.');
const hmac = (b) => crypto.createHmac('sha256', SECRET).update(b).digest('base64url');
const sign = (payload) => {
  const b = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${b}.${hmac(b)}`;
};
function verify(token) {
  if (!token) return null;
  const [b, s] = token.split('.');
  if (!b || !s) return null;
  const A = Buffer.from(s), B = Buffer.from(hmac(b));
  if (A.length !== B.length || !crypto.timingSafeEqual(A, B)) return null;
  try {
    const p = JSON.parse(Buffer.from(b, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}
function cookie(req, name) {
  const hit = (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(name + '='));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
}

/* ---------- helpers ---------- */
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    const known = e.status || /^(P0001|23|22)/.test(e.code || '');
    if (!known) console.error(e);
    res.status(e.status || (known ? 400 : 500)).json({ error: known ? e.message : 'Internal server error' });
  });
const fail = (status, message) => Object.assign(new Error(message), { status });

async function auth(req, res, next) {
  try {
    const p = verify(cookie(req, 'bg_session'));
    if (!p) return res.status(401).json({ error: 'Not authenticated' });
    const { rows } = await q('SELECT user_id, username, full_name, role, bank_id FROM users WHERE user_id = $1 AND is_active', [p.uid]);
    if (!rows[0]) return res.status(401).json({ error: 'Not authenticated' });
    req.user = rows[0];
    next();
  } catch (e) { next(e); }
}
const only = (role) => (req, res, next) =>
  req.user.role === role ? next() : res.status(403).json({ error: `Only ${role} users can do this` });
const REP = [auth, only('Reporter')];
const INV = [auth, only('Investigator')];

async function log(run, uid, action, table, id, details) {
  await run('INSERT INTO system_logs (user_id, action, table_name, record_id, details) VALUES ($1,$2,$3,$4,$5)',
    [uid, action, table, id, details]);
}
const num = (v, label) => {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || !Number.isFinite(n)) throw fail(400, `${label} must be a number`);
  return n;
};
const text = (v, label, max = 1000) => {
  const s = String(v ?? '').trim();
  if (!s) throw fail(400, `${label} is required`);
  return s.slice(0, max);
};
const FIN = ['total_assets', 'total_liabilities', 'total_equity', 'total_loans', 'non_performing_loans', 'net_profit'];
const finValues = (b) => FIN.map((f) => num(b[f], f));

/* ---------- auth ---------- */
app.post('/api/login', wrap(async (req, res) => {
  const { username, password } = req.body || {};
  const { rows } = await q(
    `SELECT user_id, username, full_name, role, bank_id FROM users
      WHERE username = $1 AND is_active AND password_hash = crypt($2, password_hash)`,
    [String(username || ''), String(password || '')]);
  if (!rows[0]) throw fail(401, 'Invalid username or password');
  await log(q, rows[0].user_id, 'LOGIN', 'users', rows[0].user_id, `${rows[0].username} signed in`);
  const token = sign({ uid: rows[0].user_id, exp: Date.now() + 8 * 3600 * 1000 });
  res.setHeader('Set-Cookie',
    `bg_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
  res.json(rows[0]);
}));
app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'bg_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});
app.get('/api/me', auth, (req, res) => res.json(req.user));

/* ---------- dashboard ---------- */
app.get('/api/dashboard', auth, wrap(async (req, res) => {
  if (req.user.role === 'Investigator') {
    const [c, banks, sev] = await Promise.all([
      q(`SELECT
           (SELECT COUNT(*) FROM financial_reports WHERE status <> 'Draft') AS reports,
           (SELECT COUNT(*) FROM system_alerts WHERE status IN ('Open','Acknowledged')) AS open_alerts,
           (SELECT COUNT(*) FROM investigations WHERE status NOT LIKE 'Closed%') AS open_cases,
           (SELECT COALESCE(SUM(amount),0) FROM sanctions) AS total_fines`),
      q('SELECT * FROM vw_bank_risk_summary ORDER BY avg_risk_score DESC, bank_code'),
      q(`SELECT severity, COUNT(*)::INT AS n FROM vw_alert_monitor
          WHERE alert_status IN ('Open','Acknowledged','Escalated') GROUP BY severity`),
    ]);
    return res.json({ role: 'Investigator', cards: c.rows[0], banks: banks.rows, severity: sev.rows });
  }
  const { rows } = await q(
    `SELECT
       (SELECT COUNT(*) FROM financial_reports WHERE bank_id = $1 AND status = 'Draft') AS drafts,
       (SELECT COUNT(*) FROM financial_reports WHERE bank_id = $1 AND status <> 'Draft') AS submitted,
       (SELECT COUNT(*) FROM vw_case_file WHERE bank_id = $1 AND status = 'Pending Bank Response') AS awaiting_response,
       (SELECT COUNT(*) FROM sanctions s JOIN investigations i ON i.investigation_id = s.investigation_id JOIN financial_reports fr ON fr.report_id = i.report_id WHERE fr.bank_id = $1) AS sanctions`, [req.user.bank_id]);
  res.json({ role: 'Reporter', cards: rows[0] });
}));

/* ---------- banks ---------- */
app.get('/api/banks', auth, wrap(async (req, res) => {
  const where = req.user.role === 'Reporter' ? 'WHERE bank_id = $1' : '';
  const { rows } = await q(`SELECT * FROM banks ${where} ORDER BY bank_code`, where ? [req.user.bank_id] : []);
  res.json(rows);
}));
app.post('/api/banks', INV, wrap(async (req, res) => {
  const b = req.body;
  const { rows } = await q(
    `INSERT INTO banks (bank_code, bank_name, bank_type, license_number, address) VALUES ($1,$2,$3,$4,$5) RETURNING bank_id`,
    [text(b.bank_code, 'Bank code', 10), text(b.bank_name, 'Bank name', 100), text(b.bank_type, 'Bank type', 20),
     text(b.license_number, 'License number', 30), String(b.address || '').slice(0, 300)]);
  await log(q, req.user.user_id, 'CREATE', 'banks', rows[0].bank_id, `Bank ${b.bank_code} registered`);
  res.json(rows[0]);
}));
app.put('/api/banks/:id', INV, wrap(async (req, res) => {
  await q('UPDATE banks SET status = $1 WHERE bank_id = $2', [text(req.body.status, 'Status', 15), req.params.id]);
  await log(q, req.user.user_id, 'UPDATE', 'banks', Number(req.params.id), `Status set to ${req.body.status}`);
  res.json({ ok: true });
}));

/* ---------- financial reports ---------- */
const maskForReporter = (r) => ({ ...r, status: r.status === 'Flagged' ? 'Submitted' : r.status, risk_score: null, active_alerts: null });

app.get('/api/reports', auth, wrap(async (req, res) => {
  if (req.user.role === 'Reporter') {
    const { rows } = await q('SELECT * FROM vw_report_overview WHERE bank_id = $1 ORDER BY period_end DESC, report_id DESC', [req.user.bank_id]);
    return res.json(rows.map(maskForReporter));
  }
  const { rows } = await q("SELECT * FROM vw_report_overview WHERE status <> 'Draft' ORDER BY period_end DESC, report_id DESC");
  res.json(rows);
}));

app.post('/api/reports', REP, wrap(async (req, res) => {
  const b = req.body;
  const vals = finValues(b);
  const submit = b.submit === true;
  const id = await tx(async (run) => {
    const { rows } = await run(
      `INSERT INTO financial_reports
        (bank_id, period_type, period_start, period_end,
         total_assets, total_liabilities, total_equity, total_loans, non_performing_loans, net_profit, status, submitted_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING report_id`,
      [req.user.bank_id, text(b.period_type, 'Period type', 10), text(b.period_start, 'Period start', 10),
       text(b.period_end, 'Period end', 10), ...vals, submit ? 'Submitted' : 'Draft', submit ? new Date().toISOString() : null]);
    const rid = rows[0].report_id;
    await log(run, req.user.user_id, submit ? 'SUBMIT' : 'CREATE', 'financial_reports', rid, submit ? 'Report submitted' : 'Draft saved');
    if (submit) await run('CALL sp_run_detection($1, $2)', [rid, req.user.user_id]);
    return rid;
  });
  res.json({ report_id: id });
}));

app.put('/api/reports/:id', REP, wrap(async (req, res) => {
  const b = req.body;
  const vals = finValues(b);
  await tx(async (run) => {
    const cur = await run('SELECT status FROM financial_reports WHERE report_id = $1 AND bank_id = $2 FOR UPDATE', [req.params.id, req.user.bank_id]);
    if (!cur.rows[0]) throw fail(404, 'Report not found');
    const status = cur.rows[0].status;
    if (!['Draft', 'Submitted', 'Flagged'].includes(status)) throw fail(409, 'This report is locked and can no longer be changed');
    const submitDraft = status === 'Draft' && b.submit === true;
    if (status !== 'Draft') {
      await run("SELECT set_config('app.revision_reason', $1, true)", [text(b.reason, 'Reason for revision', 250)]);
    }
    await run(
      `UPDATE financial_reports SET total_assets=$1, total_liabilities=$2, total_equity=$3, total_loans=$4,
              non_performing_loans=$5, net_profit=$6,
              status = CASE WHEN $7::BOOLEAN THEN 'Submitted' ELSE status END,
              submitted_at = CASE WHEN $7::BOOLEAN THEN now() ELSE submitted_at END
        WHERE report_id = $8`,
      [...vals, submitDraft, req.params.id]);
    await log(run, req.user.user_id, status === 'Draft' ? (submitDraft ? 'SUBMIT' : 'UPDATE') : 'REVISE',
      'financial_reports', Number(req.params.id), status === 'Draft' ? 'Draft edited' : 'Report revised after submission');
    if (status !== 'Draft' || submitDraft) await run('CALL sp_run_detection($1, $2)', [req.params.id, req.user.user_id]);
  });
  res.json({ ok: true });
}));

app.get('/api/reports/:id/revisions', auth, wrap(async (req, res) => {
  const own = req.user.role === 'Reporter' ? 'AND fr.bank_id = $2' : '';
  const params = own ? [req.params.id, req.user.bank_id] : [req.params.id];
  const { rows } = await q(
    `SELECT rv.revision_id, rv.field_name, rv.old_value, rv.new_value, rv.reason, rv.revised_at
       FROM report_revisions rv JOIN financial_reports fr ON fr.report_id = rv.report_id
      WHERE rv.report_id = $1 ${own} ORDER BY rv.revision_id`, params);
  res.json(rows);
}));

app.post('/api/reports/:id/detect', INV, wrap(async (req, res) => {
  await q('CALL sp_run_detection($1, $2)', [req.params.id, req.user.user_id]);
  res.json({ ok: true });
}));

/* ---------- risk rules ---------- */
app.get('/api/rules', INV, wrap(async (req, res) => {
  res.json((await q('SELECT * FROM risk_rules ORDER BY rule_code')).rows);
}));
app.post('/api/rules', INV, wrap(async (req, res) => {
  const b = req.body;
  const { rows } = await q(
    `INSERT INTO risk_rules (rule_code, rule_name, description, metric, comparison_op, threshold, severity)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING rule_id`,
    [text(b.rule_code, 'Rule code', 10), text(b.rule_name, 'Rule name', 100), String(b.description || ''),
     text(b.metric, 'Metric', 25), text(b.comparison_op, 'Operator', 2), num(b.threshold, 'Threshold'),
     text(b.severity, 'Severity', 10)]);
  await log(q, req.user.user_id, 'CREATE', 'risk_rules', rows[0].rule_id, `Rule ${b.rule_code} created`);
  res.json(rows[0]);
}));
app.put('/api/rules/:id', INV, wrap(async (req, res) => {
  const b = req.body;
  await q('UPDATE risk_rules SET threshold = $1, severity = $2, is_active = $3 WHERE rule_id = $4',
    [num(b.threshold, 'Threshold'), text(b.severity, 'Severity', 10), b.is_active === true, req.params.id]);
  await log(q, req.user.user_id, 'UPDATE', 'risk_rules', Number(req.params.id), 'Rule updated');
  res.json({ ok: true });
}));

/* ---------- alerts ---------- */
app.get('/api/alerts', INV, wrap(async (req, res) => {
  res.json((await q(
    `SELECT * FROM vw_alert_monitor
      ORDER BY CASE severity WHEN 'Critical' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 ELSE 4 END, created_at DESC`)).rows);
}));
app.put('/api/alerts/:id', INV, wrap(async (req, res) => {
  const status = text(req.body.status, 'Status', 15);
  if (!['Acknowledged', 'Resolved', 'False Positive'].includes(status)) throw fail(400, 'Invalid status');
  await tx(async (run) => {
    const { rows } = await run(
      `UPDATE system_alerts SET status = $1::VARCHAR,
              resolved_at = CASE WHEN $1::VARCHAR IN ('Resolved','False Positive') THEN now() ELSE NULL END
        WHERE alert_id = $2 AND status <> 'Escalated' RETURNING report_id`, [status, req.params.id]);
    if (!rows[0]) throw fail(409, 'Alert not found or already escalated');
    await log(run, req.user.user_id, 'UPDATE', 'system_alerts', Number(req.params.id), `Alert marked ${status}`);
    await run('CALL sp_run_detection($1, $2)', [rows[0].report_id, req.user.user_id]); // refresh risk score
  });
  res.json({ ok: true });
}));
app.post('/api/alerts/:id/escalate', INV, wrap(async (req, res) => {
  const { rows } = await q('CALL sp_escalate_alert($1, $2, $3, $4, NULL::INT)',
    [req.params.id, req.user.full_name, text(req.body.priority || 'Medium', 'Priority', 10), req.user.user_id]);
  res.json({ investigation_id: rows[0].p_investigation_id });
}));

/* ---------- governance ---------- */
app.get('/api/governance', auth, wrap(async (req, res) => {
  const where = req.user.role === 'Reporter' ? 'WHERE g.bank_id = $1' : '';
  const { rows } = await q(
    `SELECT g.*, b.bank_code FROM governance_records g JOIN banks b ON b.bank_id = g.bank_id ${where}
      ORDER BY b.bank_code, g.effective_date DESC`, where ? [req.user.bank_id] : []);
  res.json(rows);
}));
app.post('/api/governance', REP, wrap(async (req, res) => {
  const b = req.body;
  const { rows } = await q(
    `INSERT INTO governance_records (bank_id, record_type, description, effective_date, effectiveness_score, responsible_officer, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING governance_id`,
    [req.user.bank_id, text(b.record_type, 'Record type', 30), text(b.description, 'Description'), text(b.effective_date, 'Effective date', 10),
     num(b.effectiveness_score, 'Effectiveness score'), text(b.responsible_officer, 'Responsible officer', 100),
     text(b.status || 'Active', 'Status', 15)]);
  await log(q, req.user.user_id, 'CREATE', 'governance_records', rows[0].governance_id, `${b.record_type} recorded`);
  res.json(rows[0]);
}));

/* ---------- investigations ---------- */
app.get('/api/investigations', auth, wrap(async (req, res) => {
  const where = req.user.role === 'Reporter' ? 'WHERE bank_id = $1' : '';
  res.json((await q(`SELECT * FROM vw_case_file ${where} ORDER BY opened_at DESC`, where ? [req.user.bank_id] : [])).rows);
}));
app.post('/api/investigations', INV, wrap(async (req, res) => {
  const b = req.body;
  const id = await tx(async (run) => {
    const { rows } = await run(
      `INSERT INTO investigations (case_number, report_id, lead_investigator, title, summary, priority)
       VALUES (fn_next_case_number(), $1, $2, $3, $4, $5) RETURNING investigation_id`,
      [num(b.report_id, 'Report id'), req.user.full_name, text(b.title, 'Title', 150), String(b.summary || ''), text(b.priority || 'Medium', 'Priority', 10)]);
    await run("UPDATE financial_reports SET status = 'Under Investigation' WHERE report_id = $1 AND status IN ('Submitted','Flagged')", [b.report_id]);
    await log(run, req.user.user_id, 'CREATE', 'investigations', rows[0].investigation_id, 'Case opened manually');
    return rows[0].investigation_id;
  });
  res.json({ investigation_id: id });
}));
app.put('/api/investigations/:id', INV, wrap(async (req, res) => {
  const b = req.body;
  const status = text(b.status, 'Status', 25);
  await tx(async (run) => {
    const { rows } = await run(
      `UPDATE investigations SET status = $1::VARCHAR, summary = COALESCE($2, summary), priority = COALESCE($3, priority),
              closed_at = CASE WHEN $1::VARCHAR LIKE 'Closed%' THEN COALESCE(closed_at, now()) ELSE NULL END
        WHERE investigation_id = $4 RETURNING report_id`,
      [status, b.summary || null, b.priority || null, req.params.id]);
    if (!rows[0]) throw fail(404, 'Case not found');
    if (status === 'Closed - Unfounded') {
      await run("UPDATE financial_reports SET status = 'Cleared' WHERE report_id = $1 AND status = 'Under Investigation'", [rows[0].report_id]);
    }
    await log(run, req.user.user_id, 'UPDATE', 'investigations', Number(req.params.id), `Case set to ${status}`);
  });
  res.json({ ok: true });
}));
app.post('/api/investigations/:id/respond', REP, wrap(async (req, res) => {
  const response = text(req.body.response, 'Response', 4000);
  await tx(async (run) => {
    const { rows } = await run(
      `UPDATE investigations i SET bank_response = $1, responded_at = now(),
              status = CASE WHEN i.status = 'Pending Bank Response' THEN 'In Progress' ELSE i.status END
         FROM financial_reports fr
        WHERE i.investigation_id = $2 AND fr.report_id = i.report_id AND fr.bank_id = $3 AND i.status NOT LIKE 'Closed%'
        RETURNING i.investigation_id`, [response, req.params.id, req.user.bank_id]);
    if (!rows[0]) throw fail(404, 'Open case not found for your bank');
    await log(run, req.user.user_id, 'RESPOND', 'investigations', Number(req.params.id), 'Bank responded to audit');
  });
  res.json({ ok: true });
}));

/* ---------- audit evidence ---------- */
app.get('/api/investigations/:id/evidence', auth, wrap(async (req, res) => {
  const own = req.user.role === 'Reporter' ? 'AND fr.bank_id = $2' : '';
  const params = own ? [req.params.id, req.user.bank_id] : [req.params.id];
  res.json((await q(
    `SELECT e.* FROM audit_evidence e
       JOIN investigations i ON i.investigation_id = e.investigation_id
       JOIN financial_reports fr ON fr.report_id = i.report_id
      WHERE e.investigation_id = $1 ${own} ORDER BY e.evidence_id`, params)).rows);
}));
app.post('/api/investigations/:id/evidence', INV, wrap(async (req, res) => {
  const b = req.body;
  await q(
    `INSERT INTO audit_evidence (investigation_id, evidence_type, title, description, file_reference, is_verified)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [req.params.id, text(b.evidence_type, 'Type', 25), text(b.title, 'Title', 150), String(b.description || ''),
     String(b.file_reference || '').slice(0, 255), b.is_verified === true]);
  await log(q, req.user.user_id, 'CREATE', 'audit_evidence', Number(req.params.id), 'Evidence added');
  res.json({ ok: true });
}));

/* ---------- sanctions ---------- */
app.get('/api/sanctions', auth, wrap(async (req, res) => {
  const where = req.user.role === 'Reporter' ? 'WHERE fr.bank_id = $1' : '';
  res.json((await q(
    `SELECT s.*, b.bank_code, i.case_number FROM sanctions s
       JOIN investigations i ON i.investigation_id = s.investigation_id
       JOIN financial_reports fr ON fr.report_id = i.report_id
       JOIN banks b ON b.bank_id = fr.bank_id ${where} ORDER BY s.issued_at DESC`,
    where ? [req.user.bank_id] : [])).rows);
}));
app.post('/api/sanctions', INV, wrap(async (req, res) => {
  const b = req.body;
  await q('CALL sp_issue_sanction($1, $2, $3, $4, $5, $6)',
    [num(b.investigation_id, 'Investigation id'), text(b.sanction_type, 'Sanction type', 25), num(b.amount || 0, 'Amount'),
     String(b.description || ''), b.due_date || null, req.user.user_id]);
  res.json({ ok: true });
}));

/* ---------- audit trail ---------- */
app.get('/api/logs', INV, wrap(async (req, res) => {
  res.json((await q(
    `SELECT l.log_id, l.logged_at, COALESCE(u.username, 'system') AS username, l.action, l.table_name, l.record_id, l.details
       FROM system_logs l LEFT JOIN users u ON u.user_id = l.user_id ORDER BY l.log_id DESC LIMIT 200`)).rows);
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

/* ---------- start ---------- */
async function ensureDb() {
  if (process.env.AUTO_INIT_DB !== 'true') return;
  const { rows } = await q("SELECT to_regclass('public.users') AS t");
  if (rows[0].t) return;
  console.log('Empty database detected: loading db/01_schema.sql and db/02_seed.sql');
  for (const f of ['01_schema.sql', '02_seed.sql']) {
    await q(fs.readFileSync(path.join(__dirname, 'db', f), 'utf8'));
  }
}

const port = process.env.PORT || 3000;
ensureDb()
  .then(() => app.listen(port, () => console.log(`BankGuard running on http://localhost:${port}`)))
  .catch((e) => { console.error('Startup failed:', e.message); process.exit(1); });
