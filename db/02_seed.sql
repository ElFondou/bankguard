-- =====================================================================
-- BankGuard - File 2 of 2: demo data
-- Run AFTER 01_schema.sql. Demo password for every user: Password123!
-- Amounts are IDR billions. All banks are fictional.
-- =====================================================================

-- Safe to re-run: empty all tables and restart ids at 1 (the seed relies on ids 1..n)
TRUNCATE system_logs, sanctions, audit_evidence, investigations, system_alerts, risk_rules,
  report_revisions, financial_reports, governance_records, users, banks RESTART IDENTITY CASCADE;
ALTER SEQUENCE seq_case_number RESTART WITH 1;

INSERT INTO banks (bank_code, bank_name, bank_type, license_number, address) VALUES
 ('BNS', 'Bank Nusantara Sejahtera',  'Private',     'OJK-B-0101', 'Jl. Jenderal Sudirman 12, Jakarta'),
 ('BSM', 'Bank Samudra Mandiri',      'State-owned', 'OJK-B-0102', 'Jl. M.H. Thamrin 45, Jakarta'),
 ('BMJ', 'BPD Majapahit',             'Regional',    'OJK-B-0103', 'Jl. Basuki Rahmat 8, Surabaya'),
 ('BCU', 'Bank Syariah Cahaya Umat',  'Sharia',      'OJK-B-0104', 'Jl. Diponegoro 77, Surabaya');

INSERT INTO users (username, password_hash, full_name, email, role, bank_id) VALUES
 ('reporter.bns', crypt('Password123!', gen_salt('bf')), 'Andi Pratama',   'andi@bns.example',     'Reporter', 1),
 ('reporter.bsm', crypt('Password123!', gen_salt('bf')), 'Siti Rahmawati', 'siti@bsm.example',     'Reporter', 2),
 ('reporter.bmj', crypt('Password123!', gen_salt('bf')), 'Budi Santoso',   'budi@bmj.example',     'Reporter', 3),
 ('reporter.bcu', crypt('Password123!', gen_salt('bf')), 'Nur Aisyah',     'aisyah@bcu.example',   'Reporter', 4);
INSERT INTO users (username, password_hash, full_name, email, role) VALUES
 ('auditor1', crypt('Password123!', gen_salt('bf')), 'Dewi Kartika',  'dewi@regulator.example',  'Investigator'),
 ('auditor2', crypt('Password123!', gen_salt('bf')), 'Rudi Hartono',  'rudi@regulator.example',  'Investigator');

INSERT INTO risk_rules (rule_code, rule_name, description, metric, comparison_op, threshold, severity) VALUES
 ('R01', 'NPL ratio above regulatory ceiling', 'Gross non-performing loan ratio (%) exceeds the 5% ceiling', 'npl_ratio', '>', 5, 'High'),
 ('R02', 'Balance sheet identity gap',         'Assets differ from liabilities + equity by more than 0.5%',  'identity_gap_pct', '>', 0.5, 'Critical'),
 ('R03', 'Abnormal profit jump',               'Net profit grew more than 40% versus the previous period',   'profit_change_pct', '>', 40, 'High'),
 ('R04', 'Excessive post-submission revisions','Three or more figure changes after submission',              'revision_count', '>=', 3, 'Medium'),
 ('R05', 'Late submission',                    'Report filed more than 30 days after period end',            'late_submission_days', '>', 30, 'Low'),
 ('R06', 'Thin equity buffer',                 'Equity / assets below 8%',                                   'equity_ratio', '<', 8, 'Medium');

INSERT INTO financial_reports
 (bank_id, period_type, period_start, period_end, total_assets, total_liabilities, total_equity,
  total_loans, non_performing_loans, net_profit, status, submitted_at) VALUES
 (1, 'Quarterly', '2025-10-01', '2025-12-31', 5000, 4500,  500, 3200,  96,  80, 'Submitted', '2026-01-20 09:00'),
 (1, 'Quarterly', '2026-01-01', '2026-03-31', 5200, 4690,  510, 3300,  99,  85, 'Submitted', '2026-04-15 10:30'),
 (2, 'Quarterly', '2025-10-01', '2025-12-31', 9000, 8300,  700, 6000, 240, 150, 'Submitted', '2026-01-25 14:00'),
 (2, 'Quarterly', '2026-01-01', '2026-03-31', 9200, 8480,  720, 6100, 244, 230, 'Submitted', '2026-05-10 11:15'),
 (3, 'Quarterly', '2025-10-01', '2025-12-31', 3000, 2750,  250, 2000,  90,  40, 'Submitted', '2026-01-30 08:45'),
 (3, 'Quarterly', '2026-01-01', '2026-03-31', 3100, 2800,  300, 2050, 118,  55, 'Submitted', '2026-04-28 16:20'),
 (4, 'Quarterly', '2025-10-01', '2025-12-31', 2000, 1800,  200, 1400,  28,  22, 'Submitted', '2026-01-18 09:40'),
 (4, 'Quarterly', '2026-01-01', '2026-03-31', 2400, 1850,  200, 1500,  25,  24, 'Submitted', '2026-04-10 13:05');
INSERT INTO financial_reports
 (bank_id, period_type, period_start, period_end, total_assets, total_liabilities, total_equity,
  total_loans, non_performing_loans, net_profit, status) VALUES
 (1, 'Quarterly', '2026-04-01', '2026-06-30', 5400, 4870, 530, 3400, 102, 88, 'Draft');

-- Run the detection engine on every submitted report (alerts get ids 1..6)
DO $$
DECLARE
  v_id INT;
BEGIN
  FOR v_id IN SELECT report_id FROM financial_reports WHERE status <> 'Draft' ORDER BY report_id LOOP
    CALL sp_run_detection(v_id, NULL);
  END LOOP;
END $$;

-- BMJ (bank 3) revises its Q1-2026 report after submission; the trigger records each change
SELECT set_config('app.revision_reason', 'Reclassified restructured loans after internal review', false);
UPDATE financial_reports SET non_performing_loans = 60 WHERE report_id = 6;

SELECT set_config('app.revision_reason', 'Profit and capital adjusted after year-end audit adjustment', false);
UPDATE financial_reports
   SET net_profit = 62, total_equity = 310, total_liabilities = 2790
 WHERE report_id = 6;

SELECT set_config('app.revision_reason', '', false);
CALL sp_run_detection(6, NULL);   -- new alerts R03 and R04; the earlier R01 alert is kept as evidence

-- Investigator triage
UPDATE system_alerts SET status = 'Acknowledged' WHERE report_id = 3;
UPDATE financial_reports SET status = 'Cleared' WHERE report_id = 5;

-- Historical case opened from a whistleblower tip (not alert-driven) and closed as unfounded
INSERT INTO investigations
 (case_number, report_id, lead_investigator, title, summary, priority, status, opened_at, closed_at)
VALUES ('CASE-2025-0001', 5, 'Rudi Hartono', 'Whistleblower tip on BMJ loan classification',
        'Anonymous tip claimed understated NPL; sample review found no misstatement.',
        'Medium', 'Closed - Unfounded', '2026-02-15 09:00', '2026-03-20 15:00');

-- Escalate two alerts into cases (ids are looked up first: CALL cannot take subqueries)
DO $$
DECLARE
  v_alert INT;
  v_inv   INT;
BEGIN
  SELECT a.alert_id INTO v_alert FROM system_alerts a JOIN risk_rules rr ON rr.rule_id = a.rule_id
   WHERE a.report_id = 4 AND rr.rule_code = 'R03';
  CALL sp_escalate_alert(v_alert, 'Dewi Kartika', 'High', 5, v_inv);

  SELECT a.alert_id INTO v_alert FROM system_alerts a JOIN risk_rules rr ON rr.rule_id = a.rule_id
   WHERE a.report_id = 8 AND rr.rule_code = 'R02';
  CALL sp_escalate_alert(v_alert, 'Dewi Kartika', 'Critical', 5, v_inv);
END $$;

UPDATE investigations SET status = 'Pending Bank Response' WHERE report_id = 4;
UPDATE investigations
   SET status = 'In Progress',
       bank_response = 'A consolidation entry for a branch was posted twice. Corrective journal and ledger extract attached.',
       responded_at = '2026-05-02 10:00'
 WHERE report_id = 8;

INSERT INTO audit_evidence (investigation_id, evidence_type, title, description, file_reference, is_verified) VALUES
 ((SELECT investigation_id FROM investigations WHERE report_id = 5), 'Document', 'Loan classification sample',
  '40 loan files re-classified by auditor', 'evidence/bmj/sample-40.pdf', TRUE),
 ((SELECT investigation_id FROM investigations WHERE report_id = 4), 'Transaction Record', 'Q1 treasury income ledger',
  'Large one-off gains booked in the last week of March', 'evidence/bsm/ledger-q1.csv', FALSE),
 ((SELECT investigation_id FROM investigations WHERE report_id = 4), 'Interview', 'Finance head interview',
  'Interview notes on year-end profit recognition', 'evidence/bsm/interview-01.pdf', FALSE),
 ((SELECT investigation_id FROM investigations WHERE report_id = 8), 'Digital Log', 'Core banking posting log',
  'Duplicate posting timestamp found on consolidation entry', 'evidence/bcu/posting-log.txt', TRUE),
 ((SELECT investigation_id FROM investigations WHERE report_id = 8), 'Document', 'Balance sheet reconciliation',
  'Assets exceed liabilities plus equity by 350 billion', 'evidence/bcu/recon.xlsx', TRUE),
 ((SELECT investigation_id FROM investigations WHERE report_id = 8), 'Screenshot', 'Admin console screenshot',
  'Manual journal created by a senior officer', 'evidence/bcu/console.png', FALSE);

-- Sanctions for the confirmed case (closes the case and rejects the report)
DO $$
DECLARE
  v_case INT;
BEGIN
  SELECT investigation_id INTO v_case FROM investigations WHERE report_id = 8;
  CALL sp_issue_sanction(v_case, 'Warning Letter', 0, 'Written warning for a misstated balance sheet', CURRENT_DATE + 14, 5);
  CALL sp_issue_sanction(v_case, 'Fine', 0.75, 'Administrative fine for inaccurate reporting', CURRENT_DATE + 30, 5);
END $$;

INSERT INTO governance_records
 (bank_id, record_type, description, effective_date, effectiveness_score, responsible_officer, status) VALUES
 (1, 'Audit Committee',          'Quarterly audit committee with two independent members',      '2025-01-01', 85, 'Hendra Wijaya',  'Active'),
 (2, 'Independent Commissioner', 'Independent commissioners did not challenge treasury gains', '2024-07-01', 45, 'Maya Lestari',   'Ineffective'),
 (2, 'Audit Committee',          'Audit committee meets twice a year',                           '2024-07-01', 55, 'Maya Lestari',   'Active'),
 (3, 'Whistleblowing System',    'Hotline run by internal audit',                                '2025-03-01', 60, 'Agus Salim',     'Active'),
 (3, 'Independent Commissioner', 'Regional government appointee chairs the board',               '2025-03-01', 50, 'Agus Salim',     'Active'),
 (4, 'Internal Audit Review',    'Semi-annual internal audit review of the financial reports',   '2025-06-01', 70, 'Fatimah Zahra',  'Active');

INSERT INTO system_logs (user_id, action, table_name, record_id, details) VALUES
 (1, 'LOGIN',  'users',             1, 'reporter.bns signed in'),
 (5, 'LOGIN',  'users',             5, 'auditor1 signed in'),
 (3, 'REVISE', 'financial_reports', 6, 'Reporter revised report 6 after submission');
