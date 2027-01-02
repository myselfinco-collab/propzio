// Menu, chat, password reset, account delete, policies, compare, recently viewed, admin users.
const prev = { property: pages.property, post: pages.post, admin: pages.admin, login: pages.login };
const stored = (key) => { try { const v = JSON.parse(localStorage.getItem(key)); return Array.isArray(v) ? v.map(Number) : []; } catch { return []; } };
const store = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode */ } };
const live = async (ids) => ids.length ? check(await db.from('properties').select('*').in('id', ids).eq('status', 'approved')) : [];
let chatTimer = 0;
addEventListener('hashchange', () => clearInterval(chatTimer));

// Smaller photos upload faster and use less storage
window.shrink = async (file) => {
  try {
    const img = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
    return blob && blob.size < file.size ? blob : file;
  } catch { return file; }
};

function extraFields(form, p) {
  form.querySelector('button[type=submit]').insertAdjacentHTML('beforebegin', `<div class="two">
    <label>BHK<input name="bhk" type="number" min="1" max="20" value="${esc(p?.bhk)}"></label>
    <label>PIN code<input name="pin" inputmode="numeric" pattern="[1-9][0-9]{5}" value="${esc(p?.pin)}"></label></div>`);
}
window.extraFields = extraFields;
pages.post = async (current) => { await prev.post(current); if (current()) extraFields(document.getElementById('f')); };

pages.property = async (current, id) => {
  await prev.property(current, id);
  const p = check(await db.from('properties').select('*').eq('id', Number(id)).maybeSingle());
  if (!current() || !p || p.status !== 'approved') return;
  store('recent', [p.id, ...stored('recent').filter((x) => x !== p.id)].slice(0, 10));
  db.rpc('add_view', { p_id: p.id }).then(() => {});
  const similar = check(await db.from('properties').select('*').eq('status', 'approved').eq('city', p.city).eq('type', p.type).eq('purpose', p.purpose).neq('id', p.id).limit(3));
  if (!current()) return;
  const chat = user && user.id === p.owner ? '' : `<a class="btn" href="${user ? `#chat/${p.id}:${p.owner}` : '#login'}">Chat with owner</a>`;
  view.querySelector('h1').insertAdjacentHTML('afterend', `<div class="muted">Property ID: ${p.id}${p.bhk ? ` · ${p.bhk} BHK` : ''}${p.pin ? ` · PIN ${esc(p.pin)}` : ''} · ${p.views || 0} views</div>
    <div class="two">${chat || '<span></span>'}<button class="alt" id="cmp">Add to compare</button></div>`);
  view.insertAdjacentHTML('beforeend', similar.length ? `<h2>Similar properties</h2>${similar.map((x) => card(x)).join('')}` : '');
  onClick('#cmp', async () => {
    const list = [p.id, ...stored('compare').filter((x) => x !== p.id)].slice(0, 3);
    store('compare', list); location.hash = '#compare';
  });
};

pages.compare = async (current) => {
  const rows = await live(stored('compare'));
  if (!current()) return;
  const line = (label, f) => `<tr><th>${label}</th>${rows.map((p) => `<td>${f(p)}</td>`).join('')}</tr>`;
  view.innerHTML = `<h1>Compare</h1>${rows.length ? `<div class="scroll"><table>
    ${line('Property', (p) => `<a href="#property/${p.id}">${esc(p.title)}</a>`)}${line('Price', money)}${line('Area', (p) => p.area + ' sq ft')}
    ${line('Per sq ft', (p) => '₹' + Math.round(p.price / p.area).toLocaleString('en-IN'))}${line('BHK', (p) => p.bhk || '-')}
    ${line('Locality', (p) => esc(p.locality))}${line('Type', (p) => esc(p.type))}</table></div><button class="alt" id="clear">Clear</button>`
    : '<p class="muted">Open a property and tap "Add to compare" (up to 3).</p>'}`;
  onClick('#clear', async () => { store('compare', []); await render(); });
};

pages.recent = async (current) => {
  const ids = stored('recent');
  const rows = await live(ids);
  if (!current()) return;
  view.innerHTML = '<h1>Recently viewed</h1>' + (ids.map((i) => rows.find((p) => p.id === i)).filter(Boolean).map((p) => card(p)).join('') || '<p class="muted">Nothing viewed yet.</p>');
};

pages.myenquiries = async (current) => {
  const rows = check(await db.from('enquiries').select('*, properties(title)').eq('sender', user.id).order('created_at', { ascending: false }));
  if (!current()) return;
  view.innerHTML = '<h1>My enquiries</h1>' + (rows.map((e) => `<div class="card"><a href="#property/${e.property_id}">${esc(e.properties?.title || 'Property')}</a>
    <div>${esc(e.message)}</div><div class="muted">${new Date(e.created_at).toLocaleString('en-IN')}</div></div>`).join('') || '<p class="muted">No enquiries sent.</p>');
};

pages.chats = async (current) => {
  const rows = check(await db.from('messages').select('*, properties(title, owner)').order('created_at', { ascending: false }).limit(500));
  if (!current()) return;
  const threads = new Map();
  rows.forEach((m) => {
    const other = m.sender === user.id ? m.recipient : m.sender, key = `${m.property_id}:${other}`;
    const t = threads.get(key) || { last: m, other, unread: 0 };
    if (m.recipient === user.id && !m.read) t.unread++;
    threads.set(key, t);
  });
  view.innerHTML = '<h1>Chats</h1>' + ([...threads].map(([key, t]) => `<a class="card" href="#chat/${key}">
    <b>${esc(t.last.properties?.title || 'Property')} ${t.unread ? `<span class="badge">${t.unread}</span>` : ''}</b>
    <span class="muted">${t.last.properties?.owner === user.id ? `Buyer ${esc(t.other.slice(0, 4))}` : 'Owner'} · ${esc(t.last.body.slice(0, 60))}</span></a>`).join('')
    || '<p class="muted">No chats yet. Open a property and tap "Chat with owner".</p>');
};

pages.chat = async (current, key) => {
  const [pid, other] = String(key).split(':');
  if (!/^\d+$/.test(pid) || !/^[0-9a-zA-Z-]+$/.test(other || '')) { location.hash = '#chats'; return; }
  const p = check(await db.from('properties').select('title').eq('id', Number(pid)).maybeSingle());
  const blocked = check(await db.from('user_blocks').select('blocked').eq('blocked', other)).length > 0;
  if (!current()) return;
  view.innerHTML = `<h1>${esc(p?.title || 'Chat')}</h1><div class="warn">Do not pay any advance before seeing the property and checking its papers.</div>
    <div class="msgs" id="msgs" aria-live="polite"></div>
    <form id="send"><label>Message<input name="body" maxlength="1000" autocomplete="off" required></label><button type="submit">Send</button></form>
    <div class="two"><button class="alt" id="block">${blocked ? 'Unblock user' : 'Block user'}</button><button class="alt" id="report">Report user</button></div>`;
  const box = document.getElementById('msgs');
  let count = -1;
  const load = async () => {
    const rows = check(await db.from('messages').select('*').eq('property_id', Number(pid))
      .or(`and(sender.eq.${user.id},recipient.eq.${other}),and(sender.eq.${other},recipient.eq.${user.id})`).order('id', { ascending: false }).limit(200)).reverse();
    if (!current() || rows.length === count) return;
    count = rows.length;
    box.innerHTML = rows.map((m) => `<div class="bubble${m.sender === user.id ? ' me' : ''}">${esc(m.body)}<small>${new Date(m.created_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</small></div>`).join('') || '<p class="muted">Say hello.</p>';
    box.scrollTop = box.scrollHeight;
    await db.rpc('mark_read', { p_property: Number(pid), p_other: other });
  };
  await load();
  if (!current()) return;
  clearInterval(chatTimer);
  chatTimer = setInterval(() => { if (!current()) clearInterval(chatTimer); else if (!document.hidden) load().catch(() => {}); }, 5000);
  onSubmit(document.getElementById('send'), async ({ body }, form) => {
    const { error } = await db.from('messages').insert({ property_id: Number(pid), recipient: other, body });
    if (error) throw new Error(/row-level/.test(error.message) ? 'Message cannot be sent. The user may be blocked or the listing is not live.' : error.message);
    form.reset(); count = -1; await load();
  });
  onClick('#block', async () => {
    check(blocked ? await db.from('user_blocks').delete().eq('blocker', user.id).eq('blocked', other) : await db.from('user_blocks').insert({ blocked: other }));
    await render();
  });
  onClick('#report', async () => {
    const reason = prompt('What is wrong? Include the message if needed.')?.trim();
    if (!reason) return;
    check(await db.from('chat_reports').insert({ reported: other, reason: reason.slice(0, 500) }));
    say('Report sent to admin.');
  });
};

pages.forgot = async () => {
  view.innerHTML = '<h1>Reset password</h1><form id="f"><label>Email<input name="email" type="email" required></label><button type="submit">Send reset link</button></form>';
  onSubmit(document.getElementById('f'), async ({ email }) => {
    check(await db.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }));
    say('If that email has an account, a reset link has been sent.');
  });
};
pages.newpassword = async () => {
  view.innerHTML = '<h1>New password</h1><form id="f"><label>New password<input name="password" type="password" minlength="8" required></label><button type="submit">Save</button></form>';
  onSubmit(document.getElementById('f'), async (v) => { check(await db.auth.updateUser(v)); location.hash = '#home'; say('Password changed.'); });
};
pages.login = async (current) => {
  await prev.login(current);
  view.insertAdjacentHTML('beforeend', '<a href="#forgot">Forgot password?</a><p class="muted">By creating an account you agree to the <a href="#terms">Terms</a> and <a href="#privacy">Privacy Policy</a>.</p>');
};

pages.account = async () => {
  view.innerHTML = `<h1>My account</h1><div class="card">${esc(user.email || user.phone)}</div><a class="btn" href="#newpassword">Change password</a>
    <h2>Delete account</h2><p class="muted">This permanently removes your account, listings, enquiries and chats.</p>
    <form id="del"><label>Type DELETE to confirm<input name="word" required></label><button class="danger" type="submit">Delete my account</button></form>`;
  onSubmit(document.getElementById('del'), async ({ word }) => {
    if (word !== 'DELETE') throw new Error('Type DELETE in capital letters.');
    if (profile?.role === 'super_admin') throw new Error('A super admin account cannot be deleted here.');
    const files = check(await db.storage.from('photos').list(user.id, { limit: 1000 }));
    if (files.length) check(await db.storage.from('photos').remove(files.map((f) => `${user.id}/${f.name}`)));
    check(await db.rpc('delete_my_account'));
    await db.auth.signOut({ scope: 'local' });
    location.hash = '#home'; say('Your account has been deleted.');
  });
};

// Drafts: fill the bracketed details and get them checked by a lawyer before launch
const DOCS = {
  privacy: ['Privacy Policy', [['What we collect', 'Email or mobile number, the listings and photos you post, enquiries, chat messages, saved properties and map locations you add.'],
    ['Why', 'To run your account, show listings, connect buyers with owners and prevent fraud.'],
    ['Who sees it', 'Live listings are public. The owner mobile number is visible to logged-in users. Enquiries are visible to the property owner and our admins. Chats are visible to the two people chatting.'],
    ['Services we use', 'Supabase (database, login, files), GitHub Pages (hosting) and OpenStreetMap (maps).'],
    ['Deletion', 'Delete your account from Menu > My account, or write to us.']]],
  terms: ['Terms & Conditions', [['Service', 'PROPIZO is a listing platform. We are not a party to any sale or rent deal.'],
    ['Your duty', 'Post only true information about properties you are allowed to offer. Follow all applicable laws, including RERA where it applies.'],
    ['Check before paying', 'A live listing is not a legal verification. Verify ownership and documents yourself.'],
    ['Removal', 'We may remove listings or block accounts that are false or abusive.']]],
  refund: ['Refund Policy', [['Current plans', 'Listing on PROPIZO is free today, so no payment is collected and no refund applies. This policy will be updated before any paid plan starts.']]],
  guidelines: ['Listing Guidelines', [['Allowed', 'Real, available properties with correct price, area, locality and your own photos.'],
    ['Not allowed', 'Duplicate or fake listings, misleading prices, other people\'s photos, abusive text, or asking for advance money before a visit.']]]
};
Object.entries(DOCS).forEach(([name, [title, parts]]) => {
  pages[name] = async () => {
    view.innerHTML = `<h1>${title}</h1><div class="warn">Draft. Not yet reviewed by a lawyer.</div>${parts.map(([h, t]) => `<h2>${h}</h2><p>${t}</p>`).join('')}<h2>Contact</h2><p>[Business name], [contact email], [address]</p>`;
  };
});

pages.menu = async (current) => {
  const unread = user ? check(await db.from('messages').select('id').eq('recipient', user.id).eq('read', false)).length : 0;
  if (!current()) return;
  const sections = [
    ['Search', [['Search & filters', 'home'], ['Map', 'map'], ['Compare', 'compare'], ['Recently viewed', 'recent'], ['Saved search'], ['Price alerts'], ['Nearby properties']]],
    ['Chat & calls', [[`Chats${unread ? ` (${unread} new)` : ''}`, 'chats'], ['Photos in chat'], ['Voice & video call']]],
    ['Buyer', [['Saved properties', 'saved'], ['My enquiries', 'myenquiries'], ['Visit booking'], ['Notifications']]],
    ['Owner / Broker', [['My listings', 'mine'], ['Post property', 'post'], ['Lead follow-ups']]],
    ['Builder', [['Company profile'], ['Projects & units'], ['Floor plans']]],
    ['Plans', [['Free listing', 'post'], ['Premium plans'], ['Payments']]],
    ...(isStaff() ? [['Admin', [['Approvals', 'admin'], ['Users', 'users'], ['All enquiries', 'enquiries'], ['Banners'], ['Verification']]]] : []),
    ['Account & legal', [['My account', 'account'], ['Privacy Policy', 'privacy'], ['Terms', 'terms'], ['Refund Policy', 'refund'], ['Listing Guidelines', 'guidelines']]]
  ];
  view.innerHTML = '<h1>Menu</h1>' + sections.map(([title, items]) => `<h2>${title}</h2><div class="menu">${items.map(([label, route]) =>
    route ? `<a href="#${route}">${label}</a>` : `<span>${label}<small>Coming soon</small></span>`).join('')}</div>`).join('');
};

pages.users = async (current) => {
  if (!isStaff()) { view.innerHTML = '<p>This page is for admins only.</p>'; return; }
  const rows = check(await db.rpc('admin_users'));
  if (!current()) return;
  view.innerHTML = `<h1>Users (${rows.length})</h1>${rows.map((u) => `<div class="card"><b>${esc(u.email || 'Phone user')}</b>
    <div class="muted">${esc(u.role)} · ${u.listings} listings${u.blocked ? ' · BLOCKED' : ''}</div>
    ${u.role === 'user' ? `<button class="alt ub" data-id="${esc(u.id)}" data-b="${u.blocked ? '' : '1'}">${u.blocked ? 'Unblock' : 'Block'}</button>` : ''}</div>`).join('')}`;
  onClick('.ub', async (b) => {
    if (b.dataset.b && !confirm('Block this user and hide their listings?')) return;
    check(await db.rpc('set_blocked', { p_user: b.dataset.id, p_blocked: !!b.dataset.b })); await render();
  });
};

pages.admin = async (current) => {
  await prev.admin(current);
  if (!current() || !isStaff()) return;
  const stats = check(await db.rpc('admin_stats'));
  const reports = check(await db.from('chat_reports').select('*').order('created_at', { ascending: false }).limit(20));
  if (!current()) return;
  view.insertAdjacentHTML('afterbegin', `<div class="stats">${Object.entries(stats || {}).map(([k, v]) => `<div><b>${Number(v)}</b>${esc(k)}</div>`).join('')}</div><a class="btn" href="#users">Manage users</a>`);
  if (reports.length) view.insertAdjacentHTML('beforeend', `<h2>Chat reports</h2>${reports.map((r) => `<div class="card"><div>${esc(r.reason)}</div><div class="muted">User ${esc(r.reported.slice(0, 8))} · <a href="#users">Manage users</a></div></div>`).join('')}`);
};

db?.auth.onAuthStateChange((event) => { if (event === 'PASSWORD_RECOVERY') setTimeout(() => { location.hash = '#newpassword'; }, 0); });
