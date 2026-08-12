let ME = null;
let TYPES = [];

const roleLabels = { salarie: 'Salarié', manager: 'Manager', rh: 'RH / Admin' };
const navConfig = [
  { id: 'employe', label: '🧑‍💻 Mon espace', roles: ['salarie', 'manager', 'rh'], load: loadEmployeeView },
  { id: 'manager', label: '🗂 Validations', roles: ['manager', 'rh'], load: loadManagerView },
  { id: 'rh', label: '📊 Tableau de bord', roles: ['rh'], load: loadRHView },
  { id: 'parametrage', label: '⚙️ Paramétrage', roles: ['rh'], load: loadParametrageView },
];

init();

async function init() {
  const meRes = await fetch('/api/me');
  if (meRes.status === 401) { window.location.href = '/login.html'; return; }
  ME = await meRes.json();

  const typesRes = await fetch('/api/absence-types');
  TYPES = await typesRes.json();

  document.getElementById('whoAmI').textContent = `Connecté·e en tant que ${ME.name} · ${roleLabels[ME.role]}`;
  document.getElementById('employeGreeting').textContent = `Bonjour, ${ME.name.split(' ')[0]}`;

  const nav = document.getElementById('navSwitch');
  nav.innerHTML = '';
  const pill = document.createElement('div');
  pill.className = 'nav-pill';
  pill.id = 'navPill';
  nav.appendChild(pill);
  navConfig.filter(item => item.roles.includes(ME.role)).forEach((item, i) => {
    const btn = document.createElement('button');
    btn.textContent = item.label;
    btn.className = i === 0 ? 'active' : '';
    btn.onclick = () => switchView(item.id);
    btn.dataset.view = item.id;
    nav.appendChild(btn);
  });

  const today = new Date();
  const in7 = new Date(today); in7.setDate(in7.getDate() + 7);
  const in11 = new Date(today); in11.setDate(in11.getDate() + 11);
  document.getElementById('startDate').value = in7.toISOString().slice(0, 10);
  document.getElementById('endDate').value = in11.toISOString().slice(0, 10);

  const select = document.getElementById('typeSelect');
  select.innerHTML = TYPES.map(t => `<option value="${t.id}">${t.name}</option>`).join('');

  if (ME.role === 'rh') {
    const res = await fetch('/api/services');
    const { services, managers } = await res.json();
    const roleSel = document.getElementById('newUserRole');
    roleSel.innerHTML = Object.entries(roleLabels).map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    const svcSel = document.getElementById('newUserService');
    svcSel.innerHTML = services.map(s => `<option value="${s}">${s}</option>`).join('');
    const mgrSel = document.getElementById('newUserManager');
    mgrSel.innerHTML = '<option value="">Aucun (direction)</option>' +
      managers.map(m => `<option value="${m.id}">${m.name}${m.department ? ' · ' + m.department : ''}</option>`).join('');
    document.getElementById('newUserAccrualFrom').value = todayLocal();
  }

  const firstId = navConfig.find(i => i.roles.includes(ME.role)).id;
  switchView(firstId, true);
  requestAnimationFrame(() => positionNavPill(firstId));
}

function positionNavPill(id) {
  const nav = document.getElementById('navSwitch');
  const pill = document.getElementById('navPill');
  const btn = nav.querySelector(`button[data-view="${id}"]`);
  if (!pill || !btn) return;
  pill.style.transform = `translateY(${btn.offsetTop}px)`;
  pill.style.height = btn.offsetHeight + 'px';
}

function switchView(id, immediate) {
  document.querySelectorAll('.role-switch button').forEach(b => b.classList.toggle('active', b.dataset.view === id));
  positionNavPill(id);

  const target = document.getElementById('view-' + id);
  const current = document.querySelector('.view.active');
  const conf = navConfig.find(i => i.id === id);

  const enter = () => {
    target.classList.remove('active');
    void target.offsetWidth;
    target.classList.add('active');
    if (conf) conf.load();
  };

  if (!immediate && current && current !== target) {
    current.classList.add('view-out');
    setTimeout(() => {
      current.classList.remove('active', 'view-out');
      enter();
    }, 160);
  } else {
    if (current && current !== target) current.classList.remove('active');
    enter();
  }
}

window.addEventListener('resize', () => {
  const activeBtn = document.querySelector('.role-switch button.active');
  if (activeBtn) positionNavPill(activeBtn.dataset.view);
});

function logout() {
  document.body.classList.add('page-leave');
  fetch('/api/logout', { method: 'POST' }).then(() => {
    setTimeout(() => { window.location.href = '/login.html'; }, 280);
  });
}

function showToast(message, type = 'success') {
  const t = document.getElementById('toast');
  t.textContent = message;
  t.className = 'toast ' + type + ' in';
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.classList.remove('in'); }, 3500);
}

// ---------------- Bandeau-temps (élément signature) ----------------
function buildStripEl(days) {
  const strip = document.createElement('div');
  strip.className = 'strip';
  days.forEach((status, i) => {
    const d = document.createElement('div');
    d.className = 'day' + (status ? ' ' + status : '') + ' in';
    d.style.animationDelay = (i * 22) + 'ms';
    if (status === 'today') d.title = "Aujourd'hui";
    strip.appendChild(d);
  });
  return strip;
}

// ==================== VUE EMPLOYÉ ====================
async function loadEmployeeView() {
  const balRes = await fetch('/api/balances/me');
  const balances = await balRes.json();
  const balBox = document.getElementById('balancesBox');
  balBox.innerHTML = balances.length ? '' : '<p class="field-hint">Aucun solde suivi (types illimités uniquement).</p>';
  balances.forEach(b => {
    const line = document.createElement('div');
    line.className = 'balance-line enter';
    line.innerHTML = `<span>${b.name}</span><span class="num mono">${b.balance} j</span>`;
    balBox.appendChild(line);
  });

  const histRes = await fetch('/api/requests/me');
  const history = await histRes.json();
  const histBox = document.getElementById('historyBox');
  histBox.innerHTML = '';
  if (!history.length) {
    histBox.innerHTML = '<p class="field-hint">Aucune demande pour le moment.</p>';
  }
  history.forEach((r, i) => {
    const row = document.createElement('div');
    row.className = 'list-row enter';
    row.style.animationDelay = (i * 45) + 'ms';
    const dateLabel = r.start_date === r.end_date
      ? formatFR(r.start_date)
      : `${formatFR(r.start_date)} – ${formatFR(r.end_date)}`;
    const meta = r.status === 'pending'
      ? 'En attente de validation'
      : (r.status === 'approved' ? `Validée par ${r.decided_by_name || '—'}` : `Refusée par ${r.decided_by_name || '—'}`);
    row.innerHTML = `
      <div>
        <div>${dateLabel} · ${r.type_name} (${r.days_count} j)</div>
        <div class="meta">${meta}</div>
      </div>
      <span class="badge ${r.status}">${r.status === 'pending' ? 'En attente' : (r.status === 'approved' ? 'Validé' : 'Refusé')}</span>
    `;
    histBox.appendChild(row);
  });

  const accRes = await fetch('/api/accrual/me');
  const acc = await accRes.json();
  const card = document.getElementById('accrualCard');
  if (acc.enabled) {
    card.classList.remove('hidden');
    const monthly = acc.monthly.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
    const [y, m, d] = acc.next_date.split('-');
    const nextLabel = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    const [fy, fm] = (acc.last || acc.from).split('-');
    const sinceLabel = `${fm}/${fy}`;

    let progress = 0;
    if (acc.last && acc.next_date) {
      const t0 = Date.parse(acc.last + 'T00:00:00Z');
      const t1 = Date.parse(acc.next_date + 'T00:00:00Z');
      const now = Date.parse(todayLocal() + 'T00:00:00Z');
      if (t1 > t0) progress = Math.min(1, Math.max(0, (now - t0) / (t1 - t0)));
    }

    document.getElementById('accrualBox').innerHTML = `
      <div class="accrual-grid">
        <div class="accrual-rate">
          <div class="accrual-amount mono">+${monthly}<span> j / mois</span></div>
          <div class="accrual-meta">${acc.type_name} · depuis ${sinceLabel}</div>
        </div>
        <div class="accrual-next">
          <div class="accrual-meta">Prochaine acquisition</div>
          <div class="accrual-next-date">${nextLabel}</div>
          <div class="accrual-meta">≈ +${monthly} j ajoutés automatiquement</div>
          <div class="accrual-bar"><div class="accrual-bar-fill" style="width:${(progress * 100).toFixed(0)}%"></div></div>
        </div>
      </div>
    `;
  } else {
    card.classList.add('hidden');
  }
}

function todayLocal() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

async function submitRequest() {
  const errBox = document.getElementById('requestError');
  errBox.classList.remove('show');

  const payload = {
    absence_type_id: Number(document.getElementById('typeSelect').value),
    start_date: document.getElementById('startDate').value,
    end_date: document.getElementById('endDate').value,
    comment: document.getElementById('commentInput').value,
  };

  const res = await fetch('/api/requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();

  if (!res.ok) {
    errBox.textContent = data.error;
    errBox.classList.add('show');
    return;
  }

  showToast(`Demande envoyée (${data.days_count} j) — en attente de validation.`, 'success');
  document.getElementById('commentInput').value = '';
  loadEmployeeView();
}

// ==================== VUE MANAGER ====================
async function loadManagerView() {
  document.getElementById('managerSub').textContent =
    ME.role === 'rh' ? 'Vue de toutes les demandes en attente (accès RH).' : "Demandes en attente dans votre équipe.";

  const res = await fetch('/api/requests/pending');
  const pending = await res.json();
  const queue = document.getElementById('managerQueue');
  queue.innerHTML = pending.length ? '' : '<p class="field-hint">Aucune demande en attente 🎉</p>';

  pending.forEach((r, i) => {
    const row = document.createElement('div');
    row.className = 'list-row enter';
    row.style.animationDelay = (i * 60) + 'ms';
    const dateLabel = r.start_date === r.end_date
      ? formatFR(r.start_date)
      : `${formatFR(r.start_date)} – ${formatFR(r.end_date)}`;
    row.innerHTML = `
      <div>
        <div><strong>${r.user_name}</strong> — ${dateLabel} (${r.type_name}, ${r.days_count} j)</div>
        <div class="meta">${r.department || ''}</div>
      </div>
      <div class="actions">
        <span class="badge pending" style="margin-right:10px;">En attente</span>
        <button class="approve">Valider</button>
        <button class="refuse">Refuser</button>
      </div>
    `;
    row.querySelector('.approve').onclick = () => decide(r.id, 'approved', row);
    row.querySelector('.refuse').onclick = () => decide(r.id, 'refused', row);
    queue.appendChild(row);
  });

  const calRes = await fetch('/api/team/calendar?days=14');
  const cal = await calRes.json();
  const stripsBox = document.getElementById('teamStrips');
  stripsBox.innerHTML = '';
  cal.members.forEach(m => {
    const row = document.createElement('div');
    row.className = 'strip-row';
    const label = document.createElement('div');
    label.className = 'strip-label';
    label.textContent = m.name;
    row.appendChild(label);
    row.appendChild(buildStripEl(m.days));
    stripsBox.appendChild(row);
  });
}

async function decide(id, status, row) {
  const res = await fetch(`/api/requests/${id}/decide`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status })
  });
  const data = await res.json();
  if (!res.ok) { showToast(data.error, 'error'); return; }

  row.classList.add(status === 'approved' ? 'approved-out' : 'refused-out');
  setTimeout(() => {
    if (status === 'approved') {
      showToast('Demande validée 🎉', 'success');
      burstConfetti();
    } else {
      showToast('Demande refusée.', 'error');
    }
    loadManagerView();
  }, 420);
}

// ==================== VUE RH ====================
async function loadRHView() {
  const res = await fetch('/api/kpis');
  const k = await res.json();
  const box = document.getElementById('kpiBox');
  box.innerHTML = `
    <div class="card kpi">
      <h3>Taux d'absentéisme</h3>
      <div class="num mono" data-count="${k.tauxAbsenteisme}" data-decimals="1">0</div>
      <div class="delta" style="color:var(--ink-soft);">sur les 30 derniers jours</div>
    </div>
    <div class="card kpi">
      <h3>Demandes en attente</h3>
      <div class="num" data-count="${k.pendingCount}">0</div>
      <div class="delta ${k.pendingCount > 3 ? 'warn' : 'up'}">${k.pendingCount > 3 ? 'à traiter rapidement' : 'sous contrôle'}</div>
    </div>
    <div class="card kpi">
      <h3>Jours posés (année)</h3>
      <div class="num mono" data-count="${k.joursPoses}" data-suffix=" j">0</div>
      <div class="delta up">sur ${k.plafondTotal} j disponibles</div>
    </div>
  `;
  box.querySelectorAll('[data-count]').forEach(el => animateNumber(el));

  const calRes = await fetch('/api/team/calendar?days=14');
  const cal = await calRes.json();
  const byDept = {};
  cal.members.forEach(m => {
    const dept = m.department || 'Autre';
    if (!byDept[dept]) byDept[dept] = m.days.map(() => '');
    byDept[dept] = byDept[dept].map((status, i) => {
      const d = m.days[i];
      if (d === 'approved') return 'approved';
      if (d === 'pending' && status !== 'approved') return 'pending';
      if (status) return status;
      return d;
    });
  });

  const deptBox = document.getElementById('deptStrips');
  deptBox.innerHTML = '';
  Object.entries(byDept).forEach(([dept, days]) => {
    const row = document.createElement('div');
    row.className = 'strip-row';
    const label = document.createElement('div');
    label.className = 'strip-label';
    label.textContent = dept;
    row.appendChild(label);
    row.appendChild(buildStripEl(days));
    deptBox.appendChild(row);
  });
}

function animateNumber(el) {
  const target = Number(el.dataset.count);
  const decimals = Number(el.dataset.decimals || 0);
  const suffix = el.dataset.suffix || '';
  const dur = 900;
  const t0 = performance.now();
  function tick(now) {
    const p = Math.min(1, (now - t0) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    const val = target * eased;
    el.textContent = val.toLocaleString('fr-FR', { maximumFractionDigits: decimals, minimumFractionDigits: decimals }) + suffix;
    if (p < 1) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

function exportCsv() {
  window.location.href = '/api/export/csv';
}

// ==================== VUE PARAMÉTRAGE ====================
async function loadParametrageView() {
  const typesRes = await fetch('/api/absence-types/all');
  const types = await typesRes.json();
  const tbody = document.getElementById('typesTableBody');
  tbody.innerHTML = '';
  types.forEach(t => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><span class="color-chip" style="background:${t.color}"></span>${t.name}</td>
      <td class="mono">${t.decompte === 'ouvres' ? 'Jours ouvrés' : 'Jours calendaires'}</td>
      <td class="mono">${t.plafond_annuel != null ? t.plafond_annuel + ' j' : '—'}</td>
      <td><div class="switch ${t.deduit_solde ? 'on' : ''}" data-field="deduit_solde"></div></td>
      <td><div class="switch ${t.actif ? 'on' : ''}" data-field="actif"></div></td>
    `;
    tr.querySelectorAll('.switch').forEach(sw => {
      sw.onclick = () => toggleAbsenceType(t, sw.dataset.field, sw);
    });
    tbody.appendChild(tr);
  });

  const usersRes = await fetch('/api/users');
  const users = await usersRes.json();
  const utbody = document.getElementById('usersTableBody');
  utbody.innerHTML = '';
  users.forEach((u, i) => {
    const tr = document.createElement('tr');
    tr.className = 'enter';
    tr.style.animationDelay = (i * 25) + 'ms';
    const accrual = u.accrual_monthly
      ? `+${u.accrual_monthly.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} j/mois`
      : '—';
    tr.innerHTML = `
      <td>${u.name}</td>
      <td class="mono">${roleLabels[u.role]}</td>
      <td>${u.manager_name || '—'}</td>
      <td>${u.department || '—'}</td>
      <td class="mono">${accrual}</td>
      <td><div class="switch ${u.active ? 'on' : ''}"></div></td>
    `;
    tr.querySelector('.switch').onclick = () => toggleUserActive(u, tr);
    utbody.appendChild(tr);
  });

  const holRes = await fetch('/api/holidays');
  const holidays = await holRes.json();
  const holBox = document.getElementById('holidayList');
  if (!holidays.length) {
    holBox.innerHTML = '<p class="field-hint">Aucun jour férié paramétré.</p>';
    return;
  }
  holBox.innerHTML = '';
  holidays.forEach((h, i) => {
    const [y, m, d] = h.holiday_date.split('-');
    const label = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const row = document.createElement('div');
    row.className = 'holiday-row enter';
    row.style.animationDelay = (i * 30) + 'ms';
    row.innerHTML = `
      <div>
        <span class="holiday-date mono">${h.holiday_date}</span>
        <span class="holiday-label">${h.label}</span>
      </div>
      <button class="holiday-del" title="Supprimer">✕</button>
    `;
    row.querySelector('.holiday-del').onclick = () => deleteHoliday(h.id);
    holBox.appendChild(row);
  });
}

async function toggleAbsenceType(type, field, el) {
  const newValue = !el.classList.contains('on');
  const payload = {
    plafond_annuel: type.plafond_annuel,
    report_max: type.report_max,
    report_expiration: type.report_expiration,
    deduit_solde: type.deduit_solde,
    actif: type.actif,
  };
  payload[field] = newValue ? 1 : 0;

  const res = await fetch(`/api/absence-types/${type.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (res.ok) {
    type[field] = newValue ? 1 : 0;
    el.classList.toggle('on', newValue);
    showToast('Paramètre mis à jour.', 'success');
  } else {
    showToast('Échec de la mise à jour.', 'error');
  }
}

async function toggleUserActive(user, tr) {
  const el = tr.querySelector('.switch');
  const newValue = !el.classList.contains('on');
  const res = await fetch(`/api/users/${user.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ active: newValue })
  });
  if (res.ok) {
    el.classList.toggle('on', newValue);
    showToast(newValue ? 'Utilisateur réactivé.' : 'Utilisateur désactivé.', 'success');
  } else {
    showToast('Échec de la mise à jour.', 'error');
  }
}

async function addUser() {
  const err = document.getElementById('addUserError');
  err.classList.remove('show');
  const payload = {
    name: document.getElementById('newUserName').value.trim(),
    email: document.getElementById('newUserEmail').value.trim() || null,
    role: document.getElementById('newUserRole').value,
    department: document.getElementById('newUserService').value,
    manager_id: Number(document.getElementById('newUserManager').value) || null,
    password: document.getElementById('newUserPassword').value || null,
    accrual_monthly: document.getElementById('newUserAccrual').value
      ? Number(document.getElementById('newUserAccrual').value) : null,
    accrual_from: document.getElementById('newUserAccrualFrom').value || null,
  };
  if (!payload.name || !payload.role) {
    err.textContent = 'Nom et rôle requis.';
    err.classList.add('show');
    return;
  }
  const res = await fetch('/api/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) { err.textContent = data.error; err.classList.add('show'); return; }
  showToast(`Utilisateur « ${payload.name} » créé.`, 'success');
  document.getElementById('newUserName').value = '';
  document.getElementById('newUserEmail').value = '';
  document.getElementById('newUserPassword').value = '';
  document.getElementById('newUserAccrual').value = '';
  loadParametrageView();
}

async function addHoliday() {
  const err = document.getElementById('holidayError');
  err.classList.remove('show');
  const date = document.getElementById('holidayDate').value;
  const label = document.getElementById('holidayLabel').value.trim();
  if (!date || !label) { err.textContent = 'Date et libellé requis.'; err.classList.add('show'); return; }
  const res = await fetch('/api/holidays', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ holiday_date: date, label })
  });
  const data = await res.json();
  if (!res.ok) { err.textContent = data.error; err.classList.add('show'); return; }
  showToast(`Férié « ${label} » ajouté.`, 'success');
  document.getElementById('holidayLabel').value = '';
  loadParametrageView();
}

async function deleteHoliday(id) {
  await fetch(`/api/holidays/${id}`, { method: 'DELETE' });
  showToast('Jour férié supprimé.', 'success');
  loadParametrageView();
}

async function simulateAccrual() {
  const res = await fetch('/api/accrual/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const data = await res.json();
  if (!res.ok) { showToast(data.error, 'error'); return; }
  showToast(`Acquisition du mois simulée (asOf ${data.asOf}).`, 'success');
  burstConfetti();
  loadParametrageView();
}

// ---------------- confettis (léger, sans lib) ----------------
function burstConfetti() {
  const colors = ['#3E7A5E', '#C98A2E', '#6C93A6', '#B24C3C', '#2B4C5C', '#8a5aa8'];
  const container = document.getElementById('confettiLayer');
  for (let i = 0; i < 42; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.style.left = (Math.random() * 100) + 'vw';
    piece.style.background = colors[Math.floor(Math.random() * colors.length)];
    piece.style.animationDelay = (Math.random() * 0.5) + 's';
    piece.style.setProperty('--drift', (Math.random() * 160 - 80) + 'px');
    piece.style.setProperty('--spin', (Math.random() * 720 - 360) + 'deg');
    container.appendChild(piece);
    setTimeout(() => piece.remove(), 2600);
  }
}

// ---------------- utils ----------------
function formatFR(iso) {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}
