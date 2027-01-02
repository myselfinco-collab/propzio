// Plans, verified badge, nearby, notifications. Loads after more.js.
const PLANS = [
  ['starter', 'Starter', 49, ['2 active listings', '5 photos per property']],
  ['standard', 'Standard', 99, ['5 active listings', '10 photos per property', 'Property video (coming soon)']],
  ['premium', 'Premium', 149, ['10 active listings', '15 photos per property', 'Featured at the top of search', 'Listing analytics', 'Property video (coming soon)']]
];
const planName = (k) => PLANS.find((p) => p[0] === k)?.[1] || 'No plan';
const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const old = { card, property: pages.property, mine: pages.mine, users: pages.users, admin: pages.admin };
window.premium = new Set();
window.loadPremium = async () => { const { data } = await db.rpc('premium_owners'); window.premium = new Set(Array.isArray(data) ? data : []); };
const badges = (p) => `${premium.has(p.owner) ? '<span class="tag gold">Premium</span>' : ''}${p.verified ? '<span class="tag">Verified</span>' : ''}`;
card = (p, extra) => old.card(p, extra).replace('<div class="muted">', `<div>${badges(p)}</div><div class="muted">`);

pages.property = async (current, id) => {
  await loadPremium();
  await old.property(current, id);
  const p = check(await db.from('properties').select('owner, verified').eq('id', Number(id)).maybeSingle());
  if (!current() || !p) return;
  view.querySelector('h1')?.insertAdjacentHTML('beforebegin', `<div>${badges(p)}</div>`);
  if (p.verified) view.querySelector('h1').insertAdjacentHTML('afterend', '<div class="muted">Verified means our team checked the details. It is not a legal guarantee.</div>');
};

pages.plans = async (current) => {
  const mine = user ? check(await db.rpc('my_plan')) : null;
  const asked = user ? check(await db.from('plan_requests').select('plan').eq('user_id', user.id).maybeSingle()) : null;
  if (!current()) return;
  const free = mine?.free_until && new Date(mine.free_until) > new Date();
  view.innerHTML = `<h1>Plans</h1>
    <div class="warn">Launch offer: everything is free for the first 3 months${free ? `, until ${day(mine.free_until)} (up to 10 listings, 15 photos)` : ''}.</div>
    ${mine?.plan ? `<p><b>Your plan:</b> ${planName(mine.plan)}, until ${day(mine.until)}</p>` : ''}
    ${PLANS.map(([key, name, price, list]) => `<div class="card"><b>${name}</b><div class="price">₹${price} / month</div>
      <ul>${list.map((x) => `<li>${x}</li>`).join('')}</ul>
      ${!user ? '<a class="btn" href="#login">Log in to choose</a>' : asked?.plan === key ? '<b>Requested. We will contact you.</b>' : `<button class="want" data-p="${key}">Request ${name}</button>`}</div>`).join('')}
    <h2>In all plans</h2><p>Chat, direct phone call, WhatsApp, enquiries, edit listing and status management.</p>
    <p class="muted">Online payment is not available yet. After your request, our team takes payment and switches the plan on.</p>`;
  onClick('.want', async (b) => {
    check(await db.from('plan_requests').delete().eq('user_id', user.id));
    check(await db.from('plan_requests').insert({ plan: b.dataset.p }));
    await render();
  });
};

pages.mine = async (current) => {
  await old.mine(current);
  const mine = check(await db.rpc('my_plan'));
  const props = check(await db.from('properties').select('id, views, status').eq('owner', user.id));
  if (!current()) return;
  const active = props.filter((p) => ['pending', 'approved'].includes(p.status)).length;
  let stats = '';
  if (mine?.plan === 'premium' || isStaff()) {
    const enquiries = props.length ? check(await db.from('enquiries').select('id').in('property_id', props.map((p) => p.id))).length : 0;
    stats = `<div class="stats"><div><b>${props.reduce((n, p) => n + (p.views || 0), 0)}</b>Views</div><div><b>${enquiries}</b>Enquiries</div><div><b>${active}</b>Active</div></div>`;
  }
  if (!current()) return;
  view.insertAdjacentHTML('afterbegin', `<div class="card"><b>${mine?.plan ? planName(mine.plan) + ' plan' : 'Launch offer / no plan'}</b>
    <span class="muted">${active} active listings · limit ${mine?.listings ?? 0}</span><a class="btn" href="#plans">See plans</a></div>${stats}`);
};

const km = (a, b, c, d) => { const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };
pages.nearby = async () => {
  view.innerHTML = '<h1>Nearby properties</h1><p class="muted">Your location is used only to sort this list. It is not saved.</p><button id="go">Use my location</button><div id="near" class="list"></div>';
  onClick('#go', async () => {
    const pos = await new Promise((ok, no) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(ok, () => no(new Error('Location permission was not given.')), { timeout: 15000 }) : no(new Error('Location is not available.')));
    await loadPremium();
    const rows = check(await db.from('properties').select('*').eq('status', 'approved').limit(1000)).filter((p) => p.lat != null)
      .map((p) => ({ ...p, away: km(pos.coords.latitude, pos.coords.longitude, p.lat, p.lng) })).filter((p) => p.away <= 25).sort((a, b) => a.away - b.away).slice(0, 30);
    const box = document.getElementById('near');
    if (box) box.innerHTML = rows.map((p) => `<b>${p.away.toFixed(1)} km away</b>${card(p)}`).join('') || '<p class="muted">No properties with a map location within 25 km.</p>';
  });
};

pages.notifications = async (current) => {
  const rows = check(await db.from('notifications').select('*').eq('user_id', user.id).order('id', { ascending: false }).limit(50));
  if (!current()) return;
  view.innerHTML = '<h1>Notifications</h1>' + (rows.map((n) => `<a class="card" href="${/^#[a-z]+(\/\d+)?$/.test(n.link) ? n.link : '#notifications'}">
    <span>${n.read ? '' : '<span class="badge">New</span> '}${esc(n.body)}</span><span class="muted">${day(n.created_at)}</span></a>`).join('') || '<p class="muted">Nothing yet.</p>');
  await db.rpc('read_notifications');
};

pages.manage = async (current) => {
  if (!isStaff()) { view.innerHTML = '<p>This page is for admins only.</p>'; return; }
  const requests = check(await db.from('plan_requests').select('*').order('created_at'));
  const users = check(await db.rpc('admin_users'));
  const props = check(await db.from('properties').select('id, title, locality, verified').eq('status', 'approved').order('id', { ascending: false }).limit(200));
  if (!current()) return;
  const email = (id) => users.find((u) => u.id === id)?.email || String(id).slice(0, 8);
  view.innerHTML = `<h1>Plans & verification</h1>
    <form id="plan"><label>User<select name="user">${options(users.map((u) => [esc(u.id), esc(u.email || u.id)]))}</select></label>
      <div class="two"><label>Plan<select name="plan">${options([...PLANS.map(([k, n, price]) => [k, `${n} ₹${price}`]), ['', 'Remove plan']])}</select></label>
      <label>Months<input name="months" type="number" min="1" max="24" value="1" required></label></div><button type="submit">Save plan</button></form>
    <h2>Plan requests (${requests.length})</h2>${requests.map((r) => `<div class="card"><b>${esc(email(r.user_id))}</b><div>${planName(r.plan)} · ${day(r.created_at)}</div>
      <button class="give" data-u="${esc(r.user_id)}" data-p="${esc(r.plan)}">Payment received: switch on for 1 month</button></div>`).join('') || '<p class="muted">No requests.</p>'}
    <h2>Verified badge</h2>${props.map((p) => `<div class="card"><a href="#property/${p.id}">${esc(p.title)}, ${esc(p.locality)}</a>
      <button class="${p.verified ? 'alt ' : ''}ver" data-id="${p.id}" data-v="${p.verified ? '' : '1'}">${p.verified ? 'Remove Verified' : 'Mark Verified'}</button></div>`).join('')}`;
  onSubmit(document.getElementById('plan'), async (v) => { check(await db.rpc('set_plan', { p_user: v.user, p_plan: v.plan || null, p_months: Number(v.months) })); await render(); say('Plan saved.'); });
  onClick('.give', async (b) => {
    if (!confirm('Have you received the payment?')) return;
    check(await db.rpc('set_plan', { p_user: b.dataset.u, p_plan: b.dataset.p, p_months: 1 })); await render();
  });
  onClick('.ver', async (b) => {
    if (b.dataset.v && !confirm('Have you checked the documents or visited the property?')) return;
    check(await db.rpc('set_verified', { p_id: Number(b.dataset.id), p_verified: !!b.dataset.v })); await render();
  });
};

pages.admin = async (current) => {
  await old.admin(current);
  if (current() && isStaff()) view.insertAdjacentHTML('afterbegin', '<a class="btn" href="#manage">Plans & verification</a>');
};
