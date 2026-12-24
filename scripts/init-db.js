'use strict';
// Loads db/01_schema.sql and db/02_seed.sql into the database in DATABASE_URL / PG* variables.
// WARNING: 01_schema.sql drops and recreates all BankGuard tables.
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || undefined,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : false,
});

(async () => {
  for (const f of ['01_schema.sql', '02_seed.sql']) {
    console.log('Running', f);
    await pool.query(fs.readFileSync(path.join(__dirname, '..', 'db', f), 'utf8'));
  }
  console.log('Database ready.');
  await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
