(async () => {
  if (!await stitchReady) return;
  const el = id => document.getElementById(id);
  if (!Auth.token || !el('directory')) return;
  const map = L.map('clinic-map').setView([21, 80], 4);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  const markers = L.layerGroup().addTo(map);
  const notice = document.createElement('p');
  notice.setAttribute('role', 'status');
  el('directory').append(notice);
  let origin = Auth.user?.location || null;
  let request = 0, filter = 'all', rows = [];
  const categories = {
    all: () => true, verified: v => v.source === 'admin_verified',
    mvu: v => /mvu|mobile veterinary/i.test([v.type,v.name,v.clinic].join(' ')),
    private: v => /private/i.test([v.type,v.govOrPrivate].join(' '))
  };
  const labels = {all:'All',verified:'Verified',mvu:'MVU',private:'Private'};
  const isLocated = v => Number.isFinite(v?.lat) && Number.isFinite(v?.lng);
  const text = v => escapeHtml(v ?? '');
  function render() {
    markers.clearLayers();
    if (isLocated(origin)) L.circleMarker([origin.lat,origin.lng],{radius:9,color:'#b45309'}).bindTooltip('Search location').addTo(markers);
    el('directory').querySelectorAll('article').forEach(e=>e.remove());
    const word = el('searchInput').value.trim().toLowerCase();
    for (const tab of document.querySelectorAll('[data-filter]')) {
      const key = tab.dataset.filter;
      tab.textContent = labels[key] + ' (' + rows.filter(categories[key]).length + ')';
      tab.setAttribute('aria-pressed',String(filter===key));
      tab.classList.toggle('bg-primary-container',filter===key);tab.classList.toggle('text-on-primary',filter===key);
    }
    const matching = rows.filter(row => categories[filter](row) &&
      [row.name,row.clinic,row.address,row.specialization].join(' ').toLowerCase().includes(word));
    for (const row of matching) {
      const c=document.createElement('article');
      c.className='clinic-card bg-surface-container-lowest border border-outline-variant/40 p-space-md rounded-xl shadow-sm flex flex-col gap-space-sm transition-all cursor-pointer';
      const isAppVet = categories.verified(row);
      const badgeCls = isAppVet ? 'bg-primary text-on-primary' : 'bg-secondary-container text-on-secondary-container';
      const badgeText = isAppVet ? 'Verified App Vet' : 'Real OSM Clinic';
      const phone=String(row.phone || row.tags?.phone || row.tags?.['contact:phone'] || '').replace(/[\s().-]/g,'');
      const hours=row.tags?.opening_hours ? 'Hours: ' + row.tags.opening_hours : '';
      const dist=Number.isFinite(row.distanceKm)? row.distanceKm.toFixed(1)+' km away':'Distance unavailable';
      c.innerHTML='<div class="flex items-center justify-between gap-2"><span class="px-2 py-0.5 rounded-full text-xs font-semibold '+badgeCls+'">'+badgeText+'</span><strong class="text-sm text-primary">'+dist+'</strong></div>' +
        '<h3 class="font-headline-md text-primary-container font-bold">'+text(row.name)+'</h3>' +
        '<p class="text-sm text-on-surface-variant">'+text([row.clinic,row.qualification,row.address,hours].filter(Boolean).join(' · '))+'</p>';
      const actions=document.createElement('div');
      actions.className='flex flex-wrap gap-3 pt-1';
      if (/^\+?\d{6,15}$/.test(phone)) actions.insertAdjacentHTML('beforeend','<a class="px-3 py-1.5 rounded-lg bg-surface-container font-label-action text-xs font-semibold text-primary-container" href="tel:'+phone+'">Call</a>');
      if (isLocated(row)) {
        const dirUrl = new URL('https://www.google.com/maps/dir/');
        dirUrl.searchParams.set('api', '1');
        if (isLocated(origin)) dirUrl.searchParams.set('origin', origin.lat + ',' + origin.lng);
        dirUrl.searchParams.set('destination', row.lat + ',' + row.lng);
        const marker = L.circleMarker([row.lat, row.lng], {
          radius: isAppVet ? 8 : 7,
          color: isAppVet ? '#1b2559' : '#047857',
          fillColor: isAppVet ? '#1b2559' : '#10b981',
          fillOpacity: 0.85,
          weight: 2,
        }).addTo(markers);
        marker.bindPopup('<strong>' + text(row.name) + '</strong><br/>' + badgeText + ' · ' + dist + (row.address ? '<br/>' + text(row.address) : ''));
        marker.on('click', () => {
          document.querySelectorAll('#directory article').forEach(a => a.classList.remove('ring-2', 'ring-primary'));
          c.classList.add('ring-2', 'ring-primary');
          c.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
        c.onclick = (ev) => {
          if (ev.target.closest('a')) return;
          document.querySelectorAll('#directory article').forEach(a => a.classList.remove('ring-2', 'ring-primary'));
          c.classList.add('ring-2', 'ring-primary');
          map.setView([row.lat, row.lng], Math.max(map.getZoom(), 14));
          marker.openPopup();
        };
        actions.insertAdjacentHTML('beforeend','<a class="px-3 py-1.5 rounded-lg bg-primary text-on-primary font-label-action text-xs font-semibold" target="_blank" rel="noopener" href="'+escapeHtml(dirUrl.toString())+'">Google Maps</a>');
      }
      if (actions.children.length) c.append(actions);
      el('directory').append(c);
    }
    if (!matching.length && rows.length) notice.textContent='No matches for this search.';
    else if (notice.textContent==='No matches for this search.') notice.textContent='';
    el('clearSearch').classList.toggle('hidden',!word);
  }
  async function load(coords,label) {
    const id=++request; origin=coords;
    const havePin=isLocated(coords);
    el('origin-name').textContent=label;
    el('origin-note').textContent=havePin ? coords.lat.toFixed(5)+', '+coords.lng.toFixed(5) : 'Choose a location to calculate distance.';
    if(havePin) map.setView([coords.lat,coords.lng],12);
    const query=havePin?'?lat='+coords.lat+'&lng='+coords.lng:'';
    rows=[];render();notice.textContent='Loading directory…';
    const vetRequest=api('/vets'+query);
    const clinicRequest=api('/facilities/nearby'+query+(havePin?'&radiusKm=25':''));
    const outcome=await Promise.allSettled([vetRequest,clinicRequest]);
    if(id!==request)return;
    const vets=outcome[0].value?.vets || [];
    rows=[...vets.map(v=>({...v,source:'admin_verified'})),...(outcome[1].value?.facilities || [])];
    rows.sort((a,b)=>(a.distanceKm ?? Infinity)-(b.distanceKm ?? Infinity));
    notice.textContent=outcome.some(r=>r.status==='rejected')?'Some directory results could not be loaded.':!rows.length?'No listed veterinarians or clinics.':'';
    render();
  }
  el('toggleLocationBtn').onclick=()=>el('locationSelector').classList.toggle('hidden');
  el('farm-pin').disabled=!isLocated(Auth.user?.location);
  el('farm-pin').onclick=()=>load(Auth.user.location,'Saved farm');
  el('detectGpsBtn').onclick=()=>{
    if(!navigator.geolocation){el('origin-note').textContent='GPS unavailable. Tap the map to choose a pin.';return;}
    el('origin-note').textContent='Getting GPS location…';
    const generation=request;
    const onOk = ({coords})=>{
      if(generation===request) load({lat:coords.latitude,lng:coords.longitude},'Current GPS (±'+Math.round(coords.accuracy)+' m)');
    };
    const onFail = ()=>{if(generation===request)el('origin-note').textContent='GPS unavailable. Tap the map to choose a pin.';};
    navigator.geolocation.getCurrentPosition(onOk,(err)=>{
      if(err && err.code===1) return onFail();
      navigator.geolocation.getCurrentPosition(onOk,onFail,{enableHighAccuracy:false,timeout:8000,maximumAge:60000});
    },{enableHighAccuracy:true,timeout:7000,maximumAge:0});
  };
  map.on('click',e=>load({lat:e.latlng.lat,lng:e.latlng.lng},'Selected map pin'));
  el('searchInput').oninput=render;
  el('clearSearch').onclick=()=>{el('searchInput').value='';render();};
  document.querySelectorAll('[data-filter]').forEach(tab=>{tab.onclick=()=>{filter=tab.dataset.filter;render();};});
  load(origin,isLocated(origin)?'Saved farm':'Choose your location');
})();
