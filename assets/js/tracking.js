/* Motrox tracking: Google Tag Manager, PostHog and Microsoft Clarity behind one consent choice.
   - Nothing loads, and nothing is stored in the browser, until the visitor presses Accept.
   - Every event goes through mxTrack(), which only passes an allow-list of harmless properties:
     never a name, phone, email, car, message, IP address or advertising click id.
   - Settings live in assets/js/config.js (window.MOTROX_CONFIG.tracking). With no ids there, or on a host
     that is not listed, this file does nothing at all and shows no banner. */
(function () {
  'use strict';
  var w = window, d = document, loc = location;
  var CFG = (w.MOTROX_CONFIG && w.MOTROX_CONFIG.tracking) || {};
  var GTM = /^GTM-[A-Z0-9]{4,12}$/.test(CFG.gtmId || '') ? CFG.gtmId : '';
  var PH = /^phc_[A-Za-z0-9]{20,80}$/.test(CFG.posthogKey || '') ? CFG.posthogKey : '';
  var CL = /^[a-z0-9]{6,20}$/.test(CFG.clarityId || '') ? CFG.clarityId : '';
  var PH_HOST = /^https:\/\/[a-z0-9.-]+\.posthog\.com$/.test(CFG.posthogHost || '') ? CFG.posthogHost : 'https://eu.i.posthog.com';
  function listed(list) { return Array.isArray(list) && list.indexOf(loc.hostname) > -1; }
  var useGtm = !!GTM && listed(CFG.gtmHosts);
  var usePh = !!PH && listed(CFG.hosts);
  var useCl = !!CL && listed(CFG.hosts);

  var EVENTS = ['page_view', 'service_view', 'enquiry_form_started', 'enquiry_form_validation_error', 'generate_lead',
    'enquiry_saved', 'enquiry_save_failed', 'whatsapp_click', 'phone_click', 'offer_quiz_step', 'offer_whatsapp_send', 'promotion_clicked'];
  /* property name -> kind: s text, n small number, a list of field names */
  var ALLOW = { page_type: 's', service_slug: 's', form_variant: 's', service_label: 's', contact_pref: 's', fields: 'a', outcome: 's', location: 's', step: 'n', promotion_id: 's' };

  function clean(props) {
    var out = {}, k, v;
    props = props || {};
    for (k in ALLOW) {
      if (!Object.prototype.hasOwnProperty.call(ALLOW, k) || props[k] == null) continue;
      v = props[k];
      if (ALLOW[k] === 'n') { if (typeof v === 'number' && isFinite(v) && v >= 0 && v <= 20) out[k] = v; }
      else if (ALLOW[k] === 'a') {
        if (Array.isArray(v)) { v = v.filter(function (x) { return typeof x === 'string' && /^[a-z0-9_-]{1,30}$/i.test(x); }).slice(0, 10); if (v.length) out[k] = v; }
      } else if (typeof v === 'string') {
        v = v.replace(/\s+/g, ' ').trim().slice(0, 60);
        /* looks like an email, a phone number or a click id: drop it rather than send it */
        if (v && !/@/.test(v) && !/\d(?:\D*\d){6}/.test(v) && !/gclid|gbraid|wbraid|fbclid/i.test(v)) out[k] = v;
      }
    }
    return out;
  }

  function pageType() {
    var p = loc.pathname.replace(/\/index\.html$/, '/').replace(/\.html$/, '').replace(/\/+$/, '');
    if (p === '' || p === '/') return 'home';
    if (p === '/services') return 'service_index';
    if (/^\/services\//.test(p)) return 'service';
    if (p === '/blog') return 'blog_index';
    if (/^\/blog\//.test(p)) return 'blog_post';
    if (/^\/offer/.test(p)) return 'offer';
    var m = { '/about': 'about', '/contact': 'contact', '/gallery': 'gallery', '/social': 'social', '/privacy': 'legal', '/terms': 'legal', '/thank-you': 'thank_you', '/404': 'not_found' };
    return m[p] || 'other';
  }
  function serviceSlug() {
    var m = loc.pathname.match(/^\/services\/([a-z0-9-]+)(?:\.html)?\/?$/);
    return m && m[1] !== 'index' ? m[1] : '';
  }

  if (!useGtm && !usePh && !useCl) { w.mxTrack = function () {}; return; }

  /* ---------- consent: remembered for 12 months; Global Privacy Control counts as "no" ---------- */
  var KEY = 'mx-consent', YEAR = 365 * 864e5;
  var state = 'unknown'; /* unknown | granted | denied */
  function readChoice() {
    try {
      var v = JSON.parse(w.localStorage.getItem(KEY) || 'null');
      if (v && (v.v === 'granted' || v.v === 'denied') && Date.now() - v.t < YEAR) return v.v;
    } catch (e) {}
    return 'unknown';
  }
  function writeChoice(v) { try { w.localStorage.setItem(KEY, JSON.stringify({ v: v, t: Date.now() })); } catch (e) {} }
  function clearOwnStorage() { try { w.localStorage.removeItem('mx-vid'); } catch (e) {} }

  var queue = [];
  var loaded = false;
  var dl = w.dataLayer = w.dataLayer || [];
  function gtag() { dl.push(arguments); }
  if (useGtm) {
    gtag('consent', 'default', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', wait_for_update: 500 });
  }

  function visitorId() {
    try {
      var id = w.localStorage.getItem('mx-vid');
      if (!id) { id = (w.crypto && w.crypto.randomUUID) ? w.crypto.randomUUID() : String(Math.random()).slice(2) + Date.now(); w.localStorage.setItem('mx-vid', id); }
      return id;
    } catch (e) { return 'anonymous'; }
  }
  function sendPostHog(event, props) {
    var body = {
      api_key: PH, event: event, distinct_id: visitorId(), timestamp: new Date().toISOString(),
      properties: Object.assign({ $current_url: loc.origin + loc.pathname, $host: loc.host, $lib: 'motrox-site', $process_person_profile: false }, props)
    };
    try { w.fetch(PH_HOST + '/capture/', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(body) }).catch(function () {}); } catch (e) {}
  }
  function deliver(event, props) {
    if (useGtm) { var o = { event: event }; for (var k in props) o[k] = props[k]; dl.push(o); }
    if (usePh) sendPostHog(event, props);
  }

  /* Clarity records the screen, so every form area is hidden from it, whatever the project's masking setting is. */
  var MASKED = 'form, input, textarea, select, .form-status, .bkq-pane, .bk-in, #bkMsg, #bkb';
  function maskForms(root) {
    try { [].forEach.call((root || d).querySelectorAll(MASKED), function (el) { el.setAttribute('data-clarity-mask', 'True'); }); } catch (e) {}
  }
  function startClarity() {
    w.clarity = w.clarity || function () { (w.clarity.q = w.clarity.q || []).push(arguments); };
    var cs = d.createElement('script'); cs.async = true; cs.src = 'https://www.clarity.ms/tag/' + CL;
    (d.head || d.documentElement).appendChild(cs);
    w.clarity('consentv2', { ad_Storage: 'granted', analytics_Storage: 'granted' });
    maskForms(d);
    if ('MutationObserver' in w) new MutationObserver(function (ms) {
      ms.forEach(function (m) { [].forEach.call(m.addedNodes, function (n) { if (n.nodeType === 1) { maskForms(n); if (n.matches && n.matches(MASKED)) n.setAttribute('data-clarity-mask', 'True'); } }); });
    }).observe(d.documentElement, { childList: true, subtree: true });
  }
  function startGtm() {
    gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
    dl.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    var s = d.createElement('script'); s.async = true; s.src = 'https://www.googletagmanager.com/gtm.js?id=' + GTM;
    d.head.appendChild(s);
  }

  function grant(remembered) {
    if (state === 'granted') return;
    state = 'granted'; if (!remembered) writeChoice('granted');
    if (!loaded) {
      loaded = true;
      if (useGtm) startGtm();
      if (useCl) startClarity();
    }
    var pt = pageType();
    deliver('page_view', clean({ page_type: pt }));
    var slug = serviceSlug();
    if (slug) deliver('service_view', clean({ service_slug: slug, page_type: pt }));
    queue.splice(0).forEach(function (q) { deliver(q[0], q[1]); });
  }
  function deny() {
    state = 'denied'; writeChoice('denied'); queue.length = 0; clearOwnStorage();
    if (useGtm) gtag('consent', 'update', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    if (typeof w.clarity === 'function') w.clarity('consent', false);
  }

  /* The one function the rest of the site uses. Before a choice it keeps a few events; after "no" it drops everything. */
  w.mxTrack = function (event, props) {
    if (EVENTS.indexOf(event) < 0 || state === 'denied') return;
    var p = clean(Object.assign({ page_type: pageType() }, props));
    if (state === 'granted') deliver(event, p);
    else if (queue.length < 30) queue.push([event, p]);
  };

  /* ---------- the banner: no accept without an equally easy "no thanks" ---------- */
  var banner = null;
  function closeBanner() { if (banner && banner.parentNode) banner.parentNode.removeChild(banner); banner = null; }
  function openBanner() {
    if (banner) return;
    var me = d.currentScript || d.querySelector('script[src*="tracking.js"]');
    var base = ((me && me.src) || '').replace(/js\/tracking\.js.*$/, '');
    if (base && !d.querySelector('link[href$="consent.css"]')) {
      var css = d.createElement('link'); css.rel = 'stylesheet'; css.href = base + 'css/consent.css'; d.head.appendChild(css);
    }
    banner = d.createElement('div');
    banner.className = 'mx-consent'; banner.setAttribute('role', 'region'); banner.setAttribute('aria-label', 'Cookies and analytics');
    banner.innerHTML = '<p>We would like to use cookies and similar tools to see which pages help people and to measure our adverts. Nothing is switched on unless you say yes, and you can change your mind at any time. <a href="/privacy.html">Privacy policy</a></p>' +
      '<div class="mx-consent-btns"><button type="button" data-mx="no">No thanks</button><button type="button" data-mx="yes">Accept</button></div>';
    banner.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button[data-mx]');
      if (!b) return;
      if (b.getAttribute('data-mx') === 'yes') grant(false); else deny();
      closeBanner();
    });
    d.body.appendChild(banner);
  }
  /* lets the privacy page (or a footer link) reopen the choice: href="#cookie-settings" */
  w.mxConsentOpen = function () { closeBanner(); openBanner(); };
  function hashOpen() { if (loc.hash === '#cookie-settings') w.mxConsentOpen(); }
  w.addEventListener('hashchange', hashOpen);

  /* ---------- what to track (listeners are passive; they never change what a click does) ---------- */
  function where(el) {
    if (el.closest('.ab-wa, .ab-call, .actionbar')) return 'mobile_bar';
    if (el.closest('header, nav, .nav-bar')) return 'header';
    if (el.closest('footer')) return 'footer';
    var s = el.closest('section[id]');
    return s && /^[a-z0-9_-]{1,30}$/i.test(s.id) ? s.id : 'body';
  }
  d.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a');
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (a.id === 'bkSend' || a.id === 'waSend') {
      var picked = [].map.call(d.querySelectorAll('#bkb .bkc[data-g="svc"][aria-pressed="true"]'), function (b) { return b.getAttribute('data-v'); }).join(', ');
      w.mxTrack('offer_whatsapp_send', { service_label: picked, page_type: 'offer' });
      return;
    }
    if (a.closest('.form-status')) return;
    if (a.hasAttribute('data-promo')) w.mxTrack('promotion_clicked', { promotion_id: a.getAttribute('data-promo') });
    if (/^tel:/i.test(href)) w.mxTrack('phone_click', { location: where(a) });
    else if (a.hasAttribute('data-wa') || /^https:\/\/wa\.me\//.test(href)) w.mxTrack('whatsapp_click', { location: where(a) });
  }, true);

  /* first typing in each enquiry form */
  [].forEach.call(d.querySelectorAll('form[data-inquiry]'), function (form) {
    form.addEventListener('focusin', function () {
      w.mxTrack('enquiry_form_started', { form_variant: form.id === 'dlg-form' ? 'dialog' : 'inline', page_type: pageType() });
    }, { once: true });
  });

  /* the offer page quiz: one event each time a new question is shown */
  var quiz = d.getElementById('bkb');
  if (quiz && 'MutationObserver' in w) {
    var panes = [].slice.call(quiz.querySelectorAll('.bkq-pane'));
    var lastStep = -1;
    new MutationObserver(function () {
      var i = panes.findIndex(function (p) { return !p.hidden; });
      if (i < 0 || i === lastStep) return;
      lastStep = i;
      if (i === 0) return;
      var picked = [].map.call(quiz.querySelectorAll('.bkc[data-g="svc"][aria-pressed="true"]'), function (b) { return b.getAttribute('data-v'); }).join(', ');
      w.mxTrack('offer_quiz_step', { step: i + 1, service_label: picked, page_type: 'offer' });
    }).observe(quiz, { attributes: true, attributeFilter: ['hidden'], subtree: true });
  }

  /* ---------- start ---------- */
  function start() {
    var gpc = w.navigator && w.navigator.globalPrivacyControl === true;
    var saved = readChoice();
    if (gpc) { state = 'denied'; clearOwnStorage(); }
    else if (saved === 'granted') grant(true);
    else if (saved === 'denied') state = 'denied';
    else openBanner();
    hashOpen();
  }
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', start); else start();
})();
