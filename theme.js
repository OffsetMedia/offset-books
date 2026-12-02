// Build number and saved theme, applied before anything draws (kept out of index.html so the security policy needs no inline scripts).
window.OB_BUILD = "2026-12-02.10";
(function () {
  var t = 'dark'; try { t = localStorage.getItem('ob_theme') || 'dark'; } catch (e) { /* private mode */ }
  if (t === 'auto') t = (window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  var a = 'pink'; try { a = localStorage.getItem('ob_accent2') || 'pink'; } catch (e) { /* private mode */ }
  if (a !== 'pink') document.documentElement.setAttribute('data-accent', a);
  var m = document.querySelector('meta[name=theme-color]'); if (m) m.setAttribute('content', t === 'light' ? '#F4F4F1' : '#121315');
})();
