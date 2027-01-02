// Portal-style home screen and listing cards. Loads after extra.js.
const short = (n) => n >= 1e7 ? `₹${+(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${+(n / 1e5).toFixed(2)} Lac` : `₹${Number(n).toLocaleString('en-IN')}`;
const TYPE_NAMES = Object.fromEntries(TYPES);

card = (p, extra = '') => `<div class="card listing">
  <div class="photo">${p.photos?.[0] ? `<img src="${esc(photoUrl(p.photos[0]))}" alt="${esc(p.title)}">` : '<span>No photo</span>'}
    <em>For ${p.purpose === 'sale' ? 'Sale' : 'Rent'}</em></div>
  <div class="body">
    <a class="title" href="#property/${p.id}">${esc(p.title)}</a>
    <div class="muted">${esc(p.locality)}, ${esc(p.city)}</div>
    <div class="facts"><div><b>${short(p.price)}${p.purpose === 'rent' ? ' / month' : ''}</b><small>Price</small></div>
      <div><b>${p.area} sq ft</b><small>${p.purpose === 'sale' ? `₹${Math.round(p.price / p.area).toLocaleString('en-IN')} per sq ft` : 'Area'}</small></div>
      <div><b>${TYPE_NAMES[p.type]}</b><small>Type</small></div></div>
    ${extra || `<a class="btn" href="#property/${p.id}">View details</a>`}
  </div></div>`;

const TABS = { Buy: ['sale', ''], Rent: ['rent', ''], Commercial: ['', 'commercial'], Plots: ['sale', 'plot'] };
const TILES = [['Flats', 'sale', 'flat'], ['Houses', 'sale', 'house'], ['Plots', 'sale', 'plot'], ['Commercial', '', 'commercial'], ['Rent a home', 'rent', '']];

pages.home = async (current) => {
  let query = db.from('properties').select('*').eq('status', 'approved').eq('city', filters.city);
  if (filters.purpose) query = query.eq('purpose', filters.purpose);
  if (filters.type) query = query.eq('type', filters.type);
  if (filters.max) query = query.lte('price', Number(filters.max));
  if (filters.bhk) query = query.eq('bhk', Number(filters.bhk));
  if (filters.pin) query = query.eq('pin', filters.pin);
  if (filters.pid) query = query.eq('id', Number(filters.pid));
  if (filters.area) query = query.gte('area', Number(filters.area));
  const sorts = { new: ['created_at', false], low: ['price', true], high: ['price', false] };
  const [column, ascending] = sorts[filters.sort || 'new'];
  let rows = check(await query.order(column, { ascending }).limit(200));
  await window.loadPremium?.();
  if (filters.verified) rows = rows.filter((p) => p.verified);
  if ((filters.sort || 'new') === 'new') rows.sort((a, b) => Number(window.premium?.has(b.owner)) - Number(window.premium?.has(a.owner)));
  const q = filters.q.trim().toLowerCase();
  if (q) rows = rows.filter((p) => (p.title + ' ' + p.locality).toLowerCase().includes(q));
  if (!current()) return;
  view.innerHTML = `<div class="hero">
      <h1>Find your property in ${esc(filters.city)}</h1>
      <div class="tabs">${Object.entries(TABS).map(([name, [pu, ty]]) => `<button type="button" data-p="${pu}" data-t="${ty}" class="${filters.purpose === pu && filters.type === ty ? 'on' : ''}">${name}</button>`).join('')}</div>
      <form id="f">
        <div class="searchbar"><select name="city" aria-label="City">${options(CITIES, filters.city)}</select>
          <input name="q" aria-label="Locality or name" placeholder="Search locality or project" value="${esc(filters.q)}"></div>
        <div class="two"><label>Type<select name="type">${options([['', 'All'], ...TYPES], filters.type)}</select></label>
          <label>Max budget (₹)<input name="max" type="number" min="1" value="${esc(filters.max)}"></label></div>
        <details${filters.bhk || filters.pin || filters.pid || filters.area || filters.verified ? ' open' : ''}><summary>More filters</summary>
          <div class="two"><label>BHK<input name="bhk" type="number" min="1" value="${esc(filters.bhk)}"></label>
          <label>Min area (sq ft)<input name="area" type="number" min="1" value="${esc(filters.area)}"></label></div>
          <div class="two"><label>PIN code<input name="pin" inputmode="numeric" value="${esc(filters.pin)}"></label>
          <label>Property ID<input name="pid" type="number" min="1" value="${esc(filters.pid)}"></label></div>
          <label>Verification<select name="verified">${options([['', 'All'], ['1', 'Verified only']], filters.verified || '')}</select></label></details>
        <button type="submit">Search</button>
      </form>
    </div>
    <div class="tiles">${TILES.map(([name, pu, ty]) => `<button type="button" data-p="${pu}" data-t="${ty}">${name}</button>`).join('')}</div>
    <div class="head"><h2>${rows.length} properties</h2>
      <select id="sort" aria-label="Sort">${options([['new', 'Newest first'], ['low', 'Price: low to high'], ['high', 'Price: high to low']], filters.sort || 'new')}</select></div>
    ${rows.slice(0, filters.shown || 20).map((p) => card(p)).join('') || '<p class="muted">No properties found.</p>'}
    ${rows.length > (filters.shown || 20) ? '<button class="alt" id="more">Show more</button>' : ''}
    <div class="promo"><b>Selling or renting out?</b><span>List your property on PROPIZO for free.</span><a class="btn" href="#post">Post property FREE</a></div>`;
  onClick('#more', async () => { filters.shown = (filters.shown || 20) + 20; await render(); });
  onClick('[data-p]', async (b) => { Object.assign(filters, { purpose: b.dataset.p, type: b.dataset.t, max: '', q: '', bhk: '', pin: '', pid: '', area: '', shown: 20, verified: '' }); await render(); });
  document.getElementById('sort').addEventListener('change', (e) => { filters.sort = e.target.value; render(); });
  onSubmit(document.getElementById('f'), async (v) => {
    // Typing a different type drops the tab's purpose only when it would hide results
    if (v.type !== filters.type && (v.type === 'commercial' || !v.type)) filters.purpose = '';
    Object.assign(filters, v); await render();
  });
};
