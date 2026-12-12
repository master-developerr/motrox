/* MOTROX official site: shared behaviour.
   Motion: GSAP + ScrollTrigger, self-hosted in assets/js/vendor. Text reveals once; decorative layers and the
   How it works car journey are scrubbed to the scroll. Without GSAP the same elements
   reveal with IntersectionObserver + CSS, and everything stays readable with no JS at all. */
(function(){
  var d=document, html=d.documentElement, WA='971585882654';
  var reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var G=window.gsap, ST=window.ScrollTrigger, useG=!!(G&&ST)&&!reduce;
  function $$(s,root){ return [].slice.call((root||d).querySelectorAll(s)); }
  $$('[data-year]').forEach(function(y){ y.textContent=new Date().getFullYear(); });

  /* Header state + reading progress + mobile dock */
  var nav=d.getElementById('nav'), prog=d.getElementById('pageProg'), ticking=false;
  var bar=d.getElementById('actionbar'), heroEl=d.querySelector('.hero,.phero,.sp-hero,.cat-hero,.fx-hero,.ab-hero,.bl-hero,.po-hero,.so-hero,.ct-hero'), footCta=d.querySelector('.foot-cta');
  var dkPast=false, dkEnd=false, dkIO='IntersectionObserver' in window;
  function dock(){
    if(!bar) return;
    var past=heroEl&&dkIO? dkPast : window.scrollY>400;
    bar.classList.toggle('show', past && !dkEnd);
  }
  if(bar && dkIO){ /* no layout reads while scrolling: observers report hero / footer CTA crossings */
    if(heroEl) new IntersectionObserver(function(es){ dkPast=!es[0].isIntersecting && es[0].boundingClientRect.top<0; dock(); },{rootMargin:'-80px 0px 0px 0px'}).observe(heroEl);
    if(footCta) new IntersectionObserver(function(es){ dkEnd=es[0].isIntersecting || es[0].boundingClientRect.top<0; dock(); },{rootMargin:'0px 0px -40px 0px'}).observe(footCta);
  }
  function onScroll(){
    var y=window.scrollY||0, h=html.scrollHeight-window.innerHeight;
    if(nav) nav.classList.toggle('scrolled', y>40);
    if(prog) prog.style.transform='scaleX('+(h>0?Math.min(1,y/h):0)+')';
    dock(); ticking=false;
  }
  window.addEventListener('scroll',function(){ if(!ticking){ticking=true;requestAnimationFrame(onScroll);} },{passive:true});

  /* Mobile menu */
  var mb=d.getElementById('menuBtn'), sheet=d.getElementById('sheet');
  if(mb&&sheet){
    mb.addEventListener('click',function(){
      var open=mb.getAttribute('aria-expanded')==='true';
      mb.setAttribute('aria-expanded',String(!open)); mb.setAttribute('aria-label',open?'Open menu':'Close menu');
      sheet.hidden=open; d.body.style.overflow=open?'':'hidden';
      if(!open && useG){ var sItems=sheet.querySelectorAll('li, .sheet-foot > *'); G.killTweensOf(sItems); G.fromTo(sItems,{y:24,autoAlpha:0},{y:0,autoAlpha:1,duration:.5,stagger:.04,ease:'power3.out',overwrite:true,clearProps:'transform,opacity,visibility'}); }
    });
    sheet.addEventListener('click',function(e){ if(e.target.closest('a')) mb.click(); });
    d.addEventListener('keydown',function(e){ if(e.key==='Escape'&&!sheet.hidden) mb.click(); });
  }

  /* Split headings into words (keeps nested spans like .tone) */
  function splitWords(el){
    if(el.dataset.splitDone) return []; el.dataset.splitDone='1';
    var out=[];
    (function walk(node){
      [].slice.call(node.childNodes).forEach(function(n){
        if(n.nodeType===3){
          var parts=n.textContent.split(/(\s+)/), frag=d.createDocumentFragment();
          parts.forEach(function(p){
            if(!p) return;
            if(/^\s+$/.test(p)){ frag.appendChild(d.createTextNode(p)); return; }
            var s=d.createElement('span'); s.className='split-w'; s.textContent=p; frag.appendChild(s); out.push(s);
          });
          n.parentNode.replaceChild(frag,n);
        } else if(n.nodeType===1 && !n.classList.contains('slot')) walk(n);
      });
    })(el);
    return out;
  }
  /* Gradient-clipped text can't be split per word without losing the gradient, so keep those whole */
  function splittable(el){ return !el.querySelector('.gt, .gt-red') && !/background-clip/.test(getComputedStyle(el).webkitBackgroundClip||''); }

  if(useG){
    G.registerPlugin(ST);
    ST.config({ignoreMobileResize:true});
    html.classList.add('gsap-on');

    /* Hero entrance */
    var lines=$$('[data-hero-line] > span'), fades=$$('[data-hero]');
    var tl=G.timeline({defaults:{ease:'power4.out'}});
    if(lines.length) tl.from(lines,{yPercent:110,duration:1.1,stagger:.09});
    if(fades.length) tl.from(fades,{autoAlpha:0,y:24,duration:.8,stagger:.07},lines.length?'-=0.75':0);
    var poster=d.querySelector('.hero-video');
    if(poster) tl.from(poster,{scale:1.12,duration:2.2,ease:'power2.out'},0);
    /* first visit: wait for the shutter to lift before the hero plays */
    if(window.__mxIntro && !window.__mxOpened){ tl.pause(); window.addEventListener('mx:open',function(){ tl.play(); },{once:true}); setTimeout(function(){ if(tl.paused()) tl.play(); },3600); }

    /* Headings: word rise */
    $$('[data-split]').forEach(function(h){
      if(h.closest('[data-hero]')) return;
      var words=splitWords(h);
      if(!words.length) return;
      G.from(words,{yPercent:60,autoAlpha:0,rotate:2,duration:.8,stagger:.035,ease:'power3.out',scrollTrigger:{trigger:h,start:'top 88%',once:true}});
    });

    /* Groups: children stagger in */
    $$('[data-stagger]').forEach(function(g){
      var kids=[].slice.call(g.children);
      G.from(kids,{y:40,autoAlpha:0,duration:.8,stagger:.08,ease:'power3.out',scrollTrigger:{trigger:g,start:'top 86%',once:true}});
    });

    /* Journal stairs: cards rise one after another into their step, then the step treads draw in */
    $$('[data-stairs]').forEach(function(g){
      var kids=[].slice.call(g.children);
      var mm=G.matchMedia();
      /* Steps go down 01 → 02 → 03, left to right; each scroll beat drops in the next card */
      function stairsTl(st){
        var tl=G.timeline({defaults:{ease:'none'},scrollTrigger:st});
        G.set(kids,{y:-140,autoAlpha:0,rotation:function(i){return [-3,2,-2][i%3];}});
        kids.forEach(function(k,i){
          var at=i*1.2, img=k.querySelector('.pm img');
          tl.to(k,{y:0,autoAlpha:1,rotation:0,duration:1,ease:'power3.out'},at);
          if(img) tl.fromTo(img,{scale:1.25},{scale:1,duration:1,ease:'power2.out'},at);
          tl.add(function(){ k.classList.toggle('on',tl.scrollTrigger?tl.scrollTrigger.direction>0:true); },at+.9);
        });
        tl.to({},{duration:.4});
        return tl;
      }
      var sec=g.closest('section')||g, head=sec.querySelector('.sec-head')||g;
      /* Tall screens: the section holds with the title still in view under the nav while the cards land */
      mm.add('(min-width:1001px) and (min-height:860px)',function(){
        stairsTl({trigger:sec,pin:true,anticipatePin:1,refreshPriority:1,scrub:1,invalidateOnRefresh:true,
          start:function(){ return 'top+='+Math.max(0,Math.round(head.getBoundingClientRect().top-sec.getBoundingClientRect().top-104))+' top'; },
          end:function(){ return '+='+Math.round(window.innerHeight*2); },
          onLeave:function(){ g.classList.add('stepped'); }});
        return function(){ g.classList.add('stepped'); };
      });
      /* Shorter laptop screens: no hold, the cards land one by one as the row scrolls up under the title */
      mm.add('(min-width:1001px) and (max-height:859px)',function(){
        stairsTl({trigger:g,start:'top 92%',end:'bottom 70%',scrub:1,onLeave:function(){ g.classList.add('stepped'); }});
        return function(){ g.classList.add('stepped'); };
      });
      mm.add('(max-width:1000px)',function(){
        g.classList.add('stepped');
        G.from(kids,{y:40,autoAlpha:0,duration:.8,stagger:.08,ease:'power3.out',scrollTrigger:{trigger:g,start:'top 86%',once:true}});
      });
    });

    /* ---------- Scroll-linked motion (scrubbed to the scrollbar; decorative layers only, text still reveals once) ---------- */
    var mmFx=G.matchMedia();
    mmFx.add({desk:'(min-width:901px)',mob:'(max-width:900px)'},function(ctx){
      var desk=ctx.conditions.desk;
      if(!desk) return; /* phones: scrubbed scale/parallax made images and the Who we are section shiver while scrolling */
      /* 1. Hero scrolls away: content lifts and fades, background pushes in */
      if(heroEl){
        var hc=heroEl.querySelector('.wrap,.sp-copy');
        if(hc) G.to(hc,{y:desk?-140:-70,autoAlpha:.1,ease:'none',scrollTrigger:{trigger:heroEl,start:'top top',end:'bottom top',scrub:true}});
        var hb=heroEl.querySelector('.hero-video,.sp-img');
        if(hb) G.to(hb,{scale:1.14,yPercent:desk?12:6,ease:'none',scrollTrigger:{trigger:heroEl,start:'top top',end:'bottom top',scrub:true}});
      }
      /* 2. Light sections arrive like cards being slid into place: scale up, corners square off */
      $$('main[data-grow] > section.light, main[data-grow] > section.white').forEach(function(s,i){
        if(s===heroEl||s.classList.contains('cat-hero')) return;
        /* only after a dark section: between two light sections the effect would open a black gap */
        var prev=s.previousElementSibling;
        if(!prev||prev.classList.contains('light')||prev.classList.contains('white')) return;
        s.classList.add('grow-r');
        G.fromTo(s,{scale:desk?.9:.95},{scale:1,ease:'none',scrollTrigger:{trigger:s,start:'top bottom',end:'top 30%',scrub:true,onLeave:function(){ s.classList.add('grow-sq'); },onEnterBack:function(){ s.classList.remove('grow-sq'); }}});
      });
      /* 3. Brand logo rows drift in opposite directions with the scroll */
      if(desk) $$('.logos').forEach(function(l){
        var rows=l.querySelectorAll('.lg-row');
        rows.forEach(function(r,i){ G.fromTo(r,{xPercent:i%2?-12:12},{xPercent:i%2?12:-12,ease:'none',scrollTrigger:{trigger:l,start:'top bottom',end:'bottom top',scrub:true}}); });
      });
      /* 4. Bento tilts up from the floor */
      $$('.bento').forEach(function(b){
        G.fromTo(b,{rotateX:desk?22:10,transformPerspective:1400,transformOrigin:'50% 100%',y:60},{rotateX:0,y:0,ease:'none',scrollTrigger:{trigger:b,start:'top bottom',end:'top 45%',scrub:true}});
      });
      /* 5. Depth: picture strips move at different speeds */
      $$('.ab-band > *, .gallery > *').forEach(function(f,i){
        G.fromTo(f,{y:(i%3-1)*(desk?90:40)},{y:(1-i%3)*(desk?90:40),ease:'none',scrollTrigger:{trigger:f.parentNode,start:'top bottom',end:'bottom top',scrub:true}});
      });
      /* 6. Service tabs and the YouTube stage push forward as they cross the screen */
      $$('main[data-grow] .stabs .st-panels, main[data-grow] .yt-stage, main[data-grow] .lsoc').forEach(function(el){
        G.fromTo(el,{scale:.92,y:40},{scale:1,y:0,ease:'none',scrollTrigger:{trigger:el,start:'top bottom',end:'top 40%',scrub:true}});
      });
    });
    /* 8. Velocity skew: pictures lean with fast scrolling and settle back */
    var skewEls=[];
    $$('main[data-grow] .lc-tile, main[data-grow] .post .pm, main[data-grow] .st-media').forEach(function(el){
      var t=el.classList.contains('lc-tile')?el.parentElement:el; if(skewEls.indexOf(t)<0) skewEls.push(t); });
    if(skewEls.length && window.matchMedia('(min-width:901px) and (hover:hover)').matches){
      var skewSet=G.quickTo(skewEls,'skewY',{duration:.5,ease:'power3.out'}), lastV=0;
      ST.create({start:0,end:'max',onUpdate:function(self){
        var v=G.utils.clamp(-6,6,self.getVelocity()/-420);
        if(Math.abs(v-lastV)>.2){ lastV=v; skewSet(v); }
      }});
      ST.addEventListener('scrollEnd',function(){ lastV=0; skewSet(0); });
    }

    /* Single items (older markup) */
    ST.batch('[data-reveal]',{start:'top 90%',once:true,onEnter:function(b){ G.from(b,{y:32,autoAlpha:0,duration:.75,stagger:.07,ease:'power3.out'}); }});

    /* Image wipe-in: clip opens, picture settles */
    var clipMob=window.matchMedia('(max-width:900px)').matches;
    $$('[data-clip]').forEach(function(el){
      var img=el.querySelector('img');
      if(clipMob){ G.from(el,{y:24,autoAlpha:0,duration:.7,ease:'power2.out',clearProps:'transform,opacity,visibility',scrollTrigger:{trigger:el,start:'top 92%',once:true}}); return; }
      var t=G.timeline({scrollTrigger:{trigger:el,start:'top 90%',once:true}});
      t.fromTo(el,{clipPath:'inset(10% 6% 10% 6% round 28px)'},{clipPath:'inset(0% 0% 0% 0% round 0px)',duration:1.2,ease:'power3.inOut',clearProps:'clipPath'});
      if(img) t.from(img,{scale:1.18,duration:1.4,ease:'power3.out'},0);
    });

    /* Timeline: line draws, dots light up in order */
    /* How it works: the car drives Message → Diagnose → Approve → Drive away, scrubbed by scroll */
    $$('[data-timeline]').forEach(function(t){
      var line=t.querySelector('.tl-line i'), car=t.querySelector('.tl-car'), items=$$('li',t);
      var dots=items.map(function(li){ return li.querySelector('.tl-dot'); });
      var texts=items.map(function(li){ return [li.querySelector('b'),li.querySelector('p')]; });
      var sec=t.closest('section')||t;
      var mm=G.matchMedia();
      mm.add({desk:'(min-width:861px)',mob:'(max-width:860px)'},function(c){
        var desk=c.conditions.desk;
        if(!desk) return; /* phones: swipe stepper, see "How it works on phones" */
        var ol=t.querySelector('ol');
        function centre(i){ var li=items[i], dt=dots[i]; /* layout offsets, unaffected by section scale */
          return desk ? ol.offsetLeft+li.offsetLeft+dt.offsetLeft+dt.offsetWidth/2 : ol.offsetTop+li.offsetTop+dt.offsetTop+dt.offsetHeight/2; }
        var size=desk?46:22; /* half of the car along the travel axis (mobile car is rotated) */
        var axis=desk?'x':'y', scaleP=desk?'scaleX':'scaleY';
        var span=function(){ return desk?t.offsetWidth:t.offsetHeight; };
        G.set(line,{[scaleP]:0});
        G.set(texts,{autoAlpha:.3});
        if(car) G.set(car,{[axis]:function(){ return centre(0)-size; },autoAlpha:1});
        var tt=G.timeline({defaults:{ease:'none'},scrollTrigger:desk?{
          /* Desktop: the section holds still while the car drives, so each step gets a full scroll beat */
          trigger:sec,pin:true,anticipatePin:1,refreshPriority:1,scrub:1.2,invalidateOnRefresh:true,
          start:function(){ return sec.offsetHeight<window.innerHeight?'center center':'top top'; },
          end:function(){ return '+='+Math.round(window.innerHeight*2.4); }
        }:{trigger:t,start:'top 82%',end:'bottom 22%',scrub:1.2,invalidateOnRefresh:true}});
        function light(i,at){
          tt.to(dots[i],{backgroundColor:'#C60C20',borderColor:'#C60C20',color:'#fff',scale:1.08,duration:.25,ease:'power2.out'},at)
            .to(texts[i],{autoAlpha:1,duration:.25},at)
            .to(dots[i],{scale:1,duration:.2},at+.25);
        }
        light(0,0);
        for(var i=1;i<items.length;i++){
          (function(i){
            var at=i-.6;
            if(car) tt.to(car,{[axis]:function(){ return centre(i)-size; },duration:1,ease:'power1.inOut'},at);
            tt.to(line,{[scaleP]:function(){ return centre(i)/span(); },duration:1,ease:'power1.inOut'},at);
            light(i,at+.85);
          })(i);
        }
        var end=items.length-.6+.4;
        tt.to(line,{[scaleP]:1,duration:.8},end);
        if(car) tt.to(car,{[axis]:function(){ return span()+(desk?140:40); },autoAlpha:0,duration:.8,ease:'power2.in'},end);
        return function(){ G.set([line,car].concat(dots,texts.flat()),{clearProps:'all'}); };
      });
    });

    /* Footer CTA: one fade-up, never scrubbed */
    var cta=d.querySelector('.cta-card');
    if(cta) G.from(cta,{y:24,autoAlpha:0,duration:.5,ease:'power2.out',scrollTrigger:{trigger:cta,start:'top 85%',once:true}});

    window.addEventListener('load',function(){ ST.refresh(); });
  } else {
    /* Fallback: IntersectionObserver + CSS */
    $$('[data-stairs]').forEach(function(g){ g.classList.add('stepped'); });
    var targets=$$('[data-reveal],[data-stagger] > *,[data-stairs] > *,[data-clip]');
    if('IntersectionObserver' in window && !reduce && targets.length){
      html.classList.add('rv-on');
      targets.forEach(function(el){ if(!el.hasAttribute('data-reveal')) el.setAttribute('data-reveal',''); });
      var io=new IntersectionObserver(function(es){
        es.forEach(function(e){
          if(e.isIntersecting){ var el=e.target, i=el.parentElement?[].indexOf.call(el.parentElement.children,el):0;
            el.style.transitionDelay=Math.min(i,6)*70+'ms'; el.classList.add('in'); io.unobserve(el); }
        });
      },{rootMargin:'0px 0px -6% 0px',threshold:.08});
      targets.forEach(function(el){ io.observe(el); });
    }
    $$('[data-timeline] li').forEach(function(li){ li.classList.add('on'); });
    $$('.tl-car').forEach(function(c){ c.style.display='none'; });
  }

  /* Cursor-following glow on cards */
  if(window.matchMedia('(hover:hover)').matches){
    $$('[data-glow]').forEach(function(c){
      var r=null; c.addEventListener('pointerenter',function(){ r=c.getBoundingClientRect(); });
      c.addEventListener('pointermove',function(e){ if(!r) r=c.getBoundingClientRect(); c.style.setProperty('--mx',(e.clientX-r.left)+'px'); c.style.setProperty('--my',(e.clientY-r.top)+'px'); });
    });
  }

  /* Service category tabs */
  $$('.stabs').forEach(function(box){
    var tabs=$$('.st-tab',box);
    function select(t,focus){
      tabs.forEach(function(x){ var on=x===t; x.setAttribute('aria-selected',String(on)); x.tabIndex=on?0:-1; d.getElementById(x.getAttribute('aria-controls')).hidden=!on; });
      if(focus) t.focus();
      var p=d.getElementById(t.getAttribute('aria-controls'));
      if(useG){ G.fromTo(p.querySelector('.st-media'),{autoAlpha:0,scale:1.04},{autoAlpha:1,scale:1,duration:.6,ease:'power3.out'}); G.fromTo(p.querySelectorAll('.st-list li'),{autoAlpha:0,x:20},{autoAlpha:1,x:0,duration:.5,stagger:.05,ease:'power3.out'}); }
    }
    tabs.forEach(function(t,i){
      t.addEventListener('click',function(){ select(t); });
      t.addEventListener('keydown',function(e){
        var k=e.key, n=null;
        if(k==='ArrowRight'||k==='ArrowDown') n=tabs[(i+1)%tabs.length];
        if(k==='ArrowLeft'||k==='ArrowUp') n=tabs[(i-1+tabs.length)%tabs.length];
        if(n){ e.preventDefault(); select(n,true); }
      });
    });
  });

  /* Service page: highlight the section in view */
  var sub=$$('.sp-sub a:not(.sp-book)');
  if(sub.length && 'IntersectionObserver' in window){
    var map={}; sub.forEach(function(a){ map[a.getAttribute('href').slice(1)]=a; });
    var sio=new IntersectionObserver(function(es){ es.forEach(function(e){ if(e.isIntersecting){ sub.forEach(function(a){a.classList.remove('on');}); var a=map[e.target.id]; if(a){ a.classList.add('on'); var bar=a.parentElement; if(bar.scrollWidth>bar.clientWidth) bar.scrollTo({left:a.offsetLeft-(bar.clientWidth-a.offsetWidth)/2,behavior:reduce?'auto':'smooth'}); } } }); },{rootMargin:'-45% 0px -50% 0px'});
    Object.keys(map).forEach(function(id){ var s=d.getElementById(id); if(s) sio.observe(s); });
  }

  /* Background video */
  var hv=d.getElementById('heroVideo');
  if(hv){
    var v=hv.querySelector('video'), tg=d.getElementById('vidToggle');
    if(v){
      v.addEventListener('playing',function(){ hv.classList.add('playing'); if(tg) tg.hidden=false; });
      if(reduce){ v.removeAttribute('autoplay'); v.pause(); }
      if(tg) tg.addEventListener('click',function(){
        if(v.paused){ v.play(); tg.setAttribute('aria-pressed','false'); tg.setAttribute('aria-label','Pause background video'); }
        else { v.pause(); tg.setAttribute('aria-pressed','true'); tg.setAttribute('aria-label','Play background video'); }
      });
    }
  }

  /* Copy buttons */
  $$('[data-copy]').forEach(function(b){
    b.addEventListener('click',function(e){
      e.preventDefault();
      var t=b.getAttribute('data-copy'), old=b.textContent;
      (navigator.clipboard? navigator.clipboard.writeText(t):Promise.reject()).then(function(){ b.textContent='Copied'; },function(){ b.textContent=t; }).then(function(){ setTimeout(function(){ b.textContent=old; },1600); });
    });
  });

  /* ---------- Inquiry: every WhatsApp button opens the form; sending saves a copy and opens WhatsApp with the details ---------- */
  function waText(fd,ref){
    var lines=['Hi Motrox, I\'d like to book in my car.'];
    [['name','Name'],['phone','Mobile'],['email','Email'],['car','Car'],['service','Service'],['message','Details'],['contact_pref','Best way to reach me']].forEach(function(f){
      var v=(fd.get(f[0])||'').toString().trim(); if(v) lines.push(f[1]+': '+v);
    });
    if(ref) lines.push('Ref: '+ref); /* lets staff match this chat to the saved copy in the admin */
    return 'https://wa.me/'+WA+'?text='+encodeURIComponent(lines.join('\n'));
  }

  /* The saved copy goes to the Motrox API (settings in assets/js/config.js). It never blocks or changes the WhatsApp hand-off:
     the browser keeps unsent copies and retries them on the next page load, and a retry can never create a second record
     because every enquiry carries its own key. */
  var CFG=window.MOTROX_CONFIG||{}, API=String(CFG.apiBase||'').replace(/\/+$/,'');
  var PENDING_KEY='motrox_pending_leads', ATTR_KEY='motrox_attribution', ATTR_FIELDS=['utm_source','utm_medium','utm_campaign','utm_term','utm_content','gclid','gbraid','wbraid','fbclid'];
  function store(k){ try{ return window[k]; }catch(err){ return null; } }
  function uuid(){
    var c=window.crypto||window.msCrypto;
    if(c&&c.randomUUID) return c.randomUUID();
    var b=new Uint8Array(16); if(c&&c.getRandomValues) c.getRandomValues(b); else for(var i=0;i<16;i++) b[i]=Math.floor(Math.random()*256);
    b[6]=(b[6]&15)|64; b[8]=(b[8]&63)|128;
    var h=[].map.call(b,function(x){ return ('0'+x.toString(16)).slice(-2); }).join('');
    return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
  }
  function refOf(key){ return 'MX-'+key.replace(/-/g,'').slice(0,8).toUpperCase(); }

  /* where this visit came from: first page of the session only, stored with the enquiry and never sent anywhere else */
  (function(){
    var s=store('sessionStorage'); if(!s) return;
    try{
      if(s.getItem(ATTR_KEY)) return;
      var q=new URLSearchParams(location.search), a={landing_page:(location.pathname+location.search).slice(0,500),referrer:(d.referrer||'').slice(0,500)};
      ATTR_FIELDS.forEach(function(k){ var v=q.get(k); if(v) a[k]=v.slice(0,255); });
      s.setItem(ATTR_KEY,JSON.stringify(a));
    }catch(err){}
  })();
  function attribution(){ try{ return JSON.parse(store('sessionStorage').getItem(ATTR_KEY)||'{}')||{}; }catch(err){ return {}; } }

  function pendingList(){ try{ var v=JSON.parse(store('localStorage').getItem(PENDING_KEY)||'[]'); return Array.isArray(v)?v:[]; }catch(err){ return []; } }
  function pendingSave(list){ try{ store('localStorage').setItem(PENDING_KEY,JSON.stringify(list.slice(-20))); }catch(err){} }
  function pendingAdd(item){ pendingSave(pendingList().filter(function(i){ return i&&i.key!==item.key; }).concat([item])); }
  function pendingRemove(key){ pendingSave(pendingList().filter(function(i){ return i&&i.key!==key; })); }

  /* Visitor measurement (assets/js/tracking.js). Never throws, never waits, never changes what the form does; it only passes allow-listed facts. */
  function trk(name,props,id){ try{ if(window.mxTrack) window.mxTrack(name,props,id); }catch(err){} }
  function post(payload){
    if(!API) return Promise.reject(new Error('no api'));
    return fetch(API+'/leads',{method:'POST',keepalive:true,headers:{'Content-Type':'text/plain;charset=UTF-8'},body:JSON.stringify(payload)})
      .then(function(r){
        /* stored (201, 202) or already stored (200): done. A refusal that retrying cannot fix is dropped; everything else is retried later */
        if(r.ok||(r.status>=400&&r.status<500&&r.status!==408&&r.status!==429)) pendingRemove(payload.idempotency_key);
        if(!r.ok) throw new Error(r.status);
      });
  }
  /* copies the browser could not send before the page changed (for example, the phone went straight to WhatsApp) */
  (function(){
    if(!API) return;
    var now=Date.now(), list=pendingList().filter(function(i){ return i&&i.key&&i.payload&&now-i.t<7*864e5; });
    pendingSave(list);
    list.forEach(function(i){ post(i.payload).catch(function(){}); });
  })();

  /* Cloudflare Turnstile: optional and soft. Without a site key in config.js nothing loads. A missing token never stops a send. */
  function turnstileInit(form){
    if(!CFG.turnstileSiteKey||form.__ts_init) return; form.__ts_init=true;
    function draw(){
      if(!window.turnstile) return;
      var box=d.createElement('div'); box.setAttribute('aria-hidden','true'); box.style.cssText='position:absolute;width:0;height:0;overflow:hidden';
      form.appendChild(box);
      try{ form.__ts_id=window.turnstile.render(box,{sitekey:CFG.turnstileSiteKey,appearance:'interaction-only',callback:function(t){ form.__ts=t; },'expired-callback':function(){ form.__ts=''; },'error-callback':function(){ form.__ts=''; }}); }catch(err){}
    }
    if(window.turnstile) return draw();
    var s=d.createElement('script'); s.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async=true; s.onload=draw; d.head.appendChild(s);
  }

  /* ---------- Input validation (browser side) ----------
     Helps the visitor fix a typo before sending. It is not the security layer: the server and the database check everything
     again, and the server accepts anything that passes here, so a real enquiry is never turned away after WhatsApp opens.
     Rules are deliberately forgiving: names in any language, phone numbers in any common layout. */
  var LETTER; try{ LETTER=new RegExp('\\p{L}','u'); }catch(err){ LETTER=/[A-Za-zÀ-ɏ؀-ۿ]/; }
  var HIDDEN_CHARS=/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g;
  var EMAIL_RE=/^[^\s@<>()\[\]\\,;:"]+@[^\s@<>()\[\]\\,;:"]+\.[^\s@<>()\[\]\\,;:"]{2,}$/;
  var V={
    /* removes control and invisible direction characters, then trims */
    clean:function(s){ return String(s==null?'':s).replace(HIDDEN_CHARS,'').trim(); },
    name:function(v){
      if(!v) return 'Please add your name.';
      if(v.length<2||!LETTER.test(v)) return 'Please enter your name, using letters.';
      if(/[<>]|https?:|www\./i.test(v)) return 'Please enter just your name.';
      return '';
    },
    phone:function(v){
      var digits=v.replace(/\D/g,'');
      if(digits.length<7) return 'Please add a number we can reach you on.';
      if(!/^\+?[0-9\s().\-]+$/.test(v)) return 'Use digits only, for example +971 50 123 4567.';
      if(digits.length>15) return 'That number is too long. Please check it.';
      return '';
    },
    email:function(v,form){
      if(!v){ var pref=form&&form.querySelector('input[name=contact_pref]:checked'); return pref&&pref.value==='Email'?'Add your email, or choose another way to reach you.':''; }
      if(v.length>255||!EMAIL_RE.test(v)||v.indexOf('..')>-1) return 'Please check your email address.';
      return '';
    },
    car:function(v){ return /[<>]/.test(v)||v.length>150?'Please add just the make, model and year.':''; },
    message:function(v){ return v.length>4000?'Please keep your message under 4000 characters.':''; }
  };
  var FIELDS=['name','phone','email','car','message'];
  function errOf(inp){
    var f=inp.closest('.field'); if(!f) return null;
    var e=f.querySelector('.err');
    if(!e){ e=d.createElement('span'); e.className='err'; f.appendChild(e); }
    if(!e.id) e.id='err-'+(inp.form&&inp.form.id||'form')+'-'+inp.name;
    return e;
  }
  /* shows or clears the message under one field; returns true when the field is fine */
  function judge(inp,form){
    var raw=V.clean(inp.value);
    var msg=V[inp.name](inp.name==='name'?raw.replace(/\s+/g,' '):raw,form);
    var f=inp.closest('.field'), e=errOf(inp);
    if(msg&&e) e.textContent=msg;
    if(f) f.classList.toggle('bad',!!msg);
    inp.setAttribute('aria-invalid',msg?'true':'false');
    if(e&&msg) inp.setAttribute('aria-describedby',e.id); else inp.removeAttribute('aria-describedby');
    return !msg;
  }
  /* what is stored and sent is the cleaned value, never the raw typing */
  function tidy(form){
    FIELDS.forEach(function(n){
      var inp=form.querySelector('[name='+n+']'); if(!inp) return;
      var v=V.clean(inp.value); if(n==='name') v=v.replace(/\s+/g,' ');
      if(v!==inp.value) inp.value=v;
    });
    var sel=form.querySelector('select[name=service]');
    if(sel&&sel.value&&![].some.call(sel.options,function(o){ return o.value===sel.value||o.text===sel.value; })) sel.value='';
    var pref=form.querySelector('input[name=contact_pref]:checked');
    if(!pref){ var wa=form.querySelector('input[name=contact_pref][value=WhatsApp]'); if(wa) wa.checked=true; }
  }

  function buildPayload(fd,form,key){
    var payload={idempotency_key:key,form_variant:form.id==='dlg-form'?'dialog':'inline',attribution:attribution()};
    ['name','phone','email','car','service','message','contact_pref','page','bot-field'].forEach(function(n){ var v=fd.get(n); if(v!=null) payload[n]=n==='bot-field'?v.toString():V.clean(v); });
    /* Meta: the browser identifiers (only while the pixel runs) and whether the visitor said no, so the server-side copy of the enquiry matches the pixel's and respects the choice */
    try{ var mm=window.mxMeta?window.mxMeta():{}; if(mm.fbp) payload.fbp=mm.fbp; if(mm.fbc) payload.fbc=mm.fbc; if(window.mxAdsDenied&&window.mxAdsDenied()) payload.ads_denied=true; }catch(err){}
    return payload;
  }

  /* Live capture: what has been typed so far is saved while the person types, even if they never press send, as soon as
     there is a phone number or an email to reach them on. The server adds the IP address. It is silent, never delays
     or blocks the form, and it uses the same key as the final send, so an entry that is sent turns from "not sent" into
     "sent" instead of appearing twice. */
  var LIVE=!!API&&CFG.liveCapture!==false;
  function sendLive(form){
    if(!LIVE||form.__sending) return;
    var p=buildPayload(new FormData(form),form,form.__key||(form.__key=uuid()));
    var reachable=!V.phone(p.phone||'')||(!!p.email&&!V.email(p.email,form));
    if(!reachable||p['bot-field']) return;
    var body=JSON.stringify(p);
    if(body===form.__lastLive) return; /* nothing new since the last save */
    form.__lastLive=body;
    try{ fetch(API+'/captures',{method:'POST',keepalive:true,headers:{'Content-Type':'text/plain;charset=UTF-8'},body:body}).catch(function(){ form.__lastLive=''; }); }catch(err){ form.__lastLive=''; }
  }

  /* Saves the copy. Resolves when stored, rejects if that fails or takes over 6 seconds; the browser keeps retrying either way. */
  function saveInquiry(fd,form){
    var key=form.__key||(form.__key=uuid());
    var payload=buildPayload(fd,form,key);
    if(form.__ts) payload.turnstile_token=form.__ts;
    pendingAdd({key:key,t:Date.now(),payload:payload});
    var sent=post(payload).then(function(){
      if(form.__key===key){ form.__key=null; form.__lastLive=''; } /* the next enquiry from this form gets a fresh key */
      form.__ts=''; try{ if(window.turnstile&&form.__ts_id!=null) window.turnstile.reset(form.__ts_id); }catch(err){}
    });
    sent.catch(function(){});
    return new Promise(function(resolve,reject){
      var t=setTimeout(function(){ reject(new Error('slow')); },6000);
      sent.then(function(){ clearTimeout(t); resolve(); },function(e){ clearTimeout(t); reject(e); });
    });
  }
  $$('form[data-inquiry]').forEach(function(form){
    var status=form.querySelector('.form-status'), btn=form.querySelector('button[type=submit]');
    var variant=form.id==='dlg-form'?'dialog':'inline';
    function check(){
      var ok=true, badNames=[];
      tidy(form);
      FIELDS.forEach(function(n){
        var inp=form.querySelector('[name='+n+']'); if(!inp) return;
        if(!judge(inp,form)){ if(ok) inp.focus(); ok=false; badNames.push(n); }
      });
      if(!ok) trk('enquiry_form_validation_error',{fields:badNames,form_variant:variant});
      return ok;
    }
    form.addEventListener('input',function(e){ var f=e.target.closest&&e.target.closest('.field'); if(f&&f.classList.contains('bad')){ f.classList.remove('bad'); e.target.setAttribute('aria-invalid','false'); } });
    /* a field that already has something in it is checked when the person leaves it, so a typo shows up early; empty fields wait for send */
    form.addEventListener('focusout',function(e){ var inp=e.target; if(inp&&inp.name&&FIELDS.indexOf(inp.name)>-1&&inp.value.trim()) judge(inp,form); });
    form.addEventListener('change',function(e){ if(e.target&&e.target.name==='contact_pref'){ var em=form.querySelector('[name=email]'); if(em&&em.value.trim()==='') judge(em,form); } });
    form.addEventListener('focusin',function(){ turnstileInit(form); },{once:true});
    form.addEventListener('input',function(){ clearTimeout(form.__liveT); form.__liveT=setTimeout(function(){ sendLive(form); },1200); });
    form.addEventListener('focusout',function(){ clearTimeout(form.__liveT); sendLive(form); });
    window.addEventListener('pagehide',function(){ clearTimeout(form.__liveT); sendLive(form); });
    d.addEventListener('visibilitychange',function(){ if(d.visibilityState==='hidden'){ clearTimeout(form.__liveT); sendLive(form); } });
    form.addEventListener('submit',function(e){
      e.preventDefault();
      if(!check()) return;
      if(form.__sending) return;
      var key=form.__key||(form.__key=uuid());
      var fd=new FormData(form), url=waText(fd,refOf(key));
      form.__sending=true; clearTimeout(form.__liveT);
      btn.disabled=true; var label=btn.innerHTML; btn.textContent='Opening WhatsApp…';
      var done=function(){ form.__sending=false; btn.disabled=false; btn.innerHTML=label; };
      status.className='form-status ok';
      status.innerHTML='WhatsApp is opening with your details. Press send there and an advisor will reply with a time and a price. <a href="'+url+'" target="_blank" rel="noopener">Didn’t open? Tap here</a>.';
      trk('generate_lead',{form_variant:variant,service_label:fd.get('service')||'',contact_pref:fd.get('contact_pref')||''},refOf(key)); /* the reference is also the Meta event id: the server sends the same Lead with the same id and Meta counts it once */
      var save=saveInquiry(fd,form); /* keepalive: the copy is still sent if the page hands over to WhatsApp */
      save.then(function(){ trk('enquiry_saved',{outcome:'saved',form_variant:variant}); },function(err){ var m=String(err&&err.message); trk('enquiry_save_failed',{outcome:m==='slow'?'slow':/^[0-9]+$/.test(m)?'http_'+m:'network',form_variant:variant}); });
      /* exactly one hand-off to WhatsApp:
         phones go straight to the app in this tab (window.open there can launch the app AND report "blocked", which caused a second redirect);
         computers open WhatsApp Web in a new tab, and if that is blocked the "Tap here" link is the only fallback */
      var phone=/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)||window.matchMedia('(pointer:coarse)').matches;
      if(phone){
        if(dlg&&dlg.open) dlg.close();
        save.catch(function(){}).then(function(){ form.reset(); done(); });
        location.href=url;
      } else {
        try{ var win=window.open(url,'_blank'); if(win) win.opener=null; }catch(err){}
        save.then(function(){ form.reset(); }).catch(function(){}).then(done);
      }
      status.scrollIntoView({block:'nearest',behavior:reduce?'auto':'smooth'});
    });
  });
  var dlg=d.getElementById('inqDialog');
  if(dlg && typeof dlg.showModal==='function'){
    var dform=dlg.querySelector('form'), dsel=dform.querySelector('select[name=service]'), lastFocus=null;
    function openDlg(href){
      var txt=''; try{ txt=decodeURIComponent((href.split('text=')[1]||'')).toLowerCase(); }catch(err){}
      if(dsel){ var hit=''; [].forEach.call(dsel.options,function(o){ if(o.value&&!hit&&txt.indexOf(o.text.toLowerCase())>-1) hit=o.value; });
        if(!hit){ var pageSel=d.querySelector('main form[data-inquiry] select[name=service]'); if(pageSel&&pageSel.value) hit=pageSel.value; }
        dsel.value=hit; }
      var st=dform.querySelector('.form-status'); if(st){ st.className='form-status'; st.innerHTML=''; }
      lastFocus=d.activeElement; dlg.showModal(); html.classList.add('dlg-open');
      /* phones: no auto-focus, so the keyboard does not cover the sheet as it opens */
      if(window.matchMedia('(hover:hover) and (pointer:fine)').matches) setTimeout(function(){ var f=dform.querySelector('input[name=name]'); if(f) f.focus(); },60); else dform.scrollTop=0;
    }
    function closeDlg(){ dlg.close(); }
    dlg.addEventListener('close',function(){ html.classList.remove('dlg-open'); if(lastFocus&&lastFocus.focus) lastFocus.focus(); });
    dlg.addEventListener('click',function(e){ if(e.target===dlg||e.target.closest('[data-dlg-close]')) closeDlg(); });
    /* WhatsApp buttons never leave the page: they only open the booking pop-up. The real link is kept in data-wa. */
    var tameWa=function(root){ $$('a[href^="https://wa.me/"]',root).forEach(function(a){
      if(a.closest('.form-status')) return;
      a.dataset.wa=a.getAttribute('href'); a.setAttribute('href','#book'); a.removeAttribute('target'); a.removeAttribute('rel');
    }); };
    tameWa(d);
    if('MutationObserver' in window) new MutationObserver(function(ms){ ms.forEach(function(m){ [].forEach.call(m.addedNodes,function(n){ if(n.nodeType===1&&!n.closest('.form-status')) tameWa(n); }); }); }).observe(d.body,{childList:true,subtree:true});
    d.addEventListener('click',function(e){
      var a=e.target.closest&&e.target.closest('a[data-wa],a[href^="https://wa.me/"]');
      if(!a||a.closest('.form-status')) return;
      e.preventDefault(); e.stopImmediatePropagation(); openDlg(a.dataset.wa||a.getAttribute('href'));
    },true);
  }

  /* ---------- Services finder: search + category filter (services/index) ---------- */
  var fxq=d.getElementById('fxq');
  if(fxq){
    var cards=$$('.fx-card'), groups=$$('.fx-group'), cats=$$('.fx-cat'), cnt=d.getElementById('fxCount'), empty=d.querySelector('.fx-empty'), cur='all';
    var kbd=d.getElementById('fxKbd'), live=d.querySelector('.fx-live'), liveT=d.getElementById('fxLiveT'), eq=d.querySelector('.fx-eq'), other=d.querySelector('.fx-other'), ewa=d.querySelector('.fx-ewa'), waBase=ewa?ewa.getAttribute('href'):'';
    var FX_BRANDS=/^(bmw|mercedes|benz|amg|audi|porsche|vw|volkswagen|mini|range|rover|land|jaguar|volvo|bentley|rolls|royce|ferrari|lamborghini|maserati|mclaren|aston|martin|brabus|car|cars|my|the|a|an|for|and|of|in|repair|repairs|fix|service|services)$/;
    var stem=function(w){ return w.length>4&&/ies$/.test(w)?w.slice(0,-3)+'y':(w.length>3&&/(ss|us)$/.test(w))?w:w.length>3&&/es$/.test(w)&&/(sh|ch|x|s)es$/.test(w)?w.slice(0,-2):w.length>3&&/s$/.test(w)?w.slice(0,-1):w; };
    var tok=function(t){ return t.toLowerCase().replace(/a\/c/g,'ac').split(/[^a-z0-9]+/).filter(Boolean); };
    cards.forEach(function(c){ c._t=tok(c.dataset.q).map(stem); });
    var hit=function(c,w){ return c._t.some(function(t){ return w.length<3?t===w:t.indexOf(w)===0; }); };
    var match=function(c,words){ return words.every(function(w){ return hit(c,w); }); };
    var qWords=function(){
      var all=tok(fxq.value).map(stem), words=all.filter(function(w){ return !FX_BRANDS.test(w); });
      /* "service" and "repair" only count when they are the whole search */
      if(!words.length) words=all.filter(function(w){ return /^(repair|service)/.test(w); });
      return words;
    };
    var applyFx=function(){
      var q=fxq.value.trim(), words=qWords(), n=0, elsewhere=0;
      cards.forEach(function(c){
        var m=match(c,words), ok=(cur==='all'||c.dataset.cat===cur)&&m;
        c.hidden=!ok; if(ok) n++; else if(m) elsewhere++;
      });
      groups.forEach(function(g){ g.hidden=!g.querySelector('.fx-card:not([hidden])'); });
      if(cnt) cnt.textContent=n; if(kbd) kbd.textContent=n;
      if(empty){
        empty.hidden=n>0;
        if(eq) eq.textContent=q;
        if(other){ other.hidden=!(n===0&&elsewhere>0&&cur!=='all'); other.textContent='Show '+elsewhere+' match'+(elsewhere>1?'es':'')+' in all services'; }
        if(ewa&&waBase) ewa.setAttribute('href',q?waBase.split('?')[0]+'?text='+encodeURIComponent("Hi Motrox, I'm looking for: "+q):waBase);
      }
      if(live){ live.hidden=!q; if(liveT) liveT.textContent=n?(n+(n>1?' services match':' service matches')):'No exact match'; }
      /* Phones: when browsing everything, each category shows 3 services and a "show all" button */
      var collapse=fxMob.matches&&cur==='all'&&!q;
      groups.forEach(function(g){
        var vis=[].slice.call(g.querySelectorAll('.fx-card:not([hidden])')), btn=g.querySelector('.fx-more');
        var shut=collapse&&!g.classList.contains('open');
        vis.forEach(function(c,i){ c.classList.toggle('fx-x',shut&&i>=3); });
        if(shut&&vis.length>3){
          if(!btn){ btn=d.createElement('button'); btn.type='button'; btn.className='fx-more';
            btn.addEventListener('click',function(){ g.classList.add('open'); applyFx(); });
            g.querySelector('.fx-grid').after(btn); }
          btn.textContent='Show all '+vis.length+' services'; btn.hidden=false;
        } else if(btn) btn.hidden=true;
      });
    };
    var fxMob=window.matchMedia('(max-width:760px)');
    if(fxMob.addEventListener) fxMob.addEventListener('change',function(){ applyFx(); });
    var setCat=function(k,scroll){
      cur=k; cats.forEach(function(b){ b.setAttribute('aria-pressed',String(b.dataset.cat===k)); });
      applyFx();
      if(scroll){ var top=d.querySelector('.fx-main'); if(top&&top.getBoundingClientRect().top<0) window.scrollTo({top:top.getBoundingClientRect().top+window.scrollY-150,behavior:reduce?'auto':'smooth'}); }
      if(useG) G.fromTo('.fx-card:not([hidden])',{y:16,autoAlpha:0},{y:0,autoAlpha:1,duration:.45,stagger:.025,ease:'power3.out',overwrite:true});
    };
    cats.forEach(function(b){ b.addEventListener('click',function(){ setCat(b.dataset.cat,true); if(b.scrollIntoView) b.scrollIntoView({block:'nearest',inline:'center'}); }); });
    fxq.addEventListener('input',applyFx);
    var toResults=function(){
      var top=d.querySelector('.fx-main'); if(!top) return;
      fxq.blur();
      var y=top.getBoundingClientRect().top+window.scrollY-(fxMob.matches?140:110);
      window.scrollTo({top:Math.max(0,y),behavior:reduce?'auto':'smooth'});
    };
    fxq.addEventListener('keydown',function(e){ if(e.key==='Enter'){ e.preventDefault(); toResults(); } });
    var fxShow=d.querySelector('.fx-show'); if(fxShow) fxShow.addEventListener('click',toResults);
    var fxClear=d.querySelector('.fx-clear'); if(fxClear) fxClear.addEventListener('click',function(){ fxq.value=''; applyFx(); fxq.focus({preventScroll:true}); });
    if(other) other.addEventListener('click',function(){ setCat('all',false); });
    var qq=(location.search.match(/[?&]q=([^&]+)/)||[])[1]; if(qq){ try{ fxq.value=decodeURIComponent(qq.replace(/\+/g,' ')); }catch(e){} }
    var qc=(location.search.match(/[?&]cat=([a-z]+)/)||[])[1];
    if(qc&&cats.some(function(b){return b.dataset.cat===qc;})) setCat(qc,false); else applyFx();
  }

  /* ---------- Live social cards: Instagram + YouTube pulled from the accounts via /api/social ---------- */
  var socEls=$$('[data-live-social],[data-yt-theatre]');
  if(socEls.length){
    var me=d.querySelector('script[src*="assets/js/site.js"]'), root=me?new URL('../../',me.src):new URL('./',location.href);
    var sampleOK=!!d.querySelector('meta[name="social-sample"]');
    var fmt=function(n){ if(n==null||isNaN(n)) return '–'; if(n>=1e6) return (n/1e6).toFixed(n>=1e7?0:1).replace(/\.0$/,'')+'M'; if(n>=1e4) return Math.round(n/1e3)+'K'; if(n>=1e3) return (n/1e3).toFixed(1).replace(/\.0$/,'')+'K'; return String(n); };
    var abs=function(u){ try{ return new URL(u,root).href; }catch(e){ return u; } };
    var esc=function(t){ return String(t||'').replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];}); };
    var setAll=function(sel,fn){ $$(sel).forEach(fn); };
    var img=function(u,alt){ return '<img src="'+esc(abs(u))+'" alt="'+esc(alt||'')+'" loading="lazy" decoding="async">'; };
    var ytHref=function(v,ch){ return v&&v.id?'https://www.youtube.com/watch?v='+v.id:ch; };
    var fill=function(data){
      var ig=data&&data.instagram, yt=data&&data.youtube;
      if(ig){
        setAll('[data-ig="followers"]',function(el){el.textContent=fmt(ig.followers);});
        setAll('[data-ig="posts"]',function(el){el.textContent=fmt(ig.posts);});
        if(ig.username) setAll('[data-ig="handle"]',function(el){el.textContent='@'+ig.username;});
        if(ig.avatar) setAll('[data-ig="avatar"]',function(el){el.insertAdjacentHTML('afterbegin',img(ig.avatar,''));el.classList.add('has-img');});
        setAll('[data-ig="grid"]',function(el){
          var n=+el.dataset.n||6, m=(ig.media||[]).slice(0,n);
          if(!m.length) return;
          el.innerHTML=m.map(function(p){ return '<a class="lc-tile" href="'+esc(p.url||ig.url)+'" target="_blank" rel="noopener" aria-label="Instagram post'+(p.caption?': '+esc(p.caption):'')+'">'+img(p.img,'')+(p.video?'<span class="lc-reel" aria-hidden="true"><svg><use href="#i-play"/></svg></span>':'')+'</a>'; }).join('');
        });
      } else setAll('[data-ig="grid"]',function(el){el.classList.add('off');});
      if(yt){
        setAll('[data-yt="subscribers"]',function(el){el.textContent=fmt(yt.subscribers);});
        setAll('[data-yt="videos"]',function(el){el.textContent=fmt(yt.videos_count);});
        if(yt.handle) setAll('[data-yt="handle"]',function(el){el.textContent=yt.handle.charAt(0)==='@'?yt.handle:'@'+yt.handle;});
        if(yt.avatar) setAll('[data-yt="avatar"]',function(el){el.insertAdjacentHTML('afterbegin',img(yt.avatar,''));el.classList.add('has-img');});
        if(yt.url) setAll('[data-yt="link"]',function(el){ el.href=yt.url; });
        var v=yt.videos||[];
        setAll('[data-yt="feature"]',function(el){ var f=v[0]; if(!f) return; el.href=ytHref(f,yt.url); el.classList.add('on'); el.querySelector('.lc-vimg').innerHTML=img(f.thumb,''); el.querySelector('.lc-cap').textContent=f.title; });
        setAll('[data-yt="list"]',function(el){ var n=+el.dataset.n||2, l=v.slice(1,1+n); if(!l.length) return;
          el.innerHTML=l.map(function(x){return '<a class="lc-v" href="'+esc(ytHref(x,yt.url))+'" target="_blank" rel="noopener"><span class="lc-vimg">'+img(x.thumb,'')+'</span><span class="lc-vt">'+esc(x.title)+'</span></a>';}).join(''); });
        /* theatre: big player (click loads the embed) + side list */
        var pl=d.querySelector('[data-yt="player"]'), side=d.querySelector('[data-yt="side"]');
        var load=function(x){
          if(!pl||!x) return;
          pl.classList.add('on'); pl.classList.toggle('playing',false);
          pl.querySelector('.lc-vimg').innerHTML=img(x.thumb,'');
          pl.querySelector('[data-yt="ptitle"]').textContent=x.title; pl._v=x;
          var fr=pl.querySelector('iframe'); if(fr) pl.removeChild(fr);
          if(side) $$('.yt-si',side).forEach(function(b){ b.setAttribute('aria-current',String(b._v===x)); });
        };
        if(pl&&v[0]){
          pl.querySelector('.yt-play').addEventListener('click',function(){
            var x=pl._v; if(!x) return;
            if(!x.id){ window.open(yt.url,'_blank','noopener'); return; }
            pl.classList.add('playing');
            pl.insertAdjacentHTML('beforeend','<iframe src="https://www.youtube-nocookie.com/embed/'+encodeURIComponent(x.id)+'?autoplay=1&rel=0" title="'+esc(x.title)+'" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>');
          });
        }
        if(side){
          side.innerHTML='';
          v.slice(0,4).forEach(function(x){
            var b=d.createElement('button'); b.type='button'; b.className='yt-si'; b._v=x;
            b.innerHTML='<span class="lc-vimg">'+img(x.thumb,'')+'</span><span class="yt-st">'+esc(x.title)+'</span>';
            b.addEventListener('click',function(){ load(x); if(window.innerWidth<900) pl.scrollIntoView({behavior:reduce?'auto':'smooth',block:'center'}); });
            side.appendChild(b);
          });
        }
        load(v[0]);
      }
      socEls.forEach(function(el){ el.classList.add('ready'); });
    };
    var sample=function(){ return fetch(new URL('assets/social-sample.json',root)).then(function(r){return r.json();}); };
    fetch(new URL('api/social',root)).then(function(r){ if(!r.ok) throw 0; return r.json(); })
      .then(function(j){ if(!j||(!j.instagram&&!j.youtube)) throw 0; return j; })
      .catch(function(){ return sampleOK? sample() : null; })
      .then(fill).catch(function(){ fill(null); });
  }

  /* ---------- About: job card ticks itself off once when it comes into view ---------- */
  $$('[data-ab-job]').forEach(function(card){
    if(!useG) return;
    var ticks=$$('.ab3-tick',card); card.classList.add('pre');
    ST.create({trigger:card,start:'top 75%',once:true,onEnter:function(){
      card.classList.remove('pre'); ticks.forEach(function(t,i){ t.style.transitionDelay=(i*0.14)+'s'; });
    }});
  });

  /* ---------- About: promise statement lights up word by word (phones: once, never toggles back) ---------- */
  $$('[data-say]').forEach(function(p){
    var ws=$$('.w',p);
    if(!useG){ ws.forEach(function(w){ w.classList.add('on'); }); return; }
    var mob=window.matchMedia('(max-width:900px)').matches;
    if(mob){
      ST.create({trigger:p,start:'top 80%',once:true,onEnter:function(){ ws.forEach(function(w,i){ setTimeout(function(){ w.classList.add('on'); },i*70); }); }});
    } else {
      ws.forEach(function(w){ ST.create({trigger:w,start:'top 72%',onEnter:function(){ w.classList.add('on'); },onLeaveBack:function(){ w.classList.remove('on'); }}); });
    }
  });

  /* ---------- Gallery: filter (dims, never reflows), lightbox, scroll motion ---------- */
  var gGrid=d.querySelector('[data-gx-grid]');
  if(gGrid){
    var gTiles=[].slice.call(gGrid.children), gChips=[].slice.call(d.querySelectorAll('[data-gf]')), gCur='all';
    gChips.forEach(function(c){ c.addEventListener('click',function(){
      gCur=c.getAttribute('data-gf');
      gChips.forEach(function(x){ x.setAttribute('aria-pressed',x===c?'true':'false'); });
      gTiles.forEach(function(t){ var on=gCur==='all'||t.getAttribute('data-cat')===gCur; t.classList.toggle('off',!on);
        var a=t.querySelector('a'); if(on) a.removeAttribute('tabindex'); else a.setAttribute('tabindex','-1'); a.setAttribute('aria-hidden',on?'false':'true'); });
    }); });
    var box=d.getElementById('gxBox');
    if(box && typeof box.showModal==='function'){
      var bImg=box.querySelector('img'), bSm=box.querySelector('figcaption small'), bTx=box.querySelector('figcaption span'), bN=box.querySelector('.gx-n'), bIdx=0, bFrom=null;
      function vis(){ return gTiles.filter(function(t){ return !t.classList.contains('off'); }); }
      function show(i,dir){
        var v=vis(); bIdx=(i+v.length)%v.length; var a=v[bIdx].querySelector('a'), im=a.querySelector('img');
        bImg.src=a.getAttribute('href'); bImg.alt=im.alt; bSm.textContent=a.querySelector('small').textContent; bTx.textContent=im.alt;
        bN.textContent=(bIdx+1)+' / '+v.length;
        if(useG&&dir) G.fromTo(bImg,{autoAlpha:0,x:dir*40},{autoAlpha:1,x:0,duration:.45,ease:'power3.out',overwrite:true});
        var nx=v[(bIdx+1)%v.length].querySelector('a').getAttribute('href'); (new Image()).src=nx;
      }
      gGrid.addEventListener('click',function(e){
        var a=e.target.closest('a[data-gx]'); if(!a||e.metaKey||e.ctrlKey) return; e.preventDefault();
        bFrom=a; show(vis().indexOf(a.parentElement)); box.showModal(); html.classList.add('dlg-open');
        if(useG) G.fromTo(box.querySelector('figure'),{autoAlpha:0,scale:.94},{autoAlpha:1,scale:1,duration:.4,ease:'power3.out'});
      });
      box.addEventListener('click',function(e){
        var st=e.target.closest('[data-gx-step]'); if(st){ show(bIdx+(+st.getAttribute('data-gx-step')),+st.getAttribute('data-gx-step')); return; }
        if(e.target===box||e.target.closest('[data-gx-close]')) box.close();
      });
      box.addEventListener('keydown',function(e){ if(e.key==='ArrowRight'){ show(bIdx+1,1); } else if(e.key==='ArrowLeft'){ show(bIdx-1,-1); } });
      var tx=null; box.addEventListener('touchstart',function(e){ tx=e.touches[0].clientX; },{passive:true});
      box.addEventListener('touchend',function(e){ if(tx===null) return; var dx=e.changedTouches[0].clientX-tx; tx=null; if(Math.abs(dx)>50) show(bIdx+(dx<0?1:-1),dx<0?1:-1); });
      box.addEventListener('close',function(){ html.classList.remove('dlg-open'); if(bFrom) bFrom.focus(); });
    }
    if(useG){
      /* tiles rise in by row, picture settles inside the frame */
      G.set(gTiles,{y:60,autoAlpha:0});
      ST.batch(gTiles,{start:'top 92%',once:true,onEnter:function(b){
        G.to(b,{y:0,autoAlpha:1,duration:.9,stagger:.08,ease:'power3.out'});
        G.fromTo(b.map(function(t){ return t.querySelector('img'); }),{scale:1.2},{scale:1,duration:1.4,stagger:.08,ease:'power3.out'});
      }});
      /* hero reel drifts left as you scroll (transform only) */
      var reel=d.querySelector('[data-gx-reel]');
      if(reel && window.matchMedia('(min-width:901px)').matches) G.to(reel,{xPercent:-18,ease:'none',scrollTrigger:{trigger:reel.parentElement,start:'top bottom',end:'bottom top',scrub:.6}});
    }
  }

  /* ---------- How it works on phones: swipe the step cards, the car drives along the road above ---------- */
  var tlMob=window.matchMedia('(max-width:860px)');
  $$('[data-timeline]').forEach(function(t){
    var ol=t.querySelector('ol'), car=t.querySelector('.tl-car'), road=t.querySelector('.tl-road'), fill=t.querySelector('.tl-line i'), items=$$('li',t), raf=0;
    if(!ol||!road) return;
    var pins=items.map(function(_,i){ var m=d.createElement('i'); m.textContent=i+1; m.style.left=(i/(items.length-1)*100)+'%'; road.appendChild(m); return m; });
    function upd(){
      raf=0; if(!tlMob.matches) return;
      var max=ol.scrollWidth-ol.clientWidth, pr=max>0?Math.min(1,Math.max(0,ol.scrollLeft/max)):0;
      if(car) car.style.transform='translate3d('+(pr*road.offsetWidth)+'px,0,0)';
      if(fill) fill.style.transform='scaleX('+pr+')';
      var act=Math.round(pr*(items.length-1));
      items.forEach(function(li,i){ li.classList.toggle('on',i<=act); li.classList.toggle('cur',i===act); });
      pins.forEach(function(m,i){ m.classList.toggle('on',i<=act); });
    }
    ol.addEventListener('scroll',function(){ if(!raf) raf=requestAnimationFrame(upd); },{passive:true});
    pins.forEach(function(m,i){ m.addEventListener('click',function(){ var li=items[i]; ol.scrollTo({left:li.offsetLeft-ol.offsetLeft-16,behavior:reduce?'auto':'smooth'}); }); });
    function mode(){ if(tlMob.matches){ upd(); } else { if(car) car.style.transform=''; if(fill) fill.style.transform=''; items.forEach(function(li){ li.classList.remove('cur'); }); } }
    if(tlMob.addEventListener) tlMob.addEventListener('change',mode);
    mode();
  });

  /* ---------- Swipe cues: every sideways row on phones and tablets says it can be swiped ---------- */
  var hsMQ=window.matchMedia('(max-width:1000px)');
  var ARW='<svg aria-hidden="true"><use href="#i-arrow"/></svg>';
  function hsSetup(){
    if(!hsMQ.matches) return;
    $$('.st-tabs, .fx-cats, .sp-sub-in, .filters, .x-swipe, [data-swipe]').forEach(function(el){
      if(el.__hs || el.scrollWidth<=el.clientWidth+4) return;
      el.__hs=1;
      var cards=el.classList.contains('x-swipe')||el.hasAttribute('data-swipe');
      function edges(){ var max=el.scrollWidth-el.clientWidth; el.classList.toggle('hs-start',el.scrollLeft<=4); el.classList.toggle('hs-end',el.scrollLeft>=max-4); return max; }
      var step=function(){ var k=el.children[0], k2=el.children[1]; return k2? k2.offsetLeft-k.offsetLeft : el.clientWidth*.8; };
      var upd;
      if(cards){
        /* card rows: progress track, position count and arrows under the row */
        var bar=d.createElement('div'); bar.className='hs-bar'+(el.closest('.dark')?' on-dark':'');
        bar.innerHTML='<span class="hs-track" aria-hidden="true"><i></i></span><span class="hs-n" aria-live="polite"></span><button type="button" class="hs-b" data-d="-1" aria-label="Previous">'+ARW+'</button><button type="button" class="hs-b" data-d="1" aria-label="Next">'+ARW+'</button>';
        el.parentNode.insertBefore(bar,el.nextSibling);
        var thumb=bar.querySelector('.hs-track i'), cnt=bar.querySelector('.hs-n'), bs=bar.querySelectorAll('.hs-b'), n=el.children.length;
        upd=function(){
          var max=edges(), w=Math.max(.15,el.clientWidth/el.scrollWidth), pr=max>0?el.scrollLeft/max:0;
          thumb.style.width=(w*100)+'%'; thumb.style.transform='translateX('+(pr*(1/w-1)*100)+'%)';
          var i=Math.min(n,Math.round(el.scrollLeft/step())+1); cnt.textContent=i+' / '+n;
          bs[0].disabled=el.classList.contains('hs-start'); bs[1].disabled=el.classList.contains('hs-end');
        };
        bar.addEventListener('click',function(e){ var b=e.target.closest('.hs-b'); if(b) el.scrollBy({left:step()*(+b.getAttribute('data-d')),behavior:reduce?'auto':'smooth'}); });
      } else {
        /* tab and chip bars: soft edge fade plus a round "more" button */
        var wrap=d.createElement('div'); wrap.className='hs-wrap';
        el.parentNode.insertBefore(wrap,el); wrap.appendChild(el);
        var more=d.createElement('button'); more.type='button'; more.className='hs-more'; more.setAttribute('aria-label','Show more options'); more.innerHTML=ARW;
        wrap.appendChild(more);
        el.classList.add('hs-el');
        upd=function(){ edges(); };
        more.addEventListener('click',function(){ el.scrollBy({left:el.clientWidth*.7,behavior:reduce?'auto':'smooth'}); });
      }
      var raf=0; el.addEventListener('scroll',function(){ if(!raf) raf=requestAnimationFrame(function(){ raf=0; upd(); }); },{passive:true});
      window.addEventListener('resize',upd);
      upd();
    });
  }
  hsSetup();
  window.addEventListener('load',hsSetup);
  if(hsMQ.addEventListener) hsMQ.addEventListener('change',hsSetup);

  /* Google reviews widget (SociableKIT): load its script as soon as the page has loaded */
  (function(){
    var box=d.getElementById('revWidget'); if(!box) return;
    var src=box.getAttribute('data-sk-src'), tiSrc=box.getAttribute('data-ti-src'), done=false;
    /* Which widget to show comes from the admin (Reviews, one click). A build that says 'trustindex' loads Trustindex at once. While the build still says
       'sociablekit', the page first asks one public address for the current choice, so a switch TO Trustindex is live without publishing, and SociableKIT is
       never loaded (and never counts a view) once Trustindex is chosen. No answer in time means Trustindex (free, no view limit). */
    function pick(cb){
      if(!tiSrc) return cb(false);
      if(CFG.reviewsWidget==='trustindex') return cb(true);
      if(!CFG.reviewsWidgetUrl||!window.fetch) return cb(false);
      var answered=false;
      function end(ti){ if(answered) return; answered=true; clearTimeout(timer); cb(ti); }
      var timer=setTimeout(function(){ end(true); },2500);
      fetch(CFG.reviewsWidgetUrl,{method:'POST',headers:{apikey:CFG.reviewsWidgetKey||'','Content-Type':'application/json'},body:'{}',cache:'no-store'})
        .then(function(r){ return r.ok?r.json():null; })
        .then(function(v){ end(v!=='sociablekit'); })
        .catch(function(){ end(true); });
    }
    function load(){
      if(done) return; done=true;
      pick(function(useTi){
        var s=d.createElement('script'); s.async=true;
        if(useTi){
          /* Trustindex draws its reviews where its script sits, so the script goes inside the holder, and the SociableKIT placeholder is removed. */
          var ph=box.querySelector('.sk-ww-google-reviews'); if(ph&&ph.parentNode) ph.parentNode.removeChild(ph);
          s.src=tiSrc; s.defer=true; box.appendChild(s);
        } else { s.src=src; d.body.appendChild(s); }
      });
    }
    /* Load the reviews right after the page itself has loaded, not when the visitor scrolls to them, so they are already drawn on arrival. Waiting for the load event keeps the first screen fast. */
    if(d.readyState==='complete') load();
    else window.addEventListener('load',function(){ setTimeout(load,0); });
    /* Hide the vendor credit line under the reviews (agreed with SociableKIT's developers by the owner). It is forced visible with inline styles, so a stylesheet cannot beat it. */
    function hideCredit(){
      var all=[box].concat([].slice.call(box.querySelectorAll('*')));
      all.forEach(function(el){
        var roots=[el]; if(el.shadowRoot) roots.push(el.shadowRoot);
        roots.forEach(function(r){
          [].slice.call(r.querySelectorAll('.sk_branding')).forEach(function(b){
            if(b.style.getPropertyValue('display')!=='none'||b.style.getPropertyPriority('display')!=='important') b.style.setProperty('display','none','important');
          });
        });
      });
    }
    if('MutationObserver' in window){
      var pend=0;
      new MutationObserver(function(){ if(pend) return; pend=setTimeout(function(){ pend=0; hideCredit(); },50); }).observe(box,{childList:true,subtree:true,attributes:true,attributeFilter:['style']});
    }
  })();

  onScroll();
})();
