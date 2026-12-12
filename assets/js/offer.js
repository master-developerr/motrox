/* Offer page booking quiz: sends what the visitor chose to the Motrox API, so the admin sees it like any other enquiry.
   - Name and phone are required on the last step: "Send on WhatsApp" does nothing but explain what is missing until both look right
     (the same rules as the enquiry form). Nothing is saved or tracked for a blocked press.
   - While they type a number the half-finished quiz is saved as an "unfinished entry"; pressing "Send on WhatsApp" turns it
     into an enquiry (same key, so it never appears twice).
   - Once both are filled in it never blocks or changes the WhatsApp hand-off: no waiting, no errors shown. A copy the browser could not send is kept
     and retried on the next page load (the same retry list the enquiry form uses).
   - Settings come from assets/js/config.js (apiBase, liveCapture). Nothing is sent when apiBase is empty. */
(function () {
  'use strict';
  var d = document, w = window;
  var f = d.getElementById('bkb');
  var CFG = w.MOTROX_CONFIG || {};
  var API = String(CFG.apiBase || '').replace(/\/+$/, '');
  if (!f) return;
  var LIVE = CFG.liveCapture !== false;
  var PENDING_KEY = 'motrox_pending_leads', ATTR_KEY = 'motrox_attribution';
  var ATTR_FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'gbraid', 'wbraid', 'fbclid'];
  var nameIn = d.getElementById('bkName'), phoneIn = d.getElementById('bkPhone'), modelIn = d.getElementById('bkModel'), sendBtn = d.getElementById('bkSend');
  if (!phoneIn || !sendBtn) return;

  /* Name and phone are required. This guard runs even when no API address is set, and it is registered before the save
     listener below, so a blocked press neither saves nor reaches the tracking script (no conversion is counted). */
  var errBox = d.getElementById('bkErr'), shown = false;
  var LETTER; try { LETTER = new RegExp('\\p{L}', 'u'); } catch (e) { LETTER = /[A-Za-zÀ-ɏ؀-ۿ]/; }
  function nameProblem() {
    var v = clean(nameIn && nameIn.value);
    if (!v) return 'Please add your name.';
    if (v.length < 2 || !LETTER.test(v)) return 'Please enter your name, using letters.';
    if (/[<>]|https?:|www\./i.test(v)) return 'Please enter just your name.';
    return '';
  }
  function phoneProblem() {
    var v = clean(phoneIn.value), n = v.replace(/\D/g, '');
    if (n.length < 7) return 'Please add a number we can reach you on.';
    if (!/^\+?[0-9\s().\-]+$/.test(v)) return 'Use digits only, for example +971 50 123 4567.';
    if (n.length > 15) return 'That number is too long. Please check it.';
    return '';
  }
  function ready() { return !nameProblem() && !phoneProblem(); }
  function showProblems(focus) {
    var np = nameProblem(), pp = phoneProblem();
    if (nameIn) nameIn.setAttribute('aria-invalid', np ? 'true' : 'false');
    phoneIn.setAttribute('aria-invalid', pp ? 'true' : 'false');
    if (errBox) { errBox.textContent = np && pp ? 'Please add your name and a number we can reach you on.' : np || pp; errBox.hidden = !(np || pp); }
    if (focus) { var bad = np && nameIn ? nameIn : pp ? phoneIn : null; if (bad) bad.focus(); }
  }
  function refresh() { sendBtn.setAttribute('aria-disabled', ready() ? 'false' : 'true'); }
  function guard(e) {
    if (ready()) { showProblems(false); return; }
    e.preventDefault(); e.stopImmediatePropagation();
    shown = true; showProblems(true);
  }
  sendBtn.addEventListener('click', guard);
  sendBtn.addEventListener('auxclick', guard);
  f.addEventListener('input', function () { refresh(); if (shown) showProblems(false); });
  refresh();

  if (!API) return;

  function store(k) { try { return w[k]; } catch (e) { return null; } }
  function uuid() {
    var c = w.crypto || w.msCrypto;
    if (c && c.randomUUID) return c.randomUUID();
    var b = new Uint8Array(16);
    if (c && c.getRandomValues) c.getRandomValues(b); else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = [].map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  /* where this visit came from: first page of the session only (the enquiry form's other pages do the same) */
  (function () {
    var s = store('sessionStorage'); if (!s) return;
    try {
      if (s.getItem(ATTR_KEY)) return;
      var q = new URLSearchParams(location.search), a = { landing_page: (location.pathname + location.search).slice(0, 500), referrer: (d.referrer || '').slice(0, 500) };
      ATTR_FIELDS.forEach(function (k) { var v = q.get(k); if (v) a[k] = v.slice(0, 255); });
      s.setItem(ATTR_KEY, JSON.stringify(a));
    } catch (e) {}
  })();
  function attribution() { try { return JSON.parse(store('sessionStorage').getItem(ATTR_KEY) || '{}') || {}; } catch (e) { return {}; } }

  /* the retry list shared with the enquiry form (assets/js/site.js) */
  function pendingList() { try { var v = JSON.parse(store('localStorage').getItem(PENDING_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function pendingSave(list) { try { store('localStorage').setItem(PENDING_KEY, JSON.stringify(list.slice(-20))); } catch (e) {} }
  function pendingAdd(item) { pendingSave(pendingList().filter(function (i) { return i && i.key !== item.key; }).concat([item])); }
  function pendingRemove(key) { pendingSave(pendingList().filter(function (i) { return i && i.key !== key; })); }
  function trk(name, props, id) { try { if (w.mxTrack) w.mxTrack(name, props, id); } catch (e) {} }

  function post(path, payload) {
    return fetch(API + path, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(payload) })
      .then(function (r) {
        if (path === '/leads' && (r.ok || (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429))) pendingRemove(payload.idempotency_key);
        if (!r.ok) throw new Error(r.status);
        return r.json().catch(function () { return {}; });
      });
  }
  (function retryOld() {
    var now = Date.now(), list = pendingList().filter(function (i) { return i && i.key && i.payload && now - i.t < 7 * 864e5; });
    pendingSave(list);
    list.forEach(function (i) { post('/leads', i.payload).catch(function () {}); });
  })();

  /* Cloudflare Turnstile: soft and optional, loaded the first time the visitor touches the quiz. A missing token never stops a send. */
  var ts = '', tsStarted = false;
  function turnstileInit() {
    if (!CFG.turnstileSiteKey || tsStarted) return; tsStarted = true;
    function draw() {
      if (!w.turnstile) return;
      var box = d.createElement('div'); box.setAttribute('aria-hidden', 'true'); box.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
      f.appendChild(box);
      try { w.turnstile.render(box, { sitekey: CFG.turnstileSiteKey, appearance: 'interaction-only', callback: function (t) { ts = t; }, 'expired-callback': function () { ts = ''; }, 'error-callback': function () { ts = ''; } }); } catch (e) {}
    }
    if (w.turnstile) return draw();
    var s = d.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true; s.onload = draw; d.head.appendChild(s);
  }

  /* ---------- what the visitor chose ---------- */
  function picked(group) {
    return [].map.call(f.querySelectorAll('.bkc[data-g="' + group + '"][aria-pressed="true"]'), function (b) { return b.getAttribute('data-v'); });
  }
  function clean(s) { return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim(); }
  var digits = function (v) { return String(v || '').replace(/\D/g, ''); };
  var key = null;

  function payload() {
    var svc = picked('svc'), make = picked('make')[0] || '', day = picked('day')[0] || '', time = picked('time')[0] || '';
    var car = [make === 'Other' ? '' : make, clean(modelIn && modelIn.value)].filter(Boolean).join(' ');
    var when = [day, time.toLowerCase()].filter(Boolean).join(', ');
    var lines = ['Booking quiz on the offer page.'];
    if (svc.length) lines.push('Service: ' + svc.join(', '));
    if (car) lines.push('Car: ' + car);
    if (when) lines.push('When: ' + when);
    return {
      idempotency_key: key || (key = uuid()),
      attribution: attribution(),
      name: clean(nameIn && nameIn.value).slice(0, 150) || 'Offer page visitor (no name given)',
      phone: clean(phoneIn.value).slice(0, 40),
      car: car.slice(0, 150),
      service: svc.join(', ').slice(0, 120),
      message: lines.join('\n').slice(0, 4000),
      contact_pref: 'WhatsApp',
      page: 'landing/index.html'
    };
  }
  /* Meta: the browser identifiers (only while the pixel runs) and whether the visitor said no */
  function withMeta(p) {
    try { var m = w.mxMeta ? w.mxMeta() : {}; if (m.fbp) p.fbp = m.fbp; if (m.fbc) p.fbc = m.fbc; if (w.mxAdsDenied && w.mxAdsDenied()) p.ads_denied = true; } catch (e) {}
    return p;
  }
  var reachable = function () { return digits(phoneIn.value).length >= 7; };

  /* unfinished entry: saved a moment after the visitor stops typing, only once there is a number to reach them on */
  var timer = null, lastLive = '';
  function live() {
    if (!LIVE || !reachable()) return;
    var p = withMeta(payload()), body = JSON.stringify(p);
    if (body === lastLive) return;
    lastLive = body;
    post('/captures', p).catch(function () { lastLive = ''; });
  }
  function soon() { clearTimeout(timer); timer = setTimeout(live, 900); }
  f.addEventListener('input', soon);
  f.addEventListener('click', function (e) { turnstileInit(); if (e.target.closest && e.target.closest('.bkc')) soon(); });
  f.addEventListener('focusin', turnstileInit, { once: true });

  /* the send: a normal enquiry, saved without ever waiting for it */
  sendBtn.addEventListener('click', function () {
    clearTimeout(timer);
    if (!reachable()) return; /* no number: nothing is saved, and WhatsApp opens as it always did */
    var p = withMeta(payload());
    if (ts) p.turnstile_token = ts;
    var k = p.idempotency_key;
    pendingAdd({ key: k, t: Date.now(), payload: p });
    /* the reference is also the Meta event id: the server sends the same Lead with the same id and Meta counts it once */
    trk('generate_lead', { form_variant: 'quiz', service_label: picked('svc').join(', '), contact_pref: 'WhatsApp' }, 'MX-' + k.replace(/-/g, '').slice(0, 8).toUpperCase());
    post('/leads', p).then(function (res) {
      trk('enquiry_saved', { outcome: 'saved', form_variant: 'quiz' }, res && res.reference);
      if (key === k) { key = null; lastLive = ''; } /* the next quiz from this page gets a fresh key */
      ts = '';
    }, function () { trk('enquiry_save_failed', { outcome: 'network', form_variant: 'quiz' }); });
  });
})();
