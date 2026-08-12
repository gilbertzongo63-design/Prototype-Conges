const { Pool } = require('pg');
const crypto = require('crypto');
const { countDays } = require('./helpers');

// Les colonnes DATE sont renvoyées en 'YYYY-MM-DD' (au lieu d'un objet Date JS).
const types = require('pg').types;
types.setTypeParser(types.builtins.DATE, (val) => val);

const pool = new Pool({
  host: process.env.PGHOST || 'localhost',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || 'ecoRecycle2026',
  database: process.env.PGDATABASE || 'prototype_conges',
  max: 10,
});

async function query(text, params) {
  const result = await pool.query(text, params);
  return result.rows;
}

// ---------------------------------------------------------------- mot de passe
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key)));
  });
  return `${salt}:${derived.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const actual = await new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key)));
  });
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// ---------------------------------------------------------------- jours fériés
const FR_HOLIDAYS = [
  // [date, libellé] — fêtes françaises (métropole)
  ['2026-01-01', 'Jour de l’an'],
  ['2026-04-06', 'Lundi de Pâques'],
  ['2026-05-01', 'Fête du Travail'],
  ['2026-05-08', 'Victoire 1945'],
  ['2026-05-14', 'Ascension'],
  ['2026-05-25', 'Lundi de Pentecôte'],
  ['2026-07-14', 'Fête nationale'],
  ['2026-08-15', 'Assomption'],
  ['2026-11-01', 'Toussaint'],
  ['2026-11-11', 'Armistice'],
  ['2026-12-25', 'Noël'],
  ['2027-01-01', 'Jour de l’an'],
  ['2027-03-29', 'Lundi de Pâques'],
  ['2027-05-01', 'Fête du Travail'],
  ['2027-05-08', 'Victoire 1945'],
  ['2027-05-06', 'Ascension'],
  ['2027-05-17', 'Lundi de Pentecôte'],
  ['2027-07-14', 'Fête nationale'],
  ['2027-08-15', 'Assomption'],
  ['2027-11-01', 'Toussaint'],
  ['2027-11-11', 'Armistice'],
  ['2027-12-25', 'Noël'],
  ['2028-01-01', 'Jour de l’an'],
  ['2028-04-17', 'Lundi de Pâques'],
  ['2028-05-01', 'Fête du Travail'],
  ['2028-05-08', 'Victoire 1945'],
  ['2028-05-25', 'Ascension'],
  ['2028-06-05', 'Lundi de Pentecôte'],
  ['2028-07-14', 'Fête nationale'],
  ['2028-08-15', 'Assomption'],
  ['2028-11-01', 'Toussaint'],
  ['2028-11-11', 'Armistice'],
  ['2028-12-25', 'Noël'],
];

async function getHolidaySet() {
  const rows = await query('SELECT holiday_date FROM public_holidays');
  return new Set(rows.map((r) => r.holiday_date));
}

const DEFAULT_SERVICES = ['Commercial', 'Production', 'Marketing', 'Technique', 'Finance', 'Logistique', 'Direction', 'RH / Admin'];

async function getServices() {
  const rows = await query("SELECT DISTINCT department FROM users WHERE department IS NOT NULL AND department <> ''");
  const existing = rows.map((r) => r.department);
  return [...new Set([...DEFAULT_SERVICES, ...existing])].sort();
}

// ---------------------------------------------------------------- acquisition
const DEFAULT_MONTHLY_CP = Number((25 / 12).toFixed(4)); // 2.0833 j / mois

function monthIndex(dateStr) {
  return Number(dateStr.slice(0, 4)) * 12 + Number(dateStr.slice(5, 7)) - 1;
}

function monthFromIndex(index) {
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return `${y}-${String(m).padStart(2, '0')}`;
}

// Nombre de mois entièrement écoulés depuis le mois de départ (exclu).
function completedMonths(fromStr, asOfStr) {
  return Math.max(0, monthIndex(asOfStr) - monthIndex(fromStr) - 1);
}

async function runAccruals(asOf) {
  const today = asOf || new Date().toISOString().slice(0, 10);

  const users = await query(`
    SELECT id, accrual_type_id, accrual_monthly, accrual_from, accrual_last
    FROM users WHERE accrual_type_id IS NOT NULL AND active = 1
  `);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const u of users) {
      const fromIdx = monthIndex(u.accrual_from);
      const credited = u.accrual_last ? monthIndex(u.accrual_last) - fromIdx : 0;
      const done = completedMonths(u.accrual_from, today);
      const newMonths = Math.max(0, done - credited);
      if (newMonths > 0) {
        const amount = u.accrual_monthly * newMonths;
        await client.query(
          `INSERT INTO balances (user_id, absence_type_id, balance)
           VALUES ($1, $2, $3)
           ON CONFLICT (user_id, absence_type_id) DO UPDATE
             SET balance = balances.balance + $3`,
          [u.id, u.accrual_type_id, amount]
        );
        const lastCredited = monthFromIndex(fromIdx + done);
        await client.query(
          `UPDATE users SET accrual_last = $1 WHERE id = $2`,
          [lastCredited + '-01', u.id]
        );
      }
    }
    await client.query(
      `INSERT INTO app_settings (key, value) VALUES ('last_accrual', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [today]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------- initialisation
async function init() {
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE,
      role TEXT NOT NULL CHECK(role IN ('salarie','manager','rh')),
      manager_id INTEGER REFERENCES users(id),
      department TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      password_hash TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      accrual_type_id INTEGER,
      accrual_monthly REAL,
      accrual_from DATE,
      accrual_last DATE
    );
    CREATE TABLE IF NOT EXISTS absence_types (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT NOT NULL,
      decompte TEXT NOT NULL CHECK(decompte IN ('ouvres','calendaires')),
      plafond_annuel REAL,
      report_max REAL,
      report_expiration TEXT,
      deduit_solde INTEGER NOT NULL DEFAULT 1,
      actif INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS balances (
      user_id INTEGER NOT NULL REFERENCES users(id),
      absence_type_id INTEGER NOT NULL REFERENCES absence_types(id),
      balance REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, absence_type_id)
    );
    CREATE TABLE IF NOT EXISTS requests (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      absence_type_id INTEGER NOT NULL REFERENCES absence_types(id),
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      days_count REAL NOT NULL,
      comment TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','refused')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      decided_by INTEGER REFERENCES users(id),
      decided_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS public_holidays (
      id SERIAL PRIMARY KEY,
      holiday_date DATE NOT NULL UNIQUE,
      label TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);

  const userCount = await query('SELECT COUNT(*)::int AS n FROM users');
  if (userCount[0].n > 0) return;

  console.log('Base vide — insertion des données de démonstration...');

  const demoPassword = await hashPassword('demo1234');

  const insertUser = (name, email, role, manager_id, department) => query(
    `INSERT INTO users (name, email, role, manager_id, department, password_hash)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [name, email, role, manager_id, department, demoPassword]
  );

  const [[rh], [bakri], [dupuis]] = await Promise.all([
    insertUser('Léa Fournier', 'lea.fournier@exemple.fr', 'rh', null, 'RH / Admin'),
    insertUser('S. Bakri', 's.bakri@exemple.fr', 'manager', null, 'Commercial'),
    insertUser('J. Dupuis', 'j.dupuis@exemple.fr', 'manager', null, 'Production'),
  ]);

  const insertType = (name, color, decompte, plafond_annuel, report_max, report_expiration, deduit_solde) => query(
    `INSERT INTO absence_types (name,color,decompte,plafond_annuel,report_max,report_expiration,deduit_solde,actif)
     VALUES ($1,$2,$3,$4,$5,$6,$7,1) RETURNING id`,
    [name, color, decompte, plafond_annuel, report_max, report_expiration, deduit_solde]
  );

  const [[cp], [rtt], [sansSolde], [maladie]] = await Promise.all([
    insertType('Congé payé', '#3E7A5E', 'ouvres', 25, 6, '05-31', 1),
    insertType('RTT', '#6C93A6', 'ouvres', 10, 0, null, 1),
    insertType('Sans solde', '#C98A2E', 'calendaires', null, null, null, 0),
    insertType('Absence maladie', '#B24C3C', 'calendaires', null, null, null, 0),
  ]);

  // Acquisition mensuelle : démarre au mois suivant, dernière acquisition = juillet
  // (aligné sur les soldes manuels pour ne pas les doubler).
  const startAccrual = (id, typeId, monthly, from, last) => query(
    `UPDATE users SET accrual_type_id = $2, accrual_monthly = $3, accrual_from = $4, accrual_last = $5 WHERE id = $1`,
    [id, typeId, monthly, from, last]
  );

  const salaryData = [
    ['Camille R.', 'camille.r@exemple.fr', bakri.id, 'Commercial', 18.5, 4],
    ['Diane T.', 'diane.t@exemple.fr', bakri.id, 'Commercial', 21, 6],
    ['Youssef N.', 'youssef.n@exemple.fr', bakri.id, 'Commercial', 15, 3.5],
    ['Lina M.', 'lina.m@exemple.fr', bakri.id, 'Commercial', 25, 10],
    ['Marc L.', 'marc.l@exemple.fr', dupuis.id, 'Production', 20, 7],
    ['Sofia K.', 'sofia.k@exemple.fr', dupuis.id, 'Production', 22.5, 5],
  ];

  const insertBalance = (userId, typeId, balance) => query(
    'INSERT INTO balances (user_id, absence_type_id, balance) VALUES ($1,$2,$3)',
    [userId, typeId, balance]
  );

  for (const [name, email, managerId, dept, cpBal, rttBal] of salaryData) {
    const [u] = await insertUser(name, email, 'salarie', managerId, dept);
    await insertBalance(u.id, cp.id, cpBal);
    await insertBalance(u.id, rtt.id, rttBal);
    await startAccrual(u.id, cp.id, DEFAULT_MONTHLY_CP, '2026-01-01', '2026-07-31');
  }

  const insertRequest = (userId, typeId, start, end, days, comment, status, createdAt, decidedBy, decidedAt) => query(
    `INSERT INTO requests (user_id, absence_type_id, start_date, end_date, days_count, comment, status, created_at, decided_by, decided_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [userId, typeId, start, end, days, comment, status, createdAt, decidedBy, decidedAt]
  );

  const holidaysSet = new Set(FR_HOLIDAYS.map(([d]) => d));
  const camille = await query("SELECT id FROM users WHERE email = 'camille.r@exemple.fr'");
  const diane = await query("SELECT id FROM users WHERE email = 'diane.t@exemple.fr'");
  const youssef = await query("SELECT id FROM users WHERE email = 'youssef.n@exemple.fr'");
  const cid = camille[0].id, did = diane[0].id, yid = youssef[0].id;

  await Promise.all([
    insertRequest(cid, cp.id, '2026-08-12', '2026-08-16', countDays('2026-08-12', '2026-08-16', 'ouvres', holidaysSet), null, 'pending', '2026-07-28T09:00:00Z', null, null),
    insertRequest(cid, rtt.id, '2026-07-01', '2026-07-03', countDays('2026-07-01', '2026-07-03', 'ouvres', holidaysSet), null, 'approved', '2026-06-20T09:00:00Z', bakri.id, '2026-06-21T09:00:00Z'),
    insertRequest(cid, maladie.id, '2026-06-14', '2026-06-14', countDays('2026-06-14', '2026-06-14', 'calendaires', holidaysSet), 'Justificatif fourni', 'approved', '2026-06-14T09:00:00Z', bakri.id, '2026-06-14T18:00:00Z'),
    insertRequest(did, cp.id, '2026-08-14', '2026-08-18', countDays('2026-08-14', '2026-08-18', 'ouvres', holidaysSet), null, 'pending', '2026-07-27T09:00:00Z', null, null),
    insertRequest(yid, rtt.id, '2026-08-25', '2026-08-25', countDays('2026-08-25', '2026-08-25', 'ouvres', holidaysSet), null, 'pending', '2026-07-29T09:00:00Z', null, null),
  ]);

  for (const [holidayDate, label] of FR_HOLIDAYS) {
    await query(
      `INSERT INTO public_holidays (holiday_date, label) VALUES ($1,$2) ON CONFLICT (holiday_date) DO NOTHING`,
      [holidayDate, label]
    );
  }

  await runAccruals();
  console.log('Données de démonstration prêtes.');
}

module.exports = { pool, query, init, runAccruals, hashPassword, verifyPassword, getHolidaySet, getServices, DEFAULT_MONTHLY_CP };
