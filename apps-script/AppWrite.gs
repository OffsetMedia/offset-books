/**
 * Offset Books — editing actions for the app (projects, costs, income, split bills).
 *
 * Self-contained: it verifies the Google sign-in token itself and only answers the
 * actions listed in OBW_ACTIONS. Every other call falls through to the existing Api.gs.
 *
 * Install: add this file to the Apps Script project, then make this the FIRST line
 * inside the existing doPost(e) in Api.gs:
 *
 *     var w = obwHandle(e); if (w) return w;
 *
 * Then Deploy > Manage deployments > edit the existing deployment > Version: New version > Deploy
 * (editing the existing deployment keeps the same /exec URL).
 */

var OBW_DB_ID = '1tT-DdhMjYy6ooIvtvXtJN2iHtJnLfNEibEBcefPUEt8';
var OBW_CLIENT_ID = '658345018959-tob931lkbajrtvmf8t9j2600bggqbk3j.apps.googleusercontent.com';
var OBW_DOMAIN = 'offset-media.com';

var OBW_ACTIONS = {
  obwMeta: obwMeta_,
  obwSaveEntry: obwSaveEntry_,
  obwDeleteEntry: obwDeleteEntry_,
  obwSaveBill: obwSaveBill_,
  obwSaveProject: obwSaveProject_,
  obwSaveClient: obwSaveClient_,
  obwUploadBill: obwUploadBill_,
  obwDecideBill: obwDecideBill_,
  obwBillFile: obwBillFile_,
  obwInbox: obwInbox_,
  obwRunAudit: obwRunAudit_,
  obwInboxAction: obwInboxAction_,
  obwShoots: obwShoots_,
  obwSaveShoot: obwSaveShoot_,
  obwDeleteShoot: obwDeleteShoot_,
  obwPlanShoots: obwPlanShoots_,
  obwShootsToBudget: obwShootsToBudget_,
  obwPing: obwPing_,
  obwBankSuggest: obwBankSuggest_,
  obwBankAsk: obwBankAsk_,
  obwBankApply: obwBankApply_,
  obwBankAuto: obwBankAuto_,
  obwBankUndo: obwBankUndo_,
  obwInvEdit: obwInvEdit_,
  obwInvDelete: obwInvDelete_,
  obwClientSave: obwClientSave_,
  obwSetPause: obwSetPause_
};

// Fields the app may write. Anything else in a request is ignored.
var OBW_ENTRY_FIELDS = ['date', 'kind', 'account', 'amount', 'business_line', 'project', 'shoot', 'cost_type', 'payee',
  'description', 'payment_method', 'paid_status', 'paid_date', 'doc_url', 'doc_status', 'bank_line_id', 'notes',
  'paid_amount', 'doc_number', 'bill_id', 'allocation'];
var OBW_PROJECT_FIELDS = ['name', 'client', 'business_line', 'property', 'start', 'end', 'status', 'agreed_fee',
  'budget_equipment_rental', 'budget_crew', 'budget_transport', 'budget_food', 'budget_location', 'budget_other',
  'notes', 'budget_url', 'budget_planned'];
var OBW_NUMERIC = { amount: 1, paid_amount: 1, agreed_fee: 1, budget_equipment_rental: 1, budget_crew: 1, budget_transport: 1,
  budget_food: 1, budget_location: 1, budget_other: 1, budget_planned: 1 };
// Columns this file adds to Entries the first time it writes (appended at the far right).
var OBW_EXTRA_ENTRY_COLS = ['bill_id', 'allocation'];

/* ---------------- entry point ---------------- */

function obwHandle(e) {
  var body;
  try { body = JSON.parse(e && e.postData && e.postData.contents); } catch (x) { return null; }
  if (!body || !Object.prototype.hasOwnProperty.call(OBW_ACTIONS, body.fn)) return null;
  try {
    var user = obwAuth_(body.token);
    obwRateLimit_(user, body.fn);
    var data = OBW_ACTIONS[body.fn](user, body.args || []);
    return obwOut_({ ok: true, data: data });
  } catch (err) {
    return obwOut_({ ok: false, error: String(err && err.message || err), code: (err && err.code) || 'error' });
  }
}

function obwOut_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function obwErr_(msg, code) { var e = new Error(msg); e.code = code || 'error'; return e; }

/* ---------------- sign-in check ---------------- */

function obwAuth_(token) {
  if (!token) throw obwErr_('Please sign in again.', 'auth');
  var cache = CacheService.getScriptCache();
  var key = 'obw_tok_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token)).slice(0, 40);
  var email = cache.get(key);
  if (!email) {
    var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) throw obwErr_('Your sign-in has expired. Please sign in again.', 'auth');
    var info = JSON.parse(res.getContentText());
    if (info.aud !== OBW_CLIENT_ID || info.hd !== OBW_DOMAIN || String(info.email_verified) !== 'true') throw obwErr_('This account cannot use Offset Books.', 'noaccess');
    if (Number(info.exp) * 1000 < Date.now()) throw obwErr_('Your sign-in has expired. Please sign in again.', 'auth');
    email = String(info.email).toLowerCase();
    cache.put(key, email, 300);
  }
  var users = obwTable_('Users').rows;
  for (var i = 0; i < users.length; i++) {
    if (String(users[i].email).toLowerCase() === email) return { email: email, name: users[i].name, role: String(users[i].role).toLowerCase() };
  }
  throw obwErr_('This account is not set up in Offset Books.', 'noaccess');
}

/** Caps calls per person per minute (stolen sign-in, a stuck loop). Claude-backed actions get a much lower cap. */
function obwRateLimit_(user, fn) {
  var cache = CacheService.getScriptCache(), minute = Math.floor(Date.now() / 60000);
  var heavy = fn === 'obwUploadBill' || fn === 'obwRunAudit';
  var key = 'obw_rl_' + (heavy ? 'ai_' : '') + user.email + '_' + minute, n = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(n), 120);
  if (n > (heavy ? 12 : 150)) throw obwErr_(heavy ? 'Too many documents in one minute. Wait a moment and try again.' : 'Too many requests. Wait a minute and try again.', 'rate');
}

function obwRequireAdmin_(user) {
  if (user.role !== 'admin') throw obwErr_('Only the admin can make this change.', 'forbidden');
}

/* ---------------- sheet helpers ---------------- */

function obwSs_() { return SpreadsheetApp.openById(OBW_DB_ID); }

function obwTable_(name) {
  var sh = obwSs_().getSheetByName(name);
  if (!sh) throw obwErr_('The ' + name + ' tab is missing.');
  var values = sh.getDataRange().getDisplayValues();
  var headers = values[0].map(function (h) { return String(h).trim(); });
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var o = { _row: r + 1 };
    for (var c = 0; c < headers.length; c++) if (headers[c]) o[headers[c]] = values[r][c];
    rows.push(o);
  }
  return { sh: sh, headers: headers, rows: rows };
}

function obwEnsureCols_(t, cols) {
  cols.forEach(function (col) {
    if (t.headers.indexOf(col) === -1) {
      t.headers.push(col);
      t.sh.getRange(1, t.headers.length).setValue(col);
    }
  });
}

/**
 * Text that starts with = + @ (or - followed by a non-number) would run as a spreadsheet formula when written,
 * e.g. a supplier name planted in a bill. Store it as plain text instead by prefixing an apostrophe (Sheets hides it).
 */
function obwSafeText_(v) {
  var s = v == null ? '' : String(v);
  return /^[=+@\t\r]/.test(s) || /^-(?![\d.])/.test(s) ? "'" + s : s;
}

function obwClean_(field, v) {
  if (v == null) return '';
  if (OBW_NUMERIC[field]) {
    if (v === '') return '';
    var n = Number(String(v).replace(/,/g, ''));
    if (!isFinite(n)) throw obwErr_('"' + field + '" must be a number.');
    return Math.round(n * 100) / 100;
  }
  return obwSafeText_(String(v).trim());
}

function obwRowArray_(t, obj) {
  return t.headers.map(function (h) { return obj[h] == null ? '' : obj[h]; });
}

/** Writes only the changed cells of an existing row, so formulas and other columns are left alone. */
function obwWriteCells_(t, rowNum, obj, fields) {
  fields.forEach(function (f) {
    var c = t.headers.indexOf(f);
    if (c !== -1) t.sh.getRange(rowNum, c + 1).setValue(obj[f] == null ? '' : obj[f]);
  });
}

function obwNextId_(rows, prefix, width) {
  var max = 0, re = new RegExp('^' + prefix + '(\\d+)$');
  rows.forEach(function (r) { var m = re.exec(String(r.id)); if (m) max = Math.max(max, Number(m[1])); });
  var s = String(max + 1); while (s.length < width) s = '0' + s;
  return prefix + s;
}

function obwAudit_(user, tab, record, field, oldV, newV, reason) {
  var sh = obwSs_().getSheetByName('AuditLog');
  if (!sh) return;
  sh.appendRow([obwNow_(), user.email, tab, record, field, obwSafeText_(oldV == null ? '' : String(oldV)), obwSafeText_(newV == null ? '' : String(newV)), obwSafeText_(reason || '')]);
}

function obwNow_() { return Utilities.formatDate(new Date(), 'Asia/Colombo', 'yyyy-MM-dd HH:mm'); }

function obwPublic_(o) { var c = {}; for (var k in o) if (k !== '_row') c[k] = o[k]; return c; }

function obwStrip_(o, headers) { var c = {}; headers.forEach(function (h) { if (h) c[h] = o[h] == null ? '' : o[h]; }); return c; }

function obwLock_() { var l = LockService.getScriptLock(); l.waitLock(20000); return l; }

/* ---------------- accounts ---------------- */

function obwCostMap_() {
  var map = {};
  obwTable_('CostTypeMap').rows.forEach(function (r) { if (r.cost_type) map[r.cost_type] = { project: String(r.project_account || ''), overhead: String(r.overhead_account || '') }; });
  return map;
}

/** Account code for an entry, following the chart of accounts and CostTypeMap. */
function obwAutoAccount_(e, map) {
  if (e.kind === 'income') {
    if (e.business_line === 'AI data') return '4020';
    return e.project ? '4010' : '4090';
  }
  var m = map[e.cost_type];
  if (!m) return '';
  return (e.project ? (m.project || m.overhead) : (m.overhead || m.project)) || '';
}

/* ---------------- actions ---------------- */

/** Lists the app needs for its forms, plus the extra columns this file manages. */
function obwMeta_(user) {
  var map = obwCostMap_();
  var e = obwTable_('Entries');
  var extras = {};
  if (e.headers.indexOf('bill_id') !== -1 || e.headers.indexOf('allocation') !== -1) {
    e.rows.forEach(function (r) { if (r.bill_id || r.allocation) extras[r.id] = { bill_id: r.bill_id || '', allocation: r.allocation || '' }; });
  }
  var clients = [];
  try { clients = obwTable_('Clients').rows.map(function (r) { return r.name; }).filter(String); } catch (x) { /* optional */ }
  var accounts = [];
  try { accounts = obwTable_('Accounts').rows.map(obwPublic_); } catch (x) { /* optional */ }
  var clientRows = [];
  try { clientRows = obwTable_('Clients').rows.map(obwPublic_).filter(function (c) { return c.name; }); } catch (x) { /* optional */ }
  var quotes = [];
  try { quotes = obwTable_('Quotes').rows.map(obwPublic_).filter(function (q) { return q.number; }); } catch (x) { /* optional */ }
  var reviews = [];
  if (user.role === 'admin') {
    try {
      reviews = obwTable_('Approvals').rows.filter(function (a) { return a.source === 'bill_upload' && a.status === 'pending'; })
        .map(function (a) { var o = obwPublic_(a); try { o.suggestion = JSON.parse(a.suggestion); } catch (x) { o.suggestion = {}; } return o; });
    } catch (x) { /* optional */ }
  }
  return { costTypes: map, clients: clients, clientRows: clientRows, quotes: quotes, reviews: reviews, accounts: accounts, extras: extras, canEdit: user.role === 'admin' };
}

/** Adds (no id) or updates (with id) one cost or income line. */
function obwSaveEntry_(user, args) {
  obwRequireAdmin_(user);
  var input = args[0] || {}, reason = args[1] || '';
  var lock = obwLock_();
  try {
    var t = obwTable_('Entries');
    obwEnsureCols_(t, OBW_EXTRA_ENTRY_COLS);
    var map = obwCostMap_();
    var existing = null;
    if (input.id) {
      for (var i = 0; i < t.rows.length; i++) if (String(t.rows[i].id) === String(input.id)) { existing = t.rows[i]; break; }
      if (!existing) throw obwErr_('Entry ' + input.id + ' was not found. Refresh and try again.');
    }
    var next = existing ? obwStrip_(existing, t.headers) : {};
    OBW_ENTRY_FIELDS.forEach(function (f) { if (Object.prototype.hasOwnProperty.call(input, f)) next[f] = obwClean_(f, input[f]); });
    if (input.auto_account || !next.account) next.account = obwAutoAccount_(next, map) || next.account;
    obwValidateEntry_(next);
    if (existing) obwAssertOpen_(existing.date);
    obwAssertOpen_(next.date);

    if (existing) {
      var changes = [];
      t.headers.forEach(function (h) { if (String(existing[h] == null ? '' : existing[h]) !== String(next[h] == null ? '' : next[h])) changes.push(h); });
      if (!changes.length) return obwStrip_(next, t.headers);
      obwWriteCells_(t, existing._row, next, changes);
      changes.forEach(function (h) { obwAudit_(user, 'Entries', next.id, h, existing[h], next[h], reason || 'Edited in app'); });
    } else {
      next.id = obwNextId_(t.rows, 'E', 4);
      next.created_by = user.email;
      next.created_at = obwNow_();
      t.sh.appendRow(obwRowArray_(t, next));
      obwAudit_(user, 'Entries', next.id, '(new row)', '', JSON.stringify(next), reason || 'Added in app');
    }
    return obwStrip_(next, t.headers);
  } finally { lock.releaseLock(); }
}

/** Same rule as Code.gs: entries in a month the accountant locked cannot change until the admin reopens it. */
function obwAssertOpen_(date) {
  var ym = String(date || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(ym)) return;
  var rows = [];
  try { rows = obwTable_('Months').rows; } catch (x) { return; }
  var m = rows.filter(function (r) { return String(r.month).slice(0, 7) === ym; })[0];
  if (m && String(m.status) === 'locked') throw obwErr_('The books for ' + ym + ' are locked. Reopen the month before changing it.');
}

function obwValidateEntry_(e) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(e.date))) throw obwErr_('Date must be YYYY-MM-DD.');
  if (['cost', 'income', 'asset', 'loan', 'transfer'].indexOf(String(e.kind)) === -1) throw obwErr_('Type must be cost or income.');
  if (e.amount === '' || !isFinite(Number(e.amount))) throw obwErr_('Amount is required.');
  if (e.paid_date && !/^\d{4}-\d{2}-\d{2}$/.test(String(e.paid_date))) throw obwErr_('Paid date must be YYYY-MM-DD.');
}

/** Deletes one line. The full old row goes to AuditLog so it can be restored by hand. */
function obwDeleteEntry_(user, args) {
  obwRequireAdmin_(user);
  var id = String(args[0] || ''), reason = args[1] || 'Deleted in app';
  var lock = obwLock_();
  try {
    var t = obwTable_('Entries');
    for (var i = 0; i < t.rows.length; i++) {
      if (String(t.rows[i].id) === id) {
        obwAssertOpen_(t.rows[i].date);
        obwAudit_(user, 'Entries', id, '(deleted)', JSON.stringify(obwStrip_(t.rows[i], t.headers)), '', reason);
        t.sh.deleteRow(t.rows[i]._row);
        return { id: id };
      }
    }
    throw obwErr_('Entry ' + id + ' was not found. Refresh and try again.');
  } finally { lock.releaseLock(); }
}

/**
 * Saves a supplier bill split across projects (e.g. one TG invoice covering two shoots).
 * args[0] = { replace_ids: [...existing entry ids this bill replaces, optional],
 *             header: { date, payee, doc_number, doc_url, doc_status, payment_method, paid_status, paid_date, bank_line_id, notes, business_line },
 *             total: number,
 *             lines: [{ project, shoot, cost_type, description, amount }] }
 * The lines must add up to the total. Each line becomes one cost entry, all sharing a bill_id.
 */
function obwSaveBill_(user, args) {
  obwRequireAdmin_(user);
  var bill = args[0] || {}, reason = args[1] || '';
  var h = bill.header || {}, lines = bill.lines || [], replace = (bill.replace_ids || []).map(String);
  if (!lines.length) throw obwErr_('Add at least one line.');
  var total = obwClean_('amount', bill.total), sum = 0;
  lines.forEach(function (l) { sum += Number(obwClean_('amount', l.amount)) || 0; });
  if (total === '' || Math.abs(sum - Number(total)) > 0.01) throw obwErr_('The lines add up to ' + sum.toFixed(2) + ' but the bill total is ' + total + '.');

  var lock = obwLock_();
  try {
    var t = obwTable_('Entries');
    obwEnsureCols_(t, OBW_EXTRA_ENTRY_COLS);
    var map = obwCostMap_();
    var old = t.rows.filter(function (r) { return replace.indexOf(String(r.id)) !== -1; });
    if (old.length !== replace.length) throw obwErr_('Some of the lines being split were not found. Refresh and try again.');
    old.forEach(function (r) { obwAssertOpen_(r.date); });
    obwAssertOpen_(h.date || (old[0] && old[0].date));

    var billId = (old[0] && old[0].bill_id) || ('B' + Utilities.formatDate(new Date(), 'Asia/Colombo', 'yyMMddHHmmss'));
    var base = old[0] ? obwStrip_(old[0], t.headers) : {};
    var added = [], nextNum = Number(obwNextId_(t.rows, 'E', 4).slice(1));

    lines.forEach(function (l) {
      var e = {};
      ['date', 'payee', 'doc_number', 'doc_url', 'doc_status', 'payment_method', 'paid_status', 'paid_date', 'bank_line_id', 'notes', 'business_line']
        .forEach(function (f) { e[f] = obwClean_(f, h[f] != null ? h[f] : base[f]); });
      e.kind = 'cost';
      e.business_line = e.business_line || 'Production';
      e.project = obwClean_('project', l.project);
      e.shoot = obwClean_('shoot', l.shoot);
      e.cost_type = obwClean_('cost_type', l.cost_type);
      e.description = obwClean_('description', l.description || h.description || base.description);
      e.amount = obwClean_('amount', l.amount);
      e.account = obwAutoAccount_(e, map);
      e.bill_id = billId;
      e.allocation = e.project ? '' : 'overhead';
      var s = String(nextNum++); while (s.length < 4) s = '0' + s;
      e.id = 'E' + s;
      e.created_by = user.email;
      e.created_at = obwNow_();
      obwValidateEntry_(e);
      added.push(e);
    });

    // Delete replaced rows from the bottom up so row numbers stay valid.
    old.sort(function (a, b) { return b._row - a._row; }).forEach(function (r) {
      obwAudit_(user, 'Entries', r.id, '(replaced by split bill ' + billId + ')', JSON.stringify(obwStrip_(r, t.headers)), '', reason || 'Bill split in app');
      t.sh.deleteRow(r._row);
    });
    var rowsOut = added.map(function (e) { return obwRowArray_(t, e); });
    var start = t.sh.getLastRow() + 1;
    t.sh.getRange(start, 1, rowsOut.length, t.headers.length).setValues(rowsOut);
    added.forEach(function (e) { obwAudit_(user, 'Entries', e.id, '(new row)', '', JSON.stringify(e), reason || ('Bill ' + billId + ' saved in app')); });

    return { bill_id: billId, removed: replace, added: added.map(function (e) { return obwStrip_(e, t.headers); }) };
  } finally { lock.releaseLock(); }
}

/** Adds (no id) or updates (with id) a project, including fee and budgets. */
function obwSaveProject_(user, args) {
  obwRequireAdmin_(user);
  var input = args[0] || {}, reason = args[1] || '';
  var lock = obwLock_();
  try {
    var t = obwTable_('Projects');
    var existing = null;
    if (input.id) {
      for (var i = 0; i < t.rows.length; i++) if (String(t.rows[i].id) === String(input.id)) { existing = t.rows[i]; break; }
      if (!existing) throw obwErr_('Project ' + input.id + ' was not found. Refresh and try again.');
    }
    var next = existing ? obwStrip_(existing, t.headers) : { business_line: 'Production', status: 'In production' };
    OBW_PROJECT_FIELDS.forEach(function (f) { if (Object.prototype.hasOwnProperty.call(input, f) && t.headers.indexOf(f) !== -1) next[f] = obwClean_(f, input[f]); });
    if (!next.name) throw obwErr_('Project name is required.');
    ['start', 'end'].forEach(function (f) { if (next[f] && !/^\d{4}-\d{2}-\d{2}$/.test(String(next[f]))) throw obwErr_(f + ' date must be YYYY-MM-DD.'); });

    if (existing) {
      var changes = t.headers.filter(function (h) { return String(existing[h] == null ? '' : existing[h]) !== String(next[h] == null ? '' : next[h]); });
      if (changes.length) {
        obwWriteCells_(t, existing._row, next, changes);
        changes.forEach(function (h) { obwAudit_(user, 'Projects', next.id, h, existing[h], next[h], reason || 'Edited in app'); });
      }
    } else {
      next.id = obwNextId_(t.rows, 'P', 3);
      t.sh.appendRow(obwRowArray_(t, next));
      obwAudit_(user, 'Projects', next.id, '(new row)', '', JSON.stringify(next), reason || 'Added in app');
    }
    return obwStrip_(next, t.headers);
  } finally { lock.releaseLock(); }
}


/* ================= clients ================= */

var OBW_CLIENT_FIELDS = ['type', 'contact', 'phone', 'email', 'notes'];

/** Adds a client (no original_name) or updates a client's details (original_name = its current name). */
function obwSaveClient_(user, args) {
  obwRequireAdmin_(user);
  var input = args[0] || {};
  var lock = obwLock_();
  try {
    var t = obwTable_('Clients'), existing = null, key = String(input.original_name || '').trim();
    if (key) {
      for (var i = 0; i < t.rows.length; i++) if (String(t.rows[i].name).trim() === key) { existing = t.rows[i]; break; }
      if (!existing) throw obwErr_('Client "' + key + '" was not found. Refresh and try again.');
      if (input.name && String(input.name).trim() !== key) throw obwErr_('Renaming a client is not supported yet, because projects and invoices refer to the name.');
    }
    var next = existing ? obwStrip_(existing, t.headers) : {};
    if (!existing) {
      next.name = String(input.name || '').trim();
      if (!next.name) throw obwErr_('Client name is required.');
      if (t.rows.some(function (r) { return String(r.name).trim().toLowerCase() === next.name.toLowerCase(); })) throw obwErr_('A client called "' + next.name + '" already exists.');
    }
    OBW_CLIENT_FIELDS.forEach(function (f) { if (Object.prototype.hasOwnProperty.call(input, f) && t.headers.indexOf(f) !== -1) next[f] = obwClean_(f, input[f]); });
    if (existing) {
      var changes = t.headers.filter(function (h) { return String(existing[h] == null ? '' : existing[h]) !== String(next[h] == null ? '' : next[h]); });
      if (changes.length) {
        obwWriteCells_(t, existing._row, next, changes);
        changes.forEach(function (h) { obwAudit_(user, 'Clients', next.name, h, existing[h], next[h], 'Edited in app'); });
      }
    } else {
      t.sh.appendRow(obwRowArray_(t, next));
      obwAudit_(user, 'Clients', next.name, '(new row)', '', JSON.stringify(next), 'Added in app');
    }
    return obwStrip_(next, t.headers);
  } finally { lock.releaseLock(); }
}

/* ================= bills read by Claude ================= */

var OBW_PRICES = { // USD per million tokens [input, output]
  'claude-haiku-5-5': [0.10, 0.50],
  'claude-sonnet-5-5': [2, 10]
};

function obwSettings_() {
  var o = {};
  obwTable_('Settings').rows.forEach(function (r) { if (r.key) o[r.key] = r.value; });
  return o;
}

function obwClaudeKey_() {
  var props = PropertiesService.getScriptProperties().getProperties();
  var names = ['ANTHROPIC_API_KEY', 'CLAUDE_API_KEY', 'anthropic_api_key', 'claude_api_key', 'ANTHROPIC_KEY', 'CLAUDE_KEY'];
  for (var i = 0; i < names.length; i++) if (props[names[i]]) return props[names[i]];
  for (var k in props) if (/^sk-ant-/.test(String(props[k]))) return props[k];
  throw obwErr_('No Claude API key found in Script Properties.');
}

function obwMonthSpend_() {
  var month = Utilities.formatDate(new Date(), 'Asia/Colombo', 'yyyy-MM'), used = 0;
  try { obwTable_('AIUsage').rows.forEach(function (r) { if (String(r.time).slice(0, 7) === month) used += Number(r.cost_usd) || 0; }); } catch (x) { /* none yet */ }
  return used;
}

function obwCallClaude_(model, system, content, purpose) {
  var res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-api-key': obwClaudeKey_(), 'anthropic-version': '2023-06-01' },
    payload: JSON.stringify({ model: model, max_tokens: 2500, system: system, messages: [{ role: 'user', content: content }] })
  });
  var body = JSON.parse(res.getContentText() || '{}');
  if (res.getResponseCode() !== 200) throw obwErr_('Claude could not read the document: ' + ((body.error && body.error.message) || res.getResponseCode()));
  var u = body.usage || {}, price = OBW_PRICES[model] || [2, 10];
  var cost = ((u.input_tokens || 0) * price[0] + (u.output_tokens || 0) * price[1]) / 1e6;
  var sh = obwSs_().getSheetByName('AIUsage');
  if (sh) sh.appendRow([obwNow_(), model, u.input_tokens || 0, u.output_tokens || 0, cost.toFixed(6), purpose]);
  return (body.content || []).map(function (c) { return c.text || ''; }).join('');
}

function obwParseJson_(text) {
  var a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a === -1 || b <= a) return null;
  try { return JSON.parse(text.slice(a, b + 1)); } catch (x) { return null; }
}

function obwCalendarLines_(settings) {
  var out = [], ids = String(settings.calendar_ids || '').split(',').map(function (s) { return s.trim(); }).filter(String);
  var start = new Date(Date.now() - 150 * 86400000), end = new Date(Date.now() + 30 * 86400000);
  ids.forEach(function (id) {
    try {
      var cal = CalendarApp.getCalendarById(id); if (!cal) return;
      cal.getEvents(start, end).forEach(function (ev) {
        out.push(Utilities.formatDate(ev.getStartTime(), 'Asia/Colombo', 'yyyy-MM-dd') + ' | ' + ev.getTitle());
      });
    } catch (x) { /* calendar not shared or no permission: skip */ }
  });
  out.sort();
  return out.slice(-250);
}

function obwBillContext_() {
  var settings = obwSettings_(), entries = obwTable_('Entries').rows, projects = obwTable_('Projects').rows;
  var payees = {}, history = [];
  entries.forEach(function (e) { if (e.payee) payees[e.payee] = 1; });
  entries.filter(function (e) { return e.kind === 'cost' && e.project; }).slice(-90).forEach(function (e) {
    history.push([e.date, e.payee, e.project, e.shoot, e.cost_type, e.amount, e.description].join(' | '));
  });
  return {
    settings: settings,
    projects: projects.map(function (p) { return [p.id, p.name, p.client, p.start, p.end || '-', p.status].join(' | '); }),
    payees: Object.keys(payees),
    history: history,
    calendar: obwCalendarLines_(settings),
    costTypes: Object.keys(obwCostMap_())
  };
}

function obwBillSystem_(ctx) {
  return [
    'You read supplier bills (invoices and receipts) for Offset Media (Pvt) Ltd, a photo and video production company in Sri Lanka. Amounts are LKR.',
    'Return ONLY one JSON object, no other text, with this shape:',
    '{"supplier": string (the name as printed), "payee": string (the matching name from KNOWN PAYEES if one fits, else the printed name),',
    ' "doc_number": string, "date": "YYYY-MM-DD", "total": number, "currency": "LKR",',
    ' "lines": [{"date": "YYYY-MM-DD" or "", "description": string, "amount": number, "cost_type": one of COST TYPES, "project": a project id like "P002" or "" for company overhead, "shoot": string, "reason": string}],',
    ' "confidence": "high" | "medium" | "low", "notes": string}',
    'Rules:',
    '- The lines must add up exactly to the total. Group the bill\'s items into one line per project (and per shoot day when the bill lists days).',
    '- Pick each line\'s project from the shoot calendar (what was shot on that date), the project dates, and how this supplier was split before (HISTORY). Rental houses like TG Camera bill per day.',
    '- If you cannot tell which project a line belongs to, leave project "" and say why in reason. Never invent a project id.',
    '- confidence is "low" if any amount, date or total is hard to read or the lines do not clearly map to projects.',
    '- Payee aliases: ' + (ctx.settings.payee_aliases || ''),
    '',
    'COST TYPES: ' + ctx.costTypes.join(', '),
    'PROJECTS (id | name | client | start | end | status):', ctx.projects.join('\n'),
    'KNOWN PAYEES: ' + ctx.payees.join('; '),
    'HISTORY of project costs (date | payee | project | shoot | cost type | amount | description):', ctx.history.join('\n'),
    'SHOOT CALENDAR (date | event):', ctx.calendar.join('\n') || '(none available)'
  ].join('\n');
}

function obwFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function obwFyLabel_(dateStr) {
  var d = dateStr ? new Date(dateStr + 'T00:00:00') : new Date(), y = d.getFullYear(), m = d.getMonth() + 1;
  var start = m >= 4 ? y : y - 1;
  return 'FY ' + start + '-' + String(start + 1).slice(2);
}

function obwBillsRoot_(settings, dateStr) {
  var root = DriveApp.getFolderById(settings.drive_root_id);
  return obwFolder_(obwFolder_(root, obwFyLabel_(dateStr)), 'Bills in');
}

/** Saves one uploaded bill to Drive, has Claude read it, and queues it for review. args[0] = {name, mime, data (base64)} */
function obwUploadBill_(user, args) {
  obwRequireAdmin_(user);
  var f = args[0] || {};
  if (!f.data) throw obwErr_('No file received.');
  if (String(f.data).length > 27000000) throw obwErr_('That file is too big (over 20 MB). Upload a smaller PDF or photo.');
  var mime = String(f.mime || '');
  if (!/^application\/pdf$|^image\/(jpeg|png|webp|gif)$/.test(mime)) throw obwErr_('Upload a PDF or a photo (JPG or PNG).');
  var settings = obwSettings_();
  var budget = Number(settings.claude_monthly_budget_usd) || 4;
  if (obwMonthSpend_() >= budget) throw obwErr_('This month\'s Claude budget (USD ' + budget + ') is used up. Raise claude_monthly_budget_usd in Settings to keep reading bills.');

  var blob = Utilities.newBlob(Utilities.base64Decode(f.data), mime, f.name || ('bill.' + (mime === 'application/pdf' ? 'pdf' : 'jpg')));
  var file = obwFolder_(obwBillsRoot_(settings, ''), '_To review').createFile(blob);

  var ctx = obwBillContext_(), system = obwBillSystem_(ctx);
  var doc = mime === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.data } }
    : { type: 'image', source: { type: 'base64', media_type: mime, data: f.data } };
  var content = [doc, { type: 'text', text: 'Read this bill and return the JSON.' }];
  var fast = settings.claude_model_fast || 'claude-haiku-5-5', strong = settings.claude_model_strong || 'claude-sonnet-5-5';

  var model = fast, s = obwParseJson_(obwCallClaude_(fast, system, content, 'read bill ' + file.getName()));
  if (!obwBillOk_(s) && obwMonthSpend_() < budget) {
    model = strong;
    var s2 = obwParseJson_(obwCallClaude_(strong, system, content, 'read bill (second opinion) ' + file.getName()));
    if (s2) s = s2;
  }
  s = s || { lines: [], confidence: 'low', notes: 'Claude could not read this document. Fill it in by hand.' };
  s.model = model;
  s.file_id = file.getId();
  s.file_url = file.getUrl();
  s.file_name = file.getName();
  s.mime = mime;
  s.matches = obwBillMatches_(s);

  var lock = obwLock_();
  try {
    var t = obwTable_('Approvals');
    var id = obwNextId_(t.rows, 'AP', 4), first = (s.lines && s.lines[0]) || {};
    var row = { id: id, bank_line: '', suggestion: obwSafeText_(JSON.stringify(s)), status: 'pending', created_at: obwNow_(), source: 'bill_upload',
      submitted_by: user.email, submitted_at: obwNow_(), kind: 'cost', date: obwSafeText_(s.date || ''), amount: isFinite(Number(s.total)) ? Number(s.total) : '', payee: obwSafeText_(s.payee || s.supplier || ''),
      description: obwSafeText_((s.doc_number ? s.doc_number + ' ' : '') + (first.description || '')), project: obwSafeText_(first.project || '') };
    t.sh.appendRow(obwRowArray_(t, row));
    row.suggestion = s;
    return row;
  } finally { lock.releaseLock(); }
}

function obwBillOk_(s) {
  if (!s || !s.lines || !s.lines.length || !isFinite(Number(s.total))) return false;
  var sum = 0; s.lines.forEach(function (l) { sum += Number(l.amount) || 0; });
  return Math.abs(sum - Number(s.total)) < 0.01 && s.confidence !== 'low';
}

/** Possible duplicates (same invoice number already booked) and bank payments this bill may belong to. */
function obwBillMatches_(s) {
  var entries = obwTable_('Entries').rows, out = { duplicates: [], payments: [] };
  var doc = String(s.doc_number || '').trim().toLowerCase(), total = Number(s.total) || 0;
  var word = String(s.payee || s.supplier || '').toLowerCase().split(/[\s(]/)[0];
  var bd = s.date ? new Date(s.date + 'T00:00:00').getTime() : 0;
  entries.forEach(function (e) {
    if (e.kind !== 'cost') return;
    var hay = (String(e.doc_number) + ' ' + String(e.doc_status) + ' ' + String(e.description) + ' ' + String(e.notes)).toLowerCase();
    if (doc && doc.length >= 3 && hay.indexOf(doc) !== -1) out.duplicates.push(e.id);
    var amt = Number(String(e.amount).replace(/,/g, '')) || 0;
    var ed = e.date ? new Date(e.date + 'T00:00:00').getTime() : 0;
    var near = !bd || !ed || (ed - bd > -5 * 86400000 && ed - bd < 45 * 86400000);
    var samePayee = word && String(e.payee).toLowerCase().indexOf(word) !== -1;
    if (!e.doc_url && near && total && Math.abs(amt - total) < 1 && (samePayee || !e.project)) out.payments.push(e.id);
  });
  out.payments = out.payments.slice(0, 5);
  return out;
}

/**
 * Approve or reject a bill Claude read.
 * args = [approvalId, 'approve' | 'reject', billPayload (same shape as obwSaveBill, for approve)]
 */
function obwDecideBill_(user, args) {
  obwRequireAdmin_(user);
  var id = String(args[0] || ''), decision = args[1], bill = args[2] || {};
  var t = obwTable_('Approvals'), a = null;
  for (var i = 0; i < t.rows.length; i++) if (String(t.rows[i].id) === id) { a = t.rows[i]; break; }
  if (!a) throw obwErr_('Review item ' + id + ' was not found. Refresh and try again.');
  if (a.status !== 'pending') throw obwErr_('This bill was already ' + a.status + '.');
  var s = {}; try { s = JSON.parse(a.suggestion); } catch (x) { /* keep empty */ }
  var settings = obwSettings_(), result = null, file = null;
  try { file = DriveApp.getFileById(s.file_id); } catch (x) { /* file gone */ }

  if (decision === 'approve') {
    bill.header = bill.header || {};
    if (file) { bill.header.doc_url = file.getUrl(); bill.header.doc_status = 'invoice'; }
    result = obwSaveBill_(user, [bill, 'Bill ' + (bill.header.doc_number || '') + ' approved from upload ' + id]);
    if (file) {
      try {
        var h = bill.header, first = (bill.lines && bill.lines[0]) || {};
        var typeFolder = { 'Equipment rental': 'Rentals', 'Crew / freelancer': 'Crew', 'Location & venue': 'Studios', 'Other': 'Props' }[first.cost_type] || 'Other';
        var supplier = String(h.payee || 'Supplier').replace(/[\\\/:*?"<>|]/g, '').trim();
        var dest = obwFolder_(obwFolder_(obwBillsRoot_(settings, h.date), typeFolder), supplier);
        var ext = (String(s.file_name || '').match(/\.[a-z0-9]+$/i) || ['.pdf'])[0];
        file.setName([h.date, supplier.replace(/\s+/g, ''), String(h.doc_number || 'nodoc').replace(/[\\\/:*?"<>|\s]/g, ''), Math.round(Number(bill.total) || 0)].join('_') + ext);
        file.moveTo(dest);
      } catch (x) { /* filing is best-effort; the entry still links the file */ }
    }
  } else if (decision === 'reject') {
    if (file) { try { file.moveTo(obwFolder_(obwBillsRoot_(settings, ''), '_Rejected')); } catch (x) { /* ignore */ } }
  } else throw obwErr_('Unknown decision.');

  var lock = obwLock_();
  try {
    t = obwTable_('Approvals');
    for (var j = 0; j < t.rows.length; j++) if (String(t.rows[j].id) === id) {
      var r = t.rows[j], next = obwStrip_(r, t.headers);
      next.status = decision === 'approve' ? 'approved' : 'rejected';
      next.decided_by = user.email; next.decided_at = obwNow_();
      if (result) { s.result = { bill_id: result.bill_id, entries: result.added.map(function (e) { return e.id; }) }; next.suggestion = JSON.stringify(s); }
      obwWriteCells_(t, r._row, next, ['status', 'decided_by', 'decided_at', 'suggestion']);
      obwAudit_(user, 'Approvals', id, 'status', 'pending', next.status, 'Bill review');
      break;
    }
  } finally { lock.releaseLock(); }
  return { id: id, status: decision === 'approve' ? 'approved' : 'rejected', bill: result };
}

/** Returns an uploaded bill's file (base64) for the review preview. Only files queued for review can be fetched. */
function obwBillFile_(user, args) {
  obwRequireAdmin_(user);
  var id = String(args[0] || ''), a = obwTable_('Approvals').rows.filter(function (r) { return String(r.id) === id && r.source === 'bill_upload'; })[0];
  if (!a) throw obwErr_('Review item not found.');
  var s = JSON.parse(a.suggestion || '{}'), file = DriveApp.getFileById(s.file_id), blob = file.getBlob();
  if (blob.getBytes().length > 15 * 1024 * 1024) return { url: file.getUrl(), mime: blob.getContentType(), data: '' };
  return { url: file.getUrl(), mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}


/* ================= Claude's weekly check and the in-app inbox ================= */

var OBW_INBOX_COLS = ['id', 'time', 'kind', 'title', 'body', 'issues', 'status', 'trigger'];
var OBW_ASSIGNABLE = ['Equipment rental', 'Crew / freelancer', 'Location & venue'];

function obwInboxTable_() {
  var ss = obwSs_(), sh = ss.getSheetByName('Inbox');
  if (!sh) { sh = ss.insertSheet('Inbox'); sh.getRange(1, 1, 1, OBW_INBOX_COLS.length).setValues([OBW_INBOX_COLS]); sh.setFrozenRows(1); }
  return obwTable_('Inbox');
}

function obwDismissed_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('OBW_DISMISSED') || '{}'); } catch (x) { return {}; }
}

function obwNameKey_(v) { return String(v == null ? '' : v).toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim(); }
function obwNum_(v) { var n = Number(String(v == null ? '' : v).replace(/,/g, '')); return isFinite(n) ? n : 0; }
function obwDays_(a, b) { return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000); }

/** The checks. Each issue: { key, severity: high|medium|low, title, detail, action: { type, id } } */
function obwAuditIssues_() {
  var today = Utilities.formatDate(new Date(), 'Asia/Colombo', 'yyyy-MM-dd');
  var st = obwSettings_(), E = obwTable_('Entries').rows, P = obwTable_('Projects').rows, I = obwTable_('Invoices').rows.filter(function (i) { return i.number; });
  var issues = [], money = function (n) { return Math.round(n).toLocaleString('en-US'); };
  function add(key, sev, title, detail, action) { issues.push({ key: key, severity: sev, title: title, detail: detail, action: action || null }); }
  var invByNo = {}; I.forEach(function (i) { invByNo[i.number] = i; });

  // 1. income lines that point at a missing invoice, or at an invoice for a different client
  var perInv = {};
  E.forEach(function (e) {
    if (e.kind !== 'income') return;
    // invoice numbers on the line: doc_number first, else the description (notes are not used: they quote rulebook text)
    var nos = String(e.doc_number || '').match(/INV-\d+/g) || String(e.description || '').match(/INV-\d+/g) || [];
    // rulebook notes like "D-INV INV-26052004/05/10" or "D-INV INV-26052040+41": one receipt for several invoices
    var dn = /^D-INV\s+(INV-\d{6})(\d{2})((?:[\/+]\d{2})+)/.exec(String(e.notes || ''));
    if (dn) { nos = [dn[1] + dn[2]].concat(dn[3].split(/[\/+]/).filter(String).map(function (x) { return dn[1] + x; })); }
    nos = nos.filter(function (n, k) { return nos.indexOf(n) === k; });
    if (!nos.length) return;
    if (nos.length > 1) { nos.forEach(function (n) { if (!perInv[n]) perInv[n] = []; perInv[n].multi = true; }); return; }   // one receipt paying several invoices: counts as income for each, no double-count check
    var no = nos[0], inv = invByNo[no];
    (perInv[no] = perInv[no] || []).push(e);
    if (!inv) add('inc-noinv-' + e.id, 'high', e.id + ' points at ' + no + ', which is not in Invoices', 'LKR ' + money(obwNum_(e.amount)) + ' from ' + e.payee + ' on ' + e.date + ' is counted as income, but there is no such invoice. If it was a test or a deleted invoice, delete this line.', { type: 'entry', id: e.id });
    else if (inv.client && e.payee && String(inv.client).trim() !== String(e.payee).trim() && inv.client.indexOf(e.payee) === -1 && e.payee.indexOf(inv.client) === -1)
      add('inc-client-' + e.id, 'high', e.id + ' says ' + no + ' is from ' + e.payee + ', but that invoice is billed to ' + inv.client, 'Two different documents may share one number. Check which is right and fix or delete the line.', { type: 'entry', id: e.id });
  });
  Object.keys(perInv).forEach(function (no) {
    var inv = invByNo[no]; if (!inv) return;
    var sum = perInv[no].reduce(function (t, e) { return t + obwNum_(e.amount); }, 0), due = obwNum_(inv.total);   // full total: advances are paid as their own receipts
    if (!perInv[no].multi && due > 0 && sum > due + 1) add('inc-double-' + no, 'high', 'Income for ' + no + ' is counted more than once', perInv[no].map(function (e) { return e.id; }).join(', ') + ' add up to LKR ' + money(sum) + ' but the invoice is LKR ' + money(due) + '.', { type: 'search', id: no });
  });

  // 1b. sent invoices with no income line (income would be understated)
  I.forEach(function (inv) {
    // cash basis (books rebuilt 2 Dec 2026): income is counted when the money arrives, so only paid or part-paid invoices need an income line
    if (!/^INV-/.test(inv.number) || (inv.status !== 'paid' && inv.status !== 'part paid') || obwLegacyInv_(inv)) return;
    if (!perInv[inv.number]) add('inv-noinc-' + inv.number, 'high', inv.number + ' (' + inv.client + ', LKR ' + money(obwNum_(inv.total)) + ') has no income line', 'The invoice exists but nothing in Entries counts it as income, so profit is understated. Add the income line (open the invoice and mark it sent, or add it in Entries).', { type: 'invoice', id: inv.number });
  });

  // 2. zero-amount lines
  E.forEach(function (e) { if ((e.kind === 'cost' || e.kind === 'income') && obwNum_(e.amount) === 0) add('zero-' + e.id, 'medium', e.id + ' has no amount', e.payee + ': ' + (e.description || '') + (e.notes ? ' (' + e.notes + ')' : ''), { type: 'entry', id: e.id }); });

  // 3. supplier costs with no project
  E.forEach(function (e) {
    if (e.kind === 'cost' && !e.project && e.allocation !== 'overhead' && e.business_line !== 'AI data' && (OBW_ASSIGNABLE.indexOf(e.cost_type) !== -1 || /^5/.test(String(e.account))))
      add('assign-' + e.id, 'medium', e.payee + ' LKR ' + money(obwNum_(e.amount)) + ' has no project', e.date + ' · ' + e.cost_type + '. Assign it, split it across projects, or mark it as overhead.', { type: 'split', id: e.id });
  });

  // 4. possible duplicates: the same payment or the same income recorded twice
  (function () {
    var alias = {};
    String(st.payee_aliases || '').split(';').forEach(function (pair) {
      var m = pair.split('='); if (m.length < 2) return;
      var canon = obwNameKey_(m[0]);
      m.slice(1).join('=').replace(/\(.*?\)/g, ' ').split(/[\/,]| and /).forEach(function (n) { var k = obwNameKey_(n); if (k) alias[k] = canon; });
      alias[canon] = canon;
    });
    function who(e) { var k = obwNameKey_(e.payee); return alias[k] || k; }
    function ride(e) { return /uber|pickme|pick me/i.test(String(e.payee) + ' ' + String(e.description)); }
    function invNo(e) { var m = /INV-\d+/.exec(String(e.description || '') + ' ' + String(e.doc_number || '')); return m ? m[0] : ''; }
    var L = E.filter(function (e) { return (e.kind === 'cost' || e.kind === 'income') && obwNum_(e.amount) >= 100 && /^\d{4}-\d{2}-\d{2}/.test(String(e.date)); })
      .sort(function (x, y) { return String(x.date).localeCompare(String(y.date)); });
    var bankNet = {}, bookedPerLine = {};
    try { obwTable_('BankLines').rows.forEach(function (bl) { if (bl.id) bankNet[bl.id] = Math.abs(obwNum_(bl.net || bl.amount)); }); } catch (x) { /* optional */ }
    L.forEach(function (e) { if (e.bank_line_id) bookedPerLine[e.bank_line_id] = (bookedPerLine[e.bank_line_id] || 0) + obwNum_(e.amount); });
    var seen = {}, found = 0;
    function pair(a, b, sev, why) {
      var ids = [a.id, b.id].sort(), k = 'dup-' + ids[0] + '-' + ids[1];
      if (seen[k] || found >= 40) return; seen[k] = 1; found++;
      issues.push({ key: k, severity: sev, kind: 'duplicate', title: 'Possible duplicate: ' + a.payee + ', LKR ' + money(obwNum_(a.amount)),
        detail: why, why: why, refs: [{ type: 'entry', id: a.id }, { type: 'entry', id: b.id }], action: { type: 'entry', id: b.id } });
    }
    for (var i = 0; i < L.length; i++) for (var j = i + 1; j < L.length; j++) {
      var a = L[i], b = L[j], gap = obwDays_(String(a.date).slice(0, 10), String(b.date).slice(0, 10));
      if (gap > 90) break;
      if (a.kind !== b.kind || (a.bill_id && a.bill_id === b.bill_id)) continue;
      var same = Math.abs(obwNum_(a.amount) - obwNum_(b.amount)) < 0.005;
      if (a.bank_line_id && a.bank_line_id === b.bank_line_id) {
        var bankAmt = bankNet[a.bank_line_id], booked = bookedPerLine[a.bank_line_id] || 0;
        if (bankAmt ? booked > bankAmt + 1 : same) pair(a, b, 'high', 'Both lines come from the same bank transaction' + (bankAmt ? ' of LKR ' + money(bankAmt) + ', but together the books count LKR ' + money(booked) + ' for it.' : ', so it looks counted twice.'));
        continue;
      }
      if (!same) continue;
      if (a.bank_line_id && b.bank_line_id) continue;   // two different bank transactions are two real payments (books rebuilt from the statement, 2 Dec 2026)
      var docA = String(a.doc_number || '').trim().toLowerCase(), docB = String(b.doc_number || '').trim().toLowerCase();
      if (docA.length >= 3 && docA === docB && who(a) === who(b)) { pair(a, b, 'high', 'Same supplier, same invoice number and same amount.'); continue; }
      if (a.kind === 'income') {
        var ia = invNo(a), ib = invNo(b);
        if (ia && ib && ia === ib) { pair(a, b, 'high', 'Both lines are income for ' + ia + '.'); continue; }
        if ((ia ? 1 : 0) + (ib ? 1 : 0) === 1 && gap <= 90 && (who(a) === who(b) || (a.project && a.project === b.project))) { pair(a, b, 'medium', 'One line is the invoice (' + (ia || ib) + ') and the other looks like its payment recorded as new income. An invoice and its payment should be one income line.'); continue; }
        continue;
      }
      if (ride(a) || ride(b)) continue;
      if (gap <= 3 && who(a) && who(a) === who(b)) { pair(a, b, 'medium', 'Same payee and same amount, ' + (gap === 0 ? 'on the same day.' : gap + ' day' + (gap === 1 ? '' : 's') + ' apart.')); continue; }
      var bankA = !!a.bank_line_id, bankB = !!b.bank_line_id;
      if (gap <= 45 && obwNum_(a.amount) >= 5000 && bankA !== bankB && (who(a) === who(b) || (a.project && a.project === b.project && a.cost_type === b.cost_type))) {
        pair(a, b, 'medium', 'One line came from the bank statement and the other was typed in or came from a bill, for the same amount. This is usually one payment recorded twice.'); continue; }
    }
  })();

  // 5. missing documents, grouped by payee (costs of 5,000+ older than 2 weeks)
  var miss = {};
  E.forEach(function (e) {
    if (e.kind !== 'cost' || e.doc_url || obwNum_(e.amount) < 5000 || obwDays_(e.date, today) < 14) return;
    var ds = String(e.doc_status || '').toLowerCase();
    if (ds && ds !== 'none' && ds !== 'bank line only') return;
    if (/^60[13]0$/.test(String(e.account))) return; // director pay, software: bank line is enough
    var m = miss[e.payee] = miss[e.payee] || { n: 0, amt: 0 }; m.n++; m.amt += obwNum_(e.amount);
  });
  Object.keys(miss).forEach(function (p) { add('doc-' + p, 'low', 'No invoice yet from ' + p, miss[p].n + ' line' + (miss[p].n === 1 ? '' : 's') + ', LKR ' + money(miss[p].amt) + '. Ask for the invoice, then upload it in Entries.', { type: 'search', id: p }); });

  // 6. overdue invoices
  I.forEach(function (inv) {
    if (['sent', 'part paid', 'overdue'].indexOf(inv.status) === -1 || obwLegacyInv_(inv)) return;
    var bal = obwNum_(inv.total) - obwNum_(inv.advance_applied) - obwNum_(inv.paid_amount);
    if (bal > 1 && inv.due && inv.due < today) add('late-' + inv.number, obwDays_(inv.due, today) > 14 ? 'high' : 'medium', inv.number + ' is ' + obwDays_(inv.due, today) + (obwDays_(inv.due, today) === 1 ? ' day' : ' days') + ' overdue', inv.client + ' owes LKR ' + money(bal) + ' (due ' + inv.due + '). Send a reminder or record the payment.', { type: 'invoice', id: inv.number });
  });

  // 7. projects over budget
  var BT = { 'Equipment rental': 'budget_equipment_rental', 'Crew / freelancer': 'budget_crew', 'Transport': 'budget_transport', 'Food': 'budget_food', 'Location & venue': 'budget_location', 'Other': 'budget_other' };
  P.forEach(function (p) {
    Object.keys(BT).forEach(function (ct) {
      var b = obwNum_(p[BT[ct]]); if (!b) return;
      var a = E.filter(function (e) { return e.kind === 'cost' && e.project === p.id && e.cost_type === ct; }).reduce(function (t, e) { return t + obwNum_(e.amount); }, 0);
      if (a > b * 1.0001) add('over-' + p.id + '-' + ct, 'medium', p.name + ': ' + ct + ' is over budget', 'Spent LKR ' + money(a) + ' against a budget of LKR ' + money(b) + '. Update the budget or check the costs.', { type: 'project', id: p.id });
    });
  });

  // 8. withholding tax: payments to one person in one month
  var wht = {}, alertAt = obwNum_(st.wht_alert) || 80000, limit = obwNum_(st.wht_threshold) || 100000;
  E.forEach(function (e) { if (e.kind === 'cost' && /^(5020|6020|6010)$/.test(String(e.account)) && !/joshua/i.test(e.payee)) { var k = e.payee + '|' + String(e.date).slice(0, 7); wht[k] = (wht[k] || 0) + obwNum_(e.amount); } });
  Object.keys(wht).forEach(function (k) {
    var v = wht[k], pp = k.split('|');
    if (v >= alertAt) add('wht-' + k, v > limit ? 'high' : 'low', pp[0] + ': LKR ' + money(v) + ' in ' + pp[1], v > limit ? 'Over LKR ' + money(limit) + ' in one month, so 5% WHT applies on the full amount. Check with the accountant.' : 'Close to the LKR ' + money(limit) + ' WHT limit for this month.', { type: 'search', id: pp[0] });
  });

  // 9. settings sanity
  var vat = String(st.vat_registered || '').toLowerCase();
  if (vat && ['yes', 'no', 'true', 'false'].indexOf(vat) === -1) add('set-vat', 'low', 'Settings: vat_registered says "' + st.vat_registered + '"', 'It should be yes or no. Fix it in the Settings tab.', { type: 'settings' });
  var maxInv = 0; I.forEach(function (x) { var m = /(\d+)$/.exec(x.number); if (m) maxInv = Math.max(maxInv, Number(m[1])); });
  var last = /(\d+)$/.exec(String(st.last_invoice_number || ''));
  if (last && Number(last[1]) < maxInv) add('set-invno', 'high', 'Invoice numbering is behind', 'Settings says the last invoice was ' + st.last_invoice_number + ', but Invoices already has a higher number. The next invoice could reuse a number.', { type: 'settings' });

  // 9b. bank details printed on invoices: alarm if they change (classic invoice-fraud trick)
  try {
    var bankNow = [st.bank_account_name, st.bank_account_number, st.bank_name, st.bank_branch, st.bank_details].map(function (x) { return String(x || '').trim(); }).join('|');
    var props = PropertiesService.getScriptProperties(), bankWas = props.getProperty('OBW_BANK_FINGERPRINT');
    if (!bankWas) props.setProperty('OBW_BANK_FINGERPRINT', bankNow);
    else if (bankWas !== bankNow) {
      var last4 = function (x) { var n = String(x).split('|')[1] || ''; return n ? '••••' + n.slice(-4) : '(blank)'; };
      add('bank-changed-' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bankNow)).slice(0, 12), 'high',
        'The bank details on your invoices changed', 'Account was ' + last4(bankWas) + ', now ' + last4(bankNow) + ' (Settings tab). If you did not make this change, fix it before sending any invoice. Dismiss only if the change is yours.', { type: 'settings' });
    }
  } catch (x) { /* never block the check */ }

  // 10. unpaid costs older than 30 days
  E.forEach(function (e) { if (e.kind === 'cost' && e.paid_status === 'unpaid' && obwNum_(e.amount) > 0 && obwDays_(e.date, today) > 30) add('unpaid-' + e.id, 'low', 'Unpaid for ' + obwDays_(e.date, today) + ' days: ' + e.payee + ' LKR ' + money(obwNum_(e.amount)), (e.description || '') + '. Pay it, or mark it paid if it already went out.', { type: 'entry', id: e.id }); });

  // 11. bank: unsorted lines and statement freshness
  try {
    var newLines = obwTable_('BankLines').rows.filter(function (b) { return b.id && String(b.status || 'new') === 'new'; }).length;
    if (newLines) add('bank-new', 'medium', newLines + ' bank line' + (newLines === 1 ? '' : 's') + ' not sorted yet', 'Open Bank and run the sorting so they turn into entries.', { type: 'bank' });
    var stm = obwTable_('Statements').rows.filter(function (x) { return x.id; }).map(function (x) { return String(x.to).slice(0, 10); }).sort();
    var lastTo = stm[stm.length - 1];
    if (lastTo && obwDays_(lastTo, today) > 9) add('bank-old', 'low', 'Latest bank statement ends ' + lastTo, 'Upload this week\'s HNB statement on the Bank page.', { type: 'bank' });
  } catch (x) { /* bank tabs optional */ }

  // 12. approvals waiting
  try {
    var A = obwTable_('Approvals').rows.filter(function (a) { return a.status === 'pending'; });
    var bills = A.filter(function (a) { return a.source === 'bill_upload'; }).length, other = A.length - bills;
    if (bills) add('rev-bills', 'medium', bills + ' bill' + (bills === 1 ? '' : 's') + ' read by Claude waiting for you', 'Review and approve them in Entries.', { type: 'review' });
    if (other) add('rev-queue', 'low', other + ' item' + (other === 1 ? '' : 's') + ' waiting in Approvals', 'From bank sorting or submissions.', { type: 'queue' });
  } catch (x) { /* optional */ }

  // 13. bank lines the matcher could not settle: money in with no invoice, or two records fitting equally
  try {
    var bm = obwBankCompute_().items, noMatchCosts = 0;
    bm.forEach(function (b) {
      var st = b.proposal.strength;
      if (st === 'strong') return;
      if (st === 'conflict') add('bankmatch-' + b.id, 'medium', 'Bank line needs a decision: ' + (b.payee || b.text.slice(0, 30)) + ', LKR ' + money(b.amount), b.proposal.why, { type: 'bank' });
      else if (b.direction === 'credit' && b.proposal.mode === 'income') add('bankmatch-' + b.id, 'medium', 'Money in with no matching invoice: ' + (b.payee || b.text.slice(0, 30)) + ', LKR ' + money(b.amount), 'Received ' + b.date + '. ' + b.proposal.why, { type: 'bank' });
      else if (b.direction === 'debit' && b.proposal.mode === 'new') noMatchCosts++;
    });
    if (noMatchCosts) add('bankmatch-costs', 'low', noMatchCosts + ' bank payment' + (noMatchCosts === 1 ? ' has' : 's have') + ' no cost in the books yet', 'Open Bank to check the suggested project and shoot for each, then approve to create the cost.', { type: 'bank' });
  } catch (x) { /* optional */ }

  var dis = obwDismissed_();
  issues = issues.filter(function (x) { return !dis[x.key]; });
  var rank = { high: 0, medium: 1, low: 2 };
  issues.sort(function (a, b) { return rank[a.severity] - rank[b.severity]; });
  return issues;
}

function obwAuditSummary_(issues) {
  var counts = { high: 0, medium: 0, low: 0 }; issues.forEach(function (x) { counts[x.severity]++; });
  var fallback = issues.length ? 'I found ' + issues.length + ' thing' + (issues.length === 1 ? '' : 's') + ' to look at (' + counts.high + ' urgent, ' + counts.medium + ' to fix, ' + counts.low + ' minor). Start with: ' + issues.slice(0, 3).map(function (x) { return x.title; }).join('; ') + '.' : 'Everything checks out. No issues found this week.';
  if (!issues.length) return fallback;
  try {
    var st = obwSettings_(), budget = Number(st.claude_monthly_budget_usd) || 4;
    if (obwMonthSpend_() >= budget) return fallback;
    var text = obwCallClaude_(st.claude_model_fast || 'claude-haiku-5-5',
      'You are the bookkeeping assistant inside Offset Books for Joshua, director of Offset Media (a Sri Lankan photo and video production company). Write him a short inbox message (at most 110 words, plain text, no headings, no bullet symbols) summarising this week\'s check of his books: what matters most and what to fix first. Be specific with numbers and names from the list. Do not invent anything not in the list.',
      [{ type: 'text', text: issues.slice(0, 60).map(function (x) { return '[' + x.severity + '] ' + x.title + ' - ' + x.detail; }).join('\n') }], 'weekly check summary');
    text = String(text || '').trim();
    return (text.length < 20 || /^[\[{]/.test(text)) ? fallback : text;
  } catch (x) { return fallback; }
}

function obwRunAuditCore_(trigger) {
  var issues = obwAuditIssues_(), body = obwAuditSummary_(issues);
  var counts = { high: 0, medium: 0, low: 0 }; issues.forEach(function (x) { counts[x.severity]++; });
  var title = issues.length ? 'Weekly check: ' + issues.length + ' to look at' + (counts.high ? ' (' + counts.high + ' urgent)' : '') : 'Weekly check: all clear';
  var lock = obwLock_();
  try {
    var t = obwInboxTable_();
    var msg = { id: obwNextId_(t.rows, 'M', 4), time: obwNow_(), kind: 'audit', title: obwSafeText_(title), body: obwSafeText_(body), issues: obwSafeText_(JSON.stringify(issues)), status: 'unread', trigger: trigger || 'manual' };
    t.sh.appendRow(obwRowArray_(t, msg));
    msg.issues = issues;
    return msg;
  } finally { lock.releaseLock(); }
}

function obwEnsureWeeklyTrigger_() {
  try {
    var has = ScriptApp.getProjectTriggers().some(function (tr) { return tr.getHandlerFunction() === 'obwWeeklyAudit'; });
    if (!has) ScriptApp.newTrigger('obwWeeklyAudit').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(9).create();
    return true;
  } catch (x) { return false; }
}

/** Runs every Monday at about 9am (Colombo) once set up. */
function obwWeeklyAudit() { obwRunAuditCore_('weekly'); }

function obwInbox_(user) {
  obwRequireAdmin_(user);
  var t = obwInboxTable_();
  var msgs = t.rows.filter(function (r) { return r.id; }).slice(-30).reverse().map(function (r) {
    var o = obwPublic_(r); try { o.issues = JSON.parse(r.issues || '[]'); } catch (x) { o.issues = []; } return o;
  });
  var dis = obwDismissed_();
  msgs.forEach(function (m) { m.issues = m.issues.filter(function (x) { return !dis[x.key]; }); });
  var trig = false; try { trig = ScriptApp.getProjectTriggers().some(function (tr) { return tr.getHandlerFunction() === 'obwWeeklyAudit'; }); } catch (x) { /* ignore */ }
  return { messages: msgs, weekly: trig };
}

function obwRunAudit_(user, args) {
  obwRequireAdmin_(user);
  var weekly = obwEnsureWeeklyTrigger_();
  var msg = obwRunAuditCore_(args[0] || 'manual');
  return { message: msg, weekly: weekly };
}

/** args = [messageId, 'read' | 'dismiss', issueKey] */
function obwInboxAction_(user, args) {
  obwRequireAdmin_(user);
  var id = String(args[0] || ''), action = args[1], key = args[2];
  if (action === 'dismiss' && key) {
    if (/^bank-changed-/.test(String(key))) {
      var st = obwSettings_();
      PropertiesService.getScriptProperties().setProperty('OBW_BANK_FINGERPRINT', [st.bank_account_name, st.bank_account_number, st.bank_name, st.bank_branch, st.bank_details].map(function (x) { return String(x || '').trim(); }).join('|'));
      obwAudit_(user, 'Settings', 'bank details', 'confirmed', '', 'Bank detail change confirmed by admin', 'Inbox');
      return { dismissed: key };
    }
    var dis = obwDismissed_(); dis[key] = obwNow_();
    PropertiesService.getScriptProperties().setProperty('OBW_DISMISSED', JSON.stringify(dis));
    return { dismissed: key };
  }
  if (action === 'undismiss' && key) {
    var dis2 = obwDismissed_(); delete dis2[key];
    PropertiesService.getScriptProperties().setProperty('OBW_DISMISSED', JSON.stringify(dis2));
    return { restored: key };
  }
  if (action === 'read') {
    var t = obwInboxTable_();
    for (var i = 0; i < t.rows.length; i++) if (String(t.rows[i].id) === id) { obwWriteCells_(t, t.rows[i]._row, { status: 'read' }, ['status']); return { id: id, status: 'read' }; }
    throw obwErr_('Message not found.');
  }
  throw obwErr_('Unknown action.');
}


/* ================= shoots (work days inside a project, each with its own budget) ================= */

var OBW_SHOOT_BUDGETS = ['budget_equipment_rental', 'budget_crew', 'budget_transport', 'budget_food', 'budget_location', 'budget_other'];
var OBW_SHOOT_COLS = ['id', 'project', 'name', 'date', 'status', 'fee', 'invoice_no'].concat(OBW_SHOOT_BUDGETS).concat(['notes', 'created_at']);
var OBW_SHOOT_NUM = { fee: 1, budget_equipment_rental: 1, budget_crew: 1, budget_transport: 1, budget_food: 1, budget_location: 1, budget_other: 1 };

function obwShootTable_() {
  var ss = obwSs_(), sh = ss.getSheetByName('Shoots');
  if (!sh) { sh = ss.insertSheet('Shoots'); sh.getRange(1, 1, 1, OBW_SHOOT_COLS.length).setValues([OBW_SHOOT_COLS]); sh.setFrozenRows(1); }
  var t = obwTable_('Shoots'); obwEnsureCols_(t, OBW_SHOOT_COLS); return t;
}
function obwShootClean_(f, v) {
  if (OBW_SHOOT_NUM[f]) { if (v === '' || v == null) return ''; var n = Number(String(v).replace(/,/g, '')); if (!isFinite(n)) throw obwErr_(f + ' must be a number.'); return Math.round(n * 100) / 100; }
  return v == null ? '' : obwSafeText_(String(v).trim());
}
function obwShootKey_(name) { return String(name || '').trim().toLowerCase(); }

/** All shoots (everyone can read; only the admin edits). */
function obwShoots_(user) {
  var t = obwShootTable_();
  return t.rows.filter(function (r) { return r.id; }).map(obwPublic_);
}

/** Adds (no id) or updates a shoot. Renaming a shoot also renames it on that project's cost lines. */
function obwSaveShoot_(user, args) {
  obwRequireAdmin_(user);
  var input = args[0] || {};
  var lock = obwLock_();
  try {
    var t = obwShootTable_(), ex = null;
    if (input.id) { ex = t.rows.filter(function (r) { return String(r.id) === String(input.id); })[0]; if (!ex) throw obwErr_('Shoot not found. Refresh and try again.'); }
    var next = ex ? obwStrip_(ex, t.headers) : { status: 'planned' };
    ['project', 'name', 'date', 'status', 'fee', 'invoice_no', 'notes'].concat(OBW_SHOOT_BUDGETS).forEach(function (f) { if (Object.prototype.hasOwnProperty.call(input, f)) next[f] = obwShootClean_(f, input[f]); });
    if (!next.project) throw obwErr_('A shoot needs a project.');
    if (!next.name) throw obwErr_('Give the shoot a name, e.g. Match day 1.');
    if (next.date && !/^\d{4}-\d{2}-\d{2}$/.test(next.date)) throw obwErr_('Date must be YYYY-MM-DD.');
    var clash = t.rows.some(function (r) { return r.id && String(r.id) !== String(next.id || '') && r.project === next.project && obwShootKey_(r.name) === obwShootKey_(next.name); });
    if (clash) throw obwErr_('This project already has a shoot called "' + next.name + '".');
    var renamed = [];
    if (ex) {
      var changes = t.headers.filter(function (h) { return String(ex[h] == null ? '' : ex[h]) !== String(next[h] == null ? '' : next[h]); });
      if (changes.length) { obwWriteCells_(t, ex._row, next, changes); changes.forEach(function (h) { obwAudit_(user, 'Shoots', next.id, h, ex[h], next[h], 'Edited in app'); }); }
      if (obwShootKey_(ex.name) !== obwShootKey_(next.name)) {
        var E = obwTable_('Entries');
        E.rows.forEach(function (e) {
          if (e.project === next.project && obwShootKey_(e.shoot) === obwShootKey_(ex.name)) {
            obwAssertOpen_(e.date);
            obwWriteCells_(E, e._row, { shoot: next.name }, ['shoot']);
            obwAudit_(user, 'Entries', e.id, 'shoot', e.shoot, next.name, 'Shoot renamed');
            renamed.push(e.id);
          }
        });
      }
    } else {
      next.id = obwNextId_(t.rows, 'S', 4); next.created_at = obwNow_();
      t.sh.appendRow(obwRowArray_(t, next));
      obwAudit_(user, 'Shoots', next.id, '(new row)', '', JSON.stringify(next), 'Added in app');
    }
    var out = { shoot: obwStrip_(next, t.headers), renamed: renamed, renamed_to: next.name };
  } finally { lock.releaseLock(); }
  out.project = obwSyncProject_(user, out.shoot.project);
  return out;
}

/** Deletes a shoot. Its cost lines keep their shoot name, so nothing in the books changes. */
function obwDeleteShoot_(user, args) {
  obwRequireAdmin_(user);
  var id = String(args[0] || ''), lock = obwLock_();
  try {
    var t = obwShootTable_(), r = t.rows.filter(function (x) { return String(x.id) === id; })[0];
    if (!r) throw obwErr_('Shoot not found.');
    obwAudit_(user, 'Shoots', id, '(deleted)', JSON.stringify(obwStrip_(r, t.headers)), '', 'Deleted in app');
    t.sh.deleteRow(r._row);
    var pid = r.project;
  } finally { lock.releaseLock(); }
  return { id: id, project: obwSyncProject_(user, pid) };
}

/**
 * Creates several shoots at once. args[0] = { project, shoots: [{ name, date, fee, budget_* }] }
 * Names already on the project are skipped.
 */
function obwPlanShoots_(user, args) {
  obwRequireAdmin_(user);
  var o = args[0] || {}, list = o.shoots || [];
  if (!o.project) throw obwErr_('Choose the project.');
  if (!list.length) throw obwErr_('Add at least one shoot.');
  if (list.length > 60) throw obwErr_('That is a lot of shoots. Add up to 60 at a time.');
  var lock = obwLock_();
  try {
    var t = obwShootTable_(), have = {}, out = [], num = Number(obwNextId_(t.rows, 'S', 4).slice(1)), rows = [];
    t.rows.forEach(function (r) { if (r.project === o.project) have[obwShootKey_(r.name)] = 1; });
    list.forEach(function (x) {
      var name = String(x.name || '').trim(); if (!name || have[obwShootKey_(name)]) return;
      have[obwShootKey_(name)] = 1;
      var s = { project: o.project, name: name, status: x.status || 'planned', created_at: obwNow_() };
      ['date', 'fee', 'invoice_no', 'notes'].concat(OBW_SHOOT_BUDGETS).forEach(function (f) { if (x[f] != null) s[f] = obwShootClean_(f, x[f]); });
      if (s.date && !/^\d{4}-\d{2}-\d{2}$/.test(s.date)) throw obwErr_('Date must be YYYY-MM-DD.');
      var id = String(num++); while (id.length < 4) id = '0' + id; s.id = 'S' + id;
      rows.push(obwRowArray_(t, s)); out.push(s);
    });
    if (rows.length) {
      t.sh.getRange(t.sh.getLastRow() + 1, 1, rows.length, t.headers.length).setValues(rows);
      out.forEach(function (s) { obwAudit_(user, 'Shoots', s.id, '(new row)', '', JSON.stringify(s), 'Planned in app'); });
    }
    var res = { shoots: out.map(function (s) { return obwStrip_(s, t.headers); }) };
  } finally { lock.releaseLock(); }
  res.project = obwSyncProject_(user, o.project);
  return res;
}

/**
 * Keeps the project in step with its shoots: agreed fee = total shoot income (linked invoice, else planned fee),
 * budget per cost type = total of shoot budgets. Only fields the shoots actually fill are changed.
 */
function obwSyncProject_(user, pid) {
  if (!pid) return null;
  var shoots = obwShootTable_().rows.filter(function (r) { return r.id && r.project === pid; });
  if (!shoots.length) return null;
  var inv = {}; obwTable_('Invoices').rows.forEach(function (i) { if (i.number) inv[i.number] = i; });
  var patch = { id: pid }, income = 0, any = false;
  shoots.forEach(function (r) { var i = inv[r.invoice_no]; income += i ? obwNum_(i.total) - obwNum_(i.advance_applied) : obwNum_(r.fee); });
  if (income > 0) { patch.agreed_fee = Math.round(income * 100) / 100; any = true; }
  var hasBudget = shoots.some(function (r) { return OBW_SHOOT_BUDGETS.some(function (f) { return obwNum_(r[f]); }); });
  if (hasBudget) {
    OBW_SHOOT_BUDGETS.forEach(function (f) { var sum = shoots.reduce(function (t, r) { return t + obwNum_(r[f]); }, 0); patch[f] = sum ? Math.round(sum * 100) / 100 : ''; });
    any = true;
  }
  return any ? obwSaveProject_(user, [patch, 'Updated from shoots']) : null;
}

/** Sets the project's budget (per cost type) to the total of its shoots' budgets. */
function obwShootsToBudget_(user, args) {
  obwRequireAdmin_(user);
  var pid = String(args[0] || '');
  var p = obwSyncProject_(user, pid);
  if (!p) throw obwErr_('This project has no shoots with amounts yet.');
  return { project: p };
}


/* ================= live updates: a cheap "has anything changed?" check ================= */

/**
 * Returns a change stamp built from the row counts of the tabs people write to, plus the last AuditLog line.
 * Every save in Code.gs and AppWrite.gs logs to AuditLog, so the stamp moves whenever anyone changes anything.
 * Reads only last-row numbers and one AuditLog row, so it is fast enough to call every few seconds.
 */
function obwPing_(user) {
  var ss = obwSs_(), tabs = ['AuditLog', 'Entries', 'Approvals', 'Invoices', 'Quotes', 'Projects', 'Clients', 'Shoots', 'Inbox', 'BankLines', 'Statements'];
  var parts = tabs.map(function (n) { var sh = ss.getSheetByName(n); return sh ? sh.getLastRow() : 0; });
  var last = null, al = ss.getSheetByName('AuditLog');
  if (al && al.getLastRow() > 1) {
    var v = al.getRange(al.getLastRow(), 1, 1, 8).getDisplayValues()[0];
    last = { time: v[0], user: v[1], tab: v[2], record: v[3], field: v[4], reason: v[7] };
  }
  return { rev: parts.join('.') + '|' + (last ? last.time + last.record + last.field : ''), last: last };
}


/* ================= bank matching: which invoice, bill or shoot does each bank line belong to? =================
 * Reads the bank lines waiting in Approvals (made by the statement import) and suggests, for each one:
 *   - the invoice it pays (credits), found from client, amount, invoice number and the invoice subject (e.g. "Next XV Match days"),
 *   - a cost already in the books it settles (debits), or a whole split bill that adds up to it,
 *   - otherwise a NEW entry, with a guessed client, project and shoot.
 * Nothing is written until the admin approves a card. Rules run first; Claude is asked about the uncertain ones.
 */

var OBW_STOP = { the: 1, and: 1, for: 1, from: 1, inv: 1, invoice: 1, payment: 1, pay: 1, ceft: 1, fund: 1, transfer: 1, inward: 1, outward: 1, pvt: 1, ltd: 1, limited: 1,
  part: 1, full: 1, balance: 1, advance: 1, bank: 1, ref: 1, lkr: 1, hnb: 1, online: 1, with: 1, shoot: 1, day: 1, days: 1, video: 1, photo: 1 };

function obwToks_(s) {
  var o = {};
  String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').forEach(function (w) { if (w.length >= 3 && !OBW_STOP[w] && !/^\d+$/.test(w)) o[w] = 1; });
  return o;
}
function obwShare_(a, b) { var w = []; for (var k in a) if (b[k]) w.push(k); return w; }

/** "Aaron = Brijesh P J E; ..." becomes { name key: canonical key }. Same people only; "a different person" notes are in brackets and ignored. */
function obwAliasMap_(settings) {
  var map = {};
  String((settings || {}).payee_aliases || '').split(';').forEach(function (part) {
    var bits = part.split('='); if (bits.length < 2) return;
    var canon = obwNameKey_(bits[0]); if (!canon) return;
    map[canon] = canon; map[canon.replace(/ /g, '')] = canon;
    var right = obwNameKey_(bits.slice(1).join('=')); if (right) { map[right] = canon; map[right.replace(/ /g, '')] = canon; }
  });
  return map;
}
/** True when the bank text contains any known name for this payee (from payee_aliases), e.g. "Brijesh P J E" for Aaron. */
function obwAliasInText_(payee, text, alias) {
  var canon = obwCanon_(payee, alias), t = obwNameKey_(text), tt = t.replace(/ /g, '');
  if (!canon || !t) return false;
  for (var k in alias) { if (alias[k] === canon && k.length >= 5 && (k.indexOf(' ') !== -1 ? t.indexOf(k) !== -1 : tt.indexOf(k) !== -1)) return true; }
  return false;
}
function obwCanon_(name, alias) { var k = obwNameKey_(name); return alias[k] || alias[k.replace(/ /g, '')] || k; }
/** 2 = same party, 1 = they share a distinctive word, 0 = no link. "Eventistry" and "Eventistry Sports Pvt Ltd" are only a 1. */
function obwParty_(a, b, alias) {
  var ka = obwCanon_(a, alias), kb = obwCanon_(b, alias);
  if (!ka || !kb) return 0;
  if (ka === kb) return 2;
  return obwShare_(obwToks_(a), obwToks_(b)).length ? 1 : 0;
}

function obwInvDue_(i) { return Math.round((obwNum_(i.total) - obwNum_(i.advance_applied)) * 100) / 100; }
function obwInvPaid_(i) { return i.status === 'paid' ? obwInvDue_(i) : obwNum_(i.paid_amount); }
function obwInvBal_(i) { return Math.round((obwInvDue_(i) - obwInvPaid_(i)) * 100) / 100; }
/** Old Zoho invoices added for the audit trail: before the app's books start, so never "owed" here. */
function obwLegacyInv_(i) { return /imported from zoho/i.test(String(i.notes || '')) && /before the app/i.test(String(i.notes || '')); }

function obwTryTable_(name) { try { return obwTable_(name).rows; } catch (x) { return []; } }

function obwBankCompute_() {
  var settings = obwSettings_(), alias = obwAliasMap_(settings);
  var apps = obwTryTable_('Approvals').filter(function (a) {
    return a.status === 'pending' && a.bank_line && a.source !== 'bill_upload' && ['cost', 'income', 'payment'].indexOf(a.kind) !== -1;
  });
  var out = { items: [], options: null };
  var invoices = obwTryTable_('Invoices').filter(function (i) { return i.number && i.status !== 'draft' && i.status !== 'paid' && obwInvBal_(i) > 0.005; });
  var entries = obwTryTable_('Entries').filter(function (e) { return e.id; });
  var projects = obwTryTable_('Projects').filter(function (p) { return p.id; });
  var shoots = obwTryTable_('Shoots').filter(function (s) { return s.id; });
  var clients = obwTryTable_('Clients').filter(function (c) { return c.name; });
  var pById = {}; projects.forEach(function (p) { pById[p.id] = p; });
  var shootByInv = {}; shoots.forEach(function (s) { if (s.invoice_no) shootByInv[s.invoice_no] = s; });
  out.options = {
    clients: clients.map(function (c) { return c.name; }).sort(),
    projects: projects.map(function (p) { return { id: p.id, name: p.name, client: p.client, status: p.status }; }),
    shoots: shoots.map(function (s) { return { id: s.id, project: s.project, name: s.name, date: s.date }; })
  };
  var usedByOthers = {};      // entry ids already linked to a bank line
  entries.forEach(function (e) { if (e.bank_line_id) usedByOthers[e.id] = e.bank_line_id; });
  obwAutoPick_.ctx = null;
  var zoho = obwTryTable_('Invoices').filter(function (i) { return i.number && obwLegacyInv_(i) && i.status === 'paid'; });
  var clientToks = clients.map(function (c) { return { name: c.name, t: obwToks_(c.name) }; });
  function clientsNamed(txt) { var tt = obwToks_(txt); return clientToks.filter(function (c) { return obwShare_(tt, c.t).length; }).map(function (c) { return c.name; }); }
  var rules = (typeof loadRules_ === 'function') ? loadRules_() : [], ctx = null;
  var groups = {};            // split bills: bill_id -> entries
  entries.forEach(function (e) { if (e.kind === 'cost' && e.bill_id) (groups[e.bill_id] = groups[e.bill_id] || []).push(e); });

  apps.forEach(function (a) {
    var amt = Math.abs(obwNum_(a.amount)), date = String(a.date || '').slice(0, 10), text = String(a.suggestion || a.description || '');
    var credit = a.kind !== 'cost', trusted = ((a.source === 'rule' && String(a.rule || '').trim()) || a.source === 'manual') ? String(a.payee || '') : '';
    // Only the bank's own text (and a payee set by a rule or a person) can say who this is. An AI guess must never count as "same client".
    var toks = obwToks_(text + ' ' + trusted), named = clientsNamed(text);
    var it = { id: a.id, bank_line: a.bank_line, date: date, amount: amt, direction: credit ? 'credit' : 'debit', text: text.slice(0, 160),
      kind: a.kind, payee: a.payee || '', description: a.description || '', cost_type: a.cost_type || '', project: a.project || '', shoot: a.shoot || '',
      client: '', reason: a.note || '', invoices: [], entries: [], proposal: null };

    if (credit) {
      invoices.forEach(function (i) {
        if (i.date && date && obwDays_(date, String(i.date).slice(0, 10)) > 7) return; // invoice written after this money arrived
        var bal = obwInvBal_(i), due = obwInvDue_(i), sc = 0, why = [], conflict = '';
        var num = String(i.number), digits = num.replace(/\D/g, '');
        if (digits.length >= 6 && text.indexOf(digits) !== -1) { sc += 60; why.push('the invoice number is in the bank text'); }
        if (Math.abs(bal - amt) < 0.5) { sc += 50; why.push('equals the balance'); }
        else if (Math.abs(due - amt) < 0.5) { sc += 40; why.push('equals the invoice total'); }
        else if (amt < bal) { sc += 8; why.push('a part payment'); }
        else conflict = 'More than the balance of ' + obwMoney_(bal);
        var pty = Math.max(trusted ? obwParty_(trusted, i.client, alias) : 0, obwParty_(text, i.client, alias) ? 1 : 0);
        var clientWords = obwShare_(toks, obwToks_(i.client));
        if (named.length && named.indexOf(i.client) === -1 && !clientWords.length && !(digits.length >= 6 && text.indexOf(digits) !== -1)) return; // the bank text names a different client
        if (pty === 2) { sc += 30; why.push('same client'); } else if (clientWords.length) { sc += 30; why.push('client name in the bank text'); }
        var subj = obwShare_(toks, obwToks_(i.subject)); if (subj.length) { sc += Math.min(24, subj.length * 12); why.push('subject mentions ' + subj.slice(0, 3).join(', ')); }
        var pr = pById[i.project], pw = pr ? obwShare_(toks, obwToks_(pr.name)) : []; if (pw.length) { sc += 8; why.push('project name matches'); }
        if (sc > 0 && !conflict) it.invoices.push({ number: i.number, client: i.client, subject: i.subject || '', project: i.project || '', balance: bal, total: due, date: i.date, due: i.due, score: sc, why: why.join(', '), legacy: obwLegacyInv_(i), shoot: (shootByInv[i.number] || {}).name || '' });
        else if (sc >= 70 && conflict) it.conflict = conflict + ' on ' + i.number;
      });
      it.invoices.sort(function (x, y) { return y.score - x.score; }); it.invoices = it.invoices.slice(0, 3);
    } else {
      entries.forEach(function (e) {
        if (e.kind !== 'cost' || usedByOthers[e.id] === a.bank_line) return;
        var ea = obwNum_(e.amount); if (Math.abs(ea - amt) >= 0.5) return;
        var sc = 50, why = ['same amount'];
        var pty = (trusted ? obwParty_(trusted, e.payee, alias) : 0) || (obwShare_(toks, obwToks_(e.payee)).length ? 1 : 0) || (obwAliasInText_(e.payee, text, alias) ? 2 : 0);
        if (pty === 2) { sc += 30; why.push('same payee'); } else if (pty === 1) { sc += 14; why.push('similar payee'); }
        var gap = e.date && date ? obwDays_(String(e.date).slice(0, 10), date) : 0;
        if (gap < -7 || gap > 120) return; // same amount months apart is not a match
        if (gap >= -3 && gap <= 90) { sc += 10; why.push(gap < 0 ? 'dated just after the payment' : 'entered ' + gap + ' days before'); }
        var already = e.paid_status === 'paid';
        if (already) why.push('already marked paid');
        if (usedByOthers[e.id]) { sc -= 80; why.push('linked to another bank line'); }
        if (sc >= 50) it.entries.push({ type: 'entry', ids: [e.id], id: e.id, date: String(e.date).slice(0, 10), payee: e.payee, amount: ea, project: e.project || '', shoot: e.shoot || '',
          description: e.description || '', paid: already, score: sc, why: why.join(', '), blocked: !!usedByOthers[e.id], gap: gap, named: pty > 0 });
      });
      Object.keys(groups).forEach(function (bid) {
        var g = groups[bid], sum = Math.round(g.reduce(function (t, e) { return t + obwNum_(e.amount); }, 0) * 100) / 100;
        if (g.length < 2 || Math.abs(sum - amt) >= 0.5 || g.some(function (e) { return usedByOthers[e.id]; })) return;
        var pty = (trusted ? obwParty_(trusted, g[0].payee, alias) : 0) || (obwAliasInText_(g[0].payee, text, alias) ? 2 : 0) || (obwShare_(toks, obwToks_(g[0].payee)).length ? 1 : 0), sc = 50 + (pty === 2 ? 30 : pty === 1 ? 14 : 0);
        it.entries.push({ type: 'group', ids: g.map(function (e) { return e.id; }), id: bid, date: String(g[0].date).slice(0, 10), payee: g[0].payee, amount: sum,
          project: g.map(function (e) { return e.project; }).filter(function (v, i, arr) { return v && arr.indexOf(v) === i; }).join(', '), shoot: '', description: 'Split bill over ' + g.length + ' lines',
          paid: g.every(function (e) { return e.paid_status === 'paid'; }), score: sc, why: 'a split bill whose lines add up to this payment' + (pty === 2 ? ', same payee' : (pty === 1 ? ', payee named in the bank text' : '')), blocked: false, named: pty > 0 });
      });
      it.entries.sort(function (x, y) { return y.score - x.score; }); it.entries = it.entries.slice(0, 3);
    }

    // proposal
    var cands = credit ? it.invoices : it.entries, best = cands[0], second = cands[1];
    var strong = best && best.score >= 80 && !best.blocked && (!second || best.score - second.score >= 15);
    var p = { mode: '', ref: '', client: '', project: a.project || '', shoot: a.shoot || '', payee: a.payee || '', cost_type: a.cost_type || '', description: a.description || '', why: '', strength: 'none', source: 'rules' };
    if (best && (strong || best.score >= 60)) {
      p.strength = strong ? 'strong' : 'maybe';
      if (credit) {
        p.mode = 'invoice'; p.ref = best.number; p.client = best.client; p.project = best.project || p.project; p.shoot = best.shoot || p.shoot; p.payee = best.client;
        p.why = 'Matches ' + best.number + (best.subject ? ' "' + best.subject + '"' : '') + ': ' + best.why + '.';
      } else {
        p.mode = best.type; p.ref = best.ids.join(','); p.project = best.project && best.type === 'entry' ? best.project : p.project; p.shoot = best.shoot || p.shoot; p.payee = best.payee;
        p.why = (best.paid ? 'Already in your books as ' : 'Looks like ') + (best.type === 'group' ? 'split bill ' + best.id : best.id) + ' (' + best.payee + ', LKR ' + obwMoney_(best.amount) + '): ' + best.why + '.';
      }
    } else {
      p.mode = credit ? 'income' : 'new'; p.why = (credit ? 'No open invoice fits this amount and client, so this would be a new income line.' : 'Nothing in your books fits, so this would be a new cost line.');
    }
    // client / project / shoot guesses for new lines
    if (p.mode === 'new' || p.mode === 'income') {
      if (!p.project) {
        var byShoot = shoots.filter(function (s) { return s.date && date && Math.abs(obwDays_(String(s.date).slice(0, 10), date)) <= 2; });
        var projs = {}; byShoot.forEach(function (s) { projs[s.project] = 1; });
        if (Object.keys(projs).length === 1) { p.project = Object.keys(projs)[0]; p.why += ' A shoot was on or near ' + date + '.'; }
      }
      var pr0 = pById[p.project];
      if (!p.project && credit) {
        var cm = clients.filter(function (c) { return obwParty_(p.payee, c.name, alias) === 2 || obwShare_(toks, obwToks_(c.name)).length; });
        if (cm.length === 1) { p.client = cm[0].name; var open = projects.filter(function (x) { return x.client === p.client && ['Closed', 'Cancelled'].indexOf(x.status) === -1; }); if (open.length === 1) p.project = open[0].id; }
      }
      if (pr0 || p.project) { pr0 = pById[p.project]; if (pr0 && !p.client) p.client = pr0.client || ''; }
      if (p.project && !p.shoot) {
        var ps = shoots.filter(function (s) { return s.project === p.project; });
        var sm = ps.filter(function (s) { return obwShare_(toks, obwToks_(s.name)).length || (s.date && date && Math.abs(obwDays_(String(s.date).slice(0, 10), date)) <= 2); });
        if (sm.length === 1) p.shoot = sm[0].name;
      }
      if (credit && !p.payee && p.client) p.payee = p.client;
    }
    if (it.conflict && p.strength !== 'strong') { p.strength = 'conflict'; p.why += ' ' + it.conflict + '.'; }
    if (cands.length > 1 && !strong && cands[0].score >= 60 && cands[1].score >= 60) { p.strength = 'conflict'; p.why += ' Two records fit about equally well.'; }
    it.proposal = p;
    if (credit) {
      it.zoho = zoho.filter(function (i) {
        var d = String(i.date || '').slice(0, 10), digits = String(i.number).replace(/\D/g, '');
        if (d && date && obwDays_(date, d) > 7) return false;
        var byNo = digits.length >= 6 && text.replace(/\D/g, '').indexOf(digits) !== -1;
        var amtOk = Math.abs(obwInvDue_(i) - amt) < 0.5 || Math.abs(obwNum_(i.total) - amt) < 0.5;
        var who = obwShare_(obwToks_(text), obwToks_(i.client)).length || obwAliasInText_(i.client, text, alias);
        return byNo || (amtOk && who);
      }).map(function (i) { return i.number; });
    }
    it.auto = /automatic filing undone/.test(String(a.reason || '')) ? null : obwAutoPick_(it, a, credit, text, toks, entries, usedByOthers, alias, rules, function () { return ctx || (ctx = (typeof sortContext_ === 'function') ? sortContext_() : null); });
    out.items.push(it);
  });
  return out;
}

/**
 * Lines that need no decision: already in the books, an invoice the bank text clearly names, or a fixed sorting rule
 * (bank charges, PickMe, Uber, Zoho...). Returns { mode, ref, c, why, kind } or null. Only certain cases qualify.
 */
function obwAutoPick_(it, a, credit, text, toks, entries, usedByOthers, alias, rules, getCtx) {
  function refCtx() { return obwAutoPick_.ctx || (obwAutoPick_.ctx = { projects: obwTryTable_('Projects').filter(function (p) { return p.id; }), payees: Object.keys(entries.reduce(function (o, e) { if (e.payee) o[e.payee] = 1; return o; }, {})) }); }
  var amt = it.amount, date = it.date;
  if (credit && it.zoho && it.zoho.length === 1 && !(it.invoices[0] && it.invoices[0].score >= 80))
    return { kind: 'zoho', mode: 'zoho', ref: it.zoho[0], why: 'Payment for ' + it.zoho[0] + ', paid in Zoho before the app\'s books start: nothing new to book' };
  if (!credit) {
    var near = it.entries.filter(function (x) { return x.type === 'entry' && !x.blocked && x.gap >= -7 && x.gap <= 45; });
    var namedNear = near.filter(function (x) { return x.named; });
    // the bank text names exactly one of the costs with this amount, or there is only one such cost at all
    var pick = namedNear.length === 1 ? namedNear[0] : (near.length === 1 && it.entries.length === 1 ? near[0] : null);
    if (pick) return { kind: 'books', mode: 'entry', ref: pick.id, why: 'Already in your books as ' + pick.id + ' (' + pick.payee + ')' };
    var g = it.entries.filter(function (x) { return x.type === 'group'; });
    if (g.length === 1 && it.entries.length === 1 && g[0].named) return { kind: 'books', mode: 'group', ref: g[0].ids.join(','), why: 'Already in your books as split bill ' + g[0].id };
  } else {
    var best = it.invoices[0];
    if (best && !best.legacy && !it.conflict) {
      var digits = String(best.number).replace(/\D/g, ''), byNumber = digits.length >= 6 && text.indexOf(digits) !== -1;
      var exact = Math.abs(best.balance - amt) < 0.5, others = it.invoices.filter(function (x) { return Math.abs(x.balance - amt) < 0.5; }).length;
      if ((byNumber && amt <= best.balance + 0.005) || (exact && others === 1 && /client name in the bank text|same client/.test(best.why)))
        return { kind: 'invoice', mode: 'invoice', ref: best.number, why: 'Pays ' + best.number + ' (' + best.client + ')' + (byNumber ? ': the invoice number is in the bank text' : ': same amount and the client is named') };
    }
    // income already recorded and paid, just not linked to the bank yet
    var inc = entries.filter(function (e) {
      if (e.kind !== 'income' || usedByOthers[e.id] || Math.abs(obwNum_(e.amount) - amt) >= 0.5) return false;
      var d = String(e.paid_date || e.date || '').slice(0, 10), gap = d ? Math.abs(obwDays_(d, date)) : 999;
      return e.paid_status === 'paid' && gap <= 45 && obwShare_(toks, obwToks_(e.payee)).length;
    });
    if (inc.length === 1) return { kind: 'books', mode: 'link', ref: inc[0].id, why: 'Already in your books as ' + inc[0].id + ' (' + inc[0].payee + ')' };
  }
  // Offset Media payment reference typed when paying (CR_SHALLUM_P014 ...): the most reliable signal there is
  if (!credit) {
    var rp = obwRefParse_(text, refCtx().projects, refCtx().payees, alias);
    if (rp && rp.ok) return { kind: 'ref', mode: 'new', ref: '', why: 'Payment reference ' + String(text).split('/')[0].replace(/\s+/g, '') + ': ' + rp.description + (rp.project ? ' (' + rp.project + ')' : ''),
      c: { payee: rp.payee, cost_type: rp.cost_type, account: rp.account, business_line: '', project: rp.project, description: rp.description, doc: rp.doc } };
  }
  // fixed sorting rules (never guesses): only when the rule settles everything, including the project
  if (rules.length && typeof findRule_ === 'function' && typeof proposalFromRule_ === 'function') {
    var line = { id: a.bank_line, date: date, description: text, amount: credit ? amt : -amt };
    var m = findRule_(rules, line), ctx = m ? getCtx() : null;
    var p = (m && ctx) ? proposalFromRule_(line, m, ctx) : null;
    if (p && p.confidence === 'high' && p.kind !== 'payment') {
      return { kind: 'rule', mode: credit ? 'income' : 'new', ref: '', why: (p.description || p.payee || 'Sorting rule') + (p.project ? ' (' + p.project + ')' : '') + ': ' + p.reason,
        c: { payee: p.payee, cost_type: p.cost_type, account: p.account, business_line: p.business_line, project: p.project, description: p.description || p.payee, doc: p.doc } };
    }
  }
  return null;
}

/**
 * Offset Media's payment reference: TYPE_WHO_PROJECT[_Dn], e.g. CR_SHALLUM_P014, RN_TG_P014, DS_NOV, AH_NOV, PC_OFFICE.
 * Also the older codes already in use (DIR_SAL, SALAHRON / AHRONSAL / PROFESSIONAL_FEE_AHRON, PETTYCASH).
 * Returns { payee, cost_type, account, project, description, doc, ok } or null. ok is false when a project number is given but not found.
 */
var OBW_REF_TYPES_ = {
  CR: ['Crew / freelancer', '', 'Crew'], RN: ['Equipment rental', '', 'Equipment rental'], LC: ['Location & venue', '', 'Location'], PR: ['Other', '', 'Props'],
  TR: ['Transport', '', 'Transport'], FD: ['Food', '', 'Food'], SW: ['Other', '6030', 'Software / subscription'], BL: ['Other', '6040', 'Office bill'],
  AH: ['Crew / freelancer', '6020', 'Ahron monthly fee', 'Triple A Production'], DS: ['Staff & salaries', '6010', 'Director salary', 'Joshua (director salary)'],
  DL: ['Other', '1400', 'Director loan', 'Joshua (director loan)'], PC: ['Other', '', 'Petty cash', 'Petty cash']
};
function obwRefParse_(text, projects, payees, alias) {
  var head = String(text || '').toUpperCase().replace(/\s+/g, '').split('/')[0];
  var m = /^(CR|RN|LC|PR|TR|FD|SW|BL|AH|DS|DL|PC)_([A-Z0-9&.-]+)?(?:_(P\d{2,4}|OFFICE))?(?:_D(\d{1,2}))?$/.exec(head);
  if (!m) {
    if (/^DIR_?SAL/.test(head)) m = [head, 'DS', '', '', ''];
    else if (/^(SAL_?AHRON|AHRON_?SAL|PROFESSIONAL_?FEE_?AHRON)/.test(head)) m = [head, 'AH', '', '', ''];
    else if (/^PETTY_?CASH/.test(head)) m = [head, 'PC', '', '', ''];
    else return null;
  }
  var t = OBW_REF_TYPES_[m[1]], who = m[2] || '', proj = m[3] || '', day = m[4] || '';
  // WHO may be a month (DS_NOV) or a project (FD_P014) rather than a person
  if (/^P\d{2,4}$/.test(who) && !proj) { proj = who; who = ''; }
  var month = /^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)$/.test(who);
  var project = '', ok = true;
  if (proj && proj !== 'OFFICE') { var hit = projects.filter(function (p) { return String(p.id).toUpperCase() === proj; })[0]; if (hit) project = hit.id; else ok = false; }
  var payee = t[3] || '';
  if (!payee && who && !month) {
    var known = payees.filter(function (n) { return obwParty_(n, who, alias) === 2 || obwNameKey_(n).replace(/ /g, '') === who.toLowerCase(); })[0];
    payee = known || (who.charAt(0) + who.slice(1).toLowerCase());
  }
  if (!payee) payee = t[2];
  var desc = t[2] + (month ? ' ' + who.charAt(0) + who.slice(1).toLowerCase() : '') + (day ? ', day ' + Number(day) : '');
  return { payee: payee, cost_type: t[0], account: t[1], project: project, description: desc, doc: 'bank line only', ok: ok, code: m[1] };
}

/** Files up to 25 lines that need no decision. The screen calls it again until nothing is left. Every one can be undone. */
/** Settings switch: pause (args[0] true) or resume auto-filing and Claude sorting. */
function obwSetPause_(user, args) {
  obwRequireAdmin_(user);
  var on = !!(args && args[0]);
  setSetting_('auto_file_off', on ? 'yes' : 'no');
  setSetting_('claude_off', on ? 'yes' : 'no');
  obwAudit_(user, 'Settings', 'auto_file_off', 'value', on ? 'no' : 'yes', on ? 'yes' : 'no', on ? 'Paused auto-filing and Claude sorting' : 'Resumed auto-filing and Claude sorting');
  return { paused: on };
}

function obwBankAuto_(user, args) {
  obwRequireAdmin_(user);
  if (String(obwSettings_().auto_file_off || '').toLowerCase() === 'yes') return { done: 0, remaining: 0, failed: [], paused: true };
  obwEnsureRules_();
  var started = Date.now(), r = obwBankCompute_(), todo = r.items.filter(function (it) { return it.auto; }), done = [], failed = [];
  var et = obwTable_('Entries'), byId = {}; et.rows.forEach(function (e) { byId[String(e.id)] = e; });
  for (var i = 0; i < todo.length && done.length < 25 && Date.now() - started < 240000; i++) {
    var it = todo[i], au = it.auto, before = {};
    String(au.ref || '').split(',').forEach(function (eid) { var e = byId[eid]; if (e) before[eid] = { paid_status: e.paid_status, paid_amount: e.paid_amount, paid_date: e.paid_date, payment_method: e.payment_method, bank_line_id: e.bank_line_id }; });
    try {
      var c = au.c || {}, res; c.mode = au.mode; c.ref = au.ref;
      if (au.mode === 'zoho') { obwAsUser_(user, function () { return rejectItem(it.id, 'Paid on ' + au.ref + ' (Zoho, before the app\'s books)'); }); res = { ref: au.ref }; }
      else res = obwBankApply_(user, [it.id, c]);
      var t = obwTable_('Approvals'); obwEnsureCols_(t, ['reason']); t = obwTable_('Approvals');
      var row = t.rows.filter(function (x) { return String(x.id) === String(it.id); })[0];
      if (row) obwWriteCells_(t, row._row, { decided_by: 'auto: ' + user.email, reason: JSON.stringify({ auto: au.kind, why: au.why, mode: au.mode, ref: res.ref, before: before }) }, ['decided_by', 'reason']);
      done.push({ id: it.id, kind: au.kind, why: au.why });
    } catch (e) { failed.push(it.id + ': ' + String(e.message || e)); it.auto = null; }
  }
  return { done: done.length, remaining: Math.max(0, todo.length - done.length - failed.length), failed: failed.slice(0, 5) };
}

/** Puts an automatically filed line back on the review list, undoing what was booked. */
function obwBankUndo_(user, args) {
  obwRequireAdmin_(user);
  var id = String(args[0] || ''), t = obwTable_('Approvals'), a = t.rows.filter(function (x) { return String(x.id) === id; })[0];
  if (!a || (a.status !== 'approved' && a.status !== 'rejected') || String(a.decided_by || '').indexOf('auto') !== 0) throw obwErr_('Only lines that were filed automatically can be undone here.');
  var info = {}; try { info = JSON.parse(a.reason || '{}'); } catch (x) { /* old row */ }
  obwAssertOpen_(String(a.date).slice(0, 10));
  if (info.mode === 'zoho') {
    /* nothing was booked: only the line goes back */
  } else if (info.mode === 'new' || info.mode === 'income') {
    obwDeleteEntry_(user, [info.ref, 'Undo automatic filing of bank line ' + a.bank_line]);
  } else if (info.mode === 'invoice') {
    var inv = obwTryTable_('Invoices').filter(function (i) { return String(i.number) === String(info.ref); })[0], pays = [];
    try { pays = JSON.parse(inv && inv.payments || '[]'); } catch (x) { pays = []; }
    var last = pays[pays.length - 1];
    if (!last || Math.abs(obwNum_(last.amount) - Math.abs(obwNum_(a.amount))) > 0.005 || String(last.date).slice(0, 10) !== String(a.date).slice(0, 10)) throw obwErr_('A later payment was recorded on ' + info.ref + '. Undo it from the invoice page.');
    obwAsUser_(user, function () { return undoLastPayment(info.ref); });
  } else {
    var lock = obwLock_();
    try {
      var et = obwTable_('Entries');
      Object.keys(info.before || {}).forEach(function (eid) {
        var r = et.rows.filter(function (x) { return String(x.id) === eid; })[0]; if (!r) return;
        var b = info.before[eid], f = ['paid_status', 'paid_amount', 'paid_date', 'payment_method', 'bank_line_id'];
        obwWriteCells_(et, r._row, b, f);
        obwAudit_(user, 'Entries', eid, 'bank_line_id', r.bank_line_id, b.bank_line_id, 'Undo automatic match to ' + a.bank_line);
      });
    } finally { lock.releaseLock(); }
  }
  var lock2 = obwLock_();
  try {
    t = obwTable_('Approvals'); var cur = t.rows.filter(function (x) { return String(x.id) === id; })[0];
    obwWriteCells_(t, cur._row, { status: 'pending', decided_by: '', decided_at: '', entry_id: '', reason: 'kept for review (automatic filing undone)' }, ['status', 'decided_by', 'decided_at', 'entry_id', 'reason']);
    obwAudit_(user, 'Approvals', id, 'status', a.status, 'pending', 'Automatic filing undone');
    var bt = obwTryTableObj_('BankLines'), bl = bt && bt.rows.filter(function (x) { return String(x.id) === String(a.bank_line); })[0];
    if (bl) obwWriteCells_(bt, bl._row, { status: 'queued', matched_entry: '' }, ['status', 'matched_entry']);
  } finally { lock2.releaseLock(); }
  return { id: id, undone: true };
}

/** Rules Josh asked for on 23 Nov: PickMe Food is food, and every HNB charge line is a bank charge. Added once, never changed after. */
function obwEnsureRules_() {
  var t = obwTryTableObj_('Rules'); if (!t || typeof sqz_ !== 'function') return;
  var have = {}; t.rows.forEach(function (r) { have[sqz_(r.match)] = 1; });
  var add = [
    [25, 'ECOM/PICKMEFOOD', 'kind=cost; dir=debit; type=Food; payee=PickMe Food; day=shoot; doc=bank line only'],
    [41, 'TXB_?CHG', 'kind=cost; dir=debit; type=Other; account=7010; payee=HNB; desc=Bank charge; doc=bank line only'],
    [42, '^CHBKCHARGE', 'kind=cost; dir=debit; type=Other; account=7010; payee=HNB; desc=Cheque book charge; doc=bank line only'],
    [43, '^FTCHRG', 'kind=cost; dir=debit; type=Other; account=7010; payee=HNB; desc=Transfer charge; doc=bank line only']
  ].filter(function (r) { return !have[sqz_(r[1])]; });
  if (!add.length) return;
  var today = Utilities.formatDate(new Date(), 'Asia/Colombo', 'yyyy-MM-dd');
  t.sh.getRange(t.sh.getLastRow() + 1, 1, add.length, t.headers.length).setValues(add.map(function (r) {
    var o = { order: r[0], match: r[1], action: r[2], active: 'yes', added: today }; return t.headers.map(function (h) { return o[h] == null ? '' : o[h]; });
  }));
}
function obwMoney_(n) { return (Math.round(Number(n) * 100) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

/** What the Banking page shows. Claude's earlier answers (kept 6 hours) are layered on top of the rule-based suggestions. */
function obwBankSuggest_(user) {
  obwRequireAdmin_(user);
  var r = obwBankCompute_(), cache = CacheService.getScriptCache();
  r.items.forEach(function (it) {
    var raw = null; try { raw = cache.get('obwbk-' + it.id + '-' + it.amount); } catch (x) { /* no cache */ }
    if (!raw) return;
    var c; try { c = JSON.parse(raw); } catch (x) { return; }
    if (c && c.proposal) { it.proposal = c.proposal; it.claude = true; }
  });
  // what was filed automatically in the last 30 days, newest first, so each can be checked or undone
  var since = Utilities.formatDate(new Date(Date.now() - 30 * 86400000), 'Asia/Colombo', 'yyyy-MM-dd');
  r.autoDone = obwTryTable_('Approvals').filter(function (a) { return (a.status === 'approved' || a.status === 'rejected') && String(a.decided_by || '').indexOf('auto') === 0 && String(a.decided_at || '').slice(0, 10) >= since; })
    .map(function (a) { var info = {}; try { info = JSON.parse(a.reason || '{}'); } catch (x) { /* */ }
      return { id: a.id, date: String(a.date).slice(0, 10), amount: Math.abs(obwNum_(a.amount)), direction: a.kind === 'cost' ? 'debit' : 'credit', text: String(a.suggestion || a.description || '').slice(0, 90), why: info.why || '', kind: info.auto || 'books' }; })
    .sort(function (x, y) { return y.date.localeCompare(x.date); }).slice(0, 400);
  return r;
}

function obwParseArr_(text) {
  var a = text.indexOf('['), b = text.lastIndexOf(']');
  if (a === -1 || b <= a) return [];
  try { return JSON.parse(text.slice(a, b + 1)); } catch (x) { return []; }
}

/**
 * Asks Claude to judge the lines the rules could not settle. args = [ [approvalIds] ] (up to 12).
 * Claude gets the open invoices (with subjects), unpaid costs, projects, shoots, clients and the calendar for context.
 * It can only choose records that exist; every answer is a suggestion the admin still approves.
 */
function obwBankAsk_(user, args) {
  obwRequireAdmin_(user);
  var settings = obwSettings_(), budget = Number(settings.claude_monthly_budget_usd) || 4;
  if (String(settings.claude_off || '').toLowerCase() === 'yes') return { asked: 0, results: {}, off: true };
  if (obwMonthSpend_() >= budget) throw obwErr_('This month\'s Claude budget (USD ' + budget + ') is used up. Raise claude_monthly_budget_usd in Settings.');
  var want = {}; (args[0] || []).slice(0, 12).forEach(function (id) { want[String(id)] = 1; });
  var comp = obwBankCompute_(), items = comp.items.filter(function (i) { return want[i.id]; });
  if (!items.length) return { asked: 0, results: {} };
  var invoices = obwTryTable_('Invoices').filter(function (i) { return i.number && i.status !== 'draft' && i.status !== 'paid' && obwInvBal_(i) > 0.005; });
  var entries = obwTryTable_('Entries').filter(function (e) { return e.kind === 'cost' && !e.bank_line_id && e.id; }).slice(-160);
  var shoots = comp.options.shoots, projects = comp.options.projects.filter(function (p) { return ['Closed', 'Cancelled'].indexOf(p.status) === -1; });
  var snap = {
    today: Utilities.formatDate(new Date(), 'Asia/Colombo', 'yyyy-MM-dd'),
    open_invoices: invoices.slice(0, 80).map(function (i) { return { number: i.number, client: i.client, subject: i.subject || '', project: i.project || '', balance: obwInvBal_(i), date: i.date }; }),
    costs_without_bank_line: entries.map(function (e) { return { id: e.id, date: String(e.date).slice(0, 10), payee: e.payee, amount: obwNum_(e.amount), project: e.project || '', shoot: e.shoot || '', paid: e.paid_status === 'paid', description: String(e.description || '').slice(0, 60), bill_id: e.bill_id || '' }; }),
    projects: projects, shoots: shoots, clients: comp.options.clients,
    calendar: obwCalendarLines_(settings).slice(-80),
    payee_aliases: String(settings.payee_aliases || ''),
    lines: items.map(function (i) { return { id: i.id, date: i.date, direction: i.direction, amount: i.amount, bank_text: i.text, rule_guess: { mode: i.proposal.mode, ref: i.proposal.ref, project: i.proposal.project, shoot: i.proposal.shoot } }; })
  };
  var system = [
    'You match bank statement lines to records in the books of OFFSET MEDIA (PVT) LTD, a video and photo production company in Colombo. Amounts are LKR.',
    'For each line return one object in a JSON array, and nothing else: {"id":"","action":"invoice"|"entry"|"group"|"new"|"unsure","invoice":"","entry_ids":[],"client":"","project":"","shoot":"","payee":"","cost_type":"","description":"","confidence":"high"|"medium"|"low","reason":""}',
    '- A credit that pays a client invoice: action "invoice", with the invoice number from open_invoices. Use the invoice subject, client and balance. Subjects usually name the shoot (e.g. "Next XV Match days"). A part payment is allowed when the amount is below the balance.',
    '- A debit that settles a cost already in costs_without_bank_line: action "entry" with that id, or "group" with all ids of one bill_id whose amounts add up to the debit. Match payee (use the aliases), amount, and dates.',
    '- If nothing existing fits: action "new" with your best client, project (a project id from the list), shoot (a shoot name from the list for that project, or empty), payee, cost_type and a description of 8 words or fewer.',
    '- If it is unclear or two records fit equally well: action "unsure" and say why in reason.',
    '- Use ONLY invoice numbers, entry ids, project ids, shoot names and client names that appear in the data. Never invent any. Eventistry and Eventistry Sports Pvt Ltd are different clients.',
    '- Everything you return is a suggestion; a person approves it. Be honest about confidence.'
  ].join('\n');
  var fast = settings.claude_model_fast || 'claude-haiku-5-5', strong = settings.claude_model_strong || 'claude-sonnet-5-5';
  var map = {};
  function ask(model, subset, hint) {
    var payload = JSON.stringify(Object.assign({}, snap, { lines: snap.lines.filter(function (l) { return subset.indexOf(l.id) !== -1; }) }));
    obwParseArr_(obwCallClaude_(model, system, (hint ? hint + '\n\n' : '') + payload, 'bank matching')).forEach(function (o) { if (o && o.id) map[String(o.id)] = o; });
  }
  var ids = items.map(function (i) { return i.id; });
  // Rules and the automatic filing already took every clear line, so only odd ones reach Claude: go straight to the stronger model, once.
  ask(strong, ids, 'These lines did not match any rule or record. Think carefully and give your best answer for each.');

  var invSet = {}; invoices.forEach(function (i) { invSet[i.number] = i; });
  var entSet = {}; entries.forEach(function (e) { entSet[e.id] = e; });
  var pSet = {}; projects.forEach(function (p) { pSet[p.id] = p; });
  var cSet = {}; comp.options.clients.forEach(function (c) { cSet[c] = 1; });
  var cache = CacheService.getScriptCache(), results = {};
  items.forEach(function (it) {
    var o = map[it.id]; if (!o) return;
    var base = Object.assign({}, it.proposal), p = base, conf = (o.confidence === 'high' || o.confidence === 'medium') ? o.confidence : 'low';
    p.source = 'claude'; p.why = String(o.reason || '').slice(0, 200) || p.why;
    var pid = String(o.project || ''); if (pSet[pid]) p.project = pid;
    var sn = String(o.shoot || ''); if (sn && shoots.some(function (s) { return s.name === sn && (!p.project || s.project === p.project); })) p.shoot = sn;
    var cl = String(o.client || ''); if (cSet[cl]) p.client = cl;
    if (o.payee) p.payee = String(o.payee).slice(0, 80);
    if (o.cost_type) p.cost_type = String(o.cost_type).slice(0, 40);
    if (o.description) p.description = String(o.description).slice(0, 120);
    var ok = false;
    if (o.action === 'invoice' && it.direction === 'credit' && invSet[o.invoice] && it.amount <= obwInvBal_(invSet[o.invoice]) + 0.005) {
      p.mode = 'invoice'; p.ref = String(o.invoice); p.client = invSet[o.invoice].client; p.project = invSet[o.invoice].project || p.project; p.payee = invSet[o.invoice].client; ok = true;
      var sh = shoots.filter(function (s) { return s.project === p.project && obwShootInv_(s) === p.ref; })[0]; if (sh) p.shoot = sh.name;
    } else if ((o.action === 'entry' || o.action === 'group') && it.direction === 'debit' && (o.entry_ids || []).length && (o.entry_ids || []).every(function (id) { return entSet[id]; })) {
      var sum = o.entry_ids.reduce(function (t, id) { return t + obwNum_(entSet[id].amount); }, 0);
      if (Math.abs(sum - it.amount) < 0.5) { p.mode = o.entry_ids.length > 1 ? 'group' : 'entry'; p.ref = o.entry_ids.join(','); p.payee = entSet[o.entry_ids[0]].payee; ok = true; }
    } else if (o.action === 'new') { p.mode = it.direction === 'credit' ? 'income' : 'new'; ok = true; }
    p.strength = ok && (o.action === 'new' || conf !== 'low') ? (conf === 'high' && o.action !== 'new' ? 'strong' : 'maybe') : 'unsure';
    if (!ok && o.action !== 'unsure') p.why = ('Claude could not confirm a match. ' + p.why).slice(0, 200);
    if (o.action === 'unsure') p.strength = 'unsure';
    p.confidence = conf;
    results[it.id] = p;
    try { cache.put('obwbk-' + it.id + '-' + it.amount, JSON.stringify({ proposal: p }), 21600); } catch (x) { /* ignore */ }
  });
  return { asked: items.length, results: results, spend: obwMonthSpend_() };
}
function obwShootInv_(s) { return String(s.invoice_no || ''); }

/**
 * Applies one decision. args = [approvalId, choice]
 *   choice.mode: 'invoice' (ref = invoice number) | 'entry' / 'group' (ref = entry ids) | 'new' / 'income' (fields below)
 *   new/income fields: project, shoot, client, payee, cost_type, description
 */
function obwBankApply_(user, args) {
  obwRequireAdmin_(user);
  var id = String(args[0] || ''), c = args[1] || {}, mode = String(c.mode || '');
  var t = obwTable_('Approvals'), a = t.rows.filter(function (r) { return String(r.id) === id; })[0];
  if (!a) throw obwErr_('That bank line was not found. Refresh and try again.');
  if (a.status !== 'pending') throw obwErr_('This bank line was already ' + a.status + '.');
  if (!a.bank_line) throw obwErr_('This item is not a bank line.');
  var amt = Math.abs(obwNum_(a.amount)), date = String(a.date || '').slice(0, 10), method = a.payment_method || 'Bank transfer';
  obwAssertOpen_(date);
  var result = {}, ref = '';

  if (mode === 'invoice') {
    var inv = obwTryTable_('Invoices').filter(function (i) { return String(i.number) === String(c.ref); })[0];
    if (!inv) throw obwErr_('Invoice ' + c.ref + ' was not found.');
    if (inv.status === 'draft') throw obwErr_(inv.number + ' is still a draft. Send it before recording a payment.');
    if (inv.status === 'paid') throw obwErr_(inv.number + ' is already paid.');
    if (amt > obwInvBal_(inv) + 0.005) throw obwErr_('That is more than the balance of ' + inv.number + ' (LKR ' + obwMoney_(obwInvBal_(inv)) + ').');
    if (typeof recordPayment !== 'function') throw obwErr_('The invoice payment code (Code.gs) was not found in this project.');
    result.payment = obwAsUser_(user, function () { return recordPayment(inv.number, { amount: amt, date: date, method: method }); });
    ref = inv.number;
  } else if (mode === 'invoices') {
    /* one bank payment split across several invoices (e.g. a client paying two shoots in one transfer). Must add up to the bank amount. */
    var parts = (c.parts || []).map(function (x) { return { ref: String(x.ref || ''), amount: Math.round(obwNum_(x.amount) * 100) / 100 }; }).filter(function (x) { return x.ref && x.amount > 0; });
    if (parts.length < 2) throw obwErr_('Choose at least two invoices to split this payment across.');
    var tot = parts.reduce(function (t, x) { return t + x.amount; }, 0);
    if (Math.abs(tot - amt) > 0.005) throw obwErr_('The split adds up to LKR ' + obwMoney_(tot) + ', but the bank payment is LKR ' + obwMoney_(amt) + '.');
    var all = obwTryTable_('Invoices');
    parts.forEach(function (x) {
      var iv = all.filter(function (i) { return String(i.number) === x.ref; })[0];
      if (!iv) throw obwErr_('Invoice ' + x.ref + ' was not found.');
      if (iv.status === 'draft' || iv.status === 'paid' || iv.status === 'void') throw obwErr_(x.ref + ' is ' + iv.status + '.');
      if (x.amount > obwInvBal_(iv) + 0.005) throw obwErr_('LKR ' + obwMoney_(x.amount) + ' is more than the balance of ' + x.ref + ' (LKR ' + obwMoney_(obwInvBal_(iv)) + ').');
    });
    if (typeof recordPayment !== 'function') throw obwErr_('The invoice payment code (Code.gs) was not found in this project.');
    result.payments = parts.map(function (x) { return obwAsUser_(user, function () { return recordPayment(x.ref, { amount: x.amount, date: date, method: method }); }); });
    ref = parts.map(function (x) { return x.ref; }).join(',');
  } else if (mode === 'entry' || mode === 'group') {
    var ids = String(c.ref || '').split(',').map(function (s) { return s.trim(); }).filter(String);
    if (!ids.length) throw obwErr_('Choose which cost this payment settles.');
    var lock = obwLock_();
    try {
      var et = obwTable_('Entries'); obwEnsureCols_(et, OBW_EXTRA_ENTRY_COLS);
      var rows = ids.map(function (eid) { var r = et.rows.filter(function (x) { return String(x.id) === eid; })[0]; if (!r) throw obwErr_('Entry ' + eid + ' no longer exists.'); return r; });
      var sum = rows.reduce(function (s, r) { return s + obwNum_(r.amount); }, 0);
      rows.forEach(function (r) {
        if (r.kind !== 'cost') throw obwErr_(r.id + ' is not a cost.');
        if (r.bank_line_id && String(r.bank_line_id) !== String(a.bank_line)) throw obwErr_(r.id + ' is already linked to another bank line (' + r.bank_line_id + ').');
        obwAssertOpen_(r.date);
      });
      var remaining = amt;
      rows.forEach(function (r) {
        var ea = obwNum_(r.amount), isLast = rows.length === 1, patch = {};
        var pay = rows.length > 1 ? ea : Math.min(remaining, ea);
        var newPaid = rows.length > 1 ? ea : Math.min(ea, (r.paid_status === 'paid' ? 0 : obwNum_(r.paid_amount)) + pay);
        if (r.paid_status === 'paid' && rows.length === 1) newPaid = ea;
        var full = newPaid >= ea - 0.5;
        patch.paid_status = full ? 'paid' : 'part'; patch.paid_amount = Math.round(newPaid * 100) / 100; patch.paid_date = full ? date : (r.paid_date || '');
        if (!r.payment_method) patch.payment_method = method;
        patch.bank_line_id = a.bank_line;
        var fields = Object.keys(patch); obwWriteCells_(et, r._row, patch, fields);
        fields.forEach(function (f) { if (String(r[f] == null ? '' : r[f]) !== String(patch[f])) obwAudit_(user, 'Entries', r.id, f, r[f], patch[f], 'Matched to bank line ' + a.bank_line); });
      });
      result.entries = ids;
    } finally { lock.releaseLock(); }
    ref = ids.join(',');
  } else if (mode === 'link') {
    var lk = obwLock_();
    try {
      var lt = obwTable_('Entries'); obwEnsureCols_(lt, OBW_EXTRA_ENTRY_COLS);
      var le = lt.rows.filter(function (x) { return String(x.id) === String(c.ref); })[0];
      if (!le) throw obwErr_('Entry ' + c.ref + ' no longer exists.');
      if (le.bank_line_id && String(le.bank_line_id) !== String(a.bank_line)) throw obwErr_(le.id + ' is already linked to another bank line.');
      obwWriteCells_(lt, le._row, { bank_line_id: a.bank_line }, ['bank_line_id']);
      obwAudit_(user, 'Entries', le.id, 'bank_line_id', le.bank_line_id, a.bank_line, 'Linked to bank line ' + a.bank_line);
    } finally { lk.releaseLock(); }
    ref = String(c.ref);
  } else if (mode === 'new' || mode === 'income') {
    var credit = a.kind !== 'cost';
    var payee = String(c.payee || (credit ? c.client : '') || a.payee || '').trim();
    if (!payee) throw obwErr_('Enter who ' + (credit ? 'paid' : 'was paid') + '.');
    var project = String(c.project || ''); if (project && !obwTryTable_('Projects').some(function (p) { return p.id === project; })) throw obwErr_('Project ' + project + ' was not found.');
    var entry = { date: date, kind: credit ? 'income' : 'cost', amount: amt, project: project, shoot: String(c.shoot || ''), payee: payee, cost_type: credit ? '' : String(c.cost_type || a.cost_type || 'Other'),
      description: String(c.description || a.description || a.suggestion || '').slice(0, 160), business_line: c.business_line || a.business_line || 'Production', payment_method: method,
      paid_status: 'paid', paid_date: date, paid_amount: amt, doc_status: c.doc || a.doc_status || (credit ? '' : 'bank line only'), bank_line_id: a.bank_line, auto_account: !(c.account || a.account), account: c.account || a.account || '' };
    result.entry = obwSaveEntry_(user, [entry, 'Created from bank line ' + a.bank_line + ' (' + id + ')']);
    ref = result.entry.id;
  } else throw obwErr_('Unknown choice.');

  /* invoice payments: write the bank line onto the invoice's income lines, so they show as linked */
  if (mode === 'invoice' || mode === 'invoices') {
    try {
      var nos = ref.split(','), lt2 = obwTable_('Entries'); obwEnsureCols_(lt2, OBW_EXTRA_ENTRY_COLS);
      lt2.rows.forEach(function (r) {
        var m2 = /(INV-\d+)/.exec(String(r.description || ''));
        if (r.kind === 'income' && m2 && nos.indexOf(m2[1]) !== -1 && !r.bank_line_id) obwWriteCells_(lt2, r._row, { bank_line_id: a.bank_line }, ['bank_line_id']);
      });
    } catch (x) { /* the payment is already saved; the link is only a convenience */ }
  }

  var lock2 = obwLock_();
  try {
    t = obwTable_('Approvals');
    var cur = t.rows.filter(function (r) { return String(r.id) === id; })[0];
    if (cur && cur.status === 'pending') {
      var patchA = { status: 'approved', decided_by: user.email, decided_at: obwNow_(), entry_id: ref };
      if (mode === 'invoice' || mode === 'invoices') { patchA.kind = 'payment'; patchA.doc_number = ref; }
      if (c.project != null && t.headers.indexOf('project') !== -1 && mode !== 'invoice' && mode !== 'invoices') patchA.project = String(c.project || '');
      obwWriteCells_(t, cur._row, patchA, Object.keys(patchA));
      obwAudit_(user, 'Approvals', id, 'status', 'pending', 'approved', 'Bank match: ' + mode + ' ' + ref);
    }
    var bt = obwTryTableObj_('BankLines');
    if (bt) { var bl = bt.rows.filter(function (r) { return String(r.id) === String(a.bank_line); })[0]; if (bl) { obwWriteCells_(bt, bl._row, { status: 'posted', matched_entry: ref }, ['status', 'matched_entry']); obwAudit_(user, 'BankLines', a.bank_line, 'status', bl.status, 'posted', 'Bank match: ' + ref); } }
  } finally { lock2.releaseLock(); }
  return { id: id, mode: mode, ref: ref, result: result };
}
function obwTryTableObj_(name) { try { return obwTable_(name); } catch (x) { return null; } }

/** Code.gs functions read the signed-in user from API_EMAIL_ (set by Api.gs). Set it for the one call, then put it back. */
function obwAsUser_(user, fn) {
  var had = typeof API_EMAIL_ !== 'undefined', old;
  if (had) { old = API_EMAIL_; API_EMAIL_ = user.email; }
  try { return fn(); } finally { if (had) API_EMAIL_ = old; }
}


/* =====================  Edit or delete an invoice after it was sent (29 Nov)  ===================== */

/** Full edit of a sent, part paid or paid invoice: lines, client, project, dates, subject, advance. Keeps its number,
 *  updates its income entry to match, re-makes the PDF, and logs the change. The new amount due cannot fall below what was already paid. */
function obwInvEdit_(user, args) {
  obwRequireAdmin_(user);
  var o = args[0] || {}, out = {};
  obwAsUser_(user, function () {
    withLock_(function () {
      var u = currentUser_(), inv = findRow_('Invoices', 'number', o.number);
      if (!inv) throw new Error('Invoice not found.');
      if (inv.status === 'draft') throw new Error('This is still a draft: use Save draft.');
      var client = String(o.client || '').trim(); if (!client) throw new Error('Choose a client.');
      var lines = normLines_(o.lines); if (!lines.length) throw new Error('Add at least one line.');
      if (lines.some(function (l) { return !l.desc; })) throw new Error('Every line needs a description.');
      var total = sumLines_(lines), adv = r2_(toNum_(o.advance_applied));
      if (total <= 0) throw new Error('The total must be more than zero.');
      if (adv < 0 || adv > total) throw new Error('The advance deducted cannot be more than the total.');
      var due = r2_(total - adv), paid = r2_(toNum_(inv.paid_amount));
      if (inv.status === 'paid' && !paid) paid = dueOf_(inv);      // marked paid before payments were tracked
      if (due < paid - 0.005) throw new Error('LKR ' + money_(paid) + ' has already been paid on this invoice, so the new amount due cannot be less. Undo the payment first.');
      var date = String(o.date || inv.date).slice(0, 10), ents = invEntries_(inv.number);
      if (ents.length > 1) throw new Error('This invoice has ' + ents.length + ' income lines in Entries. Change them there, or ask Claude to merge them first.');
      assertOpen_(date); assertOpen_(inv.date); ents.forEach(function (e) { assertOpen_(e.date); });
      ensureClient_(u, client);
      var sd = parseJson_(inv.status_dates, {}); sd.edited = today_();
      var status = inv.status === 'sent' ? 'sent' : (paid >= due - 0.005 ? 'paid' : (paid > 0 ? 'part paid' : 'sent'));
      if (status === 'paid' && !sd.paid) sd.paid = today_();
      if (status !== 'paid') delete sd.paid;
      var row = { number: inv.number, client: client, project: o.project || '', date: date, due: String(o.due || inv.due).slice(0, 10), lines: JSON.stringify(lines), total: total,
        advance_applied: adv, subject: String(o.subject || '').trim(), notes: o.notes == null ? inv.notes : o.notes, label: o.label || inv.label || 'Full payment',
        to_email: o.to_email == null ? inv.to_email : o.to_email, status: status, status_dates: JSON.stringify(sd) };
      out.invoice = upsert_(u, 'Invoices', 'number', row, 'Edited after sending' + (o.reason ? ': ' + o.reason : ''));
      if (ents.length === 1) {
        var e = ents[0], label = row.label;
        upsert_(u, 'Entries', 'id', { id: e.id, amount: due, payee: client, project: row.project, date: date, account: row.project ? '4010' : (String(e.account) === '4020' ? '4020' : '4090'),
          cost_type: label, description: inv.number + ' (' + label + ')' }, 'Invoice ' + inv.number + ' edited');
        out.entries = allocatePaid_(u, out.invoice, paid, sd.paid || '', '');
      } else {
        var ne = createIncomeEntry_(u, out.invoice, inv.pdf_url);   // sent before income lines existed: add it now
        out.entries = ne ? [ne] : [];
      }
      var pdf = makePdf_('invoice', out.invoice);
      out.invoice = upsert_(u, 'Invoices', 'number', { number: inv.number, pdf_url: pdf.url }, 'PDF re-made after edit');
    });
  });
  try { afterWrite_(); } catch (x) { /* mirror catches up hourly */ }
  return out;
}

/** Deletes a sent invoice that has no payments: removes its income entry and its PDF. The number is not reused. */
function obwInvDelete_(user, args) {
  obwRequireAdmin_(user);
  var number = String(args[0] || ''), reason = String(args[1] || '').trim(), out = { deleted: number, removedEntries: [] };
  obwAsUser_(user, function () {
    withLock_(function () {
      var u = currentUser_(), inv = findRow_('Invoices', 'number', number);
      if (!inv) throw new Error('Invoice not found.');
      var pays = parseJson_(inv.payments, []);
      if (inv.status === 'paid' || toNum_(inv.paid_amount) > 0 || pays.length) throw new Error('A payment is recorded on ' + number + '. Undo the payment first, then delete.');
      var ents = invEntries_(number);
      assertOpen_(inv.date); ents.forEach(function (e) { assertOpen_(e.date); if (e.bank_line_id) throw new Error('Its income line ' + e.id + ' is linked to a bank line. Undo that match first.'); });
      ents.forEach(function (e) { deleteRow_(u, 'Entries', 'id', e.id, 'Invoice ' + number + ' deleted' + (reason ? ': ' + reason : '')); out.removedEntries.push(e.id); });
      if (inv.pdf_url) trashDoc_(inv.pdf_url);
      deleteRow_(u, 'Invoices', 'number', number, 'Sent invoice deleted' + (reason ? ': ' + reason : ''));
      if (inv.quote_no) {
        var q = findRow_('Quotes', 'number', inv.quote_no);
        if (q && q.status === 'invoiced') out.quote = upsert_(u, 'Quotes', 'number', { number: q.number, status: 'approved', invoice_no: '' }, 'Invoice ' + number + ' deleted');
      }
    });
  });
  try { afterWrite_(); } catch (x) { /* mirror catches up hourly */ }
  return out;
}


/* =====================  Edit a client, including fixing the spelling of the name (30 Nov)  ===================== */

/** args: [oldName, { name, type, contact, email, phone, address, notes }]. A new name is carried into every project,
 *  invoice, quote and income line that uses the old one, so nothing loses its client. Every change is logged. */
function obwClientSave_(user, args) {
  obwRequireAdmin_(user);
  var old = String(args[0] || '').trim(), f = args[1] || {}, name = String(f.name || '').replace(/\s+/g, ' ').trim(), out = { renamed: {} };
  if (!old) throw obwErr_('Client not found.');
  if (!name) throw obwErr_('The client name cannot be empty.');
  var lock = obwLock_();
  try {
    var ct = obwTable_('Clients'); obwEnsureCols_(ct, ['address']); ct = obwTable_('Clients');
    var row = ct.rows.filter(function (c) { return String(c.name) === old; })[0];
    if (!row) throw obwErr_('Client "' + old + '" not found.');
    if (name !== old && ct.rows.some(function (c) { return c !== row && String(c.name).trim().toLowerCase() === name.toLowerCase(); }))
      throw obwErr_('A client called "' + name + '" already exists. Clients are kept separate on purpose, so pick a different name.');
    var patch = { name: name }, fields = ['name'];
    ['type', 'contact', 'email', 'phone', 'address', 'notes'].forEach(function (k) { if (f[k] !== undefined) { patch[k] = String(f[k] == null ? '' : f[k]).trim(); fields.push(k); } });
    if (patch.email && !/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(patch.email)) throw obwErr_('That email address does not look right.');
    fields.forEach(function (k) { if (String(row[k] == null ? '' : row[k]) !== String(patch[k])) obwAudit_(user, 'Clients', old, k, row[k], patch[k], 'Client edited'); });
    obwWriteCells_(ct, row._row, patch, fields);
    if (name !== old) {
      // carry the new name everywhere the old one is used
      [['Projects', 'client', 'id'], ['Invoices', 'client', 'number'], ['Quotes', 'client', 'number']].forEach(function (x) {
        var t = obwTryTableObj_(x[0]); if (!t) return; var n = 0;
        t.rows.forEach(function (r) { if (String(r[x[1]]) === old) { var p = {}; p[x[1]] = name; obwWriteCells_(t, r._row, p, [x[1]]); obwAudit_(user, x[0], r[x[2]], x[1], old, name, 'Client renamed'); n++; } });
        out.renamed[x[0]] = n;
      });
      var et = obwTryTableObj_('Entries'), ne = 0;
      if (et) et.rows.forEach(function (e) { if (e.kind === 'income' && String(e.payee) === old) { obwWriteCells_(et, e._row, { payee: name }, ['payee']); obwAudit_(user, 'Entries', e.id, 'payee', old, name, 'Client renamed'); ne++; } });
      out.renamed.Entries = ne;
    }
  } finally { lock.releaseLock(); }
  out.client = { name: name };
  return out;
}
