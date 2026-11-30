// Tap haptics for Offset Books (look and feel only).
// iPhone (iOS 18+): an invisible <label> over each tappable thing toggles a hidden switch checkbox, which plays the system tap.
// Android: navigator.vibrate. Desktop: nothing happens.
(function () {
  'use strict';
  var SEL = 'nav a[data-view], a[data-view], button, .chip, .gl-hit, .gl-menu button, .pev.cal-pj, .qc-tile, .ab-btn';
  var ID = 'ob-haptic';
  var canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  var last = 0;
  function buzz(kind) {
    if (!canVibrate) return;
    var now = Date.now(); if (now - last < 60) return; last = now;
    try { navigator.vibrate(kind === 'success' ? [12, 60, 18] : kind === 'error' ? [30, 50, 30] : 8); } catch (e) { /* not allowed */ }
  }
  window.obHaptic = buzz;   // the app can call obHaptic('success') after a save (Android; on iPhone the tap already buzzed)
  if (canVibrate) {
    document.addEventListener('click', function (e) { var el = e.target.closest && e.target.closest(SEL); if (el && !el.disabled) buzz('light'); }, true);
    return;
  }
  if (!/iPhone|iPad|iPod/.test(navigator.userAgent) && !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return;
  function ensureSwitch() {
    if (document.getElementById(ID)) return;
    var i = document.createElement('input');
    i.type = 'checkbox'; i.setAttribute('switch', ''); i.id = ID; i.tabIndex = -1; i.setAttribute('aria-hidden', 'true');
    i.style.cssText = 'position:fixed;left:-100px;top:0;width:1px;height:1px;opacity:.01;pointer-events:none';
    document.body.appendChild(i);
  }
  function skip(el) {
    if (!el || el.disabled || el.closest('.hx-no')) return true;
    if (el.form && (el.type === 'submit' || el.type === 'reset')) return true;   // the form must see a real submit tap
    if (el.querySelector('input,select,textarea')) return true;                 // never steal a tap from a real control
    if (el.tagName === 'A' && (el.target || /^https?:/.test(el.getAttribute('href') || ''))) return true;
    return false;
  }
  // One label that lives in <body>, outside everything the app redraws. It slides under the finger on touchstart,
  // takes the tap (the iPhone plays the switch haptic), then hands the tap to the element underneath.
  var lab = null, target = null;
  function ensure() {
    ensureSwitch();
    if (lab) return;
    lab = document.createElement('label');
    lab.htmlFor = ID; lab.className = 'hx'; lab.setAttribute('aria-hidden', 'true');
    lab.style.cssText = 'position:fixed;left:-200px;top:0;width:1px;height:1px;z-index:2147483647;-webkit-tap-highlight-color:transparent;background:transparent';
    document.body.appendChild(lab);
    lab.addEventListener('click', function (e) {
      e.stopPropagation();                          // the app never sees the label; it gets the real element below
      var t = target; park();
      if (t && t.isConnected) setTimeout(function () { t.click(); }, 0);
    });
  }
  function park() { target = null; if (lab) { lab.style.left = '-200px'; lab.style.width = lab.style.height = '1px'; } }
  document.addEventListener('touchstart', function (e) {
    if (e.touches.length !== 1) { park(); return; }
    ensure();
    var el = e.target.closest && e.target.closest(SEL);
    if (!el || el === lab || skip(el)) { park(); return; }
    var r = el.getBoundingClientRect();
    target = el;
    lab.style.left = r.left + 'px'; lab.style.top = r.top + 'px'; lab.style.width = r.width + 'px'; lab.style.height = r.height + 'px';
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', park, { passive: true, capture: true });     // scrolling, not tapping
  document.addEventListener('touchcancel', park, { passive: true, capture: true });
  window.addEventListener('scroll', park, { passive: true, capture: true });
})();
