// Utilitaires de dates.
// Les jours fériés sont passés en paramètre (Set de dates 'YYYY-MM-DD'),
// ils sont exclus du décompte "jours ouvrés".

function parseISO(d) {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

function isWeekend(date) {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

function isHoliday(date, holidays) {
  const iso = date.toISOString().slice(0, 10);
  return holidays ? holidays.has(iso) : false;
}

function countDays(startStr, endStr, decompte, holidays) {
  const start = parseISO(startStr);
  const end = parseISO(endStr);
  if (end < start) return 0;
  let count = 0;
  let cur = new Date(start);
  while (cur <= end) {
    if (decompte === 'ouvres') {
      if (!isWeekend(cur) && !isHoliday(cur, holidays)) count++;
    } else {
      count++;
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return count;
}

function daysBetween(dateA, dateB) {
  return Math.round((dateB - dateA) / (1000 * 60 * 60 * 24));
}

// Génère un statut par jour ('approved'|'pending'|'refused'|'weekend'|'holiday'|'today'|'') pour une plage de dates,
// à partir d'une liste de requêtes qui s'y chevauchent.
function buildDayStatuses(rangeStartStr, numDays, requests, holidays, todayStr) {
  const rangeStart = parseISO(rangeStartStr);
  const today = todayStr || new Date().toISOString().slice(0, 10);
  const days = [];
  for (let i = 0; i < numDays; i++) {
    const d = new Date(rangeStart);
    d.setUTCDate(d.getUTCDate() + i);
    const iso = d.toISOString().slice(0, 10);
    let status = isWeekend(d) ? 'weekend' : (isHoliday(d, holidays) ? 'holiday' : '');
    if (iso === today) status = status || 'today';
    for (const r of requests) {
      const s = parseISO(r.start_date);
      const e = parseISO(r.end_date);
      if (d >= s && d <= e) {
        if (r.status === 'approved') status = 'approved';
        else if (r.status === 'pending' && status !== 'approved') status = 'pending';
        else if (r.status === 'refused' && status === '') status = 'refused';
      }
    }
    days.push(status);
  }
  return days;
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

module.exports = { parseISO, isWeekend, countDays, daysBetween, buildDayStatuses, todayISO };
