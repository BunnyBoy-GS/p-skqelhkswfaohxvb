/* site.js: floating chat panel behavior + load/scroll motion. Vanilla, no dependencies, no network calls, no tracking.
   Content is fully visible without JS; the hidden start state only exists when html has class "js" (set by a tiny inline script,
   and only when the visitor has not asked for reduced motion). Keep the selector lists below in sync with the CSS in site.css. */
(function () {
  var d = document, h = d.documentElement;
  window.__motion = 1;

  /* ---- chat panel (a <details> element, so it works without JS too) ---- */
  var c = d.getElementById('chat');
  if (c) {
    d.addEventListener('click', function (e) { if (c.open && !c.contains(e.target)) c.open = false; });
    d.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && c.open) { c.open = false; var s = c.querySelector('summary'); if (s) s.focus(); }
    });
    var f = d.querySelector('footer.site');
    if (f && 'IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { c.classList.toggle('chat-hide', es[0].isIntersecting && !c.open); }).observe(f);
      c.addEventListener('toggle', function () { if (c.open) c.classList.remove('chat-hide'); });
    }
  }

  /* ---- cookie notice (Google Analytics consent, Dec 10, 2026) ---- */
  var ck = d.getElementById('cookie-bar');
  if (ck) {
    var sizeCk = function () { if (h.classList.contains('ck-show')) h.style.setProperty('--ck-h', ck.offsetHeight + 'px'); };
    sizeCk();
    window.addEventListener('resize', sizeCk);
    ck.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-ck]') : null;
      if (!b) return;
      var v = b.getAttribute('data-ck') === 'granted' ? 'granted' : 'denied';
      try { localStorage.setItem('gs-analytics-consent', v); } catch (err) {}
      if (typeof window.gtag === 'function') window.gtag('consent', 'update', { analytics_storage: v });
      h.classList.remove('ck-show');
    });
  }

  /* ---- motion ---- */
  if (!h.classList.contains('js') || !('IntersectionObserver' in window)) { h.classList.add('motion-off'); return; }
  var HERO = '.hero .wrap > div > *, .hero .wrap > aside, .page-hero .wrap > *';
  var REV = 'main section.block > .wrap:not(.grid2):not(.grid3) > :not(.grid2):not(.grid3):not(.rel-grid):not(.calc):not(.booking),' +
            'main section.block > .wrap:is(.grid2,.grid3) > *,' +
            'main section.block > .wrap > :is(.grid2,.grid3,.rel-grid) > *,' +
            'main section.cta-band > .wrap > *';
  var hero = [].slice.call(d.querySelectorAll(HERO));
  hero.forEach(function (el) {
    var i = [].indexOf.call(el.parentNode.children, el);
    var second = el.matches('.wrap > aside, .wrap > div + div > *');
    el.style.transitionDelay = ((second ? 220 : 0) + i * 90) + 'ms';
  });
  function go() { hero.forEach(function (el) { el.classList.add('in'); }); }
  requestAnimationFrame(function () { requestAnimationFrame(go); });

  var io = new IntersectionObserver(function (es) {
    var n = 0;
    es.forEach(function (e) {
      if (!e.isIntersecting) return;
      var el = e.target;
      el.style.transitionDelay = Math.min(n++ * 70, 280) + 'ms';
      el.classList.add('in');
      io.unobserve(el);
    });
  }, { rootMargin: '0px 0px -6% 0px', threshold: 0.01 });
  [].forEach.call(d.querySelectorAll(REV), function (el) { io.observe(el); });
})();
