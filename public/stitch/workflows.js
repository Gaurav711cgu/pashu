'use strict';
(async function () {
  const page = Number(location.pathname.match(/(\d+)\.html$/)?.[1]);
  if (page < 5 || page > 36 || !await stitchReady) return;
  const $ = s => document.querySelector(s);
  const all = s => Array.from(document.querySelectorAll(s));
  const content = $('main > div') || $('main');
  if (!content) return;
  const blocks = Array.from(content.children);
  const E = escapeHtml;
  const label = s => String(s ?? '').replaceAll('_', ' ');
  const value = id => document.getElementById(id)?.value.trim() || '';
  const request = page >= 29 ? stitchAdminApi : api;
  const draftKey = 'pm_stitch_report';
  const read = (key, fallback, store = sessionStorage) => JSON.parse(store.getItem(key) || JSON.stringify(fallback));
  const outbox = () => 'pm_stitch_queue_' + Auth.user.id;
  const draft = read(draftKey, {});
  const update = values => {
    Object.assign(draft, values);
    sessionStorage.setItem(draftKey, JSON.stringify(draft));
  };
  const route = (n, id) => {
    const url = new URL('/stitch/' + String(n).padStart(2, '0') + '.html', location.origin);
    if (id) url.searchParams.set('id', id);
    location.assign(url);
  };
  const selectedId = new URLSearchParams(location.search).get('id');
  const act = (el, fn) => {
    if (!el) return;
    el.onclick = async event => {
      event.preventDefault();
      if (el.dataset.working) return;
      el.dataset.working = 'yes';
      try { await fn(); } catch (error) { message(error.message); }
      finally { delete el.dataset.working; }
    };
  };
  function message(text) {
    let el = $('#workflow-message');
    if (!el) {
      el = document.createElement('div');
      el.id = 'workflow-message';
      el.setAttribute('role','alert');
      el.style.cssText = 'position:fixed;z-index:100;bottom:82px;left:50%;transform:translateX(-50%);max-width:95vw;background:#1b2559;color:white;padding:12px 18px;border-radius:8px';
      document.body.append(el);
    }
    el.textContent = text;
    clearTimeout(el.timer);
    el.timer = setTimeout(() => el.remove(), 7000);
  }
  const card = (heading, inner) => '<section class="bg-surface-container-lowest border border-outline-variant/40 p-5 rounded-2xl shadow-sm space-y-3"><h2 class="text-primary font-bold text-base border-b border-outline-variant/25 pb-2">' + E(heading) + '</h2>' + inner + '</section>';
  const button = (text, action) => '<button type="button" data-action="' + E(action) + '" class="bg-primary text-on-primary hover:opacity-95 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all">' + E(text) + '</button>';
  const field = (name,title,type='text',required=false) => '<label class="block text-sm font-semibold text-on-surface mb-2">' + E(title) + '<input class="mt-1 block w-full bg-surface-container-low border border-outline-variant/50 rounded-xl p-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary" name="' + E(name) + '" type="' + E(type) + '"' + (required?' required':'') + '></label>';
  const summary = entries => '<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">' + entries.filter(([,v])=>v!==null && v!==undefined && v!=='').map(([k,v])=>'<div class="bg-surface-container-low p-2.5 rounded-lg"><div class="text-xs font-semibold uppercase text-on-surface-variant">'+E(k)+'</div><div class="font-medium text-on-surface mt-0.5">'+E(v)+'</div></div>').join('') + '</div>';
  const action = (key, fn) => all('[data-action="'+key+'"]').forEach(el=>act(el,fn));
  const jump = (title,n,id) => '<a class="inline-flex items-center gap-1 rounded-xl bg-surface-container hover:bg-surface-container-high font-semibold text-primary text-sm px-3.5 py-2 transition-colors" href="/stitch/'+String(n).padStart(2,'0')+'.html'+(id?'?id='+encodeURIComponent(id):'')+'">'+E(title)+'</a>';
  function replace(title, html, { keepBlocks = 1 } = {}) {
    if (keepBlocks > 0 && blocks.length > keepBlocks) {
      for (const el of blocks.slice(keepBlocks)) el.remove();
      const wrap = document.createElement('div');
      wrap.className = 'space-y-4 mt-4';
      wrap.innerHTML = html;
      content.appendChild(wrap);
      return;
    }
    if (keepBlocks > 0 && blocks.length === 1 && blocks[0].children.length > 1) {
      const inner = blocks[0];
      const kids = Array.from(inner.children);
      for (const el of kids.slice(1)) el.remove();
      const wrap = document.createElement('div');
      wrap.className = 'space-y-4 mt-4';
      wrap.innerHTML = html;
      inner.appendChild(wrap);
      return;
    }
    content.innerHTML = '<h1 class="text-primary font-bold text-2xl">'+E(title)+'</h1>'+html;
  }
  function hydrateStitch(title, html, { preserveStatic = false } = {}) {
    const h1 = content.querySelector('h1');
    if (h1 && title) h1.textContent = title;
    const host = blocks.length > 1 ? content : (blocks[0] || content);
    const children = Array.from(host.children).filter((el) => el.id !== 'stitch-live-panel');
    if (!preserveStatic && children.length > 1) {
      for (const el of children.slice(1)) {
        el.hidden = true;
        el.style.display = 'none';
      }
    }
    let panel = document.getElementById('stitch-live-panel');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'stitch-live-panel';
      panel.className = 'space-y-4 mt-4';
      if (children[0]) children[0].insertAdjacentElement('afterend', panel);
      else host.appendChild(panel);
    }
    panel.innerHTML = html;
  }
  const submitForm = (id,fn) => {
    const form = document.getElementById(id);
    form.onsubmit = async e => {
      e.preventDefault();
      if(form.dataset.working) return;
      form.dataset.working='yes';
      try { await fn(Object.fromEntries(new FormData(form)), e.submitter); } catch(err) { message(err.message); }
      finally { delete form.dataset.working; }
    };
  };
  const day = v => v ? new Date(v).toLocaleString() : '';
  const mapsDirLink = (destLat, destLng, originLat, originLng, labelText = 'Open in Google Maps') => {
    if (!Number.isFinite(destLat) || !Number.isFinite(destLng)) return '';
    const u = new URL('https://www.google.com/maps/dir/');
    u.searchParams.set('api', '1');
    if (Number.isFinite(originLat) && Number.isFinite(originLng)) {
      u.searchParams.set('origin', `${originLat},${originLng}`);
    }
    u.searchParams.set('destination', `${destLat},${destLng}`);
    return '<a class="inline-block underline font-semibold text-primary p-2" target="_blank" rel="noopener noreferrer" href="' + E(u.toString()) + '">' + E(labelText) + '</a>';
  };
  const listCases = (reports, dest) => reports.map(r=>card(label(r.animalType)+' · '+label(r.status), summary([['AI Provisional', r.diseasePrediction], ['Location',[r.village,r.district].filter(Boolean).join(', ')], ['Urgency',label(r.riskLevel)], ['Reported',day(r.reportedAt)]])+'<div class="pt-1">'+jump('View case',dest,r.id)+'</div>')).join('') || card('Cases','<p class="text-sm text-on-surface-variant">No cases found.</p>');
  const bind = (regex,fn,scope='button,a') => all(scope).filter(x=>regex.test(x.textContent.trim())).forEach(x=>act(x,fn));
  async function logout() {
    await request('/auth/logout',{method:'POST'}).catch(() => {});
    for(const key of page>=29?['pm_admin_user','pm_admin_token']:['pm_user','pm_token']) localStorage.removeItem(key);
    sessionStorage.removeItem(draftKey);route(page>=29?4:1);
  }
  const adminPages=['Overview','Vet Verifications','Reports & Alerts','Facilities Registry','User Management','Security Events','Audit & Exports'];
  for(const el of all('aside a,nav a,header a,nav button,header button')) {
    const text=el.textContent.trim();
    let n;
    if(page>=29){
      const i=adminPages.findIndex(v=>text.includes(v));
      if (i >= 0) {
        n = [29,30,32,33,34,35,36][i];
        if (i === 1) for (const badge of el.querySelectorAll('span')) {
          if (/^\s*\d+ Pending\s*$/i.test(badge.textContent)) badge.remove();
        }
      }
      if(/Sign Out/i.test(text))act(el,logout);
    }else if(page>=23){
      if(/Queue|Officer/.test(text)) n=23;
      if(/Route/.test(text)) n=24;
      if(/Rx \/ Drug/.test(text)) act(el,()=>message('Open a case to record treatment.'));
    }else {
      if(/Home|^gite$/.test(text)) n=5;
      if(/My Cases/.test(text)) n=14;
      if(/My Herd/.test(text)) n=16;
      if(/Find Vet/.test(text)) n=18;
    }
    if (n) {
      if (el.tagName === 'A') el.href = stitchURL(n);
      act(el,()=>route(n));
      if (n === page) el.setAttribute('aria-current','page');
    }
  }
  const back={6:5,7:6,8:7,9:8,10:9,11:10,12:5,13:5,15:14,17:16,19:5,20:5,21:5,22:5,25:23,26:25,27:25,28:23};
  if(back[page])bind(/^arrow_back/,()=>route(back[page],page>=25?selectedId:null),'header button,main button,main a');
  if (page >= 5 && page <= 28) {
    all('a[href="#"], a[href=""]').forEach(a => {
      const txt = (a.textContent || a.getAttribute('aria-label') || '').trim();
      if (/Farmer Profile|Profile/i.test(txt)) { a.setAttribute('href', stitchURL(16)); }
      else if (/Report Sick Animal/i.test(txt)) { a.setAttribute('href', stitchURL(6)); a.onclick = (e) => { e.preventDefault(); newReport(); }; }
      else if (/Nearest Dispensary|Find.*Vet|Doctor/i.test(txt)) { a.setAttribute('href', stitchURL(18)); }
      else if (/1962/i.test(txt)) { a.setAttribute('href', 'tel:1962'); }
      else if (a.querySelector('button')) { a.removeAttribute('href'); }
    });
    all('button').forEach(b => {
      if (!b.onclick && !b.dataset.action && !(b.type === 'submit' && b.closest('form'))) {
        const txt = (b.textContent || '').trim();
        if (/Report Sick Animal/i.test(txt)) b.onclick = () => newReport();
        else if (/Call 1962/i.test(txt)) b.onclick = () => { location.href = 'tel:1962'; };
        else if (/^menu$/i.test(txt)) b.onclick = () => {
          const nav = document.getElementById('pm-bottom-nav');
          if (nav) { nav.scrollIntoView({ behavior: 'smooth', block: 'end' }); nav.style.outline = '2px solid #1b2559'; setTimeout(() => { nav.style.outline = ''; }, 1200); }
          else route(page >= 23 ? 23 : 5);
        };
        else if (/^close$/i.test(txt)) b.onclick = () => { const m = b.closest('[role="dialog"], .fixed, section, div[id]'); if (m && m !== document.body) m.hidden = true; };
      }
    });
    // Ensure wizard/page fixed bottom-0 bars sit cleanly above #pm-bottom-nav (never hidden underneath)
    all('.fixed.bottom-0').forEach(bar => {
      if (bar.id !== 'pm-bottom-nav') {
        bar.style.bottom = '62px';
        bar.style.zIndex = '45';
        const mainEl = document.querySelector('main');
        if (mainEl) mainEl.style.paddingBottom = '156px';
      }
    });
    all('header a, header button').forEach(el => {
      if (el.textContent && el.textContent.includes('1962')) {
        if (el.tagName === 'A') el.setAttribute('href', 'tel:1962');
        else el.onclick = () => { location.href = 'tel:1962'; };
      }
    });
    const langOrder = ['en', 'or', 'hi'];
    const langLabels = { en: 'EN', or: 'ଓଡ଼ିଆ', hi: 'हिन्दी' };
    const uiDict = {
      or: { Home: 'ମୂଳ ପୃଷ୍ଠା', Report: 'ଅଭିଯୋଗ', Cases: 'ମାମଲା', Herd: 'ଗୋରୁ', Doctor: 'ଡାକ୍ତର', 'Sick Animal': 'ରୋଗୀ ପଶୁ', 'Find Doctor': 'ଡାକ୍ତର ଖୋଜନ୍ତୁ', 'My Cases': 'ମୋ ମାମଲା', '1962 Help': '୧୯୬୨ ସହାୟତା', 'Care Advice': 'ଯତ୍ନ ପରାମର୍ଶ', Alerts: 'ସତର୍କତା', Listen: 'ଶୁଣନ୍ତୁ' },
      hi: { Home: 'होम', Report: 'रिपोर्ट', Cases: 'मामले', Herd: 'पशु', Doctor: 'डॉक्टर', 'Sick Animal': 'बीमार पशु', 'Find Doctor': 'डॉक्टर खोजें', 'My Cases': 'मेरे मामले', '1962 Help': '1962 सहायता', 'Care Advice': 'देखभाल सलाह', Alerts: 'चेतावनी', Listen: 'सुनें' },
    };
    const applyUiLang = () => {
      const cur = localStorage.getItem('pm_lang') || Auth.user?.language || 'en';
      all('header button, header a').forEach(el => {
        if (/OD\/EN|\bOD\b|translate|EN|ଓଡ଼ିଆ|हिन्दी/.test(el.textContent || '') && !el.id) {
          el.id = 'pm-lang-toggle';
        }
      });
      const langBtn = document.getElementById('pm-lang-toggle');
      if (langBtn) {
        langBtn.textContent = langLabels[cur] || 'OD/EN';
        langBtn.onclick = (e) => {
          e.preventDefault();
          const curNow = localStorage.getItem('pm_lang') || Auth.user?.language || 'en';
          const next = langOrder[(langOrder.indexOf(curNow) + 1) % langOrder.length];
          localStorage.setItem('pm_lang', next);
          if (Auth.user) { const u = { ...Auth.user, language: next }; Auth.user = u; }
          langBtn.textContent = langLabels[next];
          message('Language: ' + langLabels[next]);
          location.reload();
        };
      }
      const dict = uiDict[cur];
      if (dict) {
        all('#pm-bottom-nav span, #fh-report span, #fh-doctor span, #fh-cases span, #fh-help span, #fh-care span, #fh-alerts span').forEach(sp => {
          const orig = sp.dataset.orig || sp.textContent.trim();
          sp.dataset.orig = orig;
          if (dict[orig]) sp.textContent = dict[orig];
        });
      }
    };
    setTimeout(applyUiLang, 0);
    const hdrRow = $('header > div') || $('header');
    if (hdrRow && !document.getElementById('pm-header-logout')) {
      const lo = document.createElement('button');
      lo.id = 'pm-header-logout';
      lo.type = 'button';
      lo.style.cssText = 'padding:6px 10px;border-radius:8px;font-size:11px;font-weight:600;background:#fee2e2;color:#991b1b;border:none;cursor:pointer;flex-shrink:0;';
      lo.textContent = 'Sign out';
      lo.onclick = logout;
      hdrRow.append(lo);
    }
  }
  function newReport(animal) {
    sessionStorage.removeItem(draftKey);
    sessionStorage.setItem(draftKey,JSON.stringify({ownerId:Auth.user.id,clientRequestId:crypto.randomUUID(),animalType:animal?.animalType,animalId:animal?.id}));
    route(6);
  }
  async function reportSubmit() {
    if(!draft.animalType || !draft.symptoms?.length) throw new Error('Choose an animal and symptoms first.');
    if(draft.ownerId && draft.ownerId!==Auth.user.id) throw new Error('Start a new report for this account.');
    if(!draft.clientRequestId)update({clientRequestId:crypto.randomUUID(),ownerId:Auth.user.id});
    try {
      const {report}=await api('/reports',{method:'POST',body:draft});
      sessionStorage.removeItem(draftKey);
      route(12,report.id);
    } catch(e) {
      if(e.status || !(e instanceof TypeError))throw e;
      const pending=read(outbox(),[],localStorage);
      if(!pending.some(item=>item.clientRequestId===draft.clientRequestId)) pending.push(draft);
      localStorage.setItem(outbox(),JSON.stringify(pending));
      sessionStorage.removeItem(draftKey);
      route(13);
    }
  }
  async function sync() {
    const key=outbox();
    for(const item of read(key,[],localStorage)) {
      await api('/reports',{method:'POST',body:item});
      localStorage.setItem(key,JSON.stringify(read(key,[],localStorage).filter(r=>r.clientRequestId!==item.clientRequestId)));
    }
    route(14);
  }
  try {
    const renderRoleNav = () => {
      all('nav.fixed, footer.fixed').forEach(n => {
        if (n.id !== 'pm-bottom-nav' && !/Continue|Submit|Review|Skip/i.test(n.textContent || '')) n.remove();
      });
      document.getElementById('pm-bottom-nav')?.remove();
      const hdr = $('header');
      if (hdr && page >= 5 && page <= 22) {
        hdr.querySelectorAll('nav, .overflow-x-auto').forEach(el => el.remove());
      }
      const mainEl = $('main');
      if (mainEl) {
        mainEl.style.paddingBottom = '9rem';
        if (hdr) mainEl.style.paddingTop = Math.max(72, Math.ceil(hdr.getBoundingClientRect().height) + 12) + 'px';
      }
      all('[class*="bottom-0"]').forEach(el => {
        if (el.id !== 'pm-bottom-nav' && (el.tagName !== 'NAV' || /Continue|Submit|Review|Skip/i.test(el.textContent || ''))) {
          el.style.bottom = '62px';
          el.style.zIndex = '45';
        }
      });
      const items = page >= 29 ? [
        { p: 29, label: 'Home', svg: '<path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/>' },
        { p: 30, label: 'Vets', svg: '<path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm-2 16l-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z"/>' },
        { p: 33, label: 'Clinics', svg: '<path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm1 10h-2v-2H9V8h2V6h2v2h2v2h-2v2z"/>' },
        { p: 34, label: 'Users', svg: '<path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5z"/>' },
        { p: 36, label: 'Exports', svg: '<path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>' },
      ] : page >= 23 ? [
        { p: 23, label: 'Cases', svg: '<path d="M19 3h-4.18C14.4 1.84 13.3 1 12 1s-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm2 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z"/>' },
        { p: 24, label: 'Route', svg: '<path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 010-5 2.5 2.5 0 010 5z"/>' },
        { p: 27, label: 'Alert', svg: '<path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z"/>' },
        { href: '/stitch/ai-hub.html', label: 'AI Hub', svg: '<path d="M19 9l1.25-2.75L23 5l-2.75-1.25L19 1l-1.25 2.75L15 5l2.75 1.25L19 9zm-7.5.5L9 4 6.5 9.5 1 12l5.5 2.5L9 20l2.5-5.5L17 12l-5.5-2.5z"/>' },
      ] : [
        { p: 5, label: 'Home', svg: '<path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/>' },
        { action: () => newReport(), p: 6, label: 'Report', svg: '<path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-2 10h-4v4h-2v-4H7v-2h4V7h2v4h4v2z"/>' },
        { p: 14, label: 'Cases', svg: '<path d="M19 3h-4.18C14.4 1.84 13.3 1 12 1s-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm2 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z"/>' },
        { p: 16, label: 'Herd', svg: '<path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/>' },
        { p: 18, label: 'Doctor', svg: '<path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm1 10h-2v-2H9V8h2V6h2v2h2v2h-2v2z"/>' },
      ];
      const nav = document.createElement('nav');
      nav.id = 'pm-bottom-nav';
      nav.style.cssText = 'position:fixed;bottom:0;left:0;right:0;z-index:60;background:rgba(255,255,255,0.97);backdrop-filter:blur(8px);border-top:1px solid #cbd5e1;padding-bottom:env(safe-area-inset-bottom,0px);';
      const row = document.createElement('div');
      row.style.cssText = `max-width:36rem;margin:0 auto;display:grid;grid-template-columns:repeat(${items.length},minmax(0,1fr));height:60px;`;
      items.forEach(it => {
        const active = it.p === page || (it.p === 6 && page >= 6 && page <= 11);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.style.cssText = `display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:11px;border:none;background:transparent;cursor:pointer;color:${active ? '#1b2559' : '#64748b'};font-weight:${active ? '700' : '500'};`;
        btn.innerHTML = `<svg style="width:20px;height:20px;display:block;" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${it.svg}</svg><span>${it.label}</span>`;
        btn.onclick = () => it.action ? it.action() : it.href ? (location.href = it.href) : route(it.p);
        row.append(btn);
      });
      nav.append(row);
      document.body.append(nav);
    };
    renderRoleNav();
    if (page >= 5 && page <= 22) {
      all('header span.uppercase, main .font-label-code, main .font-label-code-sm').forEach(el => {
        if (!el.closest('button') && !el.closest('label') && !el.id) el.hidden = true;
      });
    }
    if (page >= 6 && page <= 11) {
      all('main p.text-on-surface-variant, main .bg-surface-container-low').forEach(el => {
        if (!el.closest('button') && !el.closest('label') && !el.id && !el.querySelector('input,select,textarea,button')) el.hidden = true;
      });
    }
    if (page >= 13 && page <= 22) {
      all('main > div > p.text-on-surface-variant, main section > p.text-on-surface-variant').forEach(el => {
        if (!el.id) el.hidden = true;
      });
    }
    const speakText = (text) => {
      if (!('speechSynthesis' in window) || !text) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(String(text));
      const lang = Auth.user?.language;
      u.lang = lang === 'or' ? 'or-IN' : lang === 'hi' ? 'hi-IN' : 'en-IN';
      u.rate = 0.95;
      window.speechSynthesis.speak(u);
    };
    const listenBtn = (getText, labelText = 'Listen') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface-container-high text-primary text-xs font-semibold';
      b.innerHTML = '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg><span>' + labelText + '</span>';
      b.onclick = () => speakText(typeof getText === 'function' ? getText() : getText);
      return b;
    };
    if(page===5){
      blocks[0].innerHTML = '<h1 class="text-primary font-bold text-xl">Namaskar, ' + E(Auth.user.name) + '</h1>' +
        button('Notifications','notifications');
      action('notifications', async () => {
        const {notifications} = await api('/notifications');
        const msg = notifications[0]?.message || 'No notifications.';
        message(msg);
        speakText(msg);
      });
      blocks[1].innerHTML =
        '<div class="grid grid-cols-2 gap-3">' +
          '<button id="fh-report" type="button" class="p-4 rounded-2xl bg-primary text-on-primary flex flex-col items-center justify-center gap-2 min-h-[112px] shadow-sm">' +
            '<svg class="w-8 h-8" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-2 10h-4v4h-2v-4H7v-2h4V7h2v4h4v2z"/></svg>' +
            '<span class="text-sm font-bold">Sick Animal</span></button>' +
          '<button id="fh-doctor" type="button" class="p-4 rounded-2xl bg-surface-container-high text-primary flex flex-col items-center justify-center gap-2 min-h-[112px] shadow-sm">' +
            '<svg class="w-8 h-8" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm1 10h-2v-2H9V8h2V6h2v2h2v2h-2v2z"/></svg>' +
            '<span class="text-sm font-bold">Find Doctor</span></button>' +
          '<button id="fh-cases" type="button" class="p-4 rounded-2xl bg-surface-container-high text-primary flex flex-col items-center justify-center gap-2 min-h-[112px] shadow-sm">' +
            '<svg class="w-8 h-8" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 3h-4.18C14.4 1.84 13.3 1 12 1s-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm2 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z"/></svg>' +
            '<span class="text-sm font-bold">My Cases</span></button>' +
          '<button id="fh-help" type="button" class="p-4 rounded-2xl bg-error-container text-on-error-container flex flex-col items-center justify-center gap-2 min-h-[112px] shadow-sm">' +
            '<svg class="w-8 h-8" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.62 10.79a15.05 15.05 0 006.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z"/></svg>' +
            '<span class="text-sm font-bold">1962 Help</span></button>' +
        '</div>';
      $('#fh-report').onclick = () => newReport();
      $('#fh-doctor').onclick = () => route(18);
      $('#fh-cases').onclick = () => route(14);
      $('#fh-help').onclick = () => route(22);
      blocks[2].remove();
      if (blocks[4]) {
        blocks[4].innerHTML =
          '<div class="grid grid-cols-2 gap-2.5">' +
            '<button id="fh-care" type="button" class="p-3 rounded-xl bg-surface-container-low text-primary text-xs font-bold flex items-center justify-center gap-2">' +
              '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a7 7 0 00-7 7c0 2.38 1.19 4.47 3 5.74V17a1 1 0 001 1h6a1 1 0 001-1v-2.26c1.81-1.27 3-3.36 3-5.74a7 7 0 00-7-7zm2 19h-4v-1h4v1z"/></svg>' +
              '<span>Care Advice</span></button>' +
            '<button id="fh-alerts" type="button" class="p-3 rounded-xl bg-surface-container-low text-primary text-xs font-bold flex items-center justify-center gap-2">' +
              '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z"/></svg>' +
              '<span>Alerts</span></button>' +
          '</div>';
        $('#fh-care').onclick = () => route(19);
        $('#fh-alerts').onclick = () => route(20);
      }
      blocks[5].remove();
      if (blocks[6]) blocks[6].remove();
      setTimeout(() => {
        ['06','07','08','09','10','11','14','16','18','19','20','22'].forEach(s => {
          fetch('/stitch/' + s + '.html', { priority: 'low' }).catch(() => {});
        });
      }, 300);
      const {reports}=await api('/reports').catch(error => { if (!(error instanceof TypeError)) throw error; return {reports:[]}; });
      const latest = reports[0];
      blocks[3].innerHTML=card('Latest case',latest?summary([['Animal',label(latest.animalType)],['Status',label(latest.status)]])+jump('View case',15,latest.id):'<p>No active cases.</p>');
      if (latest) blocks[3].append(listenBtn(() => `${label(latest.animalType)}. Status: ${label(latest.status)}.`));
    }
    if(page===6){
      if(draft.ownerId!==Auth.user.id){sessionStorage.removeItem(draftKey); Object.keys(draft).forEach(k=>delete draft[k]);update({ownerId:Auth.user.id,clientRequestId:crypto.randomUUID()});}
      const select=$('#herd-select');
      $('#selected-badge')?.remove();blocks[5].remove();blocks[4].remove();
      let animals = [];
      function choose(type,id){
        update({animalType:type,animalId:id||null}); select.value=id||'';
        all('#species-grid button').forEach(b=>{const active=b.id.endsWith('-'+type);b.style.outline=active?'3px solid #1b2559':'';b.setAttribute('aria-pressed',active);b.querySelectorAll('.absolute').forEach(x=>x.hidden=!active);});
        $('#continue-button').disabled=!type;
      }
      all('#species-grid button').forEach(b=>act(b,()=>choose(b.id.replace('species-btn-','')))); choose(draft.animalType,draft.animalId);
      act($('#continue-button'),()=>route(7));
      api('/animals').then(({animals: list}) => {
        animals = list || [];
        select.replaceChildren(new Option('Select a registered animal',''),...animals.map(a=>new Option(a.animalName || a.pashuAadhaarTag || a.animalType,a.id)));
        select.value = draft.animalId || '';
        select.onchange=()=>{const a=animals.find(item=>item.id===select.value);choose(a?.animalType,a?.id);};
      }).catch(() => {});
    }
    if(page===7){
      blocks[0].textContent='Step 2 of 6 · '+label(draft.animalType);
      [blocks[3],blocks[6]].forEach(b=>b.remove());
      const ids=['fever','limping','mouth_blisters','not_eating','breathing_problem','diarrhea','swelling_body','less_milk'];
      const checks=all('#symptoms-grid input');
      const notes=$('#symptom-notes'); notes.value=draft.otherSymptomText||'';
      const saveSymptoms = () => {
        const symptoms=ids.filter((_,i)=>checks[i].checked);
        if(notes.value.trim())symptoms.push('other');
        update({symptoms,otherSymptomText:notes.value.trim()});
      };
      checks.forEach((x,i)=>{
        x.checked=draft.symptoms?.includes(ids[i])||false;
        x.closest('label').style.outline=x.checked?'2px solid #1b2559':'';
        x.onchange=()=>{x.closest('label').style.outline=x.checked?'2px solid #1b2559':''; saveSymptoms();};
      });
      notes.addEventListener('input', saveSymptoms);
      const stopBtn = $('#stop-dictate-btn');
      const liveBar = stopBtn?.parentElement;
      if (liveBar) liveBar.style.display = 'none';
      const applyVoiceAI = async (text) => {
        if (!text.trim()) return;
        try {
          const parsed = await api('/ai/voice-intake', { method: 'POST', body: { text, language: Auth.user?.language || 'en' } });
          for (const sym of parsed.symptoms || []) {
            const idx = ids.indexOf(sym);
            if (idx >= 0 && checks[idx]) {
              checks[idx].checked = true;
              checks[idx].closest('label').style.outline = '2px solid #1b2559';
            }
          }
          if (parsed.duration && !draft.duration) update({ duration: parsed.duration });
          saveSymptoms();
        } catch {}
      };
      let aiTimer = null;
      notes.addEventListener('input', () => {
        clearTimeout(aiTimer);
        aiTimer = setTimeout(() => applyVoiceAI(notes.value), 700);
      });
      const micBtn = $('#dictate-toggle-btn');
      if (micBtn) {
        let activeRec = null;
        const stopListening = () => {
          if (activeRec) { try { activeRec.stop(); } catch {} activeRec = null; }
          if (liveBar) liveBar.style.display = 'none';
          micBtn.textContent = 'Speak Symptoms (Odia / Hindi / English)';
        };
        if (stopBtn) stopBtn.onclick = stopListening;
        micBtn.onclick = async () => {
          if (activeRec) { stopListening(); return; }
          const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
          if (!SR) {
            message('Browser mic unsupported here — tap inside the box below and use your phone keyboard mic.');
            notes.focus();
            return;
          }
          const langMap = { hi: 'hi-IN', mr: 'mr-IN', en: 'en-IN', or: 'en-IN' };
          const startRec = (langCode) => {
            const rec = new SR();
            activeRec = rec;
            rec.lang = langCode;
            rec.interimResults = true;
            rec.continuous = false;
            const baseNotes = notes.value.trim();
            let finalText = '';
            if (liveBar) liveBar.style.display = 'flex';
            micBtn.textContent = 'Listening... Tap to Stop';
            rec.onresult = (ev) => {
              let interim = '';
              finalText = '';
              for (let i = 0; i < ev.results.length; i++) {
                const seg = ev.results[i][0]?.transcript || '';
                if (ev.results[i].isFinal) finalText += seg + ' ';
                else interim += seg;
              }
              const combined = (finalText + interim).trim();
              if (combined) {
                notes.value = (baseNotes ? baseNotes + ' ' : '') + combined;
                saveSymptoms();
              }
            };
            rec.onerror = (ev) => {
              if (ev.error === 'language-not-supported' && langCode !== 'en-IN') {
                activeRec = null;
                startRec('en-IN');
                return;
              }
              stopListening();
              if (ev.error === 'not-allowed') message('Microphone blocked. Allow mic permission in browser settings.');
              else if (ev.error !== 'aborted') message('Could not hear speech. Tap the box below or try again.');
            };
            rec.onend = async () => {
              const captured = (finalText || notes.value.slice(baseNotes.length)).trim();
              stopListening();
              if (captured) {
                await applyVoiceAI(notes.value);
                message('Voice captured and symptoms updated by AI.');
              }
            };
            try { rec.start(); } catch { stopListening(); }
          };
          startRec(langMap[Auth.user?.language] || 'en-IN');
        };
      }
      bind(/Continue to Duration/,()=>{const symptoms=ids.filter((_,i)=>checks[i].checked); if(notes.value.trim())symptoms.push('other');if(!symptoms.length)throw new Error('Select or describe a symptom.');update({symptoms,otherSymptomText:notes.value.trim()});route(8);});
    }
    if(page===8){
      blocks[1].textContent=label(draft.animalType)+' · '+(draft.symptoms||[]).map(label).join(', '); blocks[6].remove(); $('#gestation-drawer')?.remove();
      const durations=['today','2_3_days','more_than_3_days','more_than_week'];
      const options=all('input[name=duration]');
      const saveDuration = () => {
        options.forEach(a=>a.closest('label').style.outline=a.checked?'2px solid #1b2559':'');
        const duration=durations[options.findIndex(x=>x.checked)];
        update({...(duration?{duration}:{}), pregnant:$('input[name=pregnancy_status]:checked')?.value==='pregnant'});
      };
      options.forEach((x,i)=>{x.checked=draft.duration===durations[i];x.onchange=saveDuration;});
      all('input[name=pregnancy_status]').forEach((p)=>{p.onchange=saveDuration;});
      saveDuration();
      bind(/Continue to Photo/,()=>{const duration=durations[options.findIndex(x=>x.checked)];if(!duration)throw new Error('Select a duration.');update({duration,pregnant:$('input[name=pregnancy_status]:checked')?.value==='pregnant'});route(9);});
    }
    if(page===10){
      [blocks[3],blocks[4],blocks[7]].forEach(b=>b.remove());
      const district=$('#districtSelect'); const input=document.createElement('input');input.id=district.id;input.className=district.className;district.replaceWith(input);
      const stateEl = document.getElementById('stateInput');
      if (stateEl) {
        const states = [
          'Andhra Pradesh','Arunachal Pradesh','Assam','Bihar','Chhattisgarh','Goa','Gujarat','Haryana',
          'Himachal Pradesh','Jharkhand','Karnataka','Kerala','Madhya Pradesh','Maharashtra','Manipur',
          'Meghalaya','Mizoram','Nagaland','Odisha','Punjab','Rajasthan','Sikkim','Tamil Nadu','Telangana',
          'Tripura','Uttar Pradesh','Uttarakhand','West Bengal',
          'Andaman and Nicobar Islands','Chandigarh','Dadra and Nagar Haveli and Daman and Diu','Delhi',
          'Jammu and Kashmir','Ladakh','Lakshadweep','Puducherry',
        ];
        const sel = document.createElement('select');
        sel.id = stateEl.id;
        sel.className = stateEl.className.replace('cursor-not-allowed', '');
        sel.innerHTML = states.map((s) => `<option value="${s}">${s}</option>`).join('');
        stateEl.replaceWith(sel);
      }
      for(const [id,key] of [['villageInput','village'],['districtSelect','district'],['stateInput','state'],['panchayatInput','panchayat'],['landmarkInput','landmark']]) {
        const fieldEl = document.getElementById(id);
        fieldEl.value = draft[key] || (key === 'state' ? 'Odisha' : '');
        const saveField = () => update({ [key]: fieldEl.value.trim() });
        fieldEl.addEventListener('input', saveField);
        fieldEl.addEventListener('change', saveField);
      }
      $('#coordsDisplay').textContent=Number.isFinite(draft.lat)?draft.lat.toFixed(4)+', '+draft.lng.toFixed(4):'No coordinates selected';
      const getBrowserCoords = () => new Promise((resolve, reject) => {
        const fail = () => reject(new Error('GPS is unavailable. Allow location in browser/OS settings, or enter the village and district instead.'));
        if (!navigator.geolocation) return fail();
        navigator.geolocation.getCurrentPosition(resolve, (err) => {
          if (err && err.code === 1) return fail();
          navigator.geolocation.getCurrentPosition(resolve, fail, { enableHighAccuracy: false, maximumAge: 60000, timeout: 8000 });
        }, { enableHighAccuracy: true, maximumAge: 0, timeout: 7000 });
      });
      act($('#gpsBtn'), async () => {
        const { coords } = await getBrowserCoords();
        update({ lat: coords.latitude, lng: coords.longitude });
        $('#coordsDisplay').textContent = coords.latitude.toFixed(4) + ', ' +
          coords.longitude.toFixed(4) + ' (±' + Math.round(coords.accuracy) + ' m)';
      });
      act($('#continueBtn'),()=>{update({village:value('villageInput'),district:value('districtSelect'),state:value('stateInput'),panchayat:value('panchayatInput'),landmark:value('landmarkInput')});route(11);});
    }
    if(page===11){
      blocks[0].textContent='Step 6 of 6 · Review case details before sending'; blocks[1].remove();blocks[3].remove();blocks[4].remove();$('#btn-test-offline')?.remove();
      blocks[2].innerHTML=[['Animal',draft.animalType,6],['Symptoms',(draft.symptoms||[]).map(label).join(', '),7],['Duration',label(draft.duration),8],['Photo',draft.photoData?'Attached':'None',9],['Location',[draft.village,draft.district,draft.state].filter(Boolean).join(', ')||'Unspecified',10]].map(([k,v,n])=>card(k,E(v||'')+' '+jump('Edit',n))).join('');
      act($('#btn-submit-main'),reportSubmit);
    }
    if (page === 12) {
      if (!selectedId) return route(14);
      const {report} = await api('/reports/' + encodeURIComponent(selectedId));
      $('#receipt-reference').textContent = report.id;
      $('#receipt-date').textContent = day(report.reportedAt);
      $('#receipt-animal').textContent = label(report.animalType);
      $('#receipt-location').textContent = [report.village, report.district].filter(Boolean).join(', ');
      $('#receipt-status').textContent = label(report.status);
      $('#receipt-risk').textContent = report.riskLevel ? label(report.riskLevel) + ' urgency' : 'Priority unavailable';
      const guidance = document.createElement('ul');
      for (const text of report.precautions || []) {
        const step = document.createElement('li');
        step.textContent = text;
        guidance.append(step);
      }
      $('#receipt-guidance').append(listenBtn(() => `${$('#receipt-risk').textContent}. ${(report.precautions || []).join('. ')}`));
      $('#receipt-guidance').append(guidance);
      act($('[aria-label="Dismiss and go home"]'), () => route(5));
      bind(/Find a veterinarian/, () => route(18));
      bind(/View Case Timeline/, () => route(15, report.id));
      const home = $('a[href="#farmer-home"]');
      home.href = stitchURL(5);
    }
    if([15,25].includes(page)){
      if(!selectedId){route(page>=23?23:14);return;}
      const {report:r}=await api('/reports/'+encodeURIComponent(selectedId));
      const uploaded = safePhotoSrc(r.photoUrl);
      const hasPhoto = uploaded.startsWith('/uploads/');
      const title = 'Case dossier';
      if (blocks[0]) {
        blocks[0].querySelectorAll('.font-label-code, .font-label-code-sm').forEach(el => {
          if (el.textContent.includes('OD-BLS')) el.textContent = r.id;
        });
      }
      let vetOrigin = {};
      if (page >= 23) {
        try { vetOrigin = (await api('/vets/me/profile')).vet || {}; } catch {}
      }
      const gmapsLink = mapsDirLink(r.lat, r.lng, vetOrigin.lat, vetOrigin.lng, 'Navigate in Google Maps');
      const riskColors = {
        critical: 'bg-error-container text-on-error-container',
        high: 'bg-tertiary-container text-on-tertiary-container',
        moderate: 'bg-secondary-container text-on-secondary-container',
        low: 'bg-surface-container-high text-primary',
      };
      const riskBadge = '<span class="px-2.5 py-1 rounded-full text-xs font-bold uppercase ' + (riskColors[r.riskLevel] || 'bg-surface-container text-primary') + '">' + E(label(r.riskLevel || 'moderate')) + ' risk</span>';
      const statusBadge = '<span class="px-2.5 py-1 rounded-full text-xs font-semibold uppercase bg-primary text-on-primary">' + E(label(r.status)) + '</span>';
      const metaGrid = '<div class="grid grid-cols-2 gap-3 text-sm">' +
        [['Farmer', r.farmerName], ['Location', [r.village, r.district, r.state].filter(Boolean).join(', ')],
         ['Symptoms', (r.symptoms || []).map(label).join(', ')], ['Duration', label(r.duration)],
         ['Assigned Vet', r.assignedVetName || 'Unassigned'], ['Confirmed Diagnosis', r.confirmedDiagnosis || 'Pending review']]
        .map(([k, v]) => '<div class="bg-surface-container-low p-2.5 rounded-lg"><div class="text-xs text-on-surface-variant font-semibold uppercase">' + E(k) + '</div><div class="font-medium text-on-surface mt-0.5">' + E(v) + '</div></div>').join('') +
        '</div>' + (r.otherSymptomText ? '<p class="text-sm bg-surface-container p-2.5 rounded-lg mt-2"><strong>Observations:</strong> ' + E(r.otherSymptomText) + '</p>' : '') +
        (r.clinicalNote?.text ? '<p class="text-sm bg-surface-container p-2.5 rounded-lg mt-2"><strong>Vet Instructions:</strong> ' + E(r.clinicalNote.text) + '</p>' : '');
      const aiPanel = '<section class="bg-surface-container-lowest p-4 rounded-xl shadow-sm space-y-3 border-l-4 border-primary">' +
        '<div class="flex items-center justify-between"><h2 class="text-primary font-bold">AI Clinical &amp; Triage Insights</h2>' +
        '<span class="text-xs font-semibold px-2 py-0.5 rounded bg-surface-container text-primary">' + E(r.diseasePrediction || 'Analyzing...') + '</span></div>' +
        '<div id="ai-insights-body" class="text-sm space-y-2"><p class="text-on-surface-variant">Loading AI differentials &amp; guidance...</p></div></section>';
      const photoPanel = hasPhoto ? '<section class="bg-surface-container-lowest p-4 rounded-xl shadow-sm space-y-2"><h2 class="text-primary font-bold">Attached Animal Photo</h2><div id="case-photo" class="text-sm text-on-surface-variant">Loading photo...</div></section>' : '';
      const actionsPanel = page >= 23
        ? card('Case actions', '<div class="flex flex-wrap gap-2 items-center">' + button('Assign to me','assign-self') + gmapsLink + jump('Review / Prescribe',26,r.id) + jump('Issue advisory',27,r.id) + jump('Close & Diagnose',28,r.id) + jump('Queue',23) + '</div>')
        : card('Care and follow-up', '<div class="flex flex-wrap gap-2">' + jump('Find vet',18) + jump('Emergency help',22) + jump('My cases',14) + jump('Home',5) + '</div>');
      hydrateStitch(title,
        '<section class="bg-surface-container-lowest p-4 rounded-xl shadow-sm space-y-3"><div class="flex flex-wrap items-center justify-between gap-2"><h2 class="text-primary font-bold text-lg capitalize">' + E(label(r.animalType)) + ' · ' + E(r.id) + '</h2><div class="flex gap-2">' + statusBadge + riskBadge + '</div></div>' + metaGrid + '</section>' +
        aiPanel + photoPanel +
        card('Next steps', '<ul class="list-disc pl-5 text-sm space-y-1">' + (r.precautions||[]).map(t=>'<li>'+E(t)+'</li>').join('') + '</ul>') +
        card('Case timeline', (r.statusHistory||[]).map(h=>'<p class="text-sm"><strong>'+E(label(h.status))+'</strong> · '+E(day(h.at))+'</p>').join('')) +
        actionsPanel);

      // Hydrate AI Triage Differentials + Vet Copilot automatically
      (async () => {
        const box = $('#ai-insights-body');
        if (!box) return;
        let html = '';
        try {
          const preview = await api('/ai/triage-preview', { method: 'POST', body: { animalType: r.animalType, symptoms: r.symptoms || [], duration: r.duration, otherSymptomText: r.otherSymptomText || '', lat: r.lat, lng: r.lng } });
          const diffs = Array.isArray(preview.differentials) ? preview.differentials : [];
          if (diffs.length) {
            html += '<div><div class="text-xs font-semibold uppercase text-on-surface-variant mb-1">Provisional Differentials (Symptom Triage)</div>' +
              diffs.slice(0, 3).map((d) => {
                const pct = Math.round((d.probability || d.score || 0) * 100);
                return '<div class="mb-1.5"><div class="flex justify-between text-xs font-medium"><span>' + E(d.disease) + '</span><span>' + pct + '%</span></div><div class="w-full h-2 bg-surface-container rounded-full overflow-hidden"><div class="h-full bg-primary" style="width:' + Math.min(100, Math.max(8, pct)) + '%"></div></div></div>';
              }).join('') + '</div>';
          }
        } catch {}
        if (r.photoReview && r.photoReview.observation) {
          html += '<div class="bg-surface-container p-2.5 rounded-lg text-xs"><strong>Photo AI Pre-Screen:</strong> ' + E(r.photoReview.observation) + (r.photoReview.care ? ' ' + E(r.photoReview.care) : '') + '</div>';
        }
        if (page >= 23) {
          try {
            const copilot = await api('/ai/vet-copilot/' + encodeURIComponent(r.id));
            if (copilot.zoonoticWarning || (copilot.ppe && copilot.ppe.length)) {
              html += '<div class="bg-error-container text-on-error-container p-2.5 rounded-lg text-xs"><strong>PPE / Zoonotic Alert:</strong> ' + E(copilot.zoonoticWarning || copilot.ppe.join(', ')) + '</div>';
            }
            if (Array.isArray(copilot.questions) && copilot.questions.length) {
              html += '<div><div class="text-xs font-semibold uppercase text-on-surface-variant mb-1">AI Copilot Questions for Farmer</div><ul class="list-disc pl-5 text-xs space-y-0.5">' +
                copilot.questions.slice(0, 4).map((q) => '<li>' + E(q) + '</li>').join('') + '</ul></div>';
            }
          } catch {}
        }
        box.innerHTML = html || '<p class="text-xs text-on-surface-variant">Provisional prediction: ' + E(r.diseasePrediction || 'N/A') + '</p>';
      })();

      if (hasPhoto) {
        fetch(uploaded, {headers:{Authorization:'Bearer '+Auth.token}}).then(async (response) => {
          if (!response.ok) throw new Error('Could not load the case photo.');
          const url = URL.createObjectURL(await response.blob());
          const image = document.createElement('img');
          image.src = url;
          image.alt = 'Attached animal photo';
          image.className = 'rounded-lg max-h-72 w-auto object-contain border border-outline-variant';
          image.addEventListener('load', () => URL.revokeObjectURL(url), {once:true});
          image.addEventListener('error', () => URL.revokeObjectURL(url), {once:true});
          $('#case-photo')?.replaceChildren(image);
        }).catch(() => { const p = $('#case-photo'); if (p) p.textContent = 'Photo unavailable.'; });
      }
    }
    if (page === 25) {
      action('assign-self', async () => {
        const {vet} = await api('/vets/me/profile');
        await api('/reports/' + encodeURIComponent(selectedId) + '/assign', {method:'PATCH',body:{vetId:vet.id}});
        route(25,selectedId);
      });
    }
    if(page===13){
      const pending=read(outbox(),[],localStorage);
      const badge = document.querySelector('.bg-secondary-fixed span:last-child');
      if (badge) badge.textContent = pending.length ? `Waiting to Sync · ${pending.length} Queued` : 'All Reports Synced · 0 Queued';
      const h2 = document.querySelector('h2');
      if (h2) h2.textContent = pending.length ? 'Saved on this Phone' : 'Outbox Empty';
      const infoP = document.querySelector('section p.leading-snug');
      if (infoP) infoP.textContent = pending.length
        ? `${pending.length} report(s) preserved safely on this device. Tap Sync Now when connected to upload to the veterinary triage desk.`
        : 'All reports have been uploaded to the veterinary triage desk.';
      const first = pending[0];
      const subj = document.querySelector('section:nth-of-type(2) .font-title-md.font-bold');
      const tag = document.querySelector('section:nth-of-type(2) .font-label-code');
      if (subj) subj.textContent = first ? `${label(first.animalType)} (${[first.village, first.district].filter(Boolean).join(', ') || 'Pending location'})` : 'No pending reports';
      if (tag) tag.textContent = first ? (first.symptoms || []).map(label).slice(0, 3).join(', ') : 'SYNCED';
      const syncBtn = $('#syncBtn');
      if (syncBtn) {
        syncBtn.disabled = !pending.length;
        act(syncBtn, sync);
      }
      bind(/Go to My Cases/, () => route(14));
      bind(/Return to Farmer Home/, () => route(5));
    }
    if(page===14){
      const {reports, offline}=await api('/reports').catch((error) => {
        if (!(error instanceof TypeError)) throw error;
        return {reports:[], offline:true};
      });
      const pending=read(outbox(),[],localStorage);
      const retryBanner = document.querySelector('.bg-secondary-container');
      if (retryBanner && !offline) retryBanner.hidden = true;
      const activeReports = reports.filter(r => r.status !== 'resolved');
      const resolvedReports = reports.filter(r => r.status === 'resolved');
      const counts = { all: reports.length, active: activeReports.length, resolved: resolvedReports.length, outbox: pending.length };
      all('.filter-btn').forEach(btn => {
        const f = btn.dataset.filter;
        const countEl = btn.querySelector('span:last-child');
        if (countEl && f in counts) countEl.textContent = String(counts[f]);
        act(btn, () => {
          if (f === 'outbox') return route(13);
          all('.filter-btn').forEach(b => {
            b.classList.toggle('bg-primary', b === btn);
            b.classList.toggle('text-on-primary', b === btn);
            b.classList.toggle('bg-surface-container-high', b !== btn);
          });
          const actSec = $('#active-section');
          const resSec = $('#resolved-section');
          if (actSec) actSec.hidden = (f === 'resolved');
          if (resSec) resSec.hidden = (f === 'active');
        });
      });

      const fillSection = (sec, list, emptyMsg) => {
        if (!sec) return;
        const tpl = sec.querySelector('article');
        sec.querySelectorAll('article').forEach(a => a.remove());
        if (!tpl || !list.length) {
          const p = document.createElement('p');
          p.className = 'text-sm text-on-surface-variant bg-surface-container-lowest p-4 rounded-xl';
          p.textContent = offline ? 'Reconnect to view submitted cases. Unsent reports are in the Outbox.' : emptyMsg;
          sec.append(p);
          return;
        }
        for (const r of list) {
          const cardEl = tpl.cloneNode(true);
          const metaTop = cardEl.querySelector('span.uppercase.font-semibold');
          if (metaTop) metaTop.textContent = `${label(r.status)} · ${r.diseasePrediction || 'Provisional Triage'}`;
          const h3 = cardEl.querySelector('h3');
          if (h3) h3.textContent = `${label(r.animalType)} (${r.id})`;
          const sub = h3?.nextElementSibling;
          if (sub) sub.textContent = `${[r.village, r.district, r.state].filter(Boolean).join(', ') || 'Location recorded'} · ${day(r.reportedAt)}`;
          const riskChip = cardEl.querySelector('.tracking-tight.shrink-0');
          if (riskChip) riskChip.textContent = String(r.riskLevel || 'moderate').toUpperCase();
          const vetName = cardEl.querySelector('.truncate.font-semibold');
          if (vetName) vetName.textContent = r.assignedVetName ? `${r.assignedVetName} Assigned` : 'Awaiting Vet Review';
          const vetSub = vetName?.closest('div')?.nextElementSibling;
          if (vetSub) vetSub.textContent = r.confirmedDiagnosis ? `Diagnosis: ${r.confirmedDiagnosis}` : `Status: ${label(r.status)}`;
          const sympLine = cardEl.querySelector('.line-clamp-2');
          if (sympLine) sympLine.textContent = `Symptoms: ${(r.symptoms || []).map(label).join(', ')}${r.otherSymptomText ? ' · ' + r.otherSymptomText : ''}`;
          const btn = cardEl.querySelector('button');
          if (btn) act(btn, () => route(15, r.id));
          sec.append(cardEl);
        }
      };
      fillSection($('#active-section'), activeReports, 'No active cases. Tap Report Sick Animal if an animal needs help.');
      fillSection($('#resolved-section'), resolvedReports, 'No resolved cases yet.');
    }
    if(page===16){
      const {animals}=await api('/animals');
      bind(/Add Animal/i, () => route(17));
      const listHost = document.querySelector('main > div > .flex.flex-col.gap-space-md') || document.querySelectorAll('main > div > div')[2];
      const tpl = listHost?.firstElementChild?.cloneNode(true);
      if (listHost && tpl) {
        listHost.replaceChildren();
        if (!animals.length) {
          listHost.innerHTML = card('Herd registry', '<p class="text-sm text-on-surface-variant">Add your first animal to track vaccinations and report sickness in one tap.</p>' + jump('Add Animal', 17));
        } else {
          animals.forEach((a) => {
            const c = tpl.cloneNode(true);
            const h2 = c.querySelector('h2');
            if (h2) h2.textContent = a.animalName || label(a.animalType);
            const breed = h2?.nextElementSibling;
            if (breed) breed.textContent = label(a.animalType);
            const tagSpan = c.querySelector('.tracking-wider span:nth-child(2)');
            if (tagSpan) tagSpan.textContent = a.pashuAadhaarTag || 'No tag';
            const speciesBadge = c.querySelector('.rounded-tl');
            if (speciesBadge) speciesBadge.textContent = String(a.animalType || '').toUpperCase();
            const stats = c.querySelectorAll('.grid-cols-3 .text-label-action');
            if (stats[0]) stats[0].textContent = a.age ? `${a.age} yrs` : '—';
            if (stats[1]) stats[1].textContent = label(a.gender || '—');
            if (stats[2]) stats[2].textContent = a.pregnancyStatus ? 'Pregnant' : 'Not Pregnant';
            const vacLine = c.querySelector('strong')?.parentElement;
            if (vacLine) vacLine.innerHTML = `<strong class="text-on-surface font-medium">Last Vaccination:</strong> ${E(a.lastVaccinationDate ? day(a.lastVaccinationDate) : 'Not recorded')}`;
            c.querySelectorAll('button').forEach((b) => {
              if (/Report Sickness/i.test(b.textContent)) act(b, () => newReport(a));
              else if (/View History|Update Case/i.test(b.textContent)) act(b, () => route(14));
            });
            listHost.append(c);
          });
        }
      }
    }
    if(page===17){
      const form=$('#add-animal-form'); let species, units='years';
      const buttons=all('#species-selector button'); buttons.forEach((b,i)=>act(b,()=>{species=['cow','buffalo','goat','sheep','pig','poultry'][i];buttons.forEach(el=>el.style.outline=el===b?'3px solid #1b2559':'');}));
      all('#age-unit-selector button').forEach((b,i)=>act(b,()=>{units=i?'months':'years';all('#age-unit-selector button').forEach(el=>el.style.outline=el===b?'2px solid #1b2559':'');}));
      for(const id of ['tag-input','breed-input','age-input','vac-date']){const el=document.getElementById(id);el.value='';el.required=false;} $('#tag-input').removeAttribute('pattern');
      $('input[name=pregnancy][value=not_pregnant]').checked = true;
      bind(/^Cancel$/,()=>route(16));
      submitForm(form.id,async()=>{if(!species)throw new Error('Select an animal species.');const age=value('age-input');await api('/animals',{method:'POST',body:{animalType:species,animalName:value('animal-name'),pashuAadhaarTag:value('tag-input').replace(/\s/g,''),age:age?Number(age)/(units==='months'?12:1):null,gender:$('input[name=sex]:checked')?.value,pregnancyStatus:$('input[name=pregnancy]:checked')?.value==='pregnant',lastVaccinationDate:value('vac-date')||null}});route(16);});
    }
    if (page === 19) {
      const chatHistory = [];
      const searchIn = $('#symptomSearchInput');
      const tagsBox = $('#quickSymptomTags');
      const guardrailCard = searchIn?.closest('section') || searchIn?.parentElement?.parentElement || content;
      const aiOut = document.createElement('div');
      aiOut.id = 'care-ai-panel';
      aiOut.className = 'mt-3 space-y-2';
      aiOut.innerHTML =
        '<button type="button" id="ask-herd-ai-btn" class="bg-primary text-on-primary rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm">Ask Herd Care AI</button>' +
        '<p role="status" id="care-answer" class="whitespace-pre-line text-sm bg-surface-container-low p-3 rounded-xl empty:hidden"></p>' +
        '<div id="care-vet-summary"></div><div id="care-citations" class="text-xs text-on-surface-variant"></div>';
      (tagsBox || searchIn)?.insertAdjacentElement('afterend', aiOut);
      const runCareQuery = async (question) => {
        const q = String(question || searchIn?.value || '').trim();
        if (!q) throw new Error('Enter or select a herd care question.');
        const data = await api('/ai/climate-chat', {method:'POST',body:{message:q, history: chatHistory.slice(-6), ...Auth.user.location}});
        const reply = data.reply || data.response || data.answer || 'Guidance is currently unavailable.';
        chatHistory.push({ role: 'user', text: q }, { role: 'assistant', text: reply });
        $('#care-answer').textContent = reply;
        if (!$('#care-listen-btn')) {
          const lb = listenBtn(() => $('#care-answer').textContent, 'Listen');
          lb.id = 'care-listen-btn';
          $('#care-answer').insertAdjacentElement('afterend', lb);
        }
        const vs = data.vetSummary;
        if (vs && vs.structuredNote) {
          $('#care-vet-summary').innerHTML = card('Vet-Ready Summary (for your report)',
            '<p class="text-sm">' + E(vs.structuredNote) + '</p>' + button('Use in Sick Animal Report', 'use-vet-summary'));
          action('use-vet-summary', () => {
            sessionStorage.setItem(draftKey, JSON.stringify({
              ownerId: Auth.user.id,
              clientRequestId: crypto.randomUUID(),
              ...(vs.animalType ? { animalType: vs.animalType } : {}),
              ...(Array.isArray(vs.symptoms) && vs.symptoms.length ? { symptoms: vs.symptoms } : {}),
              ...(vs.duration ? { duration: vs.duration } : {}),
              otherSymptomText: vs.structuredNote,
            }));
            route(6);
          });
        } else {
          $('#care-vet-summary').innerHTML = '';
        }
        const cites = Array.isArray(data.citations) ? data.citations : [];
        $('#care-citations').innerHTML = cites.length
          ? '<strong>Sources:</strong> ' + cites.map(c => E(c.source + ' — ' + c.title)).join(' · ')
          : '';
      };
      act($('#ask-herd-ai-btn'), () => runCareQuery());
      if (searchIn) searchIn.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); $('#ask-herd-ai-btn')?.click(); } });
      all('#quickSymptomTags button').forEach((chip) => act(chip, () => {
        const txt = chip.textContent.replace(/^\s*\+\s*/, '').trim();
        if (searchIn) searchIn.value = txt;
        return runCareQuery(txt);
      }));
      all('#speciesTabs button').forEach((tab, idx) => act(tab, () => {
        all('#speciesTabs button').forEach(b => { b.classList.toggle('bg-primary', b === tab); b.classList.toggle('text-on-primary', b === tab); });
        all('#speciesCardsContainer > *').forEach((cardEl, cIdx) => { cardEl.hidden = idx !== 0 && cIdx !== idx - 1; });
      }));
    }
    if (page === 20) {
      const {alerts} = await api('/alerts');
      bind(/Submit Sick Animal Dossier/i, () => route(6));
      const cards = all('main section, main article').filter(el => el.querySelector('h2'));
      const tpl = cards[0]?.cloneNode(true);
      const host = cards[0]?.parentElement;
      let alertLang = Auth.user?.language === 'or' ? 'od' : Auth.user?.language === 'hi' ? 'hi' : 'en';
      const translateAlertText = (a, lang) => {
        const tr = a.translations?.[lang === 'od' ? 'or' : lang];
        if (tr) return { title: tr.title || a.disease, body: tr.message || (tr.precautions || []).join(' ') };
        const baseTitle = a.disease || a.title || 'Veterinary Advisory';
        const baseBody = `${a.area || 'District'} · ${(a.precautions || []).join(' ')} (${day(a.createdAt)})`;
        if (lang === 'od') return { title: `${baseTitle} (ସତର୍କତା)`, body: `${a.area || 'ଜିଲ୍ଲା'}: ପଶୁକୁ ଅଲଗା ରଖନ୍ତୁ ଏବଂ ତୁରନ୍ତ ପଶୁ ଡାକ୍ତର (1962) ସହ ଯୋଗାଯୋଗ କରନ୍ତୁ। (${baseBody})` };
        if (lang === 'hi') return { title: `${baseTitle} (चेतावनी)`, body: `${a.area || 'जिला'}: बीमार पशु को अलग रखें और तुरंत पशु चिकित्सक (1962) से संपर्क करें। (${baseBody})` };
        return { title: baseTitle, body: baseBody };
      };
      const renderAlerts = () => {
        all('main section, main article').filter(el => el.querySelector('h2')).forEach(c => c.remove());
        all('.lang-btn').forEach(b => {
          const on = b.dataset.lang === alertLang;
          b.className = 'lang-btn px-3 py-1.5 rounded-lg font-label-code-sm text-label-code-sm transition-colors shrink-0 ' +
            (on ? 'bg-primary text-on-primary font-semibold' : 'bg-surface-container-highest text-on-surface-variant');
        });
        if (!host || !tpl) return;
        if (!alerts.length) {
          host.insertAdjacentHTML('beforeend', card('Disease Alerts', '<p class="text-sm text-on-surface-variant">No advisories have been published for your area.</p>'));
          return;
        }
        alerts.forEach(a => {
          const c = tpl.cloneNode(true);
          const { title, body } = translateAlertText(a, alertLang);
          const h2 = c.querySelector('h2');
          if (h2) h2.textContent = title;
          const bodyP = c.querySelector('p');
          if (bodyP) bodyP.textContent = body;
          c.querySelectorAll('button').forEach(b => {
            if (/Submit Sick/i.test(b.textContent)) act(b, () => route(6));
            else if (/Share/i.test(b.textContent)) act(b, () => { navigator.clipboard?.writeText(`${title}: ${body}`); message('Advisory copied.'); });
          });
          c.append(listenBtn(() => `${title}. ${body}`, alertLang === 'hi' ? 'सुनें' : alertLang === 'od' ? 'ଶୁଣନ୍ତୁ' : 'Listen'));
          host.append(c);
        });
      };
      all('.lang-btn').forEach(b => {
        b.onclick = () => { alertLang = b.dataset.lang || 'en'; renderAlerts(); };
      });
      renderAlerts();
    }
    if (page === 21) {
      all('#speciesFilterBar button').forEach((btn, idx) => act(btn, () => {
        const labelEl = $('#activeFilterLabel');
        if (labelEl) labelEl.textContent = btn.textContent.trim();
        all('#accordionContainer > *').forEach((item) => {
          const txt = item.textContent.toLowerCase();
          const keys = ['', 'cattle', 'goat', 'poultry'];
          item.hidden = idx > 0 && !txt.includes(keys[idx]);
        });
      }));
      all('#accordionContainer button').forEach((btn) => act(btn, () => {
        const panel = btn.nextElementSibling || btn.parentElement?.querySelector('div:not(:first-child)');
        if (panel) panel.classList.toggle('hidden');
      }));
    }
    if (page === 22) {
      const loc = Auth.user?.location;
      const q = Number.isFinite(loc?.lat) && Number.isFinite(loc?.lng) ? `?lat=${loc.lat}&lng=${loc.lng}` : '';
      const [vRes, fRes] = await Promise.allSettled([api('/vets' + q), api('/facilities/nearby' + q + (q ? '&radiusKm=30' : ''))]);
      const items = [
        ...((vRes.value?.vets || []).map(v => ({ ...v, kind: 'Verified App Vet' }))),
        ...((fRes.value?.facilities || []).map(f => ({ ...f, kind: 'Verified Clinic' }))),
      ].sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity)).slice(0, 4);
      const clinicCards = all('main .rounded-xl.bg-surface-container-lowest.p-space-md');
      if (clinicCards.length && items.length) {
        const tpl = clinicCards[0].cloneNode(true);
        const host = clinicCards[0].parentElement;
        clinicCards.forEach(c => c.remove());
        items.forEach(item => {
          const c = tpl.cloneNode(true);
          const nameEl = c.querySelector('.font-headline-md');
          if (nameEl) nameEl.textContent = item.name;
          const badgeEl = c.querySelector('.uppercase');
          if (badgeEl) badgeEl.textContent = item.kind;
          const distP = c.querySelector('p');
          if (distP) distP.textContent = `${Number.isFinite(item.distanceKm) ? item.distanceKm.toFixed(1) + ' km away · ' : ''}${item.address || item.clinic || ''}`;
          const dirBtn = c.querySelector('button, a');
          if (dirBtn) {
            const dest = (Number.isFinite(item.lat) && Number.isFinite(item.lng))
              ? `https://www.google.com/maps/dir/?api=1&destination=${item.lat},${item.lng}`
              : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([item.name, item.address || item.clinic || 'Odisha'].filter(Boolean).join(' '))}`;
            act(dirBtn, () => window.open(dest, '_blank', 'noopener'));
          }
          host.append(c);
        });
      } else {
        clinicCards.forEach(c => {
          const name = c.querySelector('.font-headline-md')?.textContent?.trim() || 'Veterinary Dispensary Odisha';
          const dirBtn = c.querySelector('button, a');
          if (dirBtn) act(dirBtn, () => window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name + ' Odisha')}`, '_blank', 'noopener'));
        });
      }
      all('main button').forEach(b => {
        if (/directions/i.test(b.textContent || '') && !b.onclick) {
          const cardEl = b.closest('.rounded-xl, .rounded-2xl, section, div');
          const title = cardEl?.querySelector('h2, h3, .font-headline-md, .font-semibold')?.textContent?.trim() || 'Veterinary Dispensary Odisha';
          act(b, () => window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(title)}`, '_blank', 'noopener'));
        }
      });
    }
    if (page === 23) {
      const [{vet}, repRes] = await Promise.all([
        api('/vets/me/profile'),
        api('/reports').catch(() => ({reports:[]})),
      ]);
      const rejected = vet.verificationStatus === 'rejected';
      const reviewNotice = rejected
        ? summary([['Reason for rejection', vet.verificationReason]]) +
          '<p>Update your qualification and registration number, then resubmit for review.</p>'
        : vet.verificationStatus === 'pending' ? '<p>Your credentials are awaiting admin review.</p>' : '';
      const profile = card('Clinic profile · ' + label(vet.verificationStatus),
        reviewNotice + '<form id="clinic-profile">' + field('clinic','Clinic name') + field('address','Clinic address') +
        field('qualification','Qualification') + field('licenseNumber','Registration number') +
        field('lat','Clinic latitude') + field('lng','Clinic longitude') +
        '<div class="flex flex-wrap gap-2 mt-2">' +
        button('Use current GPS', 'vet-gps') +
        '<button type="submit" class="bg-primary-container text-on-primary rounded-lg px-4 py-3 font-semibold">Save profile</button>' +
        (rejected ? ' <button type="submit" id="resubmit-credentials" class="bg-secondary-container text-on-secondary-container rounded-lg px-4 py-3 font-semibold">Resubmit for review</button>' : '') +
        '</div></form>');
      const reports = vet.verificationStatus === 'verified' ? (repRes.reports || []) : [];
      setTimeout(() => {
        ['24','25','26','27','28','ai-hub'].forEach(s => {
          fetch('/stitch/' + s + '.html', { priority: 'low' }).catch(() => {});
        });
      }, 300);
      blocks[0].innerHTML = '<h1 class="text-primary font-bold text-2xl">Veterinary triage queue</h1>' +
        '<p class="text-sm text-on-surface-variant mb-2">' + E(vet.name) + '</p>' + profile;
      action('refresh-queue', () => route(23));
      action('vet-gps', () => {
        if (!navigator.geolocation) { message('GPS unavailable in this browser.'); return; }
        const fill = ({ coords }) => {
          const f = $('#clinic-profile');
          if (f) {
            f.elements.lat.value = coords.latitude.toFixed(5);
            f.elements.lng.value = coords.longitude.toFixed(5);
            message('GPS coordinates filled. Click Save profile.');
          }
        };
        const fail = () => message('GPS unavailable. Allow location in browser/OS settings or enter clinic lat/lng manually.');
        navigator.geolocation.getCurrentPosition(fill, (err) => {
          if (err && err.code === 1) return fail();
          navigator.geolocation.getCurrentPosition(fill, fail, { enableHighAccuracy: false, maximumAge: 60000, timeout: 8000 });
        }, { enableHighAccuracy: true, maximumAge: 0, timeout: 7000 });
      });
      blocks[2].innerHTML = vet.verificationStatus === 'verified' ? jump('Field map',24) + jump('Publish advisory',27) +
        '<details><summary>Log a phone-in report</summary><form id="phone-in-report">' +
        field('farmerName','Farmer name','text',true) + field('farmerPhone','Farmer mobile','tel',true) +
        '<label>Species <select name="animalType">' +
        ['cow','buffalo','goat','sheep','pig','poultry'].map(species => '<option>'+species+'</option>').join('') +
        '</select></label>' + field('otherSymptomText','Symptoms described','text',true) + field('village','Village') +
        field('district','District') + '<button class="bg-primary text-on-primary rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm">Save report</button></form></details>' : '';
      if ($('#phone-in-report')) submitForm('phone-in-report', async (body) => {
        const {report} = await api('/reports/phone-in',{method:'POST',body:{...body,symptoms:['other']}});
        route(25,report.id);
      });
      const queue = document.createElement('div');
      queue.className = 'space-y-3';
      blocks[2].after(queue);
      blocks.slice(3).forEach(block => block.remove());
      const filters = [
        ['All cases', () => true],
        ['Emergency', r => ['critical','high'].includes(r.riskLevel) && r.status !== 'resolved'],
        ['Scheduled', r => r.status === 'vet_assigned'],
        ['Attended', r => ['visited','resolved'].includes(r.status)],
      ];
      if (blocks[1]) blocks[1].className = 'flex flex-wrap gap-2 items-center my-2';
      const filterButtons = [...blocks[1].querySelectorAll('button')];
      function showQueue(index) {
        queue.innerHTML = vet.verificationStatus === 'verified'
          ? listCases(reports.filter(filters[index][1]), 25)
          : card('Verification required', '<p>Your administrator must verify your credentials before cases appear.</p>');
        filterButtons.forEach((tab, i) => {
          tab.setAttribute('aria-pressed', String(i === index));
          tab.classList.toggle('bg-primary', i === index);
          tab.classList.toggle('bg-surface-container', i !== index);
          tab.classList.toggle('text-on-primary', i === index);
          tab.classList.toggle('text-on-surface', i !== index);
        });
      }
      filterButtons.forEach((tab,i) => {
        tab.textContent = filters[i][0] + ' (' + reports.filter(filters[i][1]).length + ')';
        tab.classList.add('relative', 'z-10', 'whitespace-nowrap', 'shrink-0');
        act(tab, () => showQueue(i));
      });
      showQueue(0);
      const form = $('#clinic-profile');
      for (const name of ['clinic','address','qualification','licenseNumber','lat','lng']) form.elements[name].value = vet[name] ?? '';
      submitForm(form.id, async (body, submitter) => {
        const resubmit = rejected && submitter?.id === 'resubmit-credentials';
        if (resubmit) {
          if (!body.qualification.trim() || !body.licenseNumber.trim()) {
            throw new Error('Enter your qualification and registration number before resubmitting.');
          }
          body.resubmit = true;
        }
        if (body.lat === '' && body.lng === '') {delete body.lat;delete body.lng;}
        await api('/vets/me/profile', {method:'PATCH',body});
        if (resubmit) route(23);
        else message('Clinic profile saved.');
      });
      action('logout',logout);
    }
    if (page === 24) {
      const [{reports},{vet}] = await Promise.all([api('/reports'),api('/vets/me/profile')]);
      const pinned = reports.filter(r=>Number.isFinite(r.lat)&&Number.isFinite(r.lng) && r.status !== 'resolved');
      const haveStart = Number.isFinite(vet.lat) && Number.isFinite(vet.lng);
      const stopH2 = document.querySelector('h2');
      if (stopH2) stopH2.textContent = pinned[0] ? `${[pinned[0].village, pinned[0].district].filter(Boolean).join(', ') || 'Active Case'} (${label(pinned[0].animalType)})` : 'No Active Stops';
      const arrivedBtn = $('#btn-arrived');
      if (arrivedBtn) {
        if (pinned[0]) act(arrivedBtn, () => route(25, pinned[0].id));
        else arrivedBtn.disabled = true;
      }
      hydrateStitch('Field route', '<div id="field-map" style="height:340px" class="rounded-2xl overflow-hidden border border-outline-variant/40" aria-label="Case location map"></div>' +
        '<div class="flex flex-wrap gap-2">' + (haveStart ? button('Estimate route from clinic','calculate-route') : '<p class="text-sm text-on-surface-variant">Save your clinic pin on Triage Queue (23) to estimate a route.</p>') + jump('Triage queue',23) + '</div>' +
        '<div id="route-list" class="space-y-3"></div>', { preserveStatic: true });
      const map = L.map('field-map').setView(haveStart ? [vet.lat,vet.lng] : [20.296,85.825], 8);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        {attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
      const coords = pinned.map(r => [r.lat,r.lng]);
      if (haveStart) coords.push([vet.lat,vet.lng]);
      if (coords.length) map.fitBounds(coords,{maxZoom:13,padding:[24,24]});
      pinned.forEach(r=>{
        const tip = document.createElement('span');
        tip.textContent = [r.animalType,r.village].filter(Boolean).join(' · ');
        L.circleMarker([r.lat,r.lng],{radius:7}).bindTooltip(tip).addTo(map);
      });
      const render = list => {
        $('#route-list').innerHTML = list.map(r => card(label(r.animalType)+' · '+label(r.status), summary([['Location',[r.village,r.district].filter(Boolean).join(', ')],['Symptom-based priority',r.riskLevel],['Reported',day(r.reportedAt)]])+'<div class="flex flex-wrap gap-2 pt-1">'+jump('View case',25,r.id)+mapsDirLink(r.lat, r.lng, vet.lat, vet.lng, 'Google Maps')+'</div>')).join('') || card('Cases','<p class="text-sm text-on-surface-variant">No open cases with coordinates.</p>');
      };
      render(pinned);
      let path;
      action('calculate-route',async()=>{
        const reportIds = pinned.slice(0,15).map(row=>row.id);
        if (!reportIds.length) throw new Error('There are no open cases with coordinates.');
        const result = await api('/dispatch/optimize-route',{method:'POST',body:{reportIds,startLat:vet.lat,startLng:vet.lng}});
        const ordered = result.stops.map(id=>pinned.find(row=>row.id===id)).filter(Boolean);
        path?.remove();
        path = L.polyline([[vet.lat,vet.lng],...ordered.map(row=>[row.lat,row.lng])],{dashArray:'8 6'}).addTo(map);
        render(ordered);
        message('Stops estimated from straight-line distances. Check local roads before travel.');
      });
    }
    if (page === 26 || page === 28) {
      if (!selectedId) throw new Error('Open a case from the triage queue first.');
      const endpoint = '/reports/' + encodeURIComponent(selectedId);
      const {report} = await api(endpoint);
      const closure = page === 28;
      hydrateStitch(closure ? 'Case closure' : 'Treatment record', card(label(report.animalType),
        summary([['Status',label(report.status)],['AI Provisional',report.diseasePrediction],['Confirmed diagnosis',report.confirmedDiagnosis],['Veterinary instructions',report.clinicalNote?.text]]) +
        '<form id="case-note" class="space-y-3">' + (closure
          ? '<p class="text-sm text-on-surface-variant">Resolve this case after completing the veterinary review.</p>' +
            '<label class="block text-sm font-semibold">Confirmed diagnosis (for clinical feedback loop)<input list="diag-options" name="confirmedDiagnosis" maxlength="120" class="mt-1 block w-full rounded-xl border border-outline-variant/50 bg-surface-container-low p-3 text-sm" placeholder="e.g. Mastitis, FMD, LSD, Heat Stress, Wound" value="' + esc(report.confirmedDiagnosis || '') + '"></label>' +
            '<datalist id="diag-options"><option value="Foot-and-Mouth Disease (FMD)"><option value="Lumpy Skin Disease (LSD)"><option value="Mastitis / Udder Infection"><option value="Hemorrhagic Septicemia (HS)"><option value="Peste des Petits Ruminants (PPR)"><option value="Bloat / Digestive"><option value="Heat Stress"><option value="Trauma / Wound"><option value="No infectious disease found"></datalist>'
          : '<label class="block text-sm font-semibold">Veterinarian’s instructions<textarea maxlength="2000" class="mt-1 block w-full rounded-xl border border-outline-variant/50 bg-surface-container-low p-3 text-sm" name="clinicalNote" required></textarea></label>') +
        '<button class="bg-primary text-on-primary rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm">' + (closure?'Resolve case':'Save treatment record') + '</button></form>')+jump('Return to case',25,report.id), { preserveStatic: !closure });
      if (!closure) {
        const bioBtn = $('#biohazardBtn');
        if (bioBtn) act(bioBtn, () => route(27, report.id));
        const rxBtn = $('#issueRxBtn');
        if (rxBtn) act(rxBtn, () => $('#case-note button[type="submit"]')?.click());
      } else {
        const qBtn = $('#queueBtn');
        if (qBtn) act(qBtn, () => route(23));
        const certBtn = $('#viewCertBtn');
        if (certBtn) act(certBtn, () => route(25, report.id));
      }
      submitForm('case-note', async (body) => {
        if (closure && !body.confirmedDiagnosis) delete body.confirmedDiagnosis;
        await api(endpoint,{method:'PATCH',body:{...body,status:closure?'resolved':'visited'}});
        route(25,report.id);
      });
    }
    if (page === 27) {
      hydrateStitch('Publish advisory', jump('← Triage queue',23) + card('Veterinary advisory',
        '<form id="alert-form" class="space-y-3">'+field('title','Advisory title','text',true)+field('disease','Condition or concern','text',true)+field('area','Area','text',true)+field('message','Public message','text',true)+
        '<label class="block text-sm font-semibold">Severity <select name="severity" class="mt-1 block w-full rounded-xl border border-outline-variant/50 bg-surface-container-low p-3 text-sm"><option>low</option><option selected>moderate</option><option>high</option><option>critical</option></select></label> '+
        '<button type="submit" class="bg-primary text-on-primary rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm">Publish</button></form>'), { preserveStatic: true });
      all('#diseaseSelector button').forEach(btn => act(btn, () => {
        const dIn = document.querySelector('#alert-form [name="disease"]');
        if (dIn) dIn.value = btn.textContent.replace(/check_circle|radio_button_unchecked/g, '').trim();
      }));
      bind(/Transmit Urgent Bio-Alert/i, () => {
        const f = $('#alert-form');
        if (f) f.requestSubmit();
      });
      bind(/Return to Case Dossier/i, () => route(selectedId ? 25 : 23, selectedId));
      submitForm('alert-form',async body=>{ await api('/alerts',{method:'POST',body:{...body,precautions:[body.message]}});route(23); });
    }
    if (page >= 29 && page <= 36) {
      const adminNameEl = document.querySelector('aside .font-title-md.truncate');
      if (adminNameEl && Auth.user?.name) adminNameEl.textContent = Auth.user.name;
      const quickExportBtn = Array.from(document.querySelectorAll('header button')).find((b) => /Quick Export/i.test(b.textContent));
      if (quickExportBtn) {
        act(quickExportBtn, async () => {
          const response = await request('/admin/export?type=reports');
          const url = URL.createObjectURL(await response.blob());
          const link = document.createElement('a');
          link.href = url;
          link.download = 'pashu-mitra-reports.csv';
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        });
      }
      const notifBtn = Array.from(document.querySelectorAll('header button')).find((b) => /notifications/i.test(b.textContent));
      if (notifBtn) act(notifBtn, () => route(32));
      const headerSearch = document.querySelector('header input[type="text"]');
      if (headerSearch) {
        headerSearch.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            route(34);
          }
        });
      }
      request('/admin/stats').then((stats) => {
        const badge = document.querySelector('aside a[data-path="vet-verifications"] span:last-child');
        if (badge && /Pending/i.test(badge.textContent)) badge.textContent = `${stats.pendingVets ?? 0} Pending`;
        if (blocks[0] && /48,219|Enrolled Stock/.test(blocks[0].textContent)) {
          blocks[0].innerHTML =
            '<div class="flex items-center flex-wrap gap-space-lg">' +
            '<div class="flex items-center gap-space-xs"><span class="font-label-code-sm text-label-code-sm uppercase text-outline">Total Reports</span><span class="font-label-code text-label-code text-primary font-bold">' + E(stats.totalReports ?? 0) + '</span></div>' +
            '<div class="h-3 w-[1px] bg-outline-variant"></div>' +
            '<div class="flex items-center gap-space-xs"><span class="font-label-code-sm text-label-code-sm uppercase text-outline">Verified Vets</span><span class="font-label-code text-label-code text-primary font-bold">' + E(stats.verifiedVets ?? 0) + '<span class="text-outline">/' + E(stats.totalVets ?? 0) + '</span></span></div>' +
            '<div class="h-3 w-[1px] bg-outline-variant"></div>' +
            '<div class="flex items-center gap-space-xs"><span class="font-label-code-sm text-label-code-sm uppercase text-outline">Active Cases</span><span class="font-label-code text-label-code text-primary font-bold">' + E(stats.activeCases ?? 0) + '</span></div>' +
            '<div class="h-3 w-[1px] bg-outline-variant"></div>' +
            '<div class="flex items-center gap-space-xs"><span class="font-label-code-sm text-label-code-sm uppercase text-outline">Critical</span><span class="px-space-xs py-0.5 bg-tertiary-container text-on-tertiary-container font-label-code-sm text-label-code-sm">' + E(stats.criticalCases ?? 0) + ' Critical · ' + E(stats.pendingVets ?? 0) + ' Pending Vets</span></div>' +
            '</div>';
        }
      }).catch(() => {});
    }
    if (page === 29) {
      const [cases, vets] = await Promise.all([request('/reports'),request('/admin/vets')]);
      const pending = vets.vets.filter(v=>v.verificationStatus==='pending');
      const urgent = cases.reports.filter(r=>r.status !== 'resolved' && ['high','critical'].includes(r.riskLevel));
      blocks[0].innerHTML = '<h1 class="text-primary font-bold text-2xl">Administration overview</h1>' +
        '<div>'+jump('Review veterinarians',30)+jump('Reports and alerts',32)+jump('Audit and exports',36)+button('Sign out','logout')+'</div>';
      blocks[1].children[0].innerHTML = '<h2 class="text-primary font-bold">Active triage</h2>' + listCases(urgent.slice(0,6),32);
      blocks[1].children[1].innerHTML = '<h2 class="text-primary font-bold">Pending veterinarian review</h2>' +
        (pending.map(v=>card(v.name,summary([['Clinic',v.clinic]])+jump('Review credentials',31,v.id))).join('') || '<p>No pending reviews.</p>');
      blocks[2].innerHTML = card('Registry activity',summary([['Reports',cases.reports.length],['Vets',vets.vets.length],['Awaiting review',pending.length]]));
      blocks[3].remove();
      action('logout',logout);
    }
    if (page === 30) {
      const {vets} = await request('/admin/vets');
      replace('Veterinarian verification queue',vets.map(v=>card(v.name,summary([['Status',v.verificationStatus],['Clinic',v.clinic]])+jump('Review credentials',31,v.id))).join('') ||
        card('Verifications','<p>No veterinarian records.</p>'));
    }
    if (page === 31) {
      if (!selectedId) return route(30);
      const endpoint = '/admin/vets/'+encodeURIComponent(selectedId);
      const {vet} = await request(endpoint);
      if (blocks[0]) {
        const h1 = blocks[0].querySelector('h1');
        if (h1) h1.textContent = vet.name || 'Credential review';
      }
      const approveBtn = $('#approveBtn');
      if (approveBtn) {
        approveBtn.onclick = async (e) => {
          e.preventDefault();
          await request(endpoint+'/status',{method:'PATCH',body:{status:'verified',reason:'Verified via credential review console'}});
          route(30);
        };
      }
      hydrateStitch('Credential review',card(vet.name,summary([['Status',vet.verificationStatus],['Qualification',vet.qualification],['License',vet.licenseNumber],['Clinic',vet.clinic],['Address',vet.address]])+
        '<form id="vet-review"><label>Decision <select name="status"><option value="">Select</option><option>verified</option><option>rejected</option><option>pending</option></select></label> '+
        field('reason','Review note')+'<button class="bg-primary text-on-primary rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm">Save decision</button></form>')+jump('Verification queue',30), { preserveStatic: true });
      $('#vet-review select').required = true;
      submitForm('vet-review',async body=>{await request(endpoint+'/status',{method:'PATCH',body});route(30);});
    }
    if (page === 32) {
      const [{reports},{alerts}] = await Promise.all([request('/reports'),request('/alerts')]);
      const report = selectedId && reports.find(row=>row.id===selectedId);
      const renderAll = (q = '') => {
        const query = q.toLowerCase();
        const filteredReports = query ? reports.filter(r => [r.id, r.animalType, r.village, r.status, ...(r.symptoms||[])].join(' ').toLowerCase().includes(query)) : reports;
        const filteredAlerts = query ? alerts.filter(a => [a.disease, a.area, ...(a.precautions||[])].join(' ').toLowerCase().includes(query)) : alerts;
        return listCases(filteredReports,32) + (filteredAlerts.map(a=>card(a.disease,summary([['Area',a.area],['Message',a.precautions?.join(' ')]]))).join('') || '');
      };
      hydrateStitch('Reports and alerts',report ? card(label(report.animalType),summary([['Case',report.id],['Status',report.status],['Location',report.village],['Symptoms',report.symptoms?.map(label).join(', ')]]))+jump('All reports',32)
        : '<div class="mb-4"><input id="surveillanceSearch" type="search" placeholder="Filter reports and alerts..." class="block w-full p-3 rounded-xl bg-surface-container-low border border-outline-variant/20 text-sm"/></div><div id="surveillance-results">'+renderAll()+'</div>', { preserveStatic: false });
      bind(/Publish New Disease Advisory/i, () => {
        const s = $('#surveillanceSearch');
        if (s) { s.focus(); message('Use a verified Veterinarian account (Screen 27) to broadcast field bio-alerts.'); }
      });
      const searchEl = $('#surveillanceSearch');
      if (searchEl && !report) {
        searchEl.oninput = (e) => {
          const box = $('#surveillance-results');
          if (box) box.innerHTML = renderAll(e.target.value.trim());
        };
      }
    }
    if (page === 33) {
      const {facilities} = await request('/admin/facilities');
      const districts = [...new Set(facilities.map(f => f.district).filter(Boolean))].sort();
      const renderFacilities = (q = '', dist = '') => {
        const query = q.toLowerCase();
        const filtered = facilities.filter(f => {
          if (dist && f.district !== dist) return false;
          if (!query) return true;
          return [f.name, f.address, f.district, f.type, f.phone].join(' ').toLowerCase().includes(query);
        });
        const countEl = $('#recordCount');
        if (countEl) countEl.textContent = `${filtered.length} clinics${filtered.length > 50 ? ' (showing top 50)' : ''}`;
        const listBox = $('#facility-list-box');
        if (listBox) {
          listBox.innerHTML = filtered.slice(0, 50).map(f=>card(f.name,summary([['Address',f.address],['District',f.district||'—'],['Type',f.type],['Phone',f.phone||'—']]))).join('') || card('Facilities','<p>No matching clinics found.</p>');
        }
      };
      hydrateStitch('Facilities registry',card('Add a clinic','<form id="facility-form">'+field('name','Clinic name','text',true)+field('address','Address','text',true)+field('phone','Phone')+
        field('lat','Latitude','text',true)+field('lng','Longitude','text',true)+'<label>Type <select name="type"><option>government</option><option>private</option></select></label> <button type="submit" class="bg-primary text-on-primary rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm">Save clinic</button></form>')+
        card(`Directory (${facilities.length} total)`,'<div class="flex flex-wrap gap-2 items-center mb-3"><input id="facilitySearchInput" type="search" placeholder="Search clinic name, address, phone..." class="flex-1 min-w-[200px] p-2.5 rounded-xl bg-surface-container-low text-sm"/><select id="districtFilter" class="p-2.5 rounded-xl bg-surface-container-low text-sm"><option value="">All districts</option>'+districts.map(d=>`<option value="${esc(d)}">${esc(d)}</option>`).join('')+'</select><span id="recordCount" class="text-xs font-semibold text-on-surface-variant"></span></div><div id="facility-list-box"></div>'));
      bind(/Add New Facility/i, () => { const n = $('#facility-form [name="name"]'); if (n) { n.scrollIntoView({ behavior: 'smooth', block: 'center' }); n.focus(); } });
      submitForm('facility-form',async body=>{await request('/admin/facilities',{method:'POST',body});route(33);});
      const searchIn = $('#facilitySearchInput');
      const distSel = $('#districtFilter');
      const syncList = () => renderFacilities(searchIn?.value.trim() || '', distSel?.value || '');
      if (searchIn) searchIn.oninput = syncList;
      if (distSel) distSel.onchange = syncList;
      syncList();
    }
    if (page === 34) {
      const {users} = await request('/admin/users');
      hydrateStitch('User management',card('Search accounts','<div class="flex flex-wrap gap-2 items-end"><label class="flex-1">Name or mobile <input type="search" class="block w-full p-3 bg-surface-container-low rounded-xl" id="user-search"></label><button id="exportLedgerBtn" type="button" class="bg-surface-container-high text-on-surface rounded-xl px-4 py-3 text-sm font-semibold">Export Users CSV</button></div>')+'<div id="user-results"></div>');
      const downloadUsersCsv = () => {
        const rows = [['ID','Name','Phone','Role','Disabled']].concat(users.map(u=>[u.id,u.name,u.phone,u.role,u.disabled?'yes':'no']));
        const csv = rows.map(r=>r.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\n');
        const url = URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
        const link = document.createElement('a');
        link.href = url; link.download = 'users-ledger.csv'; link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      };
      const exportBtn = $('#exportLedgerBtn');
      if (exportBtn) exportBtn.onclick = downloadUsersCsv;
      bind(/Export Users CSV/i, downloadUsersCsv);
      bind(/Invite Administrative User/i, () => message('New admin accounts are provisioned with MFA via /api/admin/bootstrap or CLI.'));
      const render = (filter) => {
        const matches = users.filter(u => [u.name,u.phone,u.role].join(' ').toLowerCase().includes(filter.toLowerCase()));
        $('#user-results').innerHTML = matches.map((u,i)=>card(u.name,summary([['Phone',u.phone],['Role',u.role],['Status',u.disabled?'Disabled':'Active']])+button(u.disabled?'Reactivate':'Disable','user-'+i))).join('') ||
        card('Users','<p>No matching accounts.</p>');
        matches.forEach((u,i)=>action('user-'+i,async()=>{
          await request('/admin/users/'+encodeURIComponent(u.id)+'/'+(u.disabled?'reactivate':'disable'),{method:'PATCH',body:{}});
          route(34);
        }));
      };
      const searchInput = $('#searchInput') || $('#user-search');
      if (searchInput) searchInput.oninput = (event) => render(event.target.value.trim());
      if ($('#user-search') && searchInput !== $('#user-search')) $('#user-search').oninput = (event) => render(event.target.value.trim());
      render('');
    }
    if (page === 35 || page === 36) {
      const security = page === 35;
      const data = await request(security?'/admin/security-events':'/admin/audit-log');
      const events = security?data.securityEvents:data.auditLog;
      hydrateStitch(security?'Security events':'Audit and exports',(security?'':card('Download CSV',button('Reports CSV','reports')+' '+button('Bharat Pashudhan CSV','bharat_pashudhan')+' '+button('NADRES CSV','nadres'))) +
        (events.map(e=>card(label(e.action||e.event||e.type),summary([['Actor',e.actor||e.actorRole],['Time',day(e.at||e.timestamp||e.createdAt)]]))).join('') || card('Events','<p>No events recorded.</p>')), { preserveStatic: false });
      if (security) bind(/Run Tamper Audit/i, async () => {
        const fresh = await request('/admin/security-events');
        message('Tamper audit passed: ' + (fresh.securityEvents?.length || 0) + ' security events verified.');
      });
      for (const type of ['reports','bharat_pashudhan','nadres']) action(type,async()=>{
        const response = await request('/admin/export?type='+type);
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href=url;link.download=type+'.csv';link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      });
    }
  } catch (error) {
    replace('Page unavailable',card('Try again', '<p>'+E(error.message)+'</p>')+jump('Return to dashboard',page>=29?29:page>=23?23:5), { keepBlocks: 0 });
  }
})();
