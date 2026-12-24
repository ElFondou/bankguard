'use strict';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let me = null, page = 'dashboard';

async function api(method, url, body) {
  const r = await fetch('/api' + url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== '/login') { showLogin(); throw new Error('Please sign in'); }
  if (!r.ok) throw new Error(d.error || r.statusText);
  return d;
}

/* ---------- formatting helpers ---------- */
const TONE = { Critical: 'red', High: 'red', Medium: 'amber', Low: 'blue', Flagged: 'red', 'Under Investigation': 'red', Rejected: 'red',
  Suspended: 'red', Ineffective: 'red', Cleared: 'green', Active: 'green', Complied: 'green', Paid: 'green', Resolved: 'green', Submitted: 'blue',
  Open: 'amber', Escalated: 'red', 'Under Watch': 'amber', 'Pending Bank Response': 'amber', 'In Progress': 'blue', 'Closed - Confirmed': 'red',
  'Closed - Unfounded': 'green', Acknowledged: 'blue', Issued: 'amber', Appealed: 'blue' };
const badge = (v) => (v == null ? '' : `<span class="badge b-${TONE[v] || ''}">${esc(v)}</span>`);
const money = (v) => (v == null ? '' : Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const day = (v) => (v ? String(v).slice(0, 10) : '');
const stamp = (v) => (v ? new Date(v).toLocaleString() : '');
const btn = (act, id, label, cls = '') => `<button class="btn small ${cls}" data-act="${act}" data-id="${id}">${label}</button>`;

function table(cols, rows) {
  if (!rows.length) return '<div class="tablewrap"><div class="empty">Nothing here yet.</div></div>';
  const head = cols.map((c) => `<th>${esc(c[0])}</th>`).join('');
  const body = rows.map((r) => '<tr>' + cols.map((c) => `<td class="${c[2] || ''}">${c[1](r)}</td>`).join('') + '</tr>').join('');
  const search = rows.length > 6 ? '<input class="tsearch" type="search" placeholder="Search this table..." aria-label="Search">' : '';
  return `<div class="tblock">${search}<div class="tablewrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div></div>`;
}
document.addEventListener('input', (e) => {
  if (!e.target.classList.contains('tsearch')) return;
  const q = e.target.value.toLowerCase();
  e.target.closest('.tblock').querySelectorAll('tbody tr').forEach((tr) => { tr.hidden = !tr.textContent.toLowerCase().includes(q); });
});
const risk = (v) => {
  if (v == null) return '';
  const n = Math.round(Number(v)), lvl = n >= 60 ? 'hi' : n >= 30 ? 'mid' : 'lo';
  return `<span class="meter"><i class="m-${lvl}" style="width:${Math.max(n, 3)}%"></i></span><span class="mval">${n}</span>`;
};
const actions = (fn) => ['Actions', (r) => fn(r).join(' '), 'act'];

/* ---------- modal form ---------- */
function openForm(title, fields, onSubmit, label = 'Save', intro = '') {
  const f = $('#modalForm');
  const input = (x) => {
    const full = x.t === 'textarea' || x.full ? ' full' : '';
    const v = x.v ?? '';
    let el;
    if (x.t === 'select') el = `<select name="${x.n}">${x.o.map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    else if (x.t === 'textarea') el = `<textarea name="${x.n}">${esc(v)}</textarea>`;
    else if (x.t === 'checkbox') return `<label class="check${full}"><input type="checkbox" name="${x.n}" ${v ? 'checked' : ''}> ${esc(x.l)}</label>`;
    else el = `<input name="${x.n}" type="${x.t || 'text'}" value="${esc(v)}" ${x.step ? `step="${x.step}"` : ''}>`;
    return `<label class="${full}">${esc(x.l)}${el}</label>`;
  };
  f.innerHTML = `<h3>${esc(title)}</h3>${intro ? `<p class="muted small">${esc(intro)}</p>` : ''}<div class="row">${fields.map(input).join('')}</div>
    <p class="error" id="formErr"></p><div class="actions"><button type="button" class="btn" id="cancel">Cancel</button><button class="btn primary">${esc(label)}</button></div>`;
  $('#cancel').onclick = () => $('#modal').close();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const data = {};
    for (const x of fields) {
      const el = f.elements[x.n];
      data[x.n] = x.t === 'checkbox' ? el.checked : el.value;
    }
    try { await onSubmit(data); $('#modal').close(); toast('Saved'); render(); } catch (e) { $('#formErr').textContent = e.message; }
  };
  $('#modal').showModal();
}
function openInfo(title, html) {
  $('#modalForm').innerHTML = `<h3>${esc(title)}</h3>${html}<div class="actions"><button type="button" class="btn" id="cancel">Close</button></div>`;
  $('#modalForm').onsubmit = null;
  $('#cancel').onclick = () => $('#modal').close();
  $('#modal').showModal();
}
function toast(msg, kind = 'ok') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind; t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.classList.add('out'), 2600);
  setTimeout(() => t.remove(), 3100);
}
const fail = (e) => toast(e.message, 'error');

/* ---------- navigation ---------- */
const NAV = {
  Investigator: [['dashboard', 'Dashboard'], ['banks', 'Banks'], ['reports', 'Financial reports'], ['rules', 'Risk rules'], ['alerts', 'Alerts'],
    ['governance', 'Governance'], ['cases', 'Investigations'], ['sanctions', 'Sanctions'], ['logs', 'Audit log']],
  Reporter: [['dashboard', 'Dashboard'], ['banks', 'My bank'], ['reports', 'My reports'], ['governance', 'Governance'], ['cases', 'Audit cases'], ['sanctions', 'Sanctions']],
};
function showLogin() { me = null; $('#shell').classList.add('hidden'); $('#login').classList.remove('hidden'); }
function showApp() {
  $('#login').classList.add('hidden'); $('#shell').classList.remove('hidden');
  $('#whoName').textContent = me.full_name; $('#whoRole').textContent = me.role === 'Reporter' ? 'Bank Management (Reporter)' : 'Regulator (Investigator)';
  $('#nav').innerHTML = NAV[me.role].map(([k, l]) => `<a data-page="${k}">${l}</a>`).join('');
  page = 'dashboard'; render();
}
$('#nav').addEventListener('click', (e) => { const a = e.target.closest('a[data-page]'); if (a) { page = a.dataset.page; render(); } });
$('#logout').onclick = async () => { await api('POST', '/logout'); showLogin(); };
$('#loginForm').onsubmit = async (e) => {
  e.preventDefault();
  try { me = await api('POST', '/login', Object.fromEntries(new FormData(e.target))); $('#loginError').textContent = ''; showApp(); }
  catch (err) { $('#loginError').textContent = err.message; }
};

const SUB = {
  dashboard: 'Where risk is building up, at a glance.',
  banks: 'Supervised banks and their status.',
  reports: 'All amounts are in IDR billions. Use History to see every change made after submission.',
  rules: 'Rules are tested against every submitted report. Changes apply to the next detection run.',
  alerts: 'Highest severity first.',
  governance: 'Governance mechanisms and how effective they are (score 0 to 100).',
  cases: 'Investigation cases, from alert to outcome.',
  sanctions: 'Penalties issued after confirmed findings.',
  logs: 'Permanent record of who did what. It cannot be edited.',
};
async function render() {
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
  $('#title').textContent = (NAV[me.role].find((n) => n[0] === page) || [])[1] || '';
  $('#toolbar').innerHTML = ''; $('#content').innerHTML = '<p class="muted">Loading...</p>'; $('#content').onclick = null;
  $('#sub').textContent = (me.role === 'Reporter' && page === 'reports') ? 'Amounts are in IDR billions. Figures changed after submission are recorded with your reason.' : (SUB[page] || '');
  try { await PAGES[page](); } catch (e) { $('#content').innerHTML = `<p class="error">${esc(e.message)}</p>`; }
}
const toolbar = (html, handler) => { $('#toolbar').innerHTML = html; $('#toolbar').onclick = (e) => { const b = e.target.closest('button[data-act]'); if (b) handler(b.dataset.act); }; };
const onRow = (handler) => { $('#content').onclick = (e) => { const b = e.target.closest('button[data-act]'); if (b) handler(b.dataset.act, Number(b.dataset.id)); }; };
const stat = (n, l) => `<div class="card stat"><div class="n">${esc(n)}</div><div class="l">${esc(l)}</div></div>`;

/* ---------- pages ---------- */
const FIN = [['total_assets', 'Total assets'], ['total_liabilities', 'Total liabilities'], ['total_equity', 'Total equity'],
  ['total_loans', 'Total loans'], ['non_performing_loans', 'Non-performing loans'], ['net_profit', 'Net profit']];
const finFields = (r = {}) => FIN.map(([n, l]) => ({ n, l: `${l} (IDR bn)`, t: 'number', step: '0.01', v: r[n] }));

const PAGES = {
  async dashboard() {
    const d = await api('GET', '/dashboard');
    const c = d.cards;
    if (d.role === 'Reporter') {
      $('#content').innerHTML = `<div class="cards">${stat(c.drafts, 'Draft reports')}${stat(c.submitted, 'Submitted reports')}${stat(c.awaiting_response, 'Audit cases awaiting your response')}${stat(c.sanctions, 'Sanctions received')}</div>
        <p class="muted">Submit quarterly reports under "My reports". Any figure changed after submission is recorded permanently with your reason.</p>`;
      return;
    }
    const sev = d.severity.map((s) => `${badge(s.severity)} ${s.n}`).join(' &nbsp; ') || 'No active alerts';
    $('#content').innerHTML = `<div class="cards">${stat(c.reports, 'Submitted reports')}${stat(c.open_alerts, 'Open alerts')}${stat(c.open_cases, 'Open cases')}${stat(money(c.total_fines), 'Fines issued (IDR bn)')}</div>
      <p>Active alerts by severity: ${sev}</p><h3>Bank risk overview</h3>` +
      table([['Bank', (r) => esc(`${r.bank_code} - ${r.bank_name}`)], ['Status', (r) => badge(r.status)], ['Reports', (r) => r.reports_submitted],
        ['Avg risk score', (r) => risk(r.avg_risk_score)], ['Active alerts', (r) => r.active_alerts], ['Open cases', (r) => r.open_cases],
        ['Sanctions', (r) => r.sanctions_count], ['Fines (bn)', (r) => money(r.total_fines)]], d.banks);
  },

  async banks() {
    const rows = await api('GET', '/banks');
    const inv = me.role === 'Investigator';
    if (inv) toolbar('<button class="btn primary" data-act="new">Register bank</button>', () => openForm('Register bank', [
      { n: 'bank_code', l: 'Bank code' }, { n: 'bank_name', l: 'Bank name' },
      { n: 'bank_type', l: 'Type', t: 'select', o: ['Private', 'State-owned', 'Regional', 'Foreign', 'Sharia'] },
      { n: 'license_number', l: 'License number' }, { n: 'address', l: 'Address', t: 'textarea' }], (b) => api('POST', '/banks', b)));
    $('#content').innerHTML = table([['Code', (r) => esc(r.bank_code)], ['Name', (r) => esc(r.bank_name)], ['Type', (r) => esc(r.bank_type)],
      ['License', (r) => esc(r.license_number)], ['Status', (r) => badge(r.status)],
      ...(inv ? [actions((r) => [btn('status', r.bank_id, 'Change status')])] : [])], rows);
    onRow((act, id) => openForm('Change bank status', [{ n: 'status', l: 'Status', t: 'select', o: ['Active', 'Under Watch', 'Suspended'] }],
      (b) => api('PUT', `/banks/${id}`, b)));
  },

  async reports() {
    const rows = await api('GET', '/reports');
    const rep = me.role === 'Reporter', byId = (id) => rows.find((r) => r.report_id === id);
    if (rep) toolbar('<button class="btn primary" data-act="new">New report</button>', () => openForm('New financial report', [
      { n: 'period_type', l: 'Period type', t: 'select', o: ['Quarterly', 'Monthly', 'Annual'] }, { n: 'period_start', l: 'Period start', t: 'date' },
      { n: 'period_end', l: 'Period end', t: 'date' }, ...finFields(), { n: 'submit', l: 'Submit now (otherwise saved as draft)', t: 'checkbox', full: true }],
      (b) => api('POST', '/reports', b)));
    $('#content').innerHTML = table([['Bank', (r) => esc(r.bank_code)], ['Period', (r) => `${esc(r.period_type)} ${day(r.period_end)}`],
      ['Assets', (r) => money(r.total_assets)], ['NPL %', (r) => r.npl_ratio], ['Equity %', (r) => r.equity_ratio ?? ''], ['Net profit', (r) => money(r.net_profit)],
      ['Status', (r) => badge(r.status)], ...(rep ? [] : [['Risk score', (r) => risk(r.risk_score)], ['Alerts', (r) => r.active_alerts]]),
      ['Revisions', (r) => r.revision_count],
      actions((r) => [btn('history', r.report_id, 'History'),
        ...(rep && ['Draft', 'Submitted'].includes(r.status) ? [btn('edit', r.report_id, r.status === 'Draft' ? 'Edit' : 'Revise')] : []),
        ...(!rep ? [btn('detect', r.report_id, 'Re-run detection')] : [])])], rows);
    onRow(async (act, id) => {
      const r = byId(id);
      try {
        if (act === 'history') {
          const h = await api('GET', `/reports/${id}/revisions`);
          openInfo(`Revision history - report #${id}`, table([['When', (x) => stamp(x.revised_at)], ['Field', (x) => esc(x.field_name)], ['Old', (x) => esc(x.old_value)],
            ['New', (x) => esc(x.new_value)], ['Reason', (x) => esc(x.reason), 'wrap']], h));
        } else if (act === 'detect') { await api('POST', `/reports/${id}/detect`); toast('Detection re-run'); render(); }
        else if (act === 'edit') {
          const draft = r.status === 'Draft';
          openForm(draft ? 'Edit draft' : 'Revise submitted report', [...finFields(r),
            draft ? { n: 'submit', l: 'Submit now', t: 'checkbox', full: true } : { n: 'reason', l: 'Reason for revision (required)', t: 'textarea' }],
            (b) => api('PUT', `/reports/${id}`, b), 'Save',
            draft ? '' : 'Every changed figure is stored permanently with your name and this reason.');
        }
      } catch (e) { fail(e); }
    });
  },

  async rules() {
    const rows = await api('GET', '/rules');
    const metrics = ['npl_ratio', 'equity_ratio', 'identity_gap_pct', 'profit_change_pct', 'revision_count', 'late_submission_days'];
    toolbar('<button class="btn primary" data-act="new">New rule</button>', () => openForm('New risk rule', [
      { n: 'rule_code', l: 'Code' }, { n: 'rule_name', l: 'Name' }, { n: 'metric', l: 'Metric', t: 'select', o: metrics },
      { n: 'comparison_op', l: 'Operator', t: 'select', o: ['>', '>=', '<', '<='] }, { n: 'threshold', l: 'Threshold', t: 'number', step: '0.01' },
      { n: 'severity', l: 'Severity', t: 'select', o: ['Low', 'Medium', 'High', 'Critical'] }, { n: 'description', l: 'Description', t: 'textarea' }],
      (b) => api('POST', '/rules', b)));
    $('#content').innerHTML = table([['Code', (r) => esc(r.rule_code)], ['Name', (r) => esc(r.rule_name), 'wrap'], ['Condition', (r) => `${esc(r.metric)} ${esc(r.comparison_op)} ${r.threshold}`],
      ['Severity', (r) => badge(r.severity)], ['Active', (r) => (r.is_active ? 'Yes' : 'No')], actions((r) => [btn('edit', r.rule_id, 'Edit')])], rows);
    onRow((act, id) => {
      const r = rows.find((x) => x.rule_id === id);
      openForm(`Edit rule ${r.rule_code}`, [{ n: 'threshold', l: 'Threshold', t: 'number', step: '0.01', v: r.threshold },
        { n: 'severity', l: 'Severity', t: 'select', o: ['Low', 'Medium', 'High', 'Critical'], v: r.severity }, { n: 'is_active', l: 'Active', t: 'checkbox', v: r.is_active }],
        (b) => api('PUT', `/rules/${id}`, b));
    });
  },

  async alerts() {
    const rows = await api('GET', '/alerts');
    $('#content').innerHTML = '<div class="note">Alerts are never shown to bank users, so a flagged report can be reviewed without tipping off management.</div>' +
      table([['Severity', (r) => badge(r.severity)], ['Bank', (r) => esc(r.bank_code)], ['Report', (r) => `#${r.report_id} ${day(r.period_end)}`], ['Rule', (r) => esc(`${r.rule_code} ${r.rule_name}`), 'wrap'],
        ['Value', (r) => `${r.metric_value} ${esc(r.comparison_op)} ${r.threshold}`], ['Status', (r) => badge(r.alert_status)], ['Raised', (r) => stamp(r.created_at)],
        actions((r) => (['Escalated', 'Resolved', 'False Positive'].includes(r.alert_status) ? [] : [
          ...(r.alert_status === 'Open' ? [btn('ack', r.alert_id, 'Acknowledge')] : []), btn('escalate', r.alert_id, 'Escalate', 'danger'),
          btn('resolve', r.alert_id, 'Resolve'), btn('fp', r.alert_id, 'False positive')]))], rows);
    onRow(async (act, id) => {
      try {
        if (act === 'escalate') return openForm('Escalate to investigation', [{ n: 'priority', l: 'Priority', t: 'select', o: ['Medium', 'High', 'Critical', 'Low'] }],
          (b) => api('POST', `/alerts/${id}/escalate`, b), 'Open case');
        await api('PUT', `/alerts/${id}`, { status: { ack: 'Acknowledged', resolve: 'Resolved', fp: 'False Positive' }[act] }); toast('Alert updated'); render();
      } catch (e) { fail(e); }
    });
  },

  async governance() {
    const rows = await api('GET', '/governance');
    if (me.role === 'Reporter') toolbar('<button class="btn primary" data-act="new">Add record</button>', () => openForm('New governance record', [
      { n: 'record_type', l: 'Type', t: 'select', o: ['Independent Commissioner', 'Audit Committee', 'Risk Committee', 'Whistleblowing System', 'Internal Audit Review'] },
      { n: 'status', l: 'Status', t: 'select', o: ['Active', 'Inactive', 'Ineffective'] }, { n: 'effective_date', l: 'Effective date', t: 'date' },
      { n: 'effectiveness_score', l: 'Effectiveness score (0-100)', t: 'number' }, { n: 'responsible_officer', l: 'Responsible officer', full: true },
      { n: 'description', l: 'Description', t: 'textarea' }], (b) => api('POST', '/governance', b)));
    $('#content').innerHTML = table([['Bank', (r) => esc(r.bank_code)], ['Type', (r) => esc(r.record_type)], ['Description', (r) => esc(r.description), 'wrap'],
      ['Effective', (r) => day(r.effective_date)], ['Score', (r) => r.effectiveness_score], ['Officer', (r) => esc(r.responsible_officer)], ['Status', (r) => badge(r.status)]], rows);
  },

  async cases() {
    const rows = await api('GET', '/investigations');
    const inv = me.role === 'Investigator';
    if (inv) toolbar('<button class="btn primary" data-act="new">Open case manually</button>', async () => {
      const reps = await api('GET', '/reports');
      openForm('Open investigation', [{ n: 'report_id', l: 'Report', t: 'select', o: reps.map((r) => r.report_id) , full: true },
        { n: 'title', l: 'Title', full: true }, { n: 'priority', l: 'Priority', t: 'select', o: ['Medium', 'High', 'Critical', 'Low'] },
        { n: 'summary', l: 'Summary', t: 'textarea' }], (b) => api('POST', '/investigations', b), 'Open case',
        'Report ids: ' + reps.map((r) => `#${r.report_id} ${r.bank_code} ${day(r.period_end)}`).join(', '));
    });
    $('#content').innerHTML = table([['Case', (r) => esc(r.case_number)], ['Bank', (r) => esc(r.bank_code)], ['Title', (r) => esc(r.title), 'wrap'], ['Priority', (r) => badge(r.priority)], ['Lead', (r) => esc(r.lead_investigator)],
      ['Status', (r) => badge(r.status)], ['Evidence', (r) => r.evidence_count], ['Bank reply', (r) => (r.bank_response ? 'Yes' : 'No')],
      actions((r) => [btn('evidence', r.investigation_id, 'Evidence'),
        ...(inv ? [btn('update', r.investigation_id, 'Update'), btn('sanction', r.investigation_id, 'Sanction', 'danger')] : []),
        ...(!inv && !r.status.startsWith('Closed') ? [btn('respond', r.investigation_id, 'Respond', 'primary')] : [])])], rows);
    onRow(async (act, id) => {
      const r = rows.find((x) => x.investigation_id === id);
      try {
        if (act === 'evidence') {
          const ev = await api('GET', `/investigations/${id}/evidence`);
          const list = table([['Type', (x) => esc(x.evidence_type)], ['Title', (x) => esc(x.title), 'wrap'], ['File', (x) => esc(x.file_reference)], ['Verified', (x) => (x.is_verified ? 'Yes' : 'No')]], ev);
          openInfo(`${r.case_number} - evidence`, (r.bank_response ? `<p><b>Bank response:</b> ${esc(r.bank_response)}</p>` : '') + list +
            (inv ? `<div class="actions"><button type="button" class="btn primary" id="addEv">Add evidence</button></div>` : ''));
          if (inv) $('#addEv').onclick = () => openForm('Add evidence', [{ n: 'evidence_type', l: 'Type', t: 'select', o: ['Document', 'Transaction Record', 'Interview', 'Digital Log', 'Screenshot'] },
            { n: 'title', l: 'Title' }, { n: 'file_reference', l: 'File reference', full: true }, { n: 'description', l: 'Description', t: 'textarea' },
            { n: 'is_verified', l: 'Verified', t: 'checkbox' }], (b) => api('POST', `/investigations/${id}/evidence`, b));
        } else if (act === 'update') {
          openForm(`Update ${r.case_number}`, [{ n: 'status', l: 'Status', t: 'select', o: ['Open', 'In Progress', 'Pending Bank Response', 'Closed - Confirmed', 'Closed - Unfounded'], v: r.status },
            { n: 'priority', l: 'Priority', t: 'select', o: ['Low', 'Medium', 'High', 'Critical'], v: r.priority }, { n: 'summary', l: 'Summary', t: 'textarea', v: r.summary }],
            (b) => api('PUT', `/investigations/${id}`, b));
        } else if (act === 'respond') {
          openForm(`Respond to ${r.case_number}`, [{ n: 'response', l: 'Your response to the regulator', t: 'textarea' }], (b) => api('POST', `/investigations/${id}/respond`, b), 'Send response');
        } else if (act === 'sanction') {
          openForm(`Issue sanction - ${r.case_number}`, [{ n: 'sanction_type', l: 'Type', t: 'select', o: ['Warning Letter', 'Fine', 'Business Restriction', 'Management Replacement', 'License Revocation'] },
            { n: 'amount', l: 'Fine amount (IDR bn)', t: 'number', step: '0.01', v: 0 }, { n: 'due_date', l: 'Due date', t: 'date' }, { n: 'description', l: 'Description', t: 'textarea' }],
            (b) => api('POST', '/sanctions', { ...b, investigation_id: id }), 'Issue', 'Issuing a sanction closes the case as confirmed and rejects the report.');
        }
      } catch (e) { fail(e); }
    });
  },

  async sanctions() {
    const rows = await api('GET', '/sanctions');
    $('#content').innerHTML = table([['Case', (r) => esc(r.case_number)], ['Bank', (r) => esc(r.bank_code)], ['Type', (r) => esc(r.sanction_type)], ['Amount (IDR bn)', (r) => money(r.amount)],
      ['Description', (r) => esc(r.description), 'wrap'], ['Due', (r) => day(r.due_date)], ['Status', (r) => badge(r.status)]], rows);
  },

  async logs() {
    const rows = await api('GET', '/logs');
    $('#content').innerHTML = table([['Time', (r) => stamp(r.logged_at)], ['User', (r) => esc(r.username)], ['Action', (r) => esc(r.action)],
      ['Table', (r) => esc(r.table_name)], ['Record', (r) => r.record_id ?? ''], ['Details', (r) => esc(r.details), 'wrap']], rows);
  },
};

/* ---------- boot ---------- */
api('GET', '/me').then((u) => { me = u; showApp(); }).catch(() => showLogin());
