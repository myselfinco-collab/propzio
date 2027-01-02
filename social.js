// Reels, Stories, Follow, Profile and admin enquiries. Loads after app.js.
const mediaUrl = (path) => db.storage.from('media').getPublicUrl(path).data.publicUrl;
const MAX_MB = 30;

async function people(ids) {
  const list = ids.length ? check(await db.from('public_profiles').select('*').in('id', [...new Set(ids)])) : [];
  return Object.fromEntries(list.map((p) => [p.id, p]));
}
const avatar = (p) => p?.avatar
  ? `<img class="avatar" src="${esc(mediaUrl(p.avatar))}" alt="">`
  : `<span class="avatar">${esc((p?.name || 'U')[0].toUpperCase())}</span>`;
const needLogin = () => { if (!user) { location.hash = '#login'; return true; } return false; };

async function uploadMedia(file) {
  if (file.size > MAX_MB * 1048576) throw new Error(`File must be under ${MAX_MB} MB.`);
  const path = `${user.id}/${crypto.randomUUID()}`;
  check(await db.storage.from('media').upload(path, file, { contentType: file.type }));
  return path;
}
const videoSeconds = (file) => new Promise((resolve, reject) => {
  const v = document.createElement('video');
  v.preload = 'metadata';
  v.onloadedmetadata = () => { URL.revokeObjectURL(v.src); resolve(v.duration); };
  v.onerror = () => reject(new Error('This video cannot be played. Use an MP4 (H.264) video.'));
  v.src = URL.createObjectURL(file);
});
async function followingIds() {
  return user ? check(await db.from('follows').select('followee').eq('follower', user.id)).map((f) => f.followee) : [];
}
async function toggleFollow(id, isFollowing) {
  check(isFollowing ? await db.from('follows').delete().eq('follower', user.id).eq('followee', id)
                    : await db.from('follows').insert({ followee: id }));
}

// Stories row on top of the home screen
const basePages = { home: pages.home, admin: pages.admin };
pages.home = async (current) => {
  await basePages.home(current);
  const since = new Date(Date.now() - 864e5).toISOString();
  const stories = check(await db.from('stories').select('owner').gt('created_at', since).order('created_at', { ascending: false }).limit(100));
  const who = await people(stories.map((s) => s.owner));
  if (!current()) return;
  const owners = [...new Set(stories.map((s) => s.owner))];
  view.insertAdjacentHTML('afterbegin', `<div class="stories">
    <a href="#upload"><span class="avatar add">+</span>Your story</a>
    ${owners.map((id) => `<a href="#story/${id}"><span class="ring">${avatar(who[id])}</span>${esc(who[id]?.name)}</a>`).join('')}</div>`);
};

pages.story = async (current, owner) => {
  const since = new Date(Date.now() - 864e5).toISOString();
  const list = check(await db.from('stories').select('*').eq('owner', owner).gt('created_at', since).order('created_at'));
  const who = await people([owner]);
  if (!current()) return;
  if (!list.length) { location.hash = '#home'; return; }
  let i = 0;
  const show = () => {
    const s = list[i];
    view.innerHTML = `<div class="who"><a href="#user/${esc(owner)}">${avatar(who[owner])} <b>${esc(who[owner]?.name)}</b></a>
      <span class="muted">${i + 1}/${list.length}</span></div>
      ${s.kind === 'video' ? `<video class="story" src="${esc(mediaUrl(s.media))}" autoplay playsinline controls></video>`
        : `<img class="story" src="${esc(mediaUrl(s.media))}" alt="Story">`}
      <p>${esc(s.caption)}</p>
      <div class="two"><button class="alt" id="prev">Back</button><button id="next">Next</button></div>
      ${user && (user.id === owner || isStaff()) ? '<button class="danger" id="del">Delete story</button>' : ''}`;
    onClick('#prev', () => { if (i) { i--; show(); } else location.hash = '#home'; });
    onClick('#next', () => { if (i < list.length - 1) { i++; show(); } else location.hash = '#home'; });
    onClick('#del', async () => { check(await db.from('stories').delete().eq('id', s.id)); location.hash = '#home'; });
  };
  show();
};

// #reels, #reels/following, #reels/<id>
pages.reels = async (current, arg) => {
  const following = await followingIds();
  let rows = check(await db.from('reels').select('*, properties(title, price, purpose, locality, city, status)')
    .eq('status', 'approved').order('created_at', { ascending: false }).limit(30));
  rows = rows.filter((r) => r.properties?.status === 'approved');
  if (arg === 'following') rows = rows.filter((r) => following.includes(r.owner));
  const first = rows.findIndex((r) => String(r.id) === arg);
  if (first > 0) rows.unshift(...rows.splice(first, 1));
  const who = await people(rows.map((r) => r.owner));
  const liked = user ? check(await db.from('likes').select('reel_id').eq('user_id', user.id)).map((l) => l.reel_id) : [];
  if (!current()) return;
  view.innerHTML = `<div class="tabs"><a href="#reels" class="${arg === 'following' ? '' : 'on'}">For you</a>
    <a href="#reels/following" class="${arg === 'following' ? 'on' : ''}">Following</a><a href="#upload">+ Upload</a></div>
    <div class="feed">${rows.map((r) => `<section class="reel" data-id="${r.id}" data-owner="${r.owner}">
      <video src="${esc(mediaUrl(r.video))}" muted loop playsinline preload="metadata"></video>
      <div class="side">
        <button class="like${liked.includes(r.id) ? ' on' : ''}" aria-label="Like">♥<small>${r.likes}</small></button>
        <button class="share" aria-label="Share">➤<small>Share</small></button>
        <button class="flag" aria-label="Report">⚑<small>Report</small></button>
      </div>
      <div class="info">
        <div class="who"><a href="#user/${r.owner}">${avatar(who[r.owner])} <b>${esc(who[r.owner]?.name)}</b></a>
        ${user?.id === r.owner ? '' : `<button class="follow">${following.includes(r.owner) ? 'Following' : 'Follow'}</button>`}</div>
        <div>${esc(r.caption)}</div>
        <b>${money(r.properties)}</b> · ${esc(r.properties.title)}, ${esc(r.properties.locality)}
        <a class="btn" href="#property/${r.property_id}">Enquire now</a>
      </div></section>`).join('') || '<p class="muted">No reels yet.</p>'}</div>`;

  // Only the reel on screen plays
  const seen = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) e.target.play().catch(() => {}); else e.target.pause();
  }), { threshold: 0.6 });
  view.querySelectorAll('video').forEach((v) => {
    seen.observe(v);
    v.addEventListener('click', () => { v.muted = !v.muted; v.play().catch(() => {}); });
  });
  const reelOf = (b) => b.closest('.reel').dataset;
  onClick('.like', async (b) => {
    if (needLogin()) return;
    const id = Number(reelOf(b).id), on = b.classList.contains('on');
    check(on ? await db.from('likes').delete().eq('user_id', user.id).eq('reel_id', id) : await db.from('likes').insert({ reel_id: id }));
    b.classList.toggle('on');
    const n = b.querySelector('small'); n.textContent = Number(n.textContent) + (on ? -1 : 1);
  });
  onClick('.follow', async (b) => {
    if (needLogin()) return;
    const owner = reelOf(b).owner, on = b.textContent === 'Following';
    await toggleFollow(owner, on);
    view.querySelectorAll(`.reel[data-owner="${owner}"] .follow`).forEach((x) => { x.textContent = on ? 'Follow' : 'Following'; });
  });
  onClick('.share', async (b) => {
    const url = `${location.origin}${location.pathname}#reels/${reelOf(b).id}`;
    if (navigator.share) await navigator.share({ title: 'PROPZIO', url }).catch(() => {});
    else { await navigator.clipboard.writeText(url); say('Link copied.'); }
  });
  onClick('.flag', async (b) => {
    if (needLogin()) return;
    const reason = prompt('Why are you reporting this reel?')?.trim();
    if (!reason) return;
    check(await db.from('reel_reports').insert({ reel_id: Number(reelOf(b).id), reason }));
    say('Report received.');
  });
};

pages.upload = async (current) => {
  const mine = check(await db.from('properties').select('id, title, locality').eq('owner', user.id).order('created_at', { ascending: false }));
  if (!current()) return;
  view.innerHTML = `<h1>Add a story</h1><p class="muted">Photo or video. It disappears after 24 hours.</p>
    <form id="story"><label>Photo or video<input name="file" type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" required></label>
      <label>Caption<input name="caption" maxlength="150"></label><button type="submit">Share story</button></form>
    <h1>Upload a reel</h1><p class="muted">MP4 video, up to 60 seconds and ${MAX_MB} MB. It goes live after admin approval.</p>
    ${mine.length ? `<form id="reel"><label>Property<select name="property_id">${options(mine.map((p) => [String(p.id), esc(p.title + ', ' + p.locality)]))}</select></label>
      <label>Video<input name="file" type="file" accept="video/mp4,video/webm" required></label>
      <label>Caption<input name="caption" maxlength="300"></label><button type="submit">Upload reel</button></form>`
      : '<a class="btn" href="#post">Post a property first</a>'}`;
  onSubmit(document.getElementById('story'), async ({ file, caption }) => {
    const media = await uploadMedia(file);
    check(await db.from('stories').insert({ media, caption, kind: file.type.startsWith('video/') ? 'video' : 'image' }));
    location.hash = '#home';
  });
  const reel = document.getElementById('reel');
  if (reel) onSubmit(reel, async ({ file, caption, property_id }, form) => {
    if (await videoSeconds(file) > 61) throw new Error('Video must be 60 seconds or shorter.');
    say('Uploading, please wait...');
    const video = await uploadMedia(file);
    check(await db.from('reels').insert({ property_id: Number(property_id), video, caption }));
    form.reset(); say('Reel submitted. It goes live after admin approval.');
  });
};

async function profilePage(current, id) {
  const who = (await people([id]))[id];
  if (!who) { view.innerHTML = '<p>User not found.</p>'; return; }
  const self = user?.id === id;
  const followers = check(await db.rpc('follower_count', { p_user: id }));
  const following = await followingIds();
  const reels = check(await db.from('reels').select('*').eq('owner', id).order('created_at', { ascending: false }));
  const props = check(await db.from('properties').select('*').eq('owner', id).eq('status', 'approved').order('created_at', { ascending: false }));
  if (!current()) return;
  view.innerHTML = `<div class="who">${avatar(who)} <h1>${esc(who.name)}</h1></div>
    <div><b>${followers}</b> followers · <b>${reels.filter((r) => r.status === 'approved').length}</b> reels · <b>${props.length}</b> properties${self ? ` · <b>${following.length}</b> following` : ''}</div>
    ${self ? `<div class="two"><a class="btn" href="#upload">+ Reel / Story</a><a class="btn" href="#mine">My listings</a></div>
      ${isStaff() ? '<a class="btn" href="#admin">Admin panel</a>' : ''}
      <form id="me"><label>Your name<input name="name" minlength="2" maxlength="50" value="${esc(who.name)}" required></label>
      <label>Profile photo<input name="file" type="file" accept="image/jpeg,image/png,image/webp"></label><button type="submit">Save profile</button></form>`
    : `<button id="follow">${following.includes(id) ? 'Unfollow' : 'Follow'}</button>`}
    <h2>Reels</h2><div class="grid">${reels.map((r) => `<div><a href="#reels/${r.id}"><video src="${esc(mediaUrl(r.video))}#t=0.1" muted preload="metadata"></video></a>
      ${self ? `<small>${r.status}</small><button class="alt delreel" data-id="${r.id}">Delete</button>` : ''}</div>`).join('') || '<p class="muted">No reels.</p>'}</div>
    <h2>Properties</h2>${props.map((p) => card(p)).join('') || '<p class="muted">No live properties.</p>'}`;
  onClick('#follow', async () => { if (needLogin()) return; await toggleFollow(id, following.includes(id)); await render(); });
  onClick('.delreel', async (b) => {
    if (!confirm('Delete this reel?')) return;
    check(await db.from('reels').delete().eq('id', Number(b.dataset.id))); await render();
  });
  const me = document.getElementById('me');
  if (me) onSubmit(me, async ({ name, file }) => {
    const changes = { name };
    if (file.size) changes.avatar = await uploadMedia(file);
    check(await db.from('public_profiles').update(changes).eq('id', id));
    await render(); say('Profile saved.');
  });
}
pages.user = profilePage;
pages.profile = (current) => profilePage(current, user.id);

pages.admin = async (current) => {
  await basePages.admin(current);
  if (!current() || !isStaff()) return;
  view.insertAdjacentHTML('afterbegin', '<div class="two"><a class="btn" href="#enquiries">All enquiries</a><a class="btn" href="#reelcheck">Reels to check</a></div>');
};

pages.reelcheck = async (current) => {
  if (!isStaff()) { view.innerHTML = '<p>This page is for admins only.</p>'; return; }
  const pending = check(await db.from('reels').select('*, properties(title, locality, status)').eq('status', 'pending').order('created_at'));
  const reports = check(await db.from('reel_reports').select('reason, reels(*)').order('created_at', { ascending: false }).limit(50));
  if (!current()) return;
  const box = (r, extra, approve) => `<div class="card"><video src="${esc(mediaUrl(r.video))}" controls playsinline preload="metadata"></video>
    <div>${esc(r.caption)}</div>${extra}<label>Reason for rejecting<input maxlength="200"></label>
    <div class="two">${approve ? `<button class="act" data-id="${r.id}" data-ok="1">Approve</button>` : '<span></span>'}<button class="act danger" data-id="${r.id}">Reject</button></div></div>`;
  view.innerHTML = `<h1>Reels to check (${pending.length})</h1>
    ${pending.map((r) => box(r, `<div class="muted">${esc(r.properties?.title)}, ${esc(r.properties?.locality)}${r.properties?.status === 'approved' ? '' : ' · property not approved yet'}</div>`, true)).join('')}
    <h2>Reported reels</h2>
    ${reports.filter((x) => x.reels?.status === 'approved').map((x) => box(x.reels, `<b>${esc(x.reason)}</b>`, false)).join('') || '<p class="muted">No reports.</p>'}`;
  onClick('.act', async (b) => {
    const reason = b.closest('.card').querySelector('input').value.trim();
    if (!b.dataset.ok && !reason) throw new Error('Enter a reason first.');
    check(await db.rpc('moderate_reel', { p_id: Number(b.dataset.id), p_approve: !!b.dataset.ok, p_reason: reason || null }));
    await render();
  });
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
    a.download = 'propzio-enquiries.csv';
    a.click();
  });
};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
