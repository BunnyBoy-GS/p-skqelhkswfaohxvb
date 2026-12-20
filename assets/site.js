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

  /* ---- footer analytics opt-out (count by default, Dec 10, 2026) ---- */
  var K = 'gs-analytics-consent';
  var ob = d.querySelector('[data-ga-optout]');
  if (ob) {
    var isOff = function () { try { return localStorage.getItem(K) === 'denied'; } catch (err) { return false; } };
    var paint = function () { ob.textContent = isOff() ? ob.getAttribute('data-on') : ob.getAttribute('data-off'); };
    paint();
    ob.addEventListener('click', function () {
      var v = isOff() ? 'granted' : 'denied';
      try { localStorage.setItem(K, v); } catch (err) {}
      if (typeof window.gtag === 'function') window.gtag('consent', 'update', { analytics_storage: v });
      paint();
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

/* ---- Wave 1 (Dec 20, 2026): UTM attribution + GA4 lead events. No personal data is sent to GA4. ---- */
(function () {
  var d = document, w = window;
  var KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
  var SK = 'gs_utm_attribution';
  function clean(s, n) { return String(s || '').replace(/[\r\n\u0000-\u001F]+/g, ' ').replace(/<[^>]*>/g, '').trim().slice(0, n || 80); }
  function stored() { try { return JSON.parse(sessionStorage.getItem(SK) || '{}') || {}; } catch (e) { return {}; } }
  function capture() {
    var q;
    try { q = new URLSearchParams(location.search); } catch (e) { return stored(); }
    var cur = stored(), found = false, next = {};
    KEYS.forEach(function (k) { var v = clean(q.get(k)); if (v) { next[k] = v; found = true; } });
    if (found) {
      var a = clean(q.get('agent')); if (a) next.agent = a;
      try { next.landing_page = location.pathname; sessionStorage.setItem(SK, JSON.stringify(next)); } catch (e) {}
      return next;
    }
    return cur;
  }
  var utm = capture();
  function attribution() {
    var out = {}, s = stored();
    KEYS.forEach(function (k) { if (s[k]) out[k] = s[k]; });
    return out;
  }
  w.gsAttribution = attribution;

  function track(name, params) {
    try {
      if (typeof w.gtag !== 'function') return;
      var p = params || {};
      p.page_path = location.pathname;
      var a = attribution();
      KEYS.forEach(function (k) { if (a[k]) p[k] = a[k]; });
      w.gtag('event', name, p);
    } catch (e) {}
  }
  w.gsTrack = track;

  /* contact-click events (delegated, capture phase so it sees every link) */
  d.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var h = (a.getAttribute('href') || '').toLowerCase();
    var where = a.closest('footer') ? 'footer' : (a.closest('.chat') ? 'chat_panel' : 'page');
    if (h.indexOf('tel:') === 0) track('phone_click', { link_location: where });
    else if (h.indexOf('mailto:') === 0) track('email_click', { link_location: where });
    else if (h.indexOf('wa.me/') !== -1 || h.indexOf('whatsapp.com') !== -1) track('whatsapp_click', { link_location: where });
    else if (h.indexOf('bookings.cloud.microsoft') !== -1 || h.indexOf('bookwithme') !== -1 || a.classList.contains('book-link')) track('book_call_click', { link_location: where });
  }, true);

  /* calculator_used: first visitor input/change in each calculator, once per calculator per page view */
  var used = {};
  function calcEvent(e) {
    var f = e.target && e.target.closest ? e.target.closest('form[data-calc]') : null;
    if (!f) return;
    var key = f.getAttribute('data-calc') || 'unknown';
    if (used[key]) return;
    used[key] = 1;
    track('calculator_used', { calculator: key });
  }
  d.addEventListener('input', calcEvent, true);
  d.addEventListener('change', calcEvent, true);

  /* lead_form_start: first focus inside the lead form */
  var started = false;
  d.addEventListener('focusin', function (e) {
    if (started) return;
    var f = e.target && e.target.closest ? e.target.closest('#lead-form') : null;
    if (!f) return;
    started = true;
    track('lead_form_start', { form_id: 'lead-form' });
  }, true);

  /* Lead POST to the Worker: fill missing UTM fields from the stored attribution, carry utm_content
     (extra field; the Worker ignores unknown keys, and it is also appended to page_url so it shows in the lead email),
     and fire lead_submitted only when the Worker confirms ok. */
  if (typeof w.fetch === 'function') {
    var origFetch = w.fetch;
    w.fetch = function (input, init) {
      var isLead = false, calc = '';
      try {
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        if (/workers\.dev\/lead\b/.test(url) && init && typeof init.body === 'string') {
          var body = JSON.parse(init.body);
          if (body && typeof body === 'object') {
            isLead = true;
            calc = clean(body.active_calc, 80);
            var a = attribution();
            ['utm_source', 'utm_medium', 'utm_campaign'].forEach(function (k) { if (!body[k] && a[k]) body[k] = a[k]; });
            if (!body.agent) { var s = stored(); if (s.agent) body.agent = s.agent; }
            if (a.utm_content) {
              body.utm_content = a.utm_content;
              var pu = String(body.page_url || location.href);
              if (pu.indexOf('utm_content=') === -1) body.page_url = (pu + (pu.indexOf('?') === -1 ? '?' : '&') + 'utm_content=' + encodeURIComponent(a.utm_content)).slice(0, 300);
            }
            init = Object.assign({}, init, { body: JSON.stringify(body) });
          }
        }
      } catch (e) { isLead = false; }
      var p = origFetch.call(this, input, init);
      if (!isLead) return p;
      return p.then(function (res) {
        try {
          if (res && res.ok) {
            res.clone().json().then(function (j) {
              if (!j || j.ok !== false) track('lead_submitted', { form_id: 'lead-form', lead_source: calc });
            }).catch(function () { track('lead_submitted', { form_id: 'lead-form', lead_source: calc }); });
          }
        } catch (e) {}
        return res;
      });
    };
  }
})();
