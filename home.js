// Offset Books: new Home top (stage 2, 2 Dec 2026). Look + one action.
// Profit this year with count-up and a tappable split bar, stat row (bank, owed, for tax),
// and "Needs you": safe items file with one tap (sent to the server 4 s later, so Undo really undoes);
// anything else opens the normal review form. Reads DATA via the app's own functions.
(function () {
  if (typeof vDashboard !== 'function') return;
  var hm = { sel: 2, gone: {}, timers: {}, last: null };
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function totals() {
    var ms = fyMonths(), cm = curMonth(), rev = 0, cost = 0, over = 0;
    ms.forEach(function (x) { if (x <= cm) { var q = mo(x); rev += q.rev; cost += q.cost; over += q.over; } });
    var profit = rev - cost, shoot = Math.max(0, cost - over);
    return { rev: rev, profit: profit, shoot: shoot, running: Math.max(0, over), setAside: Math.max(0, profit) * (num(DATA.settings.tax_rate) || 0.3) };
  }
  function pct(v, of) { return of > 0 ? Math.round(v / of * 1000) / 10 : 0; }
  function needs() {
    if (ROLE !== 'admin') return [];
    return pendingItems().filter(function (a) { return !hm.gone[a.id]; }).slice(0, 5);
  }
  function itemHtml(a) {
    var pt = payTarget(a), pi = pt || (a.kind === 'payment' && (DATA.invoices || []).filter(function (i) { return i.number === a.doc_number; })[0]) || null;
    var title = a.payee || (a.kind === 'payment' ? 'Payment ' + (a.doc_number || '') : 'Bank line');
    var sub = pi || a.kind === 'payment' ? 'Pays ' + (pi ? invLabel(pi) : a.doc_number || 'an invoice') + '?' : (a.cost_type || a.kind || '') + (a.project ? ' · ' + (projName(a.project) || 'Unknown project') : '') + (a.date ? ' · ' + dshort(a.date) : '');
    var amt = num(a.amount || a.adjust_amount), sign = (a.kind === 'income' || a.kind === 'payment') ? '+' : '−';
    var one = bulkOk(a);
    return '<div class="hm-item" data-hm-id="' + esc(a.id) + '"><div class="hm-it"><b>' + esc(title) + '</b><small>' + esc(sub) + '</small></div>' +
      '<span class="hm-amt num">' + (amt ? sign + fmt(amt) : '') + '</span>' +
      (one ? '<button class="btn primary hm-file" type="button" data-hm-file="' + esc(a.id) + '">File</button>'
           : '<button class="btn hm-file" type="button" data-act="q-review" data-id="' + esc(a.id) + '">' + (pt ? 'Match' : 'Review') + '</button>') + '</div>';
  }
  function filedCount() {
    return (DATA.approvals || []).filter(function (a) { return a.status === 'approved' && (a.source === 'rule' || a.source === 'ai'); }).length;
  }
  function homeTop() {
    var t = totals(), segs = [
      { l: 'Shoot costs', v: t.shoot, p: pct(t.shoot, t.rev) + '% of income' },
      { l: 'Running', v: t.running, p: pct(t.running, t.rev) + '% of income' },
      { l: 'Profit', v: t.profit, p: pct(t.profit, t.rev) + '% kept' }];
    var s = segs[hm.sel], cash = DATA.cash ? num(DATA.cash.balance) : null, owed = owedList().total;
    var bar = segs.map(function (g, i) { return '<button type="button" class="hm-seg' + (i === hm.sel ? ' on' : '') + '" data-hm-seg="' + i + '" style="flex:' + Math.max(0, g.v) + '" aria-label="' + g.l + '"></button>'; }).join('');
    var key = segs.map(function (g, i) { return '<button type="button" class="hm-key' + (i === hm.sel ? ' on' : '') + '" data-hm-seg="' + i + '"><i></i>' + g.l + '</button>'; }).join('');
    var list = needs(), n = ROLE === 'admin' ? pendingItems().filter(function (a) { return !hm.gone[a.id]; }).length : 0, fc = filedCount();
    var h = '<section class="hm">' +
      '<div class="card hm-hero"><div class="hm-row"><span class="mono">' + s.l + ' this year</span><span class="hm-pct">' + s.p + '</span></div>' +
      '<p class="hm-big num"><span data-hm-count="' + Math.round(s.v) + '">' + fmt(s.v) + '</span> <small>LKR</small></p>' +
      '<div class="hm-bar">' + bar + '</div><div class="hm-keys">' + key + '</div></div>' +
      '<div class="hm-stats">' +
        '<div class="kpi navcard" data-view="bank" role="button" tabindex="0"><span class="mono">Bank</span><b class="num">' + (cash == null ? '–' : fmt(cash)) + '</b></div>' +
        '<div class="kpi navcard" data-owes="" role="button" tabindex="0"><span class="mono">Owed</span><b class="num">' + fmt(owed) + '</b></div>' +
        '<div class="kpi navcard" data-view="pay" role="button" tabindex="0"><span class="mono">For tax</span><b class="num">' + fmt(t.setAside) + '</b></div></div>';
    if (ROLE === 'admin') h += '<div class="hm-needhead"><h2>Needs you · ' + n + '</h2><span class="note">' + (fc ? fmt(fc) + ' filed for you' : '') + '</span></div>' +
      '<div class="hm-list">' + (list.length ? list.map(itemHtml).join('') : '<p class="note hm-done">All caught up. Nothing needs you.</p>') +
      (n > list.length ? '<button class="btn hm-more" type="button" data-gotab="queue">See all ' + n + '</button>' : '') + '</div>';
    return h + '</section>';
  }

  var base = vDashboard;
  vDashboard = function () { return homeTop() + base(); };

  function countUp(el, to) {
    if (!el) return;
    if (reduce) { el.textContent = fmt(to); return; }
    var from = hm.last == null ? 0 : hm.last, st = performance.now(), d = 900;
    cancelAnimationFrame(hm.raf);
    (function step(now) { var k = Math.min(1, (now - st) / d), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(Math.round(from + (to - from) * e)); if (k < 1) hm.raf = requestAnimationFrame(step); })(st);
    hm.last = to;
  }
  function paint() {
    var old = document.querySelector('.hm'); if (!old) return;
    var tmp = document.createElement('div'); tmp.innerHTML = homeTop(); var c = tmp.querySelector('[data-hm-count]'); if (c) c.setAttribute('data-done', '1'); old.replaceWith(tmp.firstChild);
  }
  function toastUndo(id, label) {
    var t = document.getElementById('hm-toast');
    if (!t) { t = document.createElement('div'); t.id = 'hm-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.innerHTML = '<span>' + esc(label) + '</span><button type="button" data-hm-undo="' + esc(id) + '">Undo</button>';
    t.className = 'on'; clearTimeout(hm.tt); hm.tt = setTimeout(function () { t.className = ''; }, 4000);
  }
  function send(id) {
    delete hm.timers[id];
    google.script.run.withSuccessHandler(function (r) {
      if (r && r.errors && r.errors.length) { delete hm.gone[id]; toast('Could not file: ' + r.errors[0]); paint(); return; }
      (DATA.approvals || []).forEach(function (a) { if (a.id === id) a.status = 'approved'; });
      if (window.reloadData) reloadData(function () { if (state.view === 'dashboard') go('dashboard'); });
    }).withFailureHandler(function (e) { delete hm.gone[id]; toast('Could not file: ' + ((e && e.message) || e)); paint(); }).approveMany([id]);
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-hm-seg],[data-hm-file],[data-hm-undo]'); if (!t) return;
    if (t.hasAttribute('data-hm-seg')) { var pv = hm.last; hm.sel = +t.getAttribute('data-hm-seg'); paint(); hm.last = pv; var c = document.querySelector('.hm [data-hm-count]'); c.textContent = fmt(pv || 0); countUp(c, +c.getAttribute('data-hm-count')); return; }
    if (t.hasAttribute('data-hm-file')) {
      var id = t.getAttribute('data-hm-file'), row = t.closest('.hm-item');
      hm.gone[id] = true; if (row) row.classList.add('gone');
      setTimeout(paint, reduce ? 0 : 380);
      hm.timers[id] = setTimeout(function () { send(id); }, 4000);
      toastUndo(id, 'Filed'); return;
    }
    if (t.hasAttribute('data-hm-undo')) {
      var u = t.getAttribute('data-hm-undo');
      if (hm.timers[u]) { clearTimeout(hm.timers[u]); delete hm.timers[u]; delete hm.gone[u]; paint(); }
      document.getElementById('hm-toast').className = '';
    }
  });
  // count up each time Home is drawn
  new MutationObserver(function () {
    var c = document.querySelector('.hm [data-hm-count]:not([data-done])'); if (!c) return;
    c.setAttribute('data-done', '1'); if (hm.counted) { hm.last = +c.getAttribute('data-hm-count'); return; } hm.counted = true; hm.last = 0; countUp(c, +c.getAttribute('data-hm-count'));
  }).observe(document.getElementById('main'), { childList: true, subtree: false });
  if (window.state && state.view === 'dashboard') go('dashboard');
})();
