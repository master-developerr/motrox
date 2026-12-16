/* Motrox tracking: Google Tag Manager, Google Analytics, PostHog, Microsoft Clarity and the Meta Pixel behind one consent choice.
   - Cookies, PostHog, Clarity and the other tools wait for Accept. Google Tag Manager (gtmWaitConsent false) starts at once in
     Consent Mode "denied": it sets no cookies and Google only receives cookieless signals until the visitor presses Accept.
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
  /* Tag Manager starts at once with consent denied (no cookies) unless gtmWaitConsent is true. It also stays on after "No thanks" or Global Privacy Control, still denied. */
  var gtmWait = CFG.gtmWaitConsent === true;
  var usePh = !!PH && listed(CFG.hosts);
  var useCl = !!CL && listed(CFG.hosts);
  /* Meta Pixel: its id is set from the admin (the build writes it into config.js). It may be set not to wait for Accept (metaWaitConsent false):
     it then loads on every visit, except for a visitor who pressed "No thanks" or sends Global Privacy Control. */
  var META = /^[0-9]{10,20}$/.test(CFG.metaPixelId || '') ? CFG.metaPixelId : '';
  var useMeta = !!META && listed(CFG.metaHosts);
  var metaWait = CFG.metaWaitConsent === true;
  /* Google Analytics 4: its measurement id is set from the admin (the build writes it into config.js). Same consent choice as the Meta Pixel.
     On a "test" address (gaTestHosts) every visit is marked as developer traffic, so it can be kept out of the reports. */
  var GA = /^G-[A-Z0-9]{6,14}$/.test(CFG.gaId || '') ? CFG.gaId : '';
  var useGa = !!GA && listed(CFG.gaHosts);
  var gaWait = CFG.gaWaitConsent === true;
  var gaTest = listed(CFG.gaTestHosts);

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
    if (/^\/(landing|offer)/.test(p)) return 'offer';
    var m = { '/about': 'about', '/contact': 'contact', '/gallery': 'gallery', '/social': 'social', '/privacy': 'legal', '/terms': 'legal', '/thank-you': 'thank_you', '/404': 'not_found' };
    return m[p] || 'other';
  }
  function serviceSlug() {
    var m = loc.pathname.match(/^\/services\/([a-z0-9-]+)(?:\.html)?\/?$/);
    return m && m[1] !== 'index' ? m[1] : '';
  }

  /* Our own count of phone and WhatsApp taps (first-party, no cookies): the tap is reported to our server, which adds the visitor's IP address
     and country, so the numbers Google Ads shows can be checked against our database (Admin, Enquiries, Phone and WhatsApp taps).
     It runs on the real address only, whatever the cookie choice, and it never changes what the tap does. */
  (function () {
    var API = (w.MOTROX_CONFIG && w.MOTROX_CONFIG.apiBase) || '';
    if (!API || !listed(CFG.hosts)) return;
    function attr() { try { return JSON.parse(w.sessionStorage.getItem('motrox_attribution') || '{}') || {}; } catch (e) { return {}; } }
    function pagePath() { var p = loc.pathname.replace(/^\//, ''); if (!p || p.slice(-1) === '/') p += 'index.html'; return p.slice(0, 200); }
    d.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a');
      if (!a || a.id === 'bkSend' || a.id === 'waSend' || a.closest('.form-status')) return;
      var href = a.getAttribute('href') || '', kind = '';
      if (/^tel:/i.test(href)) kind = 'phone';
      else if (a.hasAttribute('data-wa') || /^https:\/\/wa\.me\//.test(href)) kind = 'whatsapp';
      if (!kind) return;
      try {
        w.fetch(API + '/taps', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify({ kind: kind, location: where(a), page: pagePath(), attribution: attr() }) }).catch(function () {});
      } catch (err) {}
    }, true);
  })();

  if (!useGtm && !usePh && !useCl && !useMeta && !useGa) { w.mxTrack = function () {}; w.mxAdsDenied = function () { return false; }; w.mxMeta = function () { return {}; }; return; }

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
  /* with Google starting granted, "No thanks" (or Global Privacy Control) also removes the Google cookies already set on this visit or an earlier one */
  function clearGoogleCookies() {
    try {
      var names = d.cookie.split(';').map(function (c) { return c.split('=')[0].trim(); }).filter(function (n) { return /^(_ga|_gid|_gat|_gcl_)/.test(n); });
      var parts = loc.hostname.split('.'), hosts = ['', loc.hostname], i;
      for (i = 0; i < parts.length - 1; i++) hosts.push('.' + parts.slice(i).join('.'));
      names.forEach(function (n) { hosts.forEach(function (h) { d.cookie = n + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/' + (h ? '; domain=' + h : ''); }); });
    } catch (e) {}
  }

  var queue = [];
  var loaded = false;
  var dl = w.dataLayer = w.dataLayer || [];
  function gtag() { dl.push(arguments); }
  /* googleConsentDefault 'granted' (set in config.js): the four Google signals start GRANTED, so Google's tags set cookies and count every visit from the first page,
     until the visitor presses "No thanks" or sends Global Privacy Control (a remembered "no" also starts them denied). Anything else starts them denied until Accept. */
  /* With 'granted', Google Analytics, Google Ads conversions and Tag Manager also stay ACTIVE after "No thanks" or Global Privacy Control, but without cookies (consent denied):
     Google then receives anonymous signals only. Meta, Clarity and PostHog still stop. */
  var googleAlways = CFG.googleConsentDefault === 'granted';
  var googleOpen = CFG.googleConsentDefault === 'granted' && !(w.navigator && w.navigator.globalPrivacyControl === true) && readChoice() !== 'denied';
  if (useGtm || useGa) {
    var sig = googleOpen ? 'granted' : 'denied';
    var def = { ad_storage: sig, analytics_storage: sig, ad_user_data: sig, ad_personalization: sig };
    if (!googleOpen) def.wait_for_update = 500;
    gtag('consent', 'default', def);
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
  function pushGtm(event, props) { var o = { event: event }; for (var k in props) o[k] = props[k]; dl.push(o); }
  function deliver(event, props, id, skipMeta, skipGa, skipGtm) {
    if (useGtm && !skipGtm) pushGtm(event, props);
    if (usePh) sendPostHog(event, props);
    if (!skipMeta) metaDeliver(event, props, id);
    if (!skipGa) gaDeliver(event, props);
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
  var gtmOn = false;
  function startGtm() {
    if (gtmOn) return;
    gtmOn = true;
    dl.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    var s = d.createElement('script'); s.async = true; s.src = 'https://www.googletagmanager.com/gtm.js?id=' + GTM;
    d.head.appendChild(s);
  }

  /* ---------- Meta Pixel ---------- */
  var metaOn = false;
  function startMeta() {
    if (metaOn || !useMeta) return;
    metaOn = true;
    if (!w.fbq) {
      var n = w.fbq = function () { if (n.callMethod) n.callMethod.apply(n, arguments); else n.queue.push(arguments); };
      if (!w._fbq) w._fbq = n;
      n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
      var s = d.createElement('script'); s.async = true; s.src = 'https://connect.facebook.net/en_US/fbevents.js';
      (d.head || d.documentElement).appendChild(s);
    }
    /* no automatic button or form events: only the events listed below are ever sent */
    w.fbq('set', 'autoConfig', false, META);
    w.fbq('init', META);
    w.fbq('track', 'PageView');
    var slug = serviceSlug();
    if (slug) w.fbq('track', 'ViewContent', { content_name: slug, content_category: 'service' });
  }
  function metaParams(o) { var out = {}, k; for (k in o) if (Object.prototype.hasOwnProperty.call(o, k) && o[k] !== '' && o[k] != null) out[k] = o[k]; return out; }
  /* Events the pixel gets. A Lead carries the enquiry's reference as its event id; the server sends the same Lead with the
     same id (Conversions API), and Meta counts the pair once. Nothing here is a name, phone, email or message. */
  function metaDeliver(event, p, id) {
    if (!metaOn || typeof w.fbq !== 'function') return;
    var opts = typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? { eventID: id } : undefined;
    switch (event) {
      case 'generate_lead': w.fbq('track', 'Lead', metaParams({ content_name: p.service_label, content_category: 'enquiry', form_variant: p.form_variant }), opts); break;
      case 'whatsapp_click': w.fbq('track', 'Contact', metaParams({ content_category: 'whatsapp', location: p.location })); break;
      case 'phone_click': w.fbq('track', 'Contact', metaParams({ content_category: 'phone', location: p.location })); break;
      case 'offer_whatsapp_send': w.fbq('track', 'Contact', metaParams({ content_category: 'whatsapp', content_name: p.service_label, location: 'offer_quiz' })); break;
      case 'enquiry_form_started': w.fbq('trackCustom', 'EnquiryFormStarted', metaParams({ form_variant: p.form_variant })); break;
      case 'offer_quiz_step': w.fbq('trackCustom', 'OfferQuizStep', metaParams({ step: p.step, content_name: p.service_label })); break;
      case 'promotion_clicked': w.fbq('trackCustom', 'PromotionClicked', metaParams({ promotion_id: p.promotion_id })); break;
    }
  }
  /* ---------- Google Analytics 4 ---------- */
  var gaOn = false;
  function startGa() {
    if (gaOn || !useGa) return;
    gaOn = true;
    w['ga-disable-' + GA] = false;
    /* measurement is allowed from here; advertising signals stay denied until the visitor presses Accept */
    if (state !== 'denied') gtag('consent', 'update', { analytics_storage: 'granted' });
    var s = d.createElement('script'); s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA;
    (d.head || d.documentElement).appendChild(s);
    gtag('js', new Date());
    var cfg = { send_page_view: true };
    if (gaTest) { cfg.debug_mode = true; cfg.traffic_type = 'developer'; }
    gtag('config', GA, cfg);
    var slug = serviceSlug();
    if (slug) gtag('event', 'view_item', { items: [{ item_id: slug, item_name: slug, item_category: 'service' }] });
  }
  /* Events Google Analytics gets (the page view is sent by the tag itself). Nothing here is a name, phone, email or message. */
  function gaDeliver(event, p) {
    if (!gaOn) return;
    switch (event) {
      case 'generate_lead': gtag('event', 'generate_lead', metaParams({ service_label: p.service_label, form_variant: p.form_variant, contact_pref: p.contact_pref })); break;
      case 'whatsapp_click': gtag('event', 'whatsapp_click', metaParams({ location: p.location })); break;
      case 'phone_click': gtag('event', 'phone_click', metaParams({ location: p.location })); break;
      case 'offer_whatsapp_send': gtag('event', 'offer_whatsapp_send', metaParams({ service_label: p.service_label })); break;
      case 'enquiry_form_started': gtag('event', 'enquiry_form_started', metaParams({ form_variant: p.form_variant })); break;
      case 'offer_quiz_step': gtag('event', 'offer_quiz_step', metaParams({ step: p.step, service_label: p.service_label })); break;
      case 'promotion_clicked': gtag('event', 'promotion_clicked', metaParams({ promotion_id: p.promotion_id })); break;
    }
  }

  /* Meta's two browser identifiers, for the server-side copy of an enquiry. Only while the pixel is actually running. */
  function cookie(name) { var m = d.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; }
  w.mxMeta = function () {
    var out = {};
    if (!metaOn) return out;
    var fbp = cookie('_fbp'), fbc = cookie('_fbc');
    if (!fbc) {
      var q = new URLSearchParams(loc.search).get('fbclid');
      if (!q) { try { q = (JSON.parse(w.sessionStorage.getItem('motrox_attribution') || '{}') || {}).fbclid; } catch (e) {} }
      if (q && /^[A-Za-z0-9_-]{10,200}$/.test(q)) fbc = 'fb.1.' + Date.now() + '.' + q;
    }
    if (/^fb\.[0-2]\.\d{10,16}\.\d{5,20}$/.test(fbp)) out.fbp = fbp;
    if (/^fb\.[0-2]\.\d{10,16}\.[A-Za-z0-9_-]{10,200}$/.test(fbc)) out.fbc = fbc;
    return out;
  };
  /* true after "No thanks" or Global Privacy Control: the server then keeps this enquiry out of advertising reports */
  w.mxAdsDenied = function () { return state === 'denied'; };

  function grant(remembered) {
    if (state === 'granted') return;
    state = 'granted'; if (!remembered) writeChoice('granted');
    if (useGtm) gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
    if (!loaded) {
      loaded = true;
      if (useGtm) startGtm();
      if (useCl) startClarity();
      if (useMeta) startMeta();
    }
    if (useGa) {
      w['ga-disable-' + GA] = false;
      startGa();
      gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
    }
    var pt = pageType();
    deliver('page_view', clean({ page_type: pt }));
    var slug = serviceSlug();
    if (slug) deliver('service_view', clean({ service_slug: slug, page_type: pt }));
    queue.splice(0).forEach(function (q) { deliver(q[0], q[1], q[2], q[3], q[4], q[5]); });
  }
  function deny() {
    state = 'denied'; writeChoice('denied'); queue.length = 0; clearOwnStorage();
    if (useGtm || useGa) clearGoogleCookies();
    if (useGtm || useGa) gtag('consent', 'update', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    if (useGa && !googleAlways) w['ga-disable-' + GA] = true;
    if (typeof w.clarity === 'function') w.clarity('consent', false);
    if (metaOn && typeof w.fbq === 'function') w.fbq('consent', 'revoke');
  }

  /* The one function the rest of the site uses. Before a choice it keeps a few events; after "no" it drops everything. */
  w.mxTrack = function (event, props, id) {
    var gtmEarly = useGtm && !gtmWait;
    var gaKeep = googleAlways && gaOn; /* Analytics keeps counting after "no", cookieless */
    if (EVENTS.indexOf(event) < 0 || (state === 'denied' && !gtmEarly && !gaKeep)) return;
    var p = clean(Object.assign({ page_type: pageType() }, props));
    if (state === 'granted') { deliver(event, p, id); return; }
    /* after "no": only Tag Manager and Google Analytics hear it, with consent still denied (cookieless signals) */
    if (state === 'denied') { if (gtmEarly) pushGtm(event, p); if (gaKeep) gaDeliver(event, p); return; }
    /* no choice yet: the Meta Pixel and Tag Manager (when set not to wait) get it now; the others keep a few events until a choice is made */
    var sentMeta = metaOn && !metaWait;
    var sentGa = gaOn && !gaWait;
    if (sentMeta) metaDeliver(event, p, id);
    if (sentGa) gaDeliver(event, p);
    if (gtmEarly) pushGtm(event, p);
    if (queue.length < 30) queue.push([event, p, id, sentMeta, sentGa, gtmEarly]);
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
    var early = useMeta && !metaWait, earlyGa = useGa && !gaWait, earlyGtm = useGtm && !gtmWait;
    var gtmNote = !earlyGtm ? ''
      : googleOpen ? ' Google\'s measurement and advert tags also start as soon as you visit and may set cookies; choose No thanks to stop the cookies. Google Analytics and Google Ads then keep counting visits and enquiries without cookies.'
      : ' Google\'s measurement tag also runs in a limited mode without cookies, even if you say No thanks, so we can count visits and enquiries.';
    var starts = early && earlyGa ? 'Counting visits with Google Analytics and measuring our Facebook and Instagram adverts starts'
      : early ? 'Measuring our Facebook and Instagram adverts starts'
      : earlyGa ? 'Counting visits with Google Analytics starts' : '';
    var intro = starts
      ? 'We would like to use cookies and similar tools to see which pages help people and to measure our adverts. ' + starts + ' as soon as you visit; choose No thanks to stop it. Everything else is switched on only if you say yes, and you can change your mind at any time.' + gtmNote
      : 'We would like to use cookies and similar tools to see which pages help people and to measure our adverts. ' + (earlyGtm ? (googleOpen ? 'Tools other than Google\'s are switched on only if you say yes' : 'Cookies and the other tools are switched on only if you say yes') : 'Nothing is switched on unless you say yes') + ', and you can change your mind at any time.' + gtmNote;
    banner.innerHTML = '<p>' + intro + ' <a href="/privacy.html">Privacy policy</a></p>' +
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
    if (gpc) { state = 'denied'; clearOwnStorage(); if (useGtm || useGa) clearGoogleCookies(); }
    else if (saved === 'granted') grant(true);
    else if (saved === 'denied') state = 'denied';
    else openBanner();
    if (useGtm && !gtmWait) startGtm();
    if (useMeta && !metaWait && state !== 'denied') startMeta();
    if (useGa && !gaWait && (state !== 'denied' || googleAlways)) startGa();
    hashOpen();
  }
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', start); else start();
})();
