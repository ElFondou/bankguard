-- =====================================================================
-- BankGuard - Banking Financial Report Fraud Detection Database
-- File 1 of 2: schema (tables, constraints, triggers, views, procedures)
-- Target: PostgreSQL 14+ (run in pgAdmin 4 > Query Tool)
-- Amounts are stored in IDR billions.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DROP TABLE IF EXISTS system_logs, sanctions, audit_evidence, investigations,
  system_alerts, risk_rules, report_revisions, financial_reports,
  governance_records, users, banks CASCADE;
DROP SEQUENCE IF EXISTS seq_case_number;

-- ---------------------------------------------------------------------
-- 1. TABLES
-- ---------------------------------------------------------------------
CREATE TABLE banks (
  bank_id        SERIAL PRIMARY KEY,
  bank_code      VARCHAR(10)  NOT NULL UNIQUE,
  bank_name      VARCHAR(100) NOT NULL,
  bank_type      VARCHAR(20)  NOT NULL
                 CHECK (bank_type IN ('State-owned','Private','Regional','Foreign','Sharia')),
  license_number VARCHAR(30)  NOT NULL UNIQUE,
  address        TEXT,
  status         VARCHAR(15)  NOT NULL DEFAULT 'Active'
                 CHECK (status IN ('Active','Under Watch','Suspended')),
  registered_at  DATE         NOT NULL DEFAULT CURRENT_DATE
);

CREATE TABLE users (
  user_id       SERIAL PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  password_hash TEXT         NOT NULL,
  full_name     VARCHAR(100) NOT NULL,
  email         VARCHAR(100) NOT NULL UNIQUE,
  role          VARCHAR(15)  NOT NULL CHECK (role IN ('Reporter','Investigator')),
  bank_id       INT REFERENCES banks(bank_id),
  is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMP    NOT NULL DEFAULT now(),
  CONSTRAINT chk_user_role_bank CHECK (
    (role = 'Reporter' AND bank_id IS NOT NULL) OR
    (role = 'Investigator' AND bank_id IS NULL))
);

CREATE TABLE financial_reports (
  report_id            SERIAL PRIMARY KEY,
  bank_id              INT NOT NULL REFERENCES banks(bank_id),
  period_type          VARCHAR(10) NOT NULL CHECK (period_type IN ('Monthly','Quarterly','Annual')),
  period_start         DATE NOT NULL,
  period_end           DATE NOT NULL,
  total_assets         NUMERIC(18,2) NOT NULL CHECK (total_assets >= 0),
  total_liabilities    NUMERIC(18,2) NOT NULL CHECK (total_liabilities >= 0),
  total_equity         NUMERIC(18,2) NOT NULL CHECK (total_equity >= 0),
  total_loans          NUMERIC(18,2) NOT NULL CHECK (total_loans >= 0),
  non_performing_loans NUMERIC(18,2) NOT NULL CHECK (non_performing_loans >= 0),
  net_profit           NUMERIC(18,2) NOT NULL,
  status               VARCHAR(20) NOT NULL DEFAULT 'Draft'
                       CHECK (status IN ('Draft','Submitted','Flagged','Under Investigation','Cleared','Rejected')),
  risk_score           NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (risk_score BETWEEN 0 AND 100),
  submitted_at         TIMESTAMP,
  created_at           TIMESTAMP NOT NULL DEFAULT now(),
  CONSTRAINT chk_period       CHECK (period_end > period_start),
  CONSTRAINT chk_npl          CHECK (non_performing_loans <= total_loans),
  CONSTRAINT chk_submitted_at CHECK ((status = 'Draft') = (submitted_at IS NULL)),
  CONSTRAINT uq_report_period UNIQUE (bank_id, period_type, period_start)
);

CREATE TABLE report_revisions (
  revision_id SERIAL PRIMARY KEY,
  report_id   INT NOT NULL REFERENCES financial_reports(report_id),
  field_name  VARCHAR(30) NOT NULL,
  old_value   VARCHAR(30),
  new_value   VARCHAR(30),
  reason      VARCHAR(255) NOT NULL,
  revised_at  TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE risk_rules (
  rule_id       SERIAL PRIMARY KEY,
  rule_code     VARCHAR(10)  NOT NULL UNIQUE,
  rule_name     VARCHAR(100) NOT NULL,
  description   TEXT,
  metric        VARCHAR(25)  NOT NULL CHECK (metric IN
                ('npl_ratio','equity_ratio','identity_gap_pct','profit_change_pct','revision_count','late_submission_days')),
  comparison_op VARCHAR(2)   NOT NULL CHECK (comparison_op IN ('>','>=','<','<=')),
  threshold     NUMERIC(12,2) NOT NULL,
  severity      VARCHAR(10)  NOT NULL CHECK (severity IN ('Low','Medium','High','Critical')),
  is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMP    NOT NULL DEFAULT now()
);

CREATE TABLE system_alerts (
  alert_id      SERIAL PRIMARY KEY,
  report_id     INT NOT NULL REFERENCES financial_reports(report_id),
  rule_id       INT NOT NULL REFERENCES risk_rules(rule_id),
  alert_message VARCHAR(255) NOT NULL,
  metric_value  NUMERIC(12,2) NOT NULL,
  status        VARCHAR(15) NOT NULL DEFAULT 'Open'
                CHECK (status IN ('Open','Acknowledged','Escalated','Resolved','False Positive')),
  created_at    TIMESTAMP NOT NULL DEFAULT now(),
  resolved_at   TIMESTAMP,
  CONSTRAINT uq_alert_report_rule UNIQUE (report_id, rule_id)
);

CREATE TABLE governance_records (
  governance_id       SERIAL PRIMARY KEY,
  bank_id             INT NOT NULL REFERENCES banks(bank_id),
  record_type         VARCHAR(30) NOT NULL CHECK (record_type IN
                      ('Independent Commissioner','Audit Committee','Risk Committee','Whistleblowing System','Internal Audit Review')),
  description         TEXT NOT NULL,
  effective_date      DATE NOT NULL,
  effectiveness_score INT NOT NULL CHECK (effectiveness_score BETWEEN 0 AND 100),
  responsible_officer VARCHAR(100) NOT NULL,
  status              VARCHAR(15) NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Inactive','Ineffective')),
  created_at          TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE investigations (
  investigation_id  SERIAL PRIMARY KEY,
  case_number       VARCHAR(20) NOT NULL UNIQUE,
  report_id         INT NOT NULL REFERENCES financial_reports(report_id),
  lead_investigator VARCHAR(100) NOT NULL,
  title             VARCHAR(150) NOT NULL,
  summary           TEXT,
  priority          VARCHAR(10) NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low','Medium','High','Critical')),
  status            VARCHAR(25) NOT NULL DEFAULT 'Open' CHECK (status IN
                    ('Open','In Progress','Pending Bank Response','Closed - Confirmed','Closed - Unfounded')),
  opened_at         TIMESTAMP NOT NULL DEFAULT now(),
  closed_at         TIMESTAMP,
  bank_response     TEXT,
  responded_at      TIMESTAMP,
  CONSTRAINT chk_closed CHECK ((status LIKE 'Closed%') = (closed_at IS NOT NULL))
);

CREATE TABLE audit_evidence (
  evidence_id      SERIAL PRIMARY KEY,
  investigation_id INT NOT NULL REFERENCES investigations(investigation_id),
  evidence_type    VARCHAR(25) NOT NULL CHECK (evidence_type IN
                   ('Document','Transaction Record','Interview','Digital Log','Screenshot')),
  title            VARCHAR(150) NOT NULL,
  description      TEXT,
  file_reference   VARCHAR(255),
  is_verified      BOOLEAN NOT NULL DEFAULT FALSE,
  collected_at     TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE sanctions (
  sanction_id      SERIAL PRIMARY KEY,
  investigation_id INT NOT NULL REFERENCES investigations(investigation_id),
  sanction_type    VARCHAR(25) NOT NULL CHECK (sanction_type IN
                   ('Warning Letter','Fine','Business Restriction','Management Replacement','License Revocation')),
  amount           NUMERIC(18,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  description      TEXT,
  issued_at        TIMESTAMP NOT NULL DEFAULT now(),
  due_date         DATE,
  status           VARCHAR(15) NOT NULL DEFAULT 'Issued'
                   CHECK (status IN ('Issued','Appealed','Paid','Complied','Revoked')),
  CONSTRAINT chk_fine_amount CHECK (sanction_type <> 'Fine' OR amount > 0)
);

CREATE TABLE system_logs (
  log_id     BIGSERIAL PRIMARY KEY,
  user_id    INT REFERENCES users(user_id),
  action     VARCHAR(20) NOT NULL,
  table_name VARCHAR(30),
  record_id  INT,
  details    VARCHAR(255),
  logged_at  TIMESTAMP NOT NULL DEFAULT now()
);

CREATE INDEX idx_reports_bank      ON financial_reports(bank_id);
CREATE INDEX idx_revisions_report  ON report_revisions(report_id);
CREATE INDEX idx_alerts_report     ON system_alerts(report_id);
CREATE INDEX idx_alerts_status     ON system_alerts(status);
CREATE INDEX idx_cases_report      ON investigations(report_id);
CREATE INDEX idx_evidence_case     ON audit_evidence(investigation_id);
CREATE INDEX idx_sanctions_case    ON sanctions(investigation_id);
CREATE INDEX idx_logs_time         ON system_logs(logged_at);

CREATE SEQUENCE seq_case_number START 1;

-- ---------------------------------------------------------------------
-- 2. FUNCTIONS AND TRIGGERS (data integrity + audit trail)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_next_case_number() RETURNS VARCHAR
LANGUAGE sql AS $$
  SELECT 'CASE-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('seq_case_number')::TEXT, 4, '0');
$$;

-- Revisions and logs are append-only (cannot be edited or deleted)
CREATE OR REPLACE FUNCTION fn_block_modification() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END $$;

CREATE TRIGGER trg_revisions_append_only BEFORE UPDATE OR DELETE ON report_revisions
  FOR EACH ROW EXECUTE FUNCTION fn_block_modification();
CREATE TRIGGER trg_logs_append_only BEFORE UPDATE OR DELETE ON system_logs
  FOR EACH ROW EXECUTE FUNCTION fn_block_modification();

-- Every change to a financial figure of a non-draft report is written to report_revisions.
-- The reason comes from the transaction setting app.revision_reason.
CREATE OR REPLACE FUNCTION fn_log_report_revision() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
  v_field  TEXT;
  v_reason TEXT;
BEGIN
  IF OLD.status = 'Draft' THEN
    RETURN NEW;
  END IF;
  v_reason := COALESCE(NULLIF(current_setting('app.revision_reason', true), ''), 'No reason provided');
  FOREACH v_field IN ARRAY ARRAY['total_assets','total_liabilities','total_equity',
                                 'total_loans','non_performing_loans','net_profit'] LOOP
    IF (to_jsonb(OLD) ->> v_field) IS DISTINCT FROM (to_jsonb(NEW) ->> v_field) THEN
      INSERT INTO report_revisions (report_id, field_name, old_value, new_value, reason)
      VALUES (NEW.report_id, v_field, to_jsonb(OLD) ->> v_field, to_jsonb(NEW) ->> v_field, v_reason);
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_report_revision AFTER UPDATE ON financial_reports
  FOR EACH ROW EXECUTE FUNCTION fn_log_report_revision();

-- ---------------------------------------------------------------------
-- 3. DETECTION ENGINE
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_report_metrics(p_report_id INT)
RETURNS TABLE (m_name VARCHAR, m_val NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  r             financial_reports%ROWTYPE;
  v_prev_profit NUMERIC;
BEGIN
  SELECT * INTO r FROM financial_reports WHERE report_id = p_report_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Report % not found', p_report_id;
  END IF;

  SELECT fr.net_profit INTO v_prev_profit
  FROM financial_reports fr
  WHERE fr.bank_id = r.bank_id AND fr.period_type = r.period_type
    AND fr.period_end < r.period_end AND fr.status <> 'Draft'
  ORDER BY fr.period_end DESC LIMIT 1;

  RETURN QUERY SELECT 'npl_ratio'::VARCHAR,
    CASE WHEN r.total_loans > 0 THEN ROUND(r.non_performing_loans / r.total_loans * 100, 2) ELSE 0::NUMERIC END;
  RETURN QUERY SELECT 'equity_ratio'::VARCHAR,
    ROUND(r.total_equity / NULLIF(r.total_assets, 0) * 100, 2);
  RETURN QUERY SELECT 'identity_gap_pct'::VARCHAR,
    ROUND(ABS(r.total_assets - r.total_liabilities - r.total_equity) / NULLIF(r.total_assets, 0) * 100, 2);
  RETURN QUERY SELECT 'profit_change_pct'::VARCHAR,
    CASE WHEN v_prev_profit IS NULL OR v_prev_profit = 0 THEN NULL::NUMERIC
         ELSE ROUND((r.net_profit - v_prev_profit) / ABS(v_prev_profit) * 100, 2) END;
  RETURN QUERY SELECT 'revision_count'::VARCHAR,
    (SELECT COUNT(*) FROM report_revisions rv WHERE rv.report_id = p_report_id)::NUMERIC;
  RETURN QUERY SELECT 'late_submission_days'::VARCHAR,
    CASE WHEN r.submitted_at IS NULL THEN NULL::NUMERIC
         ELSE (r.submitted_at::DATE - r.period_end)::NUMERIC END;
END $$;

-- Stored procedure 1: evaluate every active rule against a submitted report
CREATE OR REPLACE PROCEDURE sp_run_detection(p_report_id INT, p_actor INT DEFAULT NULL)
LANGUAGE plpgsql AS $$
DECLARE
  v_rule  RECORD;
  v_score NUMERIC;
  v_new   INT := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM financial_reports WHERE report_id = p_report_id AND status <> 'Draft') THEN
    RAISE EXCEPTION 'Report % does not exist or is still a draft', p_report_id;
  END IF;

  FOR v_rule IN
    SELECT rr.rule_id, rr.rule_name, rr.comparison_op, rr.threshold, m.m_val
    FROM risk_rules rr
    JOIN fn_report_metrics(p_report_id) m ON m.m_name = rr.metric
    WHERE rr.is_active
      AND m.m_val IS NOT NULL
      AND CASE rr.comparison_op
            WHEN '>'  THEN m.m_val >  rr.threshold
            WHEN '>=' THEN m.m_val >= rr.threshold
            WHEN '<'  THEN m.m_val <  rr.threshold
            WHEN '<=' THEN m.m_val <= rr.threshold
          END
      AND NOT EXISTS (SELECT 1 FROM system_alerts a
                      WHERE a.report_id = p_report_id AND a.rule_id = rr.rule_id)
    ORDER BY rr.rule_id
  LOOP
    INSERT INTO system_alerts (report_id, rule_id, alert_message, metric_value)
    VALUES (p_report_id, v_rule.rule_id,
            v_rule.rule_name || ' (value ' || v_rule.m_val || ' ' || v_rule.comparison_op || ' ' || v_rule.threshold || ')',
            v_rule.m_val);
    v_new := v_new + 1;
  END LOOP;

  -- Risk score = weighted sum of active alerts, capped at 100
  SELECT COALESCE(LEAST(100, SUM(CASE rr.severity
                                   WHEN 'Low' THEN 5 WHEN 'Medium' THEN 15
                                   WHEN 'High' THEN 30 WHEN 'Critical' THEN 50 END)), 0)
    INTO v_score
  FROM system_alerts a
  JOIN risk_rules rr ON rr.rule_id = a.rule_id
  WHERE a.report_id = p_report_id AND a.status IN ('Open','Acknowledged','Escalated');

  UPDATE financial_reports
     SET risk_score = v_score,
         status = CASE WHEN status = 'Submitted' AND v_score > 0 THEN 'Flagged'
                       WHEN status = 'Flagged'   AND v_score = 0 THEN 'Submitted'
                       ELSE status END
   WHERE report_id = p_report_id;

  INSERT INTO system_logs (user_id, action, table_name, record_id, details)
  VALUES (p_actor, 'DETECT', 'financial_reports', p_report_id,
          v_new || ' new alert(s); risk score ' || v_score);
END $$;

-- Stored procedure 2: escalate an alert into an investigation case
CREATE OR REPLACE PROCEDURE sp_escalate_alert(
  p_alert_id INT, p_lead VARCHAR, p_priority VARCHAR, p_actor INT, INOUT p_investigation_id INT)
LANGUAGE plpgsql AS $$
DECLARE
  v_report INT;
  v_msg    VARCHAR;
  v_status VARCHAR;
BEGIN
  SELECT report_id, alert_message, status INTO v_report, v_msg, v_status
  FROM system_alerts WHERE alert_id = p_alert_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Alert % not found', p_alert_id;
  END IF;
  IF v_status IN ('Escalated','Resolved','False Positive') THEN
    RAISE EXCEPTION 'Alert % cannot be escalated from status %', p_alert_id, v_status;
  END IF;

  INSERT INTO investigations (case_number, report_id, lead_investigator, title, summary, priority)
  VALUES (fn_next_case_number(), v_report, p_lead,
          'Investigation of alert #' || p_alert_id, v_msg, p_priority)
  RETURNING investigation_id INTO p_investigation_id;

  UPDATE system_alerts SET status = 'Escalated' WHERE alert_id = p_alert_id;
  UPDATE financial_reports SET status = 'Under Investigation' WHERE report_id = v_report;

  INSERT INTO system_logs (user_id, action, table_name, record_id, details)
  VALUES (p_actor, 'ESCALATE', 'investigations', p_investigation_id,
          'Alert ' || p_alert_id || ' escalated to a case');
END $$;

-- Stored procedure 3: issue a sanction and close the case as confirmed
CREATE OR REPLACE PROCEDURE sp_issue_sanction(
  p_investigation_id INT, p_type VARCHAR, p_amount NUMERIC,
  p_description TEXT, p_due_date DATE, p_actor INT)
LANGUAGE plpgsql AS $$
DECLARE
  v_report INT;
  v_bank   INT;
  v_status VARCHAR;
BEGIN
  SELECT i.report_id, fr.bank_id, i.status INTO v_report, v_bank, v_status
  FROM investigations i
  JOIN financial_reports fr ON fr.report_id = i.report_id
  WHERE i.investigation_id = p_investigation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Investigation % not found', p_investigation_id;
  END IF;

  INSERT INTO sanctions (investigation_id, sanction_type, amount, description, due_date)
  VALUES (p_investigation_id, p_type, p_amount, p_description, p_due_date);

  IF v_status NOT LIKE 'Closed%' THEN
    UPDATE investigations SET status = 'Closed - Confirmed', closed_at = now()
     WHERE investigation_id = p_investigation_id;
    UPDATE financial_reports SET status = 'Rejected' WHERE report_id = v_report;
  END IF;

  IF p_type = 'License Revocation' THEN
    UPDATE banks SET status = 'Suspended' WHERE bank_id = v_bank;
  ELSIF p_type IN ('Business Restriction','Management Replacement') THEN
    UPDATE banks SET status = 'Under Watch' WHERE bank_id = v_bank;
  END IF;

  INSERT INTO system_logs (user_id, action, table_name, record_id, details)
  VALUES (p_actor, 'SANCTION', 'sanctions', p_investigation_id,
          p_type || ' issued to bank ' || v_bank);
END $$;

-- ---------------------------------------------------------------------
-- 4. VIEWS
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_report_overview AS
SELECT fr.report_id, fr.bank_id, b.bank_code, b.bank_name,
       fr.period_type, fr.period_start, fr.period_end,
       fr.total_assets, fr.total_liabilities, fr.total_equity,
       fr.total_loans, fr.non_performing_loans, fr.net_profit,
       fr.status, fr.risk_score, fr.submitted_at,
       CASE WHEN fr.total_loans > 0
            THEN ROUND(fr.non_performing_loans / fr.total_loans * 100, 2) ELSE 0 END AS npl_ratio,
       ROUND(fr.total_equity / NULLIF(fr.total_assets, 0) * 100, 2) AS equity_ratio,
       (SELECT COUNT(*) FROM system_alerts a
         WHERE a.report_id = fr.report_id
           AND a.status IN ('Open','Acknowledged','Escalated')) AS active_alerts,
       (SELECT COUNT(*) FROM report_revisions rv
         WHERE rv.report_id = fr.report_id) AS revision_count
FROM financial_reports fr
JOIN banks b ON b.bank_id = fr.bank_id;

CREATE OR REPLACE VIEW vw_bank_risk_summary AS
SELECT b.bank_id, b.bank_code, b.bank_name, b.status,
       (SELECT COUNT(*) FROM financial_reports r
         WHERE r.bank_id = b.bank_id AND r.status <> 'Draft') AS reports_submitted,
       COALESCE((SELECT ROUND(AVG(r.risk_score), 2) FROM financial_reports r
         WHERE r.bank_id = b.bank_id AND r.status <> 'Draft'), 0) AS avg_risk_score,
       (SELECT COUNT(*) FROM system_alerts a
         JOIN financial_reports r ON r.report_id = a.report_id
         WHERE r.bank_id = b.bank_id
           AND a.status IN ('Open','Acknowledged','Escalated')) AS active_alerts,
       (SELECT COUNT(*) FROM investigations i
         JOIN financial_reports r ON r.report_id = i.report_id
         WHERE r.bank_id = b.bank_id AND i.status NOT LIKE 'Closed%') AS open_cases,
       (SELECT COUNT(*) FROM sanctions s
         JOIN investigations i ON i.investigation_id = s.investigation_id
         JOIN financial_reports r ON r.report_id = i.report_id
         WHERE r.bank_id = b.bank_id) AS sanctions_count,
       COALESCE((SELECT SUM(s.amount) FROM sanctions s
         JOIN investigations i ON i.investigation_id = s.investigation_id
         JOIN financial_reports r ON r.report_id = i.report_id
         WHERE r.bank_id = b.bank_id), 0) AS total_fines
FROM banks b;

CREATE OR REPLACE VIEW vw_alert_monitor AS
SELECT a.alert_id, a.status AS alert_status, rr.severity, rr.rule_code, rr.rule_name,
       a.metric_value, rr.comparison_op, rr.threshold,
       b.bank_id, b.bank_code, b.bank_name,
       fr.report_id, fr.period_type, fr.period_end, a.created_at
FROM system_alerts a
JOIN risk_rules rr        ON rr.rule_id = a.rule_id
JOIN financial_reports fr ON fr.report_id = a.report_id
JOIN banks b              ON b.bank_id = fr.bank_id;

CREATE OR REPLACE VIEW vw_case_file AS
SELECT i.investigation_id, i.case_number, i.title, i.summary, i.priority, i.status,
       b.bank_id, b.bank_code, b.bank_name, fr.report_id,
       i.lead_investigator, i.opened_at, i.closed_at,
       i.bank_response, i.responded_at,
       (SELECT COUNT(*) FROM audit_evidence e WHERE e.investigation_id = i.investigation_id) AS evidence_count,
       (SELECT COUNT(*) FROM sanctions s WHERE s.investigation_id = i.investigation_id) AS sanction_count
FROM investigations i
JOIN financial_reports fr ON fr.report_id = i.report_id
JOIN banks b              ON b.bank_id = fr.bank_id;
