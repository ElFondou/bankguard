# BankGuard

A database-driven web application that helps a banking regulator detect manipulated financial
reports. Bank management submits reports; a rule engine inside PostgreSQL scores every report
and raises alerts; investigators open cases, collect evidence and issue sanctions.

**Stack:** PostgreSQL 14+ (managed with pgAdmin 4) · Node.js 20.6+ / Express · plain HTML/JS front end.

## Roles

| Role                                            | Can do                                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Reporter** (bank management)                  | Submit and revise own bank's financial reports, keep governance records, respond to audit cases, view own sanctions |
| **Investigator** (regulator / forensic auditor) | Monitor all banks, manage risk rules, triage alerts, open cases, add evidence, issue sanctions, read the audit log  |

Reporters never see alerts or risk scores, so a flagged report does not tip off management.

## Run it locally

### Containerless

1. In **pgAdmin 4**, create a database named `bankguard` (right-click _Databases > Create > Database_).
2. Open _Query Tool_ on that database, then run **`db/01_schema.sql`** followed by **`db/02_seed.sql`**
   (open the file with the folder icon, press F5). The schema file drops and recreates all tables.
3. Copy `.env.example` to `.env` and set `DATABASE_URL` to your PostgreSQL password.
4. ```bash
   npm install
   npm run dev
   ```
5. Open <http://localhost:3000>. Demo logins (password `Password123!`):
   `reporter.bns`, `reporter.bsm`, `reporter.bmj`, `reporter.bcu` (Reporters) and `auditor1`, `auditor2` (Investigators).

### With Container

Tested on Podman v6.2.1 (Fedora 45 Build).

Change `POSTGRES_PASSWORD` into your own.

Run `docker compose up --build -d` (Docker) or `podman-compose up --build -d` (Podman).

If you want logging, remove the `-d` flag and use `CTRL+C` to terminate the container. (or with detached/`-d`, use `docker compose down` or `podman-compose down`)

If you're in need to connect the Database to toolings like DataGrip or pgAdmin4, then use `localhost:5433` (though, change ports: `["127.0.0.1:5433:5432"]` if you need another port.)

## Put it on GitHub

```bash
git init
git add .
git commit -m "BankGuard: fraud detection database and web app"
git branch -M main
git remote add origin https://github.com/<your-username>/bankguard.git
git push -u origin main
```

Every push runs `.github/workflows/ci.yml`: it starts a PostgreSQL service, loads both SQL files and checks
the detection results (8 alerts, 4 revisions, 3 cases, 2 sanctions, report 6 scoring 75). A green check on the
repository therefore proves the database scripts work.

### Making the site public

GitHub **stores** the project, but GitHub Pages only serves static files and cannot run Node.js or PostgreSQL.
To get a public URL, deploy the repository to a host that runs both:

- **Render (included blueprint):** _New > Blueprint_, pick this repo. `render.yaml` creates the web service and a
  PostgreSQL database and sets `AUTO_INIT_DB=true`, so the schema and demo data load on first start.
  (Free database plans are time-limited; check Render's current terms.)
- **Any Docker host** (Railway, Fly.io, a VPS): build the `Dockerfile` and set `DATABASE_URL`, `SESSION_SECRET`.

## Database objects

- **11 tables:** `banks`, `users`, `financial_reports`, `report_revisions`, `risk_rules`, `system_alerts`,
  `governance_records`, `investigations`, `audit_evidence`, `sanctions`, `system_logs`
  (`users` is added to the 10 planned tables so that roles and login work).
- **Triggers:** automatic revision log for any figure changed after submission; append-only revisions and logs.
- **Simple relationships:** only 10 foreign keys. `users` links just to `banks` and `system_logs`; who did what is recorded in the log.
- **Functions / procedures:** `fn_report_metrics`, `sp_run_detection`, `sp_escalate_alert`, `sp_issue_sanction`.
- **Views:** `vw_report_overview`, `vw_bank_risk_summary`, `vw_alert_monitor`, `vw_case_file`.

## Detection rules (editable in the app)

NPL ratio above 5% · balance sheet identity gap above 0.5% · profit jump above 40% · three or more figure changes
after submission · filing more than 30 days late · equity below 8% of assets. Severity weights: Low 5, Medium 15,
High 30, Critical 50 (risk score capped at 100).

## Before real use

Change the demo passwords, set a strong `SESSION_SECRET`, serve over HTTPS and add login rate limiting.
This is a coursework-grade prototype, not a hardened production system.
