const cfg = window.PROPZIO_CONFIG;
const view = document.getElementById('view');
const msgBox = document.getElementById('msg');
let db = null, user = null, profile = null, renderId = 0;
const filters = { city: 'Raipur', purpose: '', type: '', max: '', q: '' };

// Escape all user-entered text before it goes on the page
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (p) => '₹' + Number(p.price).toLocaleString('en-IN') + (p.purpose === 'rent' ? ' / month' : '');
const photoUrl = (path) => db.storage.from('photos').getPublicUrl(path).data.publicUrl;
const options = (list, selected) => list.map(([v, t]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${t}</option>`).join('');
const CITIES = [['Raipur', 'Raipur'], ['Bilaspur', 'Bilaspur']];
const PURPOSES = [['sale', 'Sale'], ['rent', 'Rent']];
const TYPES = [['flat', 'Flat'], ['house', 'House'], ['plot', 'Plot'], ['commercial', 'Commercial']];
const STATUS = { pending: 'Pending approval', approved: 'Live', rejected: 'Rejected', closed: 'Sold / Rented' };

// The database functions return these messages in Hinglish
const DB_MESSAGES = { 'Reason zaroori hai': 'A reason is required', 'Property nahi mili': 'Property not found', 'Admin ko block nahi kar sakte': 'An admin cannot be blocked' };
function say(text) {
  text = DB_MESSAGES[text] || text; msgBox.textContent = text || ''; msgBox.hidden = !text; if (text) scrollTo(0, 0); }
function check({ data, error }) { if (error) throw error; return data; }
const isStaff = () => !!profile && !profile.blocked && profile.role !== 'user';

function card(p, extra = '') {
  const img = p.photos?.[0] ? `<img src="${esc(photoUrl(p.photos[0]))}" alt="${esc(p.title)}">` : '';
  return `<div class="card">${img}<div class="price">${money(p)}</div>
    <a href="#property/${p.id}"><b>${esc(p.title)}</b></a>
    <div class="muted">${esc(p.locality)}, ${esc(p.city)} · ${p.purpose === 'sale' ? 'Sale' : 'Rent'} · ${p.area} sq ft</div>${extra}</div>`;
}

// Disable the button while submitting to avoid double posts
function onSubmit(form, fn) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true; say('');
    try { await fn(Object.fromEntries(new FormData(form)), form); }
    catch (err) { say(err.message); }
    btn.disabled = false;
  });
}
function onClick(selector, fn) {
  view.querySelectorAll(selector).forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true; say('');
    try { await fn(b); } catch (err) { say(err.message); }
    b.disabled = false;
  }));
}

const pages = {
  async home(current) {
    let query = db.from('properties').select('*').eq('status', 'approved').eq('city', filters.city);
    if (filters.purpose) query = query.eq('purpose', filters.purpose);
    if (filters.type) query = query.eq('type', filters.type);
    if (filters.max) query = query.lte('price', Number(filters.max));
    let rows = check(await query.order('created_at', { ascending: false }).limit(200));
    const q = filters.q.trim().toLowerCase();
    if (q) rows = rows.filter((p) => (p.title + ' ' + p.locality).toLowerCase().includes(q));
    if (!current()) return;
    view.innerHTML = `<h1>Find a property</h1>
      <form id="f">
        <div class="two"><label>City<select name="city">${options(CITIES, filters.city)}</select></label>
        <label>Purpose<select name="purpose">${options([['', 'All'], ...PURPOSES], filters.purpose)}</select></label></div>
        <div class="two"><label>Type<select name="type">${options([['', 'All'], ...TYPES], filters.type)}</select></label>
        <label>Max price (₹)<input name="max" type="number" min="1" value="${esc(filters.max)}"></label></div>
        <label>Locality or name<input name="q" value="${esc(filters.q)}"></label>
        <button type="submit">Search</button>
      </form>
      ${rows.map((p) => card(p)).join('') || '<p class="muted">No properties found.</p>'}`;
    onSubmit(document.getElementById('f'), async (v) => { Object.assign(filters, v); await render(); });
  },

  async login() {
    view.innerHTML = `<h1>Log in or sign up</h1>
      <form id="f"><label>Email<input name="email" type="email" required autocomplete="email"></label>
      <label>Password (at least 8 characters)<input name="password" type="password" minlength="8" required></label>
      <button type="submit">Log in</button></form>
      <button class="alt" id="signup">Create new account</button>`;
    const form = document.getElementById('f');
    onSubmit(form, async (v) => { check(await db.auth.signInWithPassword(v)); location.hash = '#home'; });
    onClick('#signup', async () => {
      if (!form.reportValidity()) return;
      const data = check(await db.auth.signUp(Object.fromEntries(new FormData(form))));
      if (data.session) location.hash = '#home'; else say('Check your email to confirm your account, then log in.');
    });
  },

  async post() {
    view.innerHTML = `<h1>Post a property</h1>
      <form id="f">
        <label>Title<input name="title" minlength="3" maxlength="100" required></label>
        <div class="two"><label>City<select name="city">${options(CITIES)}</select></label>
        <label>Locality<input name="locality" minlength="2" maxlength="80" required></label></div>
        <div class="two"><label>Purpose<select name="purpose">${options(PURPOSES)}</select></label>
        <label>Type<select name="type">${options(TYPES)}</select></label></div>
        <div class="two"><label>Price (₹)<input name="price" type="number" min="1" required></label>
        <label>Area (sq ft)<input name="area" type="number" min="1" required></label></div>
        <label>Details<textarea name="description" maxlength="2000" rows="4"></textarea></label>
        <label>Mobile number (visible to logged-in users)<input name="phone" inputmode="numeric" pattern="[6-9][0-9]{9}" required></label>
        <label>Photos (as per your plan, each under 5 MB)<input id="files" type="file" accept="image/jpeg,image/png,image/webp" multiple></label>
        <button type="submit">Submit for approval</button>
      </form>`;
    onSubmit(document.getElementById('f'), async ({ phone, ...v }) => {
      const files = [...document.getElementById('files').files];
      if (files.length > 15) throw new Error('No more than 15 photos.');
      const allowed = check(await db.rpc('my_plan'))?.photos ?? 5;
      if (files.length > allowed) throw new Error(`Your plan allows ${allowed} photos.`);
      const photos = [];
      for (const file of files) {
        const path = `${user.id}/${crypto.randomUUID()}`;
        check(await db.storage.from('photos').upload(path, ...await (async (b) => [b, { contentType: b.type }])(await shrink(file))));
        photos.push(path);
      }
      const row = check(await db.from('properties').insert({ ...v, price: Number(v.price), area: Number(v.area), lat: v.lat ? Number(v.lat) : null, lng: v.lng ? Number(v.lng) : null, bhk: v.bhk ? Number(v.bhk) : null, pin: v.pin || null, photos }).select('id').single());
      check(await db.from('contacts').insert({ property_id: row.id, phone }));
      location.hash = '#mine';
      say('Listing submitted. It goes live after admin approval.');
    });
  },

  async property(current, id) {
    const p = check(await db.from('properties').select('*').eq('id', Number(id)).maybeSingle());
    if (!current()) return;
    if (!p) { view.innerHTML = '<p>Property not found.</p>'; return; }
    let contact = null, saved = false;
    if (user) {
      contact = check(await db.from('contacts').select('phone').eq('property_id', p.id).maybeSingle());
      saved = !!check(await db.from('favourites').select('property_id').eq('property_id', p.id).maybeSingle());
    }
    if (!current()) return;
    const buttons = !user ? '<a class="btn" href="#login">Log in to see contact details</a>' : `
      ${contact ? `<div class="two"><a class="btn" href="tel:+91${esc(contact.phone)}">Call</a>
        <a class="btn" target="_blank" rel="noopener" href="https://wa.me/91${esc(contact.phone)}">WhatsApp</a></div>` : ''}
      <button class="alt" id="save">${saved ? 'Remove from saved' : 'Save'}</button>
      <h2>Send an enquiry</h2>
      <form id="enq"><label>Name<input name="name" minlength="2" maxlength="60" required></label>
        <label>Mobile<input name="phone" inputmode="numeric" pattern="[6-9][0-9]{9}" required></label>
        <label>Message<textarea name="message" maxlength="500"></textarea></label>
        <p class="muted">The property owner will see your name and number.</p>
        <button type="submit">Send</button></form>
      <h2>Wrong listing?</h2>
      <form id="rep"><label>Reason<input name="reason" minlength="3" maxlength="300" required></label><button class="alt" type="submit">Report</button></form>`;
    view.innerHTML = `<div class="gallery">${p.photos.map((x) => `<img src="${esc(photoUrl(x))}" alt="${esc(p.title)}">`).join('')}</div>
      <div class="price">${money(p)}</div><h1>${esc(p.title)}</h1>
      <div class="muted">${esc(p.locality)}, ${esc(p.city)} · ${p.area} sq ft · ${STATUS[p.status]}</div>
      <p>${esc(p.description)}</p>${p.status === 'approved' ? buttons : ''}`;
    onClick('#save', async () => {
      check(saved ? await db.from('favourites').delete().eq('property_id', p.id).eq('user_id', user.id)
                  : await db.from('favourites').insert({ property_id: p.id }));
      await render();
    });
    const enq = document.getElementById('enq');
    if (enq) onSubmit(enq, async (v, f) => { check(await db.from('enquiries').insert({ ...v, property_id: p.id })); f.reset(); say('Enquiry sent.'); });
    const rep = document.getElementById('rep');
    if (rep) onSubmit(rep, async (v, f) => { check(await db.from('reports').insert({ ...v, property_id: p.id })); f.reset(); say('Report received.'); });
  },

  async saved(current) {
    const rows = check(await db.from('favourites').select('properties(*)'));
    if (!current()) return;
    view.innerHTML = '<h1>Saved properties</h1>' + (rows.map((r) => r.properties).filter(Boolean).map((p) => card(p)).join('') || '<p class="muted">Nothing saved yet.</p>');
  },

  async mine(current) {
    const rows = check(await db.from('properties').select('*, enquiries(name, phone, message)').eq('owner', user.id).order('created_at', { ascending: false }));
    if (!current()) return;
    view.innerHTML = '<h1>My listings</h1>' + (rows.map((p) => card(p, `
      <b>${STATUS[p.status]}</b>${p.reject_reason ? `<div class="muted">Reason: ${esc(p.reject_reason)}</div>` : ''}
      ${p.enquiries.map((e) => `<div class="muted">Enquiry: ${esc(e.name)}, <a href="tel:+91${esc(e.phone)}">${esc(e.phone)}</a> ${esc(e.message)}</div>`).join('')}
      ${p.status === 'approved' ? `<button class="alt close" data-id="${p.id}">Mark as Sold / Rented</button>` : ''}`)).join('') || '<p class="muted">No listings yet.</p>');
    onClick('.close', async (b) => { check(await db.rpc('close_property', { p_id: Number(b.dataset.id) })); await render(); });
  },

  async admin(current) {
    if (!isStaff()) { view.innerHTML = '<p>This page is for admins only.</p>'; return; }
    const pending = check(await db.from('properties').select('*, contacts(phone)').eq('status', 'pending').order('created_at'));
    const reports = check(await db.from('reports').select('reason, property_id, properties(title, status)').order('created_at', { ascending: false }).limit(50));
    const log = check(await db.from('audit_log').select('*').order('created_at', { ascending: false }).limit(30));
    if (!current()) return;
    const actions = (id, approve) => `<label>Reason for rejecting / removing<input id="r${id}" maxlength="200"></label>
      <div class="two">${approve ? `<button class="act" data-id="${id}" data-ok="1">Approve</button>` : '<span></span>'}
      <button class="act danger" data-id="${id}">${approve ? 'Reject' : 'Remove'}</button></div>
      <button class="alt block" data-id="${id}">Block this user</button>`;
    view.innerHTML = `<h1>Admin approval (${pending.length})</h1>
      ${pending.map((p) => card(p, `<p>${esc(p.description)}</p><div class="muted">Phone: ${esc((p.contacts?.phone ?? p.contacts?.[0]?.phone) || 'not given')} · ${p.photos.length} photos</div>${actions(p.id, true)}`)).join('')}
      <h2>Reports</h2>
      ${reports.map((r) => `<div class="card"><a href="#property/${r.property_id}"><b>${esc(r.properties?.title)}</b></a><div>${esc(r.reason)}</div>
        ${r.properties?.status === 'approved' ? actions(r.property_id, false) : '<div class="muted">No longer live</div>'}</div>`).join('') || '<p class="muted">No reports.</p>'}
      <h2>Audit log</h2>
      ${log.map((l) => `<div class="muted">${new Date(l.created_at).toLocaleString('en-IN')} · ${esc(l.action)} · ${esc(l.target)} ${esc(l.detail)}</div>`).join('')}`;
    onClick('.act', async (b) => {
      const reason = b.closest('.card').querySelector('input').value.trim();
      if (!b.dataset.ok && !reason) throw new Error('Enter a reason first.');
      check(await db.rpc('moderate', { p_id: Number(b.dataset.id), p_approve: !!b.dataset.ok, p_reason: reason || null }));
      await render();
    });
    onClick('.block', async (b) => {
      if (!confirm('Block this user and remove all their listings?')) return;
      check(await db.rpc('block_owner', { p_id: Number(b.dataset.id) }));
      await render();
    });
  }
};

async function render() {
  const mine = ++renderId;
  const current = () => mine === renderId;
  let [name, id] = location.hash.slice(1).split('/');
  if (!pages[name]) name = 'home';
  if (!user && ['post', 'saved', 'mine', 'admin', 'upload', 'profile', 'enquiries', 'edit', 'chats', 'chat', 'account', 'users', 'myenquiries', 'newpassword', 'notifications', 'manage'].includes(name)) name = 'login';
  try { await pages[name](current, id); }
  catch (err) { if (current()) say(err.message); }
}

async function setSession(session) {
  user = session?.user ?? null;
  profile = user ? (await db.from('profiles').select('role, blocked').eq('id', user.id).maybeSingle()).data : null;
  const account = document.getElementById('account');
  account.textContent = user ? 'Logout' : 'Login';
  document.getElementById('adminLink').hidden = !isStaff();
  await render();
}

if (!window.supabase || !cfg || cfg.url.startsWith('YOUR_')) {
  view.innerHTML = '<h1>Setup needed</h1><p>Add your Supabase URL and key to config.js. See SETUP.md.</p>';
} else {
  db = window.supabase.createClient(cfg.url, cfg.key);
  document.getElementById('account').addEventListener('click', async (e) => {
    if (!user) return;
    e.preventDefault();
    await db.auth.signOut();
    location.hash = '#home';
  });
  addEventListener('hashchange', () => { say(''); render(); });
  // setTimeout: calling the database directly inside the auth callback can hang Supabase
  db.auth.onAuthStateChange((event, session) => {
    if (event !== 'TOKEN_REFRESHED') setTimeout(() => setSession(session), 0);
  });
}
