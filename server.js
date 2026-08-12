const express = require('express');
const session = require('express-session');
const path = require('path');
const {
  pool,
  query,
  runAccruals,
  hashPassword,
  verifyPassword,
  getHolidaySet,
  getServices,
  DEFAULT_MONTHLY_CP,
} = require('./db');
const { countDays, buildDayStatuses, todayISO } = require('./helpers');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(session({
  secret: process.env.SESSION_SECRET || 'prototype-conges-secret-non-production', // ⚠️ à remplacer en production
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 1000 * 60 * 60 * 8 }
}));
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

app.get('/', (req, res) => {
  if (req.session.userId) return res.redirect('/app.html');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---------- middlewares ----------
async function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Non connecté.' });
  const users = await query('SELECT * FROM users WHERE id = $1 AND active = 1', [req.session.userId]);
  if (!users.length) return res.status(401).json({ error: 'Utilisateur introuvable ou désactivé.' });
  req.user = users[0];
  // Acquisition mensuelle : une seule passe par jour.
  const settings = await query(`SELECT value FROM app_settings WHERE key = 'last_accrual'`);
  const today = todayISO();
  if (!settings.length || settings[0].value !== today) {
    await runAccruals();
  }
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: "Vous n'avez pas les droits pour cette action." });
    }
    next();
  };
}

// ---------- auth ----------
app.get('/api/login-options', async (req, res) => {
  const users = await query(
    'SELECT id, name, email, role, department FROM users WHERE active = 1 ORDER BY role, name'
  );
  res.json(users);
});

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email et mot de passe requis.' });

  const users = await query('SELECT * FROM users WHERE lower(email) = lower($1) AND active = 1', [email]);
  const user = users[0];
  if (!user || !user.password_hash) return res.status(401).json({ error: 'Email ou mot de passe incorrect.' });

  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: 'Email ou mot de passe incorrect.' });

  req.session.userId = user.id;
  res.json({ id: user.id, name: user.name, role: user.role, department: user.department });
});

app.post('/api/register', async (req, res) => {
  const { name, email, service, role, password, manager_id } = req.body;
  if (!name || !email || !service || !role || !password) {
    return res.status(400).json({ error: 'Tous les champs sont requis.' });
  }
  if (!['salarie', 'manager', 'rh'].includes(role)) {
    return res.status(400).json({ error: 'Rôle invalide.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Adresse email invalide.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 6 caractères.' });
  }

  const exists = await query('SELECT id FROM users WHERE lower(email) = lower($1)', [email]);
  if (exists.length) return res.status(400).json({ error: 'Cette adresse email est déjà utilisée.' });

  const passwordHash = await hashPassword(password);

  // Un manager auto-inscrit peut choisir son rattachement hiérarchique ; sinon aucun.
  let managerId = manager_id || null;
  if (managerId) {
    const mgr = await query('SELECT id FROM users WHERE id = $1 AND role = $2', [managerId, 'manager']);
    if (!mgr.length) managerId = null;
  }

  const inserted = await query(
    `INSERT INTO users (name, email, role, department, manager_id, password_hash)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [name, email, role, service, managerId, passwordHash]
  );
  const userId = inserted[0].id;

  // Acquisition mensuelle : le nouveau compte acquiert à partir du mois suivant.
  if (role === 'salarie') {
    const cp = await query(`SELECT id FROM absence_types WHERE name = 'Congé payé' AND actif = 1`);
    if (cp.length) {
      const today = todayISO();
      await query(
        `UPDATE users SET accrual_type_id = $2, accrual_monthly = $3, accrual_from = $4, accrual_last = $4 WHERE id = $1`,
        [userId, cp[0].id, DEFAULT_MONTHLY_CP, today]
      );
    }
  }

  req.session.userId = userId;
  res.json({ id: userId, name, role, department: service });
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ id: req.user.id, name: req.user.name, email: req.user.email, role: req.user.role, department: req.user.department });
});

app.get('/api/services', async (req, res) => {
  const managers = await query(
    `SELECT id, name, department FROM users WHERE role = 'manager' AND active = 1 ORDER BY name`
  );
  res.json({ services: await getServices(), managers });
});

// ---------- absence types ----------
app.get('/api/absence-types', requireAuth, async (req, res) => {
  res.json(await query('SELECT * FROM absence_types WHERE actif = 1 ORDER BY id'));
});

app.get('/api/absence-types/all', requireAuth, requireRole('rh'), async (req, res) => {
  res.json(await query('SELECT * FROM absence_types ORDER BY id'));
});

app.put('/api/absence-types/:id', requireAuth, requireRole('rh'), async (req, res) => {
  const { plafond_annuel, report_max, report_expiration, deduit_solde, actif } = req.body;
  await query(
    `UPDATE absence_types
     SET plafond_annuel = $1, report_max = $2, report_expiration = $3, deduit_solde = $4, actif = $5
     WHERE id = $6`,
    [plafond_annuel ?? null, report_max ?? null, report_expiration ?? null, deduit_solde ? 1 : 0, actif ? 1 : 0, req.params.id]
  );
  res.json({ ok: true });
});

// ---------- balances ----------
app.get('/api/balances/me', requireAuth, async (req, res) => {
  const rows = await query(
    `SELECT b.balance, t.id as type_id, t.name, t.color
     FROM balances b JOIN absence_types t ON t.id = b.absence_type_id
     WHERE b.user_id = $1`,
    [req.user.id]
  );
  res.json(rows);
});

// ---------- requests : employé ----------
app.get('/api/requests/me', requireAuth, async (req, res) => {
  const rows = await query(
    `SELECT r.*, t.name as type_name, t.color, d.name as decided_by_name
     FROM requests r
     JOIN absence_types t ON t.id = r.absence_type_id
     LEFT JOIN users d ON d.id = r.decided_by
     WHERE r.user_id = $1
     ORDER BY r.created_at DESC`,
    [req.user.id]
  );
  res.json(rows);
});

app.post('/api/requests', requireAuth, async (req, res) => {
  const { absence_type_id, start_date, end_date, comment } = req.body;
  const types = await query('SELECT * FROM absence_types WHERE id = $1 AND actif = 1', [absence_type_id]);
  const type = types[0];
  if (!type) return res.status(400).json({ error: "Type d'absence invalide." });
  if (!start_date || !end_date || end_date < start_date) {
    return res.status(400).json({ error: 'Plage de dates invalide.' });
  }

  const holidays = await getHolidaySet();
  const days = countDays(start_date, end_date, type.decompte, holidays);
  if (days === 0) {
    return res.status(400).json({ error: 'La plage sélectionnée ne contient aucun jour décompté (week-ends et jours fériés).' });
  }

  if (type.deduit_solde) {
    const bal = await query('SELECT balance FROM balances WHERE user_id = $1 AND absence_type_id = $2', [req.user.id, type.id]);
    const solde = bal.length ? bal[0].balance : 0;
    if (days > solde) {
      return res.status(400).json({
        error: `Solde insuffisant : cette demande représente ${days} j, il vous reste ${solde} j de "${type.name}".`
      });
    }
  }

  const info = await query(
    `INSERT INTO requests (user_id, absence_type_id, start_date, end_date, days_count, comment, status)
     VALUES ($1,$2,$3,$4,$5,$6,'pending') RETURNING id`,
    [req.user.id, type.id, start_date, end_date, days, comment || null]
  );

  res.json({ id: info[0].id, days_count: days });
});

// ---------- requests : manager ----------
app.get('/api/requests/pending', requireAuth, requireRole('manager', 'rh'), async (req, res) => {
  let rows;
  if (req.user.role === 'rh') {
    rows = await query(
      `SELECT r.*, t.name as type_name, t.color, u.name as user_name, u.department
       FROM requests r
       JOIN absence_types t ON t.id = r.absence_type_id
       JOIN users u ON u.id = r.user_id
       WHERE r.status = 'pending'
       ORDER BY r.created_at ASC`
    );
  } else {
    rows = await query(
      `SELECT r.*, t.name as type_name, t.color, u.name as user_name, u.department
       FROM requests r
       JOIN absence_types t ON t.id = r.absence_type_id
       JOIN users u ON u.id = r.user_id
       WHERE r.status = 'pending' AND u.manager_id = $1
       ORDER BY r.created_at ASC`,
      [req.user.id]
    );
  }
  res.json(rows);
});

app.post('/api/requests/:id/decide', requireAuth, requireRole('manager', 'rh'), async (req, res) => {
  const { status } = req.body;
  if (!['approved', 'refused'].includes(status)) return res.status(400).json({ error: 'Statut invalide.' });

  const requests = await query(
    `SELECT r.*, u.manager_id FROM requests r JOIN users u ON u.id = r.user_id WHERE r.id = $1`,
    [req.params.id]
  );
  const request = requests[0];
  if (!request) return res.status(404).json({ error: 'Demande introuvable.' });
  if (request.status !== 'pending') return res.status(400).json({ error: 'Cette demande a déjà été traitée.' });
  if (req.user.role === 'manager' && request.manager_id !== req.user.id) {
    return res.status(403).json({ error: "Vous ne pouvez valider que les demandes de votre équipe." });
  }

  const types = await query('SELECT * FROM absence_types WHERE id = $1', [request.absence_type_id]);
  const type = types[0];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE requests SET status = $1, decided_by = $2, decided_at = now() WHERE id = $3`,
      [status, req.user.id, request.id]
    );
    if (status === 'approved' && type.deduit_solde) {
      await client.query(
        `UPDATE balances SET balance = balance - $1 WHERE user_id = $2 AND absence_type_id = $3`,
        [request.days_count, request.user_id, request.absence_type_id]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  res.json({ ok: true });
});

// ---------- calendrier équipe (manager / RH) ----------
app.get('/api/team/calendar', requireAuth, requireRole('manager', 'rh'), async (req, res) => {
  const start = req.query.start || todayISO();
  const numDays = Number(req.query.days || 14);
  const holidays = await getHolidaySet();

  const members = req.user.role === 'rh'
    ? await query(`SELECT * FROM users WHERE role = 'salarie' AND active = 1 ORDER BY department, name`)
    : await query(`SELECT * FROM users WHERE manager_id = $1 AND active = 1 ORDER BY name`, [req.user.id]);

  const result = [];
  for (const member of members) {
    const reqs = await query(
      `SELECT * FROM requests
       WHERE user_id = $1 AND status IN ('approved','pending')
       AND start_date <= $2::date + $3::int * INTERVAL '1 day' AND end_date >= $2::date`,
      [member.id, start, numDays]
    );
    result.push({
      id: member.id,
      name: member.name,
      department: member.department,
      days: buildDayStatuses(start, numDays, reqs, holidays, todayISO()),
    });
  }

  res.json({ start, numDays, members: result });
});

// ---------- RH : KPIs ----------
app.get('/api/kpis', requireAuth, requireRole('rh'), async (req, res) => {
  const year = new Date().getFullYear();

  const pending = await query(`SELECT COUNT(*)::int AS n FROM requests WHERE status = 'pending'`);

  const joursPoses = await query(
    `SELECT COALESCE(SUM(r.days_count),0)::float8 AS total
     FROM requests r JOIN absence_types t ON t.id = r.absence_type_id
     WHERE r.status = 'approved' AND t.deduit_solde = 1 AND EXTRACT(YEAR FROM r.start_date) = $1`,
    [year]
  );

  const plafond = await query(
    `SELECT COALESCE(SUM(t.plafond_annuel),0)::float8 AS total
     FROM users u CROSS JOIN absence_types t
     WHERE u.role = 'salarie' AND u.active = 1 AND t.deduit_solde = 1 AND t.actif = 1`
  );

  const empCount = await query(`SELECT COUNT(*)::int AS n FROM users WHERE role = 'salarie' AND active = 1`);

  const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const abs30 = await query(
    `SELECT COALESCE(SUM(days_count),0)::float8 AS total FROM requests
     WHERE status = 'approved' AND start_date >= $1`,
    [since]
  );

  const employeeCount = empCount[0].n;
  const tauxAbsenteisme = employeeCount > 0 ? (abs30[0].total / (employeeCount * 22)) * 100 : 0;

  res.json({
    pendingCount: pending[0].n,
    joursPoses: joursPoses[0].total,
    plafondTotal: plafond[0].total,
    tauxAbsenteisme: Math.round(tauxAbsenteisme * 10) / 10
  });
});

// ---------- RH : utilisateurs ----------
app.get('/api/users', requireAuth, requireRole('rh'), async (req, res) => {
  const rows = await query(
    `SELECT u.id, u.name, u.email, u.role, u.department, u.active, u.manager_id,
            u.accrual_type_id, u.accrual_monthly, u.accrual_from, u.accrual_last,
            m.name as manager_name, t.name as accrual_type_name
     FROM users u
     LEFT JOIN users m ON m.id = u.manager_id
     LEFT JOIN absence_types t ON t.id = u.accrual_type_id
     ORDER BY u.role, u.name`
  );
  res.json(rows);
});

app.post('/api/users', requireAuth, requireRole('rh'), async (req, res) => {
  const { name, email, role, manager_id, department, password, accrual_type_id, accrual_monthly, accrual_from } = req.body;
  if (!name || !role) return res.status(400).json({ error: 'Nom et rôle requis.' });

  const passwordHash = password ? await hashPassword(password) : null;
  const today = todayISO();

  let accrualTypeId = accrual_type_id || null;
  let accrualMonthly = accrual_monthly || null;
  let accrualFrom = accrual_from || null;

  if (role === 'salarie' && !accrualTypeId) {
    const cp = await query(`SELECT id FROM absence_types WHERE name = 'Congé payé' AND actif = 1`);
    if (cp.length) {
      accrualTypeId = cp[0].id;
      accrualMonthly = accrualMonthly ?? DEFAULT_MONTHLY_CP;
      accrualFrom = accrualFrom || today;
    }
  }

  const info = await query(
    `INSERT INTO users (name, email, role, manager_id, department, password_hash, accrual_type_id, accrual_monthly, accrual_from, accrual_last)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING id`,
    [name, email || null, role, manager_id || null, department || null, passwordHash, accrualTypeId, accrualMonthly, accrualFrom]
  );
  res.json({ id: info[0].id });
});

app.put('/api/users/:id', requireAuth, requireRole('rh'), async (req, res) => {
  const { active, password, accrual_type_id, accrual_monthly, accrual_from } = req.body;
  if (active !== undefined) {
    await query(`UPDATE users SET active = $1 WHERE id = $2`, [active ? 1 : 0, req.params.id]);
  }
  if (password) {
    const passwordHash = await hashPassword(password);
    await query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [passwordHash, req.params.id]);
  }
  if (accrual_type_id !== undefined || accrual_monthly !== undefined || accrual_from !== undefined) {
    await query(
      `UPDATE users SET accrual_type_id = COALESCE($1, accrual_type_id),
                         accrual_monthly = COALESCE($2, accrual_monthly),
                         accrual_from = COALESCE($3, accrual_from)
       WHERE id = $4`,
      [accrual_type_id ?? null, accrual_monthly ?? null, accrual_from ?? null, req.params.id]
    );
  }
  res.json({ ok: true });
});

// ---------- RH : jours fériés ----------
app.get('/api/holidays', requireAuth, requireRole('rh'), async (req, res) => {
  res.json(await query('SELECT * FROM public_holidays ORDER BY holiday_date'));
});

app.post('/api/holidays', requireAuth, requireRole('rh'), async (req, res) => {
  const { holiday_date, label } = req.body;
  if (!holiday_date || !label) return res.status(400).json({ error: 'Date et libellé requis.' });
  const existing = await query('SELECT id FROM public_holidays WHERE holiday_date = $1', [holiday_date]);
  if (existing.length) return res.status(400).json({ error: 'Ce jour férié existe déjà.' });
  const info = await query(
    'INSERT INTO public_holidays (holiday_date, label) VALUES ($1,$2) RETURNING id',
    [holiday_date, label]
  );
  res.json({ id: info[0].id });
});

app.delete('/api/holidays/:id', requireAuth, requireRole('rh'), async (req, res) => {
  await query('DELETE FROM public_holidays WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
});

// ---------- acquisition ----------
app.get('/api/accrual/me', requireAuth, async (req, res) => {
  const u = req.user;
  if (!u.accrual_type_id) return res.json({ enabled: false });

  const types = await query('SELECT name, color FROM absence_types WHERE id = $1', [u.accrual_type_id]);
  const type = types[0];
  if (!type) return res.json({ enabled: false });

  const today = todayISO();
  const fromIdx = u.accrual_from ? monthIndex(u.accrual_from) : null;
  if (fromIdx === null) return res.json({ enabled: false });

  const done = completedMonths(u.accrual_from, today);
  const credited = u.accrual_last ? monthIndex(u.accrual_last) - fromIdx : 0;
  const pending = Math.max(0, done - credited);

  const nextDate = monthFromIndex(monthIndex(u.accrual_last) + 2) + '-01';
  res.json({
    enabled: true,
    type_name: type.name,
    type_color: type.color,
    monthly: u.accrual_monthly,
    from: u.accrual_from,
    last: u.accrual_last,
    credited_total: Math.round((credited * u.accrual_monthly) * 100) / 100,
    next_date: nextDate,
    next_amount: u.accrual_monthly,
    pending,
  });
});

app.post('/api/accrual/run', requireAuth, requireRole('rh'), async (req, res) => {
  // Simule l'acquisition du mois en cours (démonstration du moteur).
  const today = todayISO();
  const asOf = monthFromIndex(monthIndex(today) + 1) + '-01';
  await runAccruals(asOf);
  res.json({ ok: true, asOf });
});

// ---------- export ----------
app.get('/api/export/csv', requireAuth, requireRole('rh'), async (req, res) => {
  const now = new Date();
  const monthStr = String(now.getMonth() + 1).padStart(2, '0');
  const yearStr = String(now.getFullYear());

  const rows = await query(
    `SELECT u.name as employe, u.department, t.name as type, r.start_date, r.end_date, r.days_count
     FROM requests r
     JOIN users u ON u.id = r.user_id
     JOIN absence_types t ON t.id = r.absence_type_id
     WHERE r.status = 'approved' AND to_char(r.start_date, 'YYYY-MM') = $1
     ORDER BY u.name, r.start_date`,
    `${yearStr}-${monthStr}`
  );

  const header = 'Employé;Service;Type;Début;Fin;Jours\n';
  const body = rows.map(r => [r.employe, r.department, r.type, r.start_date, r.end_date, r.days_count].join(';')).join('\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="export_paie_${yearStr}-${monthStr}.csv"`);
  res.send(header + body);
});

// ---------- helpers dérivés (compatibilité avec db.getMonthIndex) ----------
function monthIndex(dateStr) {
  return Number(dateStr.slice(0, 4)) * 12 + Number(dateStr.slice(5, 7)) - 1;
}
function monthFromIndex(index) {
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return `${y}-${String(m).padStart(2, '0')}`;
}
function completedMonths(fromStr, asOfStr) {
  return Math.max(0, monthIndex(asOfStr) - monthIndex(fromStr) - 1);
}

// ---------- erreurs ----------
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Erreur interne du serveur.' });
});

(async () => {
  await require('./db').init();
  app.listen(PORT, () => {
    console.log(`✔ Prototype "Gestion des congés" lancé sur http://localhost:${PORT}`);
  });
})();
