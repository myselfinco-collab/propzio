// Listing edit, map, all enquiries, phone OTP. Loads after app.js.
const CENTERS = { Raipur: [21.2514, 81.6296], Bilaspur: [22.0797, 82.1409] };
const base = { post: pages.post, mine: pages.mine, admin: pages.admin, property: pages.property, login: pages.login };
let maps = [];
addEventListener('hashchange', () => { maps.forEach((m) => m.remove()); maps = []; });

function makeMap(el, center, zoom) {
  const map = L.map(el).setView(center, zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
  maps.push(map);
  return map;
}

// Tap on the map to set the property location
function locationPicker(form, p) {
  form.querySelector('button[type=submit]').insertAdjacentHTML('beforebegin',
    '<div><b>Location on map (optional)</b><div class="muted">Tap the map to place the pin.</div></div><div class="map"></div><input type="hidden" name="lat"><input type="hidden" name="lng">');
  if (!window.L) return;
  const city = form.elements.city;
  const map = makeMap(form.querySelector('.map'), p?.lat != null ? [p.lat, p.lng] : CENTERS[city.value], 13);
  let pin = null;
  const put = (ll) => {
    form.elements.lat.value = ll.lat; form.elements.lng.value = ll.lng;
    if (pin) pin.setLatLng(ll); else pin = L.circleMarker(ll, { radius: 9, color: '#0a7a52', fillOpacity: 0.8 }).addTo(map);
  };
  if (p?.lat != null) put({ lat: p.lat, lng: p.lng });
  map.on('click', (e) => put(e.latlng));
  city.addEventListener('change', () => {
    map.setView(CENTERS[city.value], 13);
    if (pin) { pin.remove(); pin = null; }
    form.elements.lat.value = form.elements.lng.value = '';
  });
}

pages.post = async (current) => {
  await base.post(current);
  locationPicker(document.getElementById('f'));
};

pages.mine = async (current) => {
  await base.mine(current);
  const closed = check(await db.from('properties').select('id').eq('owner', user.id).eq('status', 'closed')).map((p) => p.id);
  if (!current()) return;
  view.querySelectorAll('.card').forEach((c) => {
    const id = c.querySelector('a[href^="#property/"]').getAttribute('href').split('/')[1];
    if (!closed.includes(Number(id))) c.insertAdjacentHTML('beforeend', `<a class="btn" href="#edit/${id}">Edit listing</a>`);
  });
};

pages.edit = async (current, id) => {
  const p = check(await db.from('properties').select('*').eq('id', Number(id)).eq('owner', user.id).maybeSingle());
  const contact = p && check(await db.from('contacts').select('phone').eq('property_id', p.id).maybeSingle());
  if (!current()) return;
  if (!p || p.status === 'closed') { view.innerHTML = '<p>This listing cannot be edited.</p>'; return; }
  view.innerHTML = `<h1>Edit listing</h1><p class="muted">After saving, it is hidden until an admin approves it again.</p>
    <form id="f">
      <label>Title<input name="title" minlength="3" maxlength="100" value="${esc(p.title)}" required></label>
      <div class="two"><label>City<select name="city">${options(CITIES, p.city)}</select></label>
      <label>Locality<input name="locality" minlength="2" maxlength="80" value="${esc(p.locality)}" required></label></div>
      <div class="two"><label>Purpose<select name="purpose">${options(PURPOSES, p.purpose)}</select></label>
      <label>Type<select name="type">${options(TYPES, p.type)}</select></label></div>
      <div class="two"><label>Price (₹)<input name="price" type="number" min="1" value="${p.price}" required></label>
      <label>Area (sq ft)<input name="area" type="number" min="1" value="${p.area}" required></label></div>
      <label>Details<textarea name="description" maxlength="2000" rows="4">${esc(p.description)}</textarea></label>
      <label>Mobile number<input name="phone" inputmode="numeric" pattern="[6-9][0-9]{9}" value="${esc(contact?.phone)}" required></label>
      <label>New photos (optional, replaces all old photos)<input id="files" type="file" accept="image/jpeg,image/png,image/webp" multiple></label>
      <button type="submit">Save changes</button>
    </form>`;
  const form = document.getElementById('f');
  extraFields(form, p);
  locationPicker(form, p);
  onSubmit(form, async (v) => {
    const files = [...document.getElementById('files').files];
    const allowed = check(await db.rpc('my_plan'))?.photos ?? 5;
    if (files.length > allowed) throw new Error(`Your plan allows ${allowed} photos.`);
    let photos = null;
    if (files.length) {
      photos = [];
      for (const file of files) {
        const path = `${user.id}/${crypto.randomUUID()}`;
        check(await db.storage.from('photos').upload(path, ...await (async (b) => [b, { contentType: b.type }])(await shrink(file))));
        photos.push(path);
      }
    }
    check(await db.rpc('edit_property', { p_id: p.id, p_title: v.title, p_description: v.description, p_city: v.city, p_locality: v.locality,
      p_purpose: v.purpose, p_type: v.type, p_price: Number(v.price), p_area: Number(v.area), p_phone: v.phone,
      p_lat: v.lat ? Number(v.lat) : null, p_lng: v.lng ? Number(v.lng) : null, p_photos: photos }));
    check(await db.rpc('set_property_extra', { p_id: p.id, p_bhk: v.bhk ? Number(v.bhk) : null, p_pin: v.pin || null }));
    location.hash = '#mine';
    say('Saved. Waiting for admin approval.');
  });
};

pages.map = async (current) => {
  const rows = check(await db.from('properties').select('*').eq('status', 'approved').eq('city', filters.city).limit(500)).filter((p) => p.lat != null);
  if (!current()) return;
  view.innerHTML = `<h1>Map</h1><label>City<select id="city">${options(CITIES, filters.city)}</select></label>
    <div class="map big"></div><p class="muted">${rows.length} properties on the map</p>`;
  document.getElementById('city').addEventListener('change', (e) => { filters.city = e.target.value; maps.forEach((m) => m.remove()); maps = []; render(); });
  if (!window.L) return;
  const map = makeMap(view.querySelector('.map'), CENTERS[filters.city], 12);
  rows.forEach((p) => L.circleMarker([p.lat, p.lng], { radius: 10, color: '#0a7a52', fillOpacity: 0.8 }).addTo(map)
    .bindPopup(`<b>${money(p)}</b><br><a href="#property/${p.id}">${esc(p.title)}</a><br>${esc(p.locality)}`));
};

pages.property = async (current, id) => {
  await base.property(current, id);
  const p = check(await db.from('properties').select('lat, lng').eq('id', Number(id)).maybeSingle());
  if (!current() || p?.lat == null || !window.L) return;
  view.insertAdjacentHTML('beforeend', '<h2>Location</h2><div class="map"></div>');
  L.circleMarker([p.lat, p.lng], { radius: 10, color: '#0a7a52', fillOpacity: 0.8 }).addTo(makeMap(view.querySelector('.map'), [p.lat, p.lng], 15));
};

pages.admin = async (current) => {
  await base.admin(current);
  if (!current() || !isStaff()) return;
  view.insertAdjacentHTML('afterbegin', '<a class="btn" href="#enquiries">All enquiries</a>');
};

// Stops spreadsheet programs from running user text as a formula
const csvCell = (v) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };

pages.enquiries = async (current) => {
  if (!isStaff()) { view.innerHTML = '<p>This page is for admins only.</p>'; return; }
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const batch = check(await db.from('enquiries').select('*, properties(title, locality, city, contacts(phone))')
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, from + 999));
    rows.push(...batch);
    if (batch.length < 1000) break;
  }
  if (!current()) return;
  const ownerPhone = (e) => (e.properties?.contacts?.phone ?? e.properties?.contacts?.[0]?.phone) || '';
  const when = (e) => new Date(e.created_at).toLocaleString('en-IN');
  view.innerHTML = `<h1>All enquiries (${rows.length})</h1><button class="alt" id="csv">Download CSV (Excel)</button>
    ${rows.map((e) => `<div class="card"><b>${esc(e.name)} · ${esc(e.phone)}</b><div>${esc(e.message)}</div>
      <a href="#property/${e.property_id}">${esc(e.properties?.title)}, ${esc(e.properties?.locality)}</a>
      <div class="muted">${when(e)} · Owner: ${esc(ownerPhone(e))}</div>
      <div class="two"><a class="btn" href="tel:+91${esc(e.phone)}">Call</a><a class="btn" target="_blank" rel="noopener" href="https://wa.me/91${esc(e.phone)}">WhatsApp</a></div>
      <label>Status<select data-id="${e.id}">${options([['new', 'New'], ['contacted', 'Contacted'], ['closed', 'Closed']], e.status)}</select></label></div>`).join('') || '<p class="muted">No enquiries yet.</p>'}`;
  view.querySelectorAll('select[data-id]').forEach((s) => s.addEventListener('change', async () => {
    try { check(await db.rpc('set_enquiry_status', { p_id: Number(s.dataset.id), p_status: s.value })); say('Status saved.'); }
    catch (err) { say(err.message); }
  }));
  onClick('#csv', () => {
    const lines = [['Date', 'Name', 'Mobile', 'Message', 'Property', 'Locality', 'City', 'Owner mobile', 'Status'],
      ...rows.map((e) => [when(e), e.name, e.phone, e.message, e.properties?.title, e.properties?.locality, e.properties?.city, ownerPhone(e), e.status])];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.map((l) => l.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv' }));
    a.download = 'propizo-enquiries.csv';
    a.click();
  });
};

// Phone OTP shows only after an SMS provider is set up and config.js has otp: true
pages.login = async (current) => {
  await base.login(current);
  if (!cfg.otp) return;
  view.insertAdjacentHTML('beforeend', `<h2>Log in with mobile OTP</h2>
    <form id="send"><label>Mobile number<input name="phone" inputmode="numeric" pattern="[6-9][0-9]{9}" required></label><button type="submit">Send OTP</button></form>
    <form id="verify" hidden><label>OTP<input name="token" inputmode="numeric" pattern="[0-9]{4,8}" autocomplete="one-time-code" required></label><button type="submit">Verify and log in</button></form>`);
  let phone = '';
  onSubmit(document.getElementById('send'), async (v) => {
    phone = '+91' + v.phone;
    check(await db.auth.signInWithOtp({ phone }));
    document.getElementById('verify').hidden = false;
    say('OTP sent.');
  });
  onSubmit(document.getElementById('verify'), async (v) => {
    check(await db.auth.verifyOtp({ phone, token: v.token, type: 'sms' }));
    location.hash = '#home';
  });
};
