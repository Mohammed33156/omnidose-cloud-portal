/*
 * OmniDose console — single-page app (no build step, no framework).
 *
 * Data lives in localStorage for this demo build. Every read/write goes
 * through the small `db` helpers below so it can be swapped for a cloud
 * backend (e.g. Supabase) in the next step.
 */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Config                                                               */
  /* ------------------------------------------------------------------ */
  const CONFIG = {
    // Supabase project (the publishable key is designed to be public).
    // Remove these two values to run the offline demo stored in this browser only.
    supabaseUrl: 'https://mjpmunjqylmopxhhyjji.supabase.co',
    supabaseKey: 'sb_publishable_uoXzKLrNnNY110reCXVyuw_9_T0A2N6',
    functionName: 'omnidose-alerts',
    latestFirmware: '1.4.2',
    compartmentsTotal: 8,
  };
  const KEY_DB = 'omnidose.db.v2';
  const KEY_SESSION = 'omnidose.session';
  const KEY_LANG = 'omnidose.lang';
  const PLACEHOLDER_PHONE = /^\+9665000000\d\d$/;
  const MIN = 60000;

  /* ------------------------------------------------------------------ */
  /* Small utilities                                                      */
  /* ------------------------------------------------------------------ */
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = (p = 'id') => p + '_' + Math.random().toString(36).slice(2, 9);
  function hash(str) { // demo-only hash (cyrb53). Real auth arrives with the backend.
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
  }
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage unavailable */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };
  const pad = (n) => String(n).padStart(2, '0');
  const dkey = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const startOfDay = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d; };
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

  /* ------------------------------------------------------------------ */
  /* State                                                                */
  /* ------------------------------------------------------------------ */
  const S = {
    lang: store.get(KEY_LANG) || 'ar',
    db: null,
    user: null,
    authView: 'login',
    authError: '',
    tab: 'home',
    deviceId: null,
    menuOpen: false,
    modal: null,
    modalError: '',
    lastMinute: -1,
  };

  /* ------------------------------------------------------------------ */
  /* i18n + formatting                                                    */
  /* ------------------------------------------------------------------ */
  function t(key, params, lang) {
    const dict = window.I18N[lang || S.lang] || window.I18N.ar;
    let s = dict[key];
    if (s == null) s = window.I18N.en[key] != null ? window.I18N.en[key] : key;
    if (params) s = s.replace(/\{(\w+)\}/g, (m, k) => (params[k] != null ? params[k] : m));
    return s;
  }
  // Seeded demo text can be { ar, en }; user-entered text is a plain string.
  const L = (v, lang) => (v && typeof v === 'object' ? v[lang || S.lang] || v.en || v.ar || '' : v || '');
  const locale = (lang) => ((lang || S.lang) === 'ar' ? 'ar-SA-u-ca-gregory-nu-arab' : 'en-US');
  const h12 = () => !S.user || S.user.settings.timeFormat !== '24';
  function fmtTs(ts, lang) {
    return new Intl.DateTimeFormat(locale(lang), { hour: 'numeric', minute: '2-digit', hour12: h12() }).format(new Date(ts));
  }
  function fmtHM(hm, lang) {
    const [h, m] = hm.split(':').map(Number);
    const d = new Date(); d.setHours(h, m, 0, 0);
    return fmtTs(d.getTime(), lang);
  }
  const num = (n) => new Intl.NumberFormat(locale()).format(n);
  const pct = (n) => num(n) + (S.lang === 'ar' ? '٪' : '%');
  function dayLabel(ts) {
    const today = startOfDay(Date.now()).getTime();
    const day = startOfDay(ts).getTime();
    if (day === today) return t('today');
    if (day === today + 86400000) return t('tomorrow');
    return new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'short' }).format(new Date(ts));
  }
  const shortDate = (ts) => new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(ts));
  function dur(ms) {
    const total = Math.max(0, Math.round(ms / MIN));
    const h = Math.floor(total / 60), m = total % 60;
    if (S.lang === 'ar') return h ? (m ? num(h) + ' س ' + num(m) + ' د' : num(h) + ' س') : num(Math.max(m, 1)) + ' د';
    return h ? (m ? h + 'h ' + m + 'm' : h + 'h') : Math.max(m, 1) + ' min';
  }
  function mmss(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
  }
  const pillsLabel = (n, lang) => (n === 1 ? t('pills1', null, lang) : n === 2 ? t('pills2', null, lang) : t('pillsN', { n }, lang));

  /* ------------------------------------------------------------------ */
  /* Icons (inline, stroke-based)                                         */
  /* ------------------------------------------------------------------ */
  const P = {
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-6h4v6"/>',
    sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
    chev: '<path d="m6 9 6 6 6-6"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    chat: '<path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.6A8.4 8.4 0 1 1 21 11.5Z"/>',
    wifi: '<path d="M5 12.5a10 10 0 0 1 14 0"/><path d="M8.5 16a5 5 0 0 1 7 0"/><path d="M2 9a15 15 0 0 1 20 0"/><path d="M12 20h.01"/>',
    battery: '<rect x="2" y="7" width="17" height="10" rx="2"/><path d="M22 11v2M6 10v4M10 10v4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    up: '<path d="m18 15-6-6-6 6"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z"/>',
    users: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6"/><path d="M16 4a4 4 0 0 1 0 8M22 21c0-3-1.5-5-4-5.7"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
    flask: '<path d="M9 3h6M10 3v6L4.5 18.5A2 2 0 0 0 6.2 21h11.6a2 2 0 0 0 1.7-2.5L14 9V3"/><path d="M7 15h10"/>',
    drawer: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 13h18M10 16.5h4"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
    volume: '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
    chip: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 9h6v6H9zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5Z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
  };
  const ic = (n, cls = '') => '<svg class="ic ' + cls + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[n] || '') + '</svg>';
  const logoMark = (s = 34) => '<svg width="' + s + '" height="' + s + '" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17.9" fill="#fff" stroke="#0c5a66" stroke-width="4.2"/><g transform="rotate(-45 20 20)"><path d="M19.65 16H15.5a4 4 0 0 0 0 8h4.15Z" fill="#2ec5a6"/><path d="M20.35 16h4.15a4 4 0 0 1 0 8h-4.15Z" fill="#0c5a66"/></g></svg>';
  const brand = (s) => '<span class="brand" aria-label="OmniDose">' + logoMark(s) + '<span class="wordmark"><b>Omni</b><span>Dose</span></span></span>';

  /* ------------------------------------------------------------------ */
  /* Demo data                                                            */
  /* ------------------------------------------------------------------ */
  const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
  function seedDevices(now) {
    const day = 86400000;
    const k = (offsetDays, hm) => dkey(new Date(now - offsetDays * day)) + '|' + hm;
    const dad = {
      id: 'dev_dad', ownerId: 'u_asim', demo: true, serial: 'OD-24A7-1193',
      name: { ar: 'جهاز الوالد', en: 'Dad’s OmniDose' },
      firmware: '1.4.2', battery: 86, wifi: { ssid: 'AlHarbi_Home', signal: -54 }, cellular: true,
      state: 'online', lastSync: now, compartmentsLoaded: 6,
      patient: { name: { ar: 'عبدالعزيز', en: 'Abdulaziz' }, age: 66, gender: 'm', phone: '+966500000002', lang: 'ar' },
      caregivers: [
        { id: 'cg1', name: { ar: 'عاصم', en: 'Asim' }, relation: 'son', phone: '+966500000001' },
        { id: 'cg2', name: { ar: 'سارة', en: 'Sara' }, relation: 'daughter', phone: '+966500000003' },
      ],
      meds: [
        { id: 'm1', name: { ar: 'ميتفورمين', en: 'Metformin' }, strength: '500 mg', pills: 1, times: ['08:00', '20:00'], days: ALL_DAYS.slice(), instr: 'with_food' },
        { id: 'm2', name: { ar: 'أملوديبين', en: 'Amlodipine' }, strength: '5 mg', pills: 1, times: ['08:00'], days: ALL_DAYS.slice(), instr: 'none' },
        { id: 'm3', name: { ar: 'أسبرين', en: 'Aspirin' }, strength: '81 mg', pills: 1, times: ['14:00'], days: ALL_DAYS.slice(), instr: 'with_food' },
        { id: 'm4', name: { ar: 'أتورفاستاتين', en: 'Atorvastatin' }, strength: '20 mg', pills: 1, times: ['20:00'], days: ALL_DAYS.slice(), instr: 'none' },
      ],
      alerts: { escalateAfter: 15, notifyPatient: true, shareTaken: true, voice: 'family', voiceOf: { ar: 'عاصم', en: 'Asim' }, volume: 80, light: true, quiet: false, quietFrom: '23:00', quietTo: '06:00' },
      ramadan: { mode: 'auto', suhoor: '04:30', iftar: '17:55' },
      log: {}, activity: [], test: null,
    };
    dad.log[k(1, '20:00')] = { status: 'late', mins: 12 };
    dad.log[k(3, '14:00')] = { status: 'missed' };
    dad.activity = [
      { at: now - 1 * day + 20 * MIN, k: 'a_dose_late', p: { t: '20:00', n: 12 }, kind: 'warn' },
      { at: now - 3 * day, k: 'a_dose_missed', p: { t: '14:00', name: { ar: 'عاصم', en: 'Asim' } }, kind: 'warn' },
    ];

    const mom = {
      id: 'dev_mom', ownerId: 'u_asim', demo: true, serial: 'OD-31C2-0457',
      name: { ar: 'جهاز الوالدة', en: 'Mom’s OmniDose' },
      firmware: '1.4.0', battery: 64, wifi: { ssid: 'Noura_Home_2.4G', signal: -67 }, cellular: true,
      state: 'online', lastSync: now - 3 * MIN, compartmentsLoaded: 2,
      patient: { name: { ar: 'نورة', en: 'Noura' }, age: 61, gender: 'f', phone: '+966500000004', lang: 'ar' },
      caregivers: [
        { id: 'cg3', name: { ar: 'عاصم', en: 'Asim' }, relation: 'son', phone: '+966500000001' },
        { id: 'cg4', name: { ar: 'عبدالعزيز', en: 'Abdulaziz' }, relation: 'spouse', phone: '+966500000002' },
      ],
      meds: [
        { id: 'm5', name: { ar: 'ليفوثيروكسين', en: 'Levothyroxine' }, strength: '50 mcg', pills: 1, times: ['06:30'], days: ALL_DAYS.slice(), instr: 'empty_stomach' },
        { id: 'm6', name: { ar: 'كالسيوم', en: 'Calcium' }, strength: '600 mg', pills: 1, times: ['13:00'], days: ALL_DAYS.slice(), instr: 'with_food' },
        { id: 'm7', name: { ar: 'فيتامين د', en: 'Vitamin D3' }, strength: '50,000 IU', pills: 1, times: ['13:00'], days: [5], instr: 'with_food' },
        { id: 'm8', name: { ar: 'أوميغا ٣', en: 'Omega-3' }, strength: '1000 mg', pills: 2, times: ['21:00'], days: ALL_DAYS.slice(), instr: 'before_sleep' },
      ],
      alerts: { escalateAfter: 15, notifyPatient: true, shareTaken: false, voice: 'standard', voiceOf: '', volume: 55, light: true, quiet: true, quietFrom: '23:00', quietTo: '06:00' },
      ramadan: { mode: 'off', suhoor: '04:30', iftar: '17:55' },
      log: {}, activity: [], test: null,
    };
    mom.log[k(2, '06:30')] = { status: 'late', mins: 9 };
    mom.activity = [{ at: now - 2 * day + 6.5 * 60 * MIN, k: 'a_dose_late', p: { t: '06:30', n: 9 }, kind: 'warn' }];
    return [dad, mom];
  }
  function seedUsers() {
    return [{
      id: 'u_asim', username: 'Asim', name: { ar: 'عاصم', en: 'Asim' }, email: 'asim@omnidose.demo',
      phone: '+966500000001', role: 'caregiver', pass: hash('123456'), demo: true,
      settings: { timeFormat: '12', sound: true, fastDemo: false }, lastDevice: 'dev_dad',
    }];
  }
  function freshDB() { return { v: 2, users: seedUsers(), devices: seedDevices(Date.now()) }; }

  const db = {
    load() {
      let data = null;
      try { data = JSON.parse(store.get(KEY_DB) || 'null'); } catch (e) { data = null; }
      if (!data || data.v !== 2) data = freshDB();
      if (!data.users.some((u) => u.id === 'u_asim')) { // demo user is always available
        data.users.push(seedUsers()[0]);
        seedDevices(Date.now()).forEach((d) => { if (!data.devices.some((x) => x.id === d.id)) data.devices.push(d); });
      }
      S.db = data;
    },
    save() { if (CLOUD) { if (S.user) cloudSaveSoon(); return; } store.set(KEY_DB, JSON.stringify(S.db)); },
    reset() { store.del(KEY_DB); S.db = freshDB(); db.save(); },
    myDevices() { return S.user ? S.db.devices.filter((d) => d.ownerId === S.user.id) : []; },
  };
  const curDevice = () => db.myDevices().find((d) => d.id === S.deviceId) || db.myDevices()[0] || null;


  /* ------------------------------------------------------------------ */
  /* Cloud (Supabase): accounts, devices, alert tests                     */
  /* ------------------------------------------------------------------ */
  const CLOUD = !!(window.supabase && window.supabase.createClient && CONFIG.supabaseUrl && CONFIG.supabaseKey);
  const sb = CLOUD ? window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey) : null;
  const saved = { devices: {}, profile: '' };
  const devJSON = (d) => { const c = Object.assign({}, d); delete c.test; delete c.ownerId; return JSON.stringify(c); };
  const profJSON = (u) => JSON.stringify([u.name, u.phone, u.settings, u.lastDevice]);
  let saveTimer = null, saveChain = Promise.resolve();

  async function callFn(action, body) {
    const { data } = await sb.auth.getSession();
    const headers = { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey };
    if (data && data.session) headers.Authorization = 'Bearer ' + data.session.access_token;
    const res = await fetch(CONFIG.supabaseUrl + '/functions/v1/' + CONFIG.functionName, { method: 'POST', headers, body: JSON.stringify(Object.assign({ action }, body || {})) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || out.message || ('HTTP ' + res.status));
    return out;
  }
  function markSaved() {
    saved.devices = {};
    db.myDevices().forEach((d) => { saved.devices[d.id] = devJSON(d); });
    saved.profile = S.user ? profJSON(S.user) : '';
  }
  function cloudSaveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(cloudSaveNow, 500); }
  function cloudSaveNow() { clearTimeout(saveTimer); saveChain = saveChain.then(cloudSaveRun); return saveChain; }
  async function cloudSaveRun() {
    if (!S.user || !S.user.cloud) return;
    const u = S.user; const mine = db.myDevices();
    try {
      const snaps = {}; mine.forEach((d) => { snaps[d.id] = devJSON(d); });
      const ups = mine.filter((d) => saved.devices[d.id] !== snaps[d.id]);
      const gone = Object.keys(saved.devices).filter((id) => !snaps[id]);
      if (ups.length) {
        const { error } = await sb.from('devices').upsert(ups.map((d) => ({ id: d.id, owner_id: u.id, serial: d.serial, data: JSON.parse(snaps[d.id]), updated_at: new Date().toISOString() })));
        if (error) throw error;
        ups.forEach((d) => { saved.devices[d.id] = snaps[d.id]; });
      }
      for (const id of gone) {
        const { error } = await sb.from('devices').delete().eq('id', id);
        if (error) throw error;
        delete saved.devices[id];
      }
      const pj = profJSON(u);
      if (pj !== saved.profile) {
        const { error } = await sb.from('profiles').update({ name: L(u.name), phone: u.phone, settings: u.settings, last_device: u.lastDevice }).eq('id', u.id);
        if (error) throw error;
        saved.profile = pj;
      }
    } catch (e) { console.error(e); toast(t('tSaveFail'), 'warn'); }
  }
  function rowToTest(r) {
    const p = r.payload || {};
    return {
      id: r.id, status: r.status === 'escalating' ? 'waiting' : r.status, fast: !!p.fast,
      startedAt: Date.parse(r.started_at), dueAt: Date.parse(r.due_at), minutes: p.minutes || 15,
      slotTime: p.slotTime || '00:00', meds: p.meds || [], caregiverName: r.caregiver ? r.caregiver.name : '',
      takenAt: r.taken_at ? Date.parse(r.taken_at) : null, escalatedAt: r.escalated_at ? Date.parse(r.escalated_at) : null,
      messages: (r.messages || []).map((m) => Object.assign({}, m, { at: Date.parse(m.at) })),
    };
  }
  // Applies a fresh server row to the device; logs what changed. Returns true if the view should update.
  function applyTestRow(dev, row) {
    if (!row) return false;
    const prev = dev.test; const next = rowToTest(row);
    const same = prev && prev.id === next.id;
    if (same) { next.tickSent = prev.tickSent; next.lastPoll = prev.lastPoll; }
    dev.test = next;
    if (same && prev.status === 'waiting' && next.status === 'escalated') {
      logAct(dev, 'a_escalated', { n: next.minutes, name: next.caregiverName }, 'warn');
      toast(t('tEscalated', { name: L(next.caregiverName) }), 'warn'); db.save();
    }
    if (same && prev.status === 'waiting' && next.status === 'taken') {
      logAct(dev, 'a_taken', { name: dev.patient.name, t: next.slotTime }, 'ok');
      if (next.messages.some((m) => m.kind === 'caregiver_taken')) logAct(dev, 'a_shared', { name: next.caregiverName }, 'wa');
      toast(t('tTaken')); db.save();
    }
    const sig = (x) => x.status + '|' + x.messages.map((m) => m.state + (m.delivery || '')).join(',');
    return !same || sig(prev) !== sig(next);
  }
  async function pollRecent() {
    const ids = db.myDevices().map((d) => d.id); if (!ids.length) return;
    const since = new Date(Date.now() - 30 * MIN).toISOString();
    const { data, error } = await sb.from('alert_tests').select('*').in('device_id', ids).gte('started_at', since).order('started_at', { ascending: false });
    if (error || !data) return;
    let changed = false; const done = new Set();
    data.forEach((r) => {
      if (done.has(r.device_id)) return; done.add(r.device_id); // newest test per device only
      const d = S.db.devices.find((x) => x.id === r.device_id); if (!d) return;
      if (r.status === 'cancelled') { if (d.test && d.test.id === r.id) { d.test = null; changed = true; } return; }
      if (d.test && d.test.id !== r.id && d.test.startedAt > Date.parse(r.started_at)) return;
      if (applyTestRow(d, r)) changed = true;
      onTestEvent(d);
    });
    if (changed) safeRender();
  }
  async function refreshTest(dev) {
    const id = dev.test && dev.test.id; if (!id) return;
    const { data, error } = await sb.from('alert_tests').select('*').eq('id', id).maybeSingle();
    if (error || !data || !dev.test || dev.test.id !== id) return;
    if (applyTestRow(dev, data)) safeRender();
  }
  function safeRender() {
    const typing = document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if (!S.modal && !typing) render();
  }
  function seedDemo(reset) {
    return callFn('seed-demo', { reset: !!reset, devices: seedDevices(Date.now()).map((d) => JSON.parse(devJSON(d))) });
  }
  async function cloudLoadUser(authUser) {
    const { data: prof, error } = await sb.from('profiles').select('*').eq('id', authUser.id).single();
    if (error || !prof) throw error || new Error('Profile not found');
    const u = {
      id: prof.id, username: prof.username, name: prof.name || prof.username, email: authUser.email, phone: prof.phone || '',
      role: prof.role || 'caregiver', lastDevice: prof.last_device, cloud: true, demo: String(prof.username).toLowerCase() === 'asim',
      settings: Object.assign({ timeFormat: '12', sound: true, fastDemo: false }, prof.settings || {}),
    };
    const load = () => sb.from('devices').select('*').eq('owner_id', u.id).order('serial');
    let { data: rows, error: e2 } = await load();
    if (e2) throw e2;
    if (u.demo && !rows.length) { await seedDemo(false); ({ data: rows } = await load()); rows = rows || []; }
    S.db = { v: 2, users: [u], devices: rows.map((r) => Object.assign({}, r.data, { id: r.id, ownerId: r.owner_id, serial: r.serial, test: null })) };
    if (rows.length) {
      const since = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
      const { data: tests } = await sb.from('alert_tests').select('*').in('device_id', rows.map((r) => r.id)).gte('started_at', since).order('started_at', { ascending: false });
      (tests || []).forEach((r) => { const d = S.db.devices.find((x) => x.id === r.device_id); if (d && !d.test && r.status !== 'cancelled') d.test = rowToTest(r); });
    }
    S.user = u; markSaved();
    return u;
  }
  async function cloudLogin(id, pass) {
    let email = id;
    if (!id.includes('@')) {
      const r = await sb.rpc('email_for_username', { uname: id });
      if (r.error) throw r.error;
      email = r.data;
      if (!email && id.toLowerCase() === 'asim') { await seedDemo(false); email = (await sb.rpc('email_for_username', { uname: id })).data; }
    }
    if (!email) return null;
    const { data, error } = await sb.auth.signInWithPassword({ email, password: pass });
    if (error) { if (/invalid|credentials/i.test(error.message)) return null; throw error; }
    return data.user;
  }
  // Re-render a form without losing what the person typed.
  function rerenderKeep(form) {
    const vals = {};
    if (form) Array.from(form.elements).forEach((el) => { if (el.name && el.type !== 'checkbox' && el.type !== 'radio') vals[el.name] = el.value; });
    render();
    const f = form && $('form[data-form="' + form.dataset.form + '"]');
    if (f) Object.keys(vals).forEach((k) => { const el = f.elements[k]; if (el && !el.length) el.value = vals[k]; });
  }
  function busyBtn(form, on) {
    const b = form && form.querySelector('[type=submit]'); if (!b) return;
    if (on) { b.disabled = true; b.dataset.label = b.textContent; b.textContent = t('loading'); } else { b.disabled = false; if (b.dataset.label) b.textContent = b.dataset.label; }
  }

  /* ------------------------------------------------------------------ */
  /* Schedule engine                                                      */
  /* ------------------------------------------------------------------ */
  function slotsForDay(dev, dayTs) {
    const base = startOfDay(dayTs);
    const dow = base.getDay();
    const map = new Map();
    dev.meds.forEach((m) => {
      if (!m.days.includes(dow)) return;
      m.times.forEach((tm) => { if (!map.has(tm)) map.set(tm, []); map.get(tm).push(m); });
    });
    return Array.from(map.keys()).sort().map((tm) => {
      const [h, mi] = tm.split(':').map(Number);
      const d = new Date(base); d.setHours(h, mi, 0, 0);
      return { time: tm, meds: map.get(tm), ts: d.getTime(), key: dkey(d) + '|' + tm };
    });
  }
  function slotStatus(dev, slot, now) {
    const rec = dev.log[slot.key];
    if (rec) return rec.status;
    if (slot.ts > now) return 'upcoming';
    if (now - slot.ts < dev.alerts.escalateAfter * MIN) return 'due';
    return dev.demo ? 'taken' : 'nodata';
  }
  function upcomingSlots(dev, now, max, days = 8) {
    const out = [];
    for (let i = 0; i < days && out.length < max; i++) {
      slotsForDay(dev, now + i * 86400000).forEach((s) => { if (s.ts > now && out.length < max) out.push(s); });
    }
    return out;
  }
  function heroSlot(dev, now) {
    const due = slotsForDay(dev, now).filter((s) => slotStatus(dev, s, now) === 'due');
    if (due.length) return { slot: due[due.length - 1], due: true };
    const next = upcomingSlots(dev, now, 1)[0];
    return next ? { slot: next, due: false } : null;
  }
  function adherence(dev, now) {
    let ok = 0, all = 0;
    for (let i = 0; i < 7; i++) {
      slotsForDay(dev, now - i * 86400000).forEach((s) => {
        const st = slotStatus(dev, s, now);
        if (st === 'upcoming' || st === 'due' || st === 'nodata') return;
        all++; if (st === 'taken') ok++;
      });
    }
    return { ok, all, pct: all ? Math.round((ok / all) * 100) : 0 };
  }
  function refillInfo(dev, now) {
    const loaded = dev.compartmentsLoaded;
    const list = upcomingSlots(dev, now, Math.max(loaded, 1), 14);
    const last = loaded > 0 ? list[loaded - 1] : null;
    return { loaded, low: loaded <= 2, by: last ? last.ts : now };
  }
  const iso = (v) => '\u2068' + v + '\u2069'; // keeps Latin units ("500 mg") readable inside Arabic text
  const medsText = (meds, lang, sep) => meds.map((m) => L(m.name, lang) + ' ' + iso(m.strength)).join(sep || ((lang || S.lang) === 'ar' ? '، ' : ', '));

  /* ------------------------------------------------------------------ */
  /* Activity + toasts                                                    */
  /* ------------------------------------------------------------------ */
  function logAct(dev, k, p, kind) {
    dev.activity.unshift({ at: Date.now(), k, p: p || {}, kind: kind || '' });
    dev.activity = dev.activity.slice(0, 20);
  }
  function toast(msg, kind) {
    const box = $('#toast');
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    el.setAttribute('role', 'status');
    el.innerHTML = ic(kind === 'warn' ? 'alert' : 'check') + '<span>' + esc(msg) + '</span>';
    box.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }
  // ---- Sound: one shared AudioContext, unlocked by the first tap (browsers require a gesture).
  let actx = null, loopTimer = null;
  function audio() {
    try {
      if (!actx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; actx = new C(); }
      if (actx.state === 'suspended') actx.resume();
      return actx;
    } catch (e) { return null; }
  }
  document.addEventListener('pointerdown', () => { audio(); }, { capture: true });
  function tone(freqs, step, len, vol) {
    if (!S.user || !S.user.settings.sound) return;
    const ctx = audio(); if (!ctx) return;
    try {
      freqs.forEach((f, i) => {
        const at = ctx.currentTime + 0.02 + i * step;
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(vol, at + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, at + len);
        o.connect(g); g.connect(ctx.destination); o.start(at); o.stop(at + len + 0.02);
      });
    } catch (e) { /* audio unavailable */ }
  }
  const SOUNDS = {
    gentle: () => tone([660, 880], 0.18, 0.3, 0.1),
    patient: () => tone([523, 659, 784, 1047, 784, 1047], 0.2, 0.32, 0.22),
    urgent: () => tone([988, 740, 988, 740, 988, 740], 0.15, 0.13, 0.3),
  };
  const chime = () => SOUNDS.gentle();
  function alarm(kind) {
    stopAlarm();
    SOUNDS[kind]();
    loopTimer = setInterval(() => SOUNDS[kind](), kind === 'urgent' ? 1600 : 2800);
    try { if (navigator.vibrate) navigator.vibrate(kind === 'urgent' ? [500, 150, 500, 150, 500] : [300, 200, 300]); } catch (e) { /* no vibration */ }
  }
  function stopAlarm() { clearInterval(loopTimer); loopTimer = null; }
  function notify(title, body) {
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification(title, { body, icon: 'assets/omnidose-device.jpg', tag: 'omnidose', renotify: true, requireInteraction: true });
      }
    } catch (e) { /* notifications unavailable */ }
  }

  // ---- Which alerts this screen shows: the patient's screen, the caregiver's phone, or both (demo on one device).
  S.role = store.get('omnidose.role') || 'both';
  function markSeen(key) {
    let seen = [];
    try { seen = JSON.parse(store.get('omnidose.seen') || '[]'); } catch (e) { seen = []; }
    if (seen.includes(key)) return false;
    seen.push(key); store.set('omnidose.seen', JSON.stringify(seen.slice(-60)));
    return true;
  }
  // Called whenever a device's test changes (locally, after a server reply, or from polling).
  function onTestEvent(dev) {
    const tst = dev.test; if (!tst) return;
    const now = Date.now();
    const showPatient = S.role !== 'caregiver', showCaregiver = S.role !== 'patient';
    if (tst.status === 'waiting' && now - tst.startedAt < 10 * MIN && markSeen(tst.id + ':start') && showPatient) {
      showAlert('patient', dev);
      notify(t('alertPatientTitle', null, dev.patient.lang), medsText(tst.meds, dev.patient.lang));
    }
    if (tst.status === 'escalated' && now - (tst.escalatedAt || now) < 10 * MIN && markSeen(tst.id + ':esc') && showCaregiver) {
      showAlert('caregiver', dev);
      notify(t(dev.patient.gender === 'f' ? 'alertCgTitle_f' : 'alertCgTitle', { patient: L(dev.patient.name), t: fmtHM(tst.slotTime) }), t('alertCgSub', { n: num(tst.minutes) }));
    }
    if (tst.status === 'taken' && markSeen(tst.id + ':taken')) {
      if (S.alert && S.alert.testId === tst.id) closeAlert();
      if (showCaregiver && !showPatient) { chime(); notify(t(dev.patient.gender === 'f' ? 'tTakenCg_f' : 'tTakenCg', { patient: L(dev.patient.name), t: fmtHM(tst.slotTime) }), ''); toast(t(dev.patient.gender === 'f' ? 'tTakenCg_f' : 'tTakenCg', { patient: L(dev.patient.name), t: fmtHM(tst.slotTime) })); }
    }
  }
  function showAlert(type, dev) {
    S.alert = { type, devId: dev.id, testId: dev.test.id };
    alarm(type === 'patient' ? 'patient' : 'urgent');
    render();
  }
  function closeAlert() { stopAlarm(); S.alert = null; render(); }

  /* ------------------------------------------------------------------ */
  /* WhatsApp + test escalation                                           */
  /* ------------------------------------------------------------------ */
  // Message texts are written here (in the right language) and sent by the server.
  function testTexts(dev, slotTime, meds) {
    const pl = dev.patient.lang || 'ar';
    const female = dev.patient.gender === 'f';
    const medsList = meds.length ? meds.map((m) => '• ' + L(m.name, pl) + ' ' + iso(m.strength)).join('\n') : t('yourMeds', null, pl);
    const medsInline = meds.length ? meds.map((m) => L(m.name) + ' ' + iso(m.strength)).join(S.lang === 'ar' ? '، ' : ', ') : t('yourMeds');
    return {
      patient: t('waPatient', { name: L(dev.patient.name, pl), t: fmtHM(slotTime, pl), meds: medsList }, pl),
      escalate: t(female ? 'waCaregiver_f' : 'waCaregiver_m', { patient: L(dev.patient.name), t: fmtHM(slotTime), meds: medsInline, n: dev.alerts.escalateAfter }),
    };
  }
  const takenText = (dev, tst) => t(dev.patient.gender === 'f' ? 'waTaken_f' : 'waTaken_m', { patient: L(dev.patient.name), t: fmtHM(tst.slotTime), at: fmtTs(Date.now()) });

  // Local (offline demo) sender: records the message without sending it.
  function sendLocal(dev, msg) {
    const rec = Object.assign({ id: uid('msg'), at: Date.now(), state: 'simulated' }, msg);
    dev.test.messages.push(rec);
    return rec;
  }
  function testSlot(dev, now) {
    const h = heroSlot(dev, now);
    return h ? h.slot : null;
  }
  async function startTest(dev) {
    if (dev.test && dev.test.status === 'waiting') { toast(t('tTestRunning'), 'warn'); return; }
    const cg = dev.caregivers[0];
    if (!cg) { toast(t('noCaregiver'), 'warn'); return; }
    const now = Date.now();
    const slot = testSlot(dev, now);
    const fast = !!S.user.settings.fastDemo;
    const slotTime = slot ? slot.time : pad(new Date(now).getHours()) + ':' + pad(new Date(now).getMinutes());
    const meds = slot ? slot.meds.map((m) => ({ name: m.name, strength: m.strength })) : [];
    const texts = testTexts(dev, slotTime, meds);

    if (CLOUD) {
      if (S.busy) return;
      S.busy = 'test'; render();
      try {
        await cloudSaveNow(); // the server reads the phone numbers from the saved device
        const res = await callFn('start', { deviceId: dev.id, minutes: dev.alerts.escalateAfter, fast, slotTime, meds, texts });
        dev.test = rowToTest(res.test);
        logAct(dev, 'a_test_started', { name: dev.patient.name }, 'wa');
        db.save();
        toast(t('tTestSent', { name: L(dev.patient.name) }));
      } catch (e) { toast(t('tServerFail') + ' ' + e.message, 'warn'); }
      S.busy = null; render(); onTestEvent(dev);
      return;
    }

    dev.test = {
      id: uid('test'), status: 'waiting', fast, startedAt: now, dueAt: now + dev.alerts.escalateAfter * (fast ? 1000 : MIN),
      minutes: dev.alerts.escalateAfter, slotTime, meds, messages: [], escalateText: texts.escalate,
    };
    sendLocal(dev, { to: dev.patient.phone, name: dev.patient.name, kind: 'patient_reminder', text: texts.patient });
    logAct(dev, 'a_test_started', { name: dev.patient.name }, 'wa');
    db.save();
    toast(t('tTestSent', { name: L(dev.patient.name) }));
    render(); onTestEvent(dev);
  }
  async function drawerOpened(dev) {
    const tst = dev.test; if (!tst || tst.status !== 'waiting') return;
    const cg = dev.caregivers[0];
    if (CLOUD) {
      if (S.busy) return;
      S.busy = 'drawer'; render();
      try {
        const res = await callFn('drawer', { testId: tst.id, text: takenText(dev, tst) });
        applyTestRow(dev, res.test);
      } catch (e) { toast(t('tServerFail') + ' ' + e.message, 'warn'); }
      S.busy = null; render(); onTestEvent(dev);
      return;
    }
    tst.status = 'taken'; tst.takenAt = Date.now();
    logAct(dev, 'a_taken', { name: dev.patient.name, t: tst.slotTime }, 'ok');
    if (dev.alerts.shareTaken && cg) {
      sendLocal(dev, { to: cg.phone, name: cg.name, kind: 'caregiver_taken', text: takenText(dev, tst) });
      logAct(dev, 'a_shared', { name: cg.name }, 'wa');
    }
    db.save(); toast(t('tTaken')); render(); onTestEvent(dev);
  }
  async function cancelTest(dev) {
    const tst = dev.test; if (!tst) return;
    if (CLOUD && tst.status === 'waiting') {
      try { await callFn('cancel', { testId: tst.id }); } catch (e) { toast(t('tServerFail') + ' ' + e.message, 'warn'); }
    }
    dev.test = null; logAct(dev, 'a_cancel', {}); db.save(); render();
  }
  function escalateLocal(dev) {
    const tst = dev.test; const cg = dev.caregivers[0];
    tst.status = 'escalated'; tst.escalatedAt = Math.max(tst.dueAt, Math.min(Date.now(), tst.dueAt + 5000));
    tst.caregiverName = cg ? cg.name : '';
    if (cg) {
      sendLocal(dev, { to: cg.phone, name: cg.name, kind: 'caregiver_escalation', text: tst.escalateText || testTexts(dev, tst.slotTime, tst.meds).escalate });
      logAct(dev, 'a_escalated', { n: tst.minutes, name: cg.name }, 'warn');
    }
    db.save();
    if (S.user && dev.ownerId === S.user.id) { toast(t('tEscalated', { name: L(tst.caregiverName) }), 'warn'); onTestEvent(dev); }
  }
  // Called every second. Returns true when something changed and the page should redraw.
  function checkTests() {
    if (!S.db) return false;
    const now = Date.now(); let changed = false;
    if (!CLOUD) {
      S.db.devices.forEach((d) => { if (d.test && d.test.status === 'waiting' && now >= d.test.dueAt) { escalateLocal(d); changed = true; } });
      return changed;
    }
    if (!S.user) return false;
    db.myDevices().forEach((d) => {
      const tst = d.test;
      // Time is up: ask the server to escalate now (the minute job is the backup when no page is open).
      if (tst && tst.status === 'waiting' && now >= tst.dueAt && !tst.tickSent && !tst.syncing) {
        tst.tickSent = true; tst.syncing = true;
        callFn('tick').catch(() => {}).then(() => refreshTest(d)).finally(() => { tst.syncing = false; onTestEvent(d); });
      }
    });
    // Every 4 s: pick up tests started or changed on another phone or computer.
    if (now - (S.lastPoll || 0) > 4000 && !S.polling) {
      S.lastPoll = now; S.polling = true;
      pollRecent().catch(() => {}).finally(() => { S.polling = false; });
    }
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* Views: auth                                                          */
  /* ------------------------------------------------------------------ */
  const langBtn = () => '<button class="lang-btn" data-act="lang" aria-label="Language">' + ic('globe', 'ic-sm') + (S.lang === 'ar' ? 'English' : 'العربية') + '</button>';
  const passField = (name, label, auto) => '<label class="field"><span>' + label + '</span><div class="pass-wrap"><input class="input" type="password" name="' + name + '" autocomplete="' + auto + '" required minlength="1"><button type="button" data-act="peek" aria-label="Show password">' + ic('eye', 'ic-sm') + '</button></div></label>';
  const errBox = (m) => (m ? '<div class="err" role="alert">' + esc(m) + '</div>' : '');

  function authHero() {
    return '<aside class="auth-hero on-dark">' + brand(40) +
      '<h1>' + esc(t('tagline')) + '</h1><p>' + esc(t('heroText')) + '</p>' +
      '<ul class="auth-points">' + ['hp1', 'hp2', 'hp3', 'hp4'].map((k) => '<li><span class="dot">' + ic('check', 'ic-sm') + '</span>' + esc(t(k)) + '</li>').join('') + '</ul>' +
      '<img class="auth-device" src="assets/omnidose-device.jpg" alt="OmniDose" width="240" height="307">' +
      '</aside>';
  }
  function viewLogin() {
    return '<div class="auth">' + authHero() + '<main class="auth-main"><div class="auth-top">' + brand(32) + langBtn() + '</div>' +
      '<form class="auth-card" data-form="login" novalidate>' +
      '<h2>' + esc(t('loginTitle')) + '</h2><p>' + esc(t('loginSub')) + '</p>' + errBox(S.authError) +
      '<label class="field"><span>' + esc(t('usernameOrEmail')) + '</span><input class="input" name="login" autocomplete="username" required></label>' +
      passField('pass', esc(t('password')), 'current-password') +
      '<button class="btn btn-primary btn-block" type="submit">' + esc(t('signIn')) + '</button>' +
      '<div class="demo-box"><span>' + esc(t('demoBox')) + ' <b class="ltr">Asim</b> / <b class="ltr">123456</b></span><button type="button" class="btn btn-soft btn-sm" data-act="demoFill">' + esc(t('demoFill')) + '</button></div>' +
      '<p class="auth-switch">' + esc(t('noAccount')) + '<button type="button" data-act="authView" data-v="register">' + esc(t('createAccount')) + '</button></p>' +
      '<p class="fine">' + ic('shield', 'ic-sm') + esc(t(CLOUD ? 'authNoteCloud' : 'authNote')) + '</p>' +
      '</form></main></div>';
  }
  function viewRegister() {
    return '<div class="auth">' + authHero() + '<main class="auth-main"><div class="auth-top">' + brand(32) + langBtn() + '</div>' +
      '<form class="auth-card" data-form="register" novalidate>' +
      '<h2>' + esc(t('registerTitle')) + '</h2><p>' + esc(t('registerSub')) + '</p>' + errBox(S.authError) +
      '<label class="field"><span>' + esc(t('fullName')) + '</span><input class="input" name="name" autocomplete="name" required></label>' +
      '<div class="grid-2"><label class="field"><span>' + esc(t('username')) + '</span><input class="input mono" name="username" autocomplete="username" required></label>' +
      '<label class="field"><span>' + esc(t('email')) + '</span><input class="input mono" type="email" name="email" autocomplete="email" required></label></div>' +
      '<label class="field"><span>' + esc(t('phoneWa')) + '</span><input class="input" type="tel" name="phone" placeholder="+9665XXXXXXXX" autocomplete="tel" required><small>' + esc(t('phoneHint')) + '</small></label>' +
      '<div class="grid-2">' + passField('pass', esc(t('password')), 'new-password') + passField('pass2', esc(t('confirmPassword')), 'new-password') + '</div>' +
      '<label class="field"><span>' + esc(t('iAm')) + '</span><select class="select" name="role"><option value="caregiver">' + esc(t('roleCaregiver')) + '</option><option value="patient">' + esc(t('rolePatient')) + '</option></select></label>' +
      '<label class="check"><input type="checkbox" name="agree" value="1"><span>' + esc(t('agree')) + '</span></label>' +
      '<button class="btn btn-primary btn-block" type="submit">' + esc(t('createAccount')) + '</button>' +
      '<p class="auth-switch">' + esc(t('haveAccount')) + '<button type="button" data-act="authView" data-v="login">' + esc(t('signIn')) + '</button></p>' +
      '<p class="fine">' + ic('shield', 'ic-sm') + esc(t(CLOUD ? 'authNoteCloud' : 'authNote')) + '</p>' +
      '</form></main></div>';
  }

  /* ------------------------------------------------------------------ */
  /* Views: shell                                                         */
  /* ------------------------------------------------------------------ */
  function stateLabel(dev) { return dev.state === 'restarting' ? t('restarting') : dev.state === 'online' ? t('online') : t('offline'); }
  function deviceSwitcher() {
    const devs = db.myDevices(); const cur = curDevice();
    if (!cur) return '<button class="btn btn-soft btn-sm" data-act="modal" data-m="pair">' + ic('plus', 'ic-sm') + esc(t('addDevice')) + '</button>';
    const pop = S.menuOpen ? '<div class="dev-pop" role="menu"><h4>' + esc(t('devicesH')) + '</h4>' +
      devs.map((d) => '<button class="dev-opt' + (d.id === cur.id ? ' on' : '') + '" role="menuitem" data-act="switchDev" data-id="' + d.id + '">' +
        '<span class="dev-ico">' + ic('box', 'ic-sm') + '<i class="st' + (d.state === 'online' ? '' : ' off') + '"></i></span>' +
        '<span class="txt"><b>' + esc(L(d.name)) + '</b><small>' + esc(t('patientOf', { name: L(d.patient.name) })) + ' · <span class="ltr">' + esc(d.serial) + '</span></small></span>' +
        (d.id === cur.id ? '<span class="tick">' + ic('check', 'ic-sm') + '</span>' : '') + '</button>').join('') +
      '<hr><button class="dev-opt" data-act="modal" data-m="pair"><span class="dev-ico">' + ic('plus', 'ic-sm') + '</span><span class="txt"><b>' + esc(t('addDevice')) + '</b></span></button></div>' : '';
    return '<div class="devmenu"><button class="dev-trigger" data-act="menu" aria-haspopup="menu" aria-expanded="' + S.menuOpen + '" title="' + esc(t('switchDevice')) + '">' +
      '<span class="dev-ico">' + ic('box', 'ic-sm') + '<i class="st' + (cur.state === 'online' ? '' : ' off') + '"></i></span>' +
      '<span class="txt"><b>' + esc(L(cur.name)) + '</b><small>' + esc(t('patientOf', { name: L(cur.patient.name) })) + '</small></span>' + ic('chev', 'ic-sm') +
      '</button>' + pop + '</div>';
  }
  const TABS = [['home', 'home', 'tabHome'], ['device', 'sliders', 'tabDevice'], ['account', 'user', 'tabAccount']];
  function viewShell() {
    const body = S.tab === 'device' ? viewDevice() : S.tab === 'account' ? viewAccount() : viewHome();
    return '<header class="topbar"><div class="topbar-in">' +
      '<div class="tb-start">' + deviceSwitcher() + '</div>' +
      '<div class="tb-center">' + brand(30) + '</div>' +
      '<div class="tb-end">' + langBtn() + '<button class="avatar" data-act="tab" data-tab="account" aria-label="' + esc(t('tabAccount')) + '">' + esc(initials(L(S.user.name, 'en'))) + '</button></div>' +
      '</div><nav class="tabs" aria-label="Main">' + TABS.map(([k, i, l]) => '<button class="tab' + (S.tab === k ? ' on' : '') + '" data-act="tab" data-tab="' + k + '"' + (S.tab === k ? ' aria-current="page"' : '') + '>' + ic(i, 'ic-sm') + esc(t(l)) + '</button>').join('') + '</nav></header>' +
      '<main class="page" id="main">' + body + '<p class="foot">' + esc(t('footer')) + '</p></main>' +
      '<nav class="bottomnav" aria-label="Main">' + TABS.map(([k, i, l]) => '<button class="' + (S.tab === k ? 'on' : '') + '" data-act="tab" data-tab="' + k + '">' + ic(i) + esc(t(l)) + '</button>').join('') + '</nav>' +
      viewModal() + viewAlert();
  }

  /* ------------------------------------------------------------------ */
  /* Views: dashboard                                                     */
  /* ------------------------------------------------------------------ */
  const ST_ICON = { taken: 'check', late: 'clock', missed: 'x', due: 'bell', upcoming: 'clock', nodata: 'info' };
  function viewHome() {
    const dev = curDevice(); const now = Date.now();
    const hour = new Date().getHours();
    const greet = '<div class="greet"><h1>' + esc(t(hour < 12 ? 'greetMorning' : 'greetEvening', { name: L(S.user.name) })) + '</h1>' +
      (dev ? '<p>' + esc(t('greetSub', { patient: L(dev.patient.name), device: L(dev.name) })) + '</p>' : '') + '</div>';
    if (!dev) {
      return greet + '<div class="hero"><div class="hero-empty"><span class="hero-label">' + ic('box', 'ic-sm') + esc(t('noDevice')) + '</span><p>' + esc(t('noDeviceSub')) + '</p>' +
        '<button class="btn btn-mint" data-act="modal" data-m="pair">' + ic('plus', 'ic-sm') + esc(t('addDevice')) + '</button></div></div>';
    }
    return greet + '<div class="home"><div class="col">' + heroCard(dev, now) + todayCard(dev, now) + upcomingCard(dev, now) + '</div>' +
      '<div class="col">' + testCard(dev, now) + statusCard(dev, now) + activityCard(dev) + '</div></div>';
  }
  function ramadanNote(dev) {
    if (dev.ramadan.mode === 'off') return '';
    const p = { s: fmtHM(dev.ramadan.suhoor), i: fmtHM(dev.ramadan.iftar) };
    return '<span>' + ic('moon', 'ic-sm') + esc(t(dev.ramadan.mode === 'on' ? 'ramadanOn' : 'ramadanAuto', p)) + '</span>';
  }
  function heroCard(dev, now) {
    const h = heroSlot(dev, now);
    if (!h) {
      return '<section class="hero o1" aria-label="' + esc(t('nextDose')) + '"><div class="hero-empty"><span class="hero-label">' + ic('calendar', 'ic-sm') + esc(t('noSchedule')) + '</span><p>' + esc(t('noScheduleSub')) + '</p>' +
        '<button class="btn btn-mint" data-act="tab" data-tab="device">' + esc(t('goSchedule')) + '</button></div></section>';
    }
    const s = h.slot;
    const chip = h.due ? '<span class="hero-chip due">' + ic('bell', 'ic-sm') + esc(t('dueNow')) + '</span>'
      : '<span class="hero-chip">' + ic('clock', 'ic-sm') + '<span data-until="' + s.ts + '">' + esc(t('inDur', { d: dur(s.ts - now) })) + '</span></span>';
    const meds = s.meds.map((m) => '<div class="hero-med"><span class="pill">' + ic('pill', 'ic-sm') + '</span><div><b>' + esc(L(m.name)) + ' <span class="ltr">' + esc(m.strength) + '</span></b>' +
      (m.instr && m.instr !== 'none' ? '<small>' + esc(t('i_' + m.instr)) + '</small>' : '') + '</div><span class="qty">' + esc(pillsLabel(m.pills)) + '</span></div>').join('');
    return '<section class="hero o1" aria-label="' + esc(t('nextDose')) + '">' +
      '<div class="hero-top"><span class="hero-label">' + ic('pill', 'ic-sm') + esc(t('nextDose')) + '</span>' + chip + '</div>' +
      '<div class="hero-time">' + esc(fmtTs(s.ts)) + '</div><div class="hero-day">' + esc(dayLabel(s.ts)) + ' · ' + esc(L(dev.patient.name)) + '</div>' +
      '<div class="hero-meds">' + meds + '</div>' +
      '<div class="hero-foot"><span>' + ic(h.due ? 'drawer' : 'lock', 'ic-sm') + esc(t(h.due ? 'waitingDrawer' : 'lockedUntil')) + '</span>' + ramadanNote(dev) + '</div>' +
      '</section>';
  }
  function todayCard(dev, now) {
    const slots = slotsForDay(dev, now);
    if (!slots.length) return '';
    const done = slots.filter((s) => ['taken', 'late'].includes(slotStatus(dev, s, now))).length;
    const pct = Math.round((done / slots.length) * 100);
    return '<section class="card mt"><div class="card-h"><h2>' + ic('calendar') + esc(t('today')) + '</h2><span class="badge mint">' + esc(t('todayProgress', { a: num(done), b: num(slots.length) })) + '</span></div>' +
      '<div class="progress" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + pct + '%"></i></div>' +
      '<div class="today-strip">' + slots.map((s) => { const st = slotStatus(dev, s, now); return '<div class="slot-chip ' + st + '"><b>' + esc(fmtTs(s.ts)) + '</b><small>' + ic(ST_ICON[st], 'ic-sm') + esc(t('st_' + st)) + '</small></div>'; }).join('') + '</div></section>';
  }
  function upcomingCard(dev, now) {
    const list = upcomingSlots(dev, now, 9, 4);
    if (!list.length) return '';
    const groups = [];
    list.forEach((s) => { const k = dkey(new Date(s.ts)); let g = groups.find((x) => x.k === k); if (!g) { g = { k, ts: s.ts, items: [] }; groups.push(g); } g.items.push(s); });
    return '<section class="card mt"><div class="card-h"><h2>' + ic('clock') + esc(t('upcoming')) + '</h2></div>' +
      groups.map((g) => '<div class="day-group"><div class="day-h">' + esc(dayLabel(g.ts)) + '</div>' + g.items.map((s) => {
        const pills = s.meds.reduce((a, m) => a + m.pills, 0);
        return '<div class="up-row"><span class="up-time">' + esc(fmtTs(s.ts)) + '</span><div class="up-meds"><b>' + esc(medsText(s.meds)) + '</b><small>' + esc(pillsLabel(pills)) +
          (s.meds.some((m) => m.instr && m.instr !== 'none') ? ' · ' + esc(s.meds.filter((m) => m.instr && m.instr !== 'none').map((m) => t('i_' + m.instr)).filter((v, i, a) => a.indexOf(v) === i).join('، ')) : '') +
          '</small></div><span class="badge grey">' + esc(t('st_upcoming')) + '</span></div>';
      }).join('') + '</div>').join('') + '</section>';
  }
  function statusCard(dev, now) {
    const a = adherence(dev, now); const r = refillInfo(dev, now);
    const syncAgo = Math.round((now - dev.lastSync) / MIN);
    const sig = dev.wifi.signal > -60 ? t('sigGood') : t('sigFair');
    return '<section class="card mt"><div class="card-h"><h2>' + ic('box') + esc(t('deviceStatus')) + '</h2><span class="badge ' + (dev.state === 'online' ? 'mint' : 'grey') + '">' + esc(stateLabel(dev)) + '</span></div>' +
      '<div class="stat-big"><div class="ring" style="--p:' + a.pct + '"><span>' + esc(pct(a.pct)) + '</span></div><div><b>' + esc(t('adherence')) + '</b><small>' + esc(t('adherenceSub', { a: num(a.ok), b: num(a.all) })) + '</small></div></div>' +
      '<div class="kv">' + ic('box', 'ic-sm') + '<span class="k">' + esc(t('compartments')) + '</span><span class="v">' + esc(t('compOf', { a: num(r.loaded), b: num(CONFIG.compartmentsTotal) })) + '<span class="meter' + (r.low ? ' low' : '') + '"><i style="width:' + Math.round((r.loaded / CONFIG.compartmentsTotal) * 100) + '%"></i></span></span></div>' +
      '<div class="kv">' + ic('calendar', 'ic-sm') + '<span class="k">' + esc(r.low ? t('refillSoon') : t('refillBy', { d: '' }).trim()) + '</span><span class="v">' + (r.low ? '<span class="badge warn">' + esc(shortDate(r.by)) + '</span>' : esc(shortDate(r.by))) + '</span></div>' +
      '<div class="kv">' + ic('battery', 'ic-sm') + '<span class="k">' + esc(t('battery')) + '</span><span class="v">' + esc(pct(dev.battery)) + '</span></div>' +
      '<div class="kv">' + ic('wifi', 'ic-sm') + '<span class="k">' + esc(t('connection')) + '</span><span class="v">' + esc(t('wifiCell')) + ' · ' + esc(sig) + '</span></div>' +
      '<div class="kv">' + ic('refresh', 'ic-sm') + '<span class="k">' + esc(t('lastSync')) + '</span><span class="v">' + esc(syncAgo < 1 ? t('justNow') : t('minsAgo', { n: num(syncAgo) })) + '</span></div>' +
      '</section>';
  }
  function testCard(dev, now) {
    const tst = dev.test; const cg = dev.caregivers[0];
    const cgName = cg ? L(cg.name) : '—';
    const fast = S.user.settings.fastDemo;
    const usesPlaceholder = PLACEHOLDER_PHONE.test(dev.patient.phone || '') || (cg && PLACEHOLDER_PHONE.test(cg.phone || ''));
    let body;
    if (!tst || tst.status === 'idle') {
      body = '<p class="card-sub">' + esc(t('testDesc', { patient: L(dev.patient.name), n: num(dev.alerts.escalateAfter), caregiver: cgName })) + '</p>' +
        (fast ? '<div class="note" style="margin-bottom:12px">' + ic('info', 'ic-sm') + esc(t('fastOn')) + '</div>' : '') +
        '<div class="note" style="margin-bottom:12px">' + ic('phone', 'ic-sm') + esc(t('twoPhones')) + '</div>' +
        '<button class="btn btn-wa btn-block" data-act="testStart"' + (S.busy ? ' disabled' : '') + '>' + ic('bell', 'ic-sm') + esc(S.busy === 'test' ? t('loading') : t('testStart')) + '</button>';
    } else {
      const waiting = tst.status === 'waiting', taken = tst.status === 'taken', esc8 = tst.status === 'escalated';
      const unitMs = tst.fast ? 1000 : MIN;
      const steps =
        '<div class="step done"><span class="bub">' + ic('check', 'ic-sm') + '</span><div><b>' + esc(t('step1')) + '</b><small>' + esc(L(dev.patient.name)) + ' · ' + esc(fmtTs(tst.startedAt)) + '</small></div></div>' +
        '<div class="step ' + (waiting ? 'live' : 'done') + '"><span class="bub">' + (waiting ? '2' : ic('check', 'ic-sm')) + '</span><div><b>' + esc(t('step2')) + '</b>' +
        (waiting ? '<small>' + esc(t('escalatesIn', { name: cgName })) + '</small><div class="countdown" data-mmss="' + tst.dueAt + '">' + mmss(tst.dueAt - now) + '</div>' : '') + '</div></div>' +
        '<div class="step ' + (taken ? 'done' : esc8 ? 'bad' : '') + '"><span class="bub">' + (taken ? ic('check', 'ic-sm') : esc8 ? ic('alert', 'ic-sm') : '3') + '</span><div><b>' + esc(taken ? t('step3ok') : t('step3')) + '</b>' +
        (taken ? '<small>' + esc(t('takenAt', { t: fmtTs(tst.takenAt) })) + '</small>' : '') +
        (esc8 ? '<small>' + esc(t('escalatedAt', { name: L(tst.caregiverName), t: fmtTs(tst.escalatedAt) })) + '</small>' : '') + '</div></div>';
      const btns = waiting
        ? '<button class="btn btn-primary" data-act="testDrawer"' + (S.busy ? ' disabled' : '') + '>' + ic('drawer', 'ic-sm') + esc(t('testDrawer')) + '</button><button class="btn btn-ghost" data-act="testCancel">' + esc(t('testCancel')) + '</button>'
        : '<button class="btn btn-wa" data-act="testStart">' + ic('refresh', 'ic-sm') + esc(t('testAgain')) + '</button><button class="btn btn-ghost" data-act="testClear">' + esc(t('close')) + '</button>';
      const msgs = tst.messages.map((m) => '<div class="wa-msg"><div class="wa-to">' + ic('chat', 'ic-sm') + esc(t('toLabel', { name: L(m.name) })) + ' · <span class="ltr">' + esc(m.to) + '</span></div>' +
        '<div class="wa-bubble" dir="auto">' + esc(m.text) + '</div><div class="wa-meta"><span>' + esc(msgStatus(m)) + '</span><span>' + esc(fmtTs(m.at)) + '</span></div></div>').join('');
      body = '<div class="steps">' + steps + '</div><div class="btn-row">' + btns + '</div>' +
        (waiting && !CLOUD && !tst.fast && unitMs === MIN ? '<div class="note" style="margin-top:12px">' + ic('info', 'ic-sm') + esc(t('keepOpen')) + '</div>' : '') +
        '<details class="wa-details"><summary>' + ic('chat', 'ic-sm') + esc(t('waPreview')) + ' · ' + esc(t('waPending')) + '</summary><div class="wa-list">' + msgs + '</div></details>';
    }
    return '<section class="card test-card o2"><div class="card-h"><h2>' + ic('flask') + esc(t('testTitle')) + '</h2><span class="badge wa">' + esc(t('testBadge')) + '</span></div>' + body + '</section>';
  }
  // Delivery status from Meta's webhook wins over "accepted by Meta".
  function msgStatus(m) {
    if (m.delivery === 'failed') return t('ms_undelivered') + (m.deliveryError ? ' — ' + m.deliveryError : '');
    if (m.delivery === 'read') return t('ms_read');
    if (m.delivery === 'delivered') return t('ms_delivered');
    return t('ms_' + m.state) + (m.error ? ' — ' + m.error : '');
  }
  const ACT_ICON = { ok: ['ok', 'check'], warn: ['warn', 'alert'], wa: ['wa', 'chat'], '': ['', 'info'] };
  function activityCard(dev) {
    const list = dev.activity.slice(0, 6);
    return '<section class="card mt"><div class="card-h"><h2>' + ic('bell') + esc(t('activity')) + '</h2></div>' +
      (list.length ? '<ul class="act-list">' + list.map((a) => {
        const [cls, icon] = ACT_ICON[a.kind] || ACT_ICON[''];
        const p = {}; Object.keys(a.p).forEach((key) => { p[key] = L(a.p[key]); });
        if (p.t && /^\d\d:\d\d$/.test(p.t)) p.t = fmtHM(p.t);
        if (p.n != null) p.n = num(p.n);
        if (p.what) p.what = t(p.what);
        return '<li><span class="act-ico ' + cls + '">' + ic(icon, 'ic-sm') + '</span><div>' + esc(t(a.k, p)) + '<small>' + esc(dayLabel(a.at)) + ' · ' + esc(fmtTs(a.at)) + '</small></div></li>';
      }).join('') + '</ul>' : '<p class="empty">' + esc(t('noActivity')) + '</p>') + '</section>';
  }

  /* ------------------------------------------------------------------ */
  /* Views: device configuration                                          */
  /* ------------------------------------------------------------------ */
  const sw = (name, on) => '<span class="switch"><input type="checkbox" name="' + name + '" value="1"' + (on ? ' checked' : '') + '><i></i></span>';
  const opt = (v, label, cur) => '<option value="' + esc(v) + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + esc(label) + '</option>';
  function viewDevice() {
    const dev = curDevice();
    if (!dev) return viewHome();
    const fwOk = dev.firmware === CONFIG.latestFirmware;
    const info = '<section class="card"><div class="dev-head"><img src="assets/omnidose-device.jpg" alt="" width="76" height="96"><div><h2>' + esc(L(dev.name)) + '</h2>' +
      '<div class="meta"><span class="badge ' + (dev.state === 'online' ? 'mint' : 'grey') + '">' + esc(stateLabel(dev)) + '</span><span class="badge ' + (fwOk ? '' : 'warn') + '">' + esc(t('firmware')) + ' <span class="ltr">' + esc(dev.firmware) + '</span></span></div></div></div>' +
      '<div class="info-grid"><div class="info"><small>' + esc(t('serial')) + '</small><b class="ltr">' + esc(dev.serial) + '</b></div><div class="info"><small>' + esc(t('model')) + '</small><b>' + esc(t('modelName')) + '</b></div>' +
      '<div class="info"><small>' + esc(t('battery')) + '</small><b>' + esc(pct(dev.battery)) + '</b></div><div class="info"><small>' + esc(t('signal')) + '</small><b>' + esc(dev.wifi.signal > -60 ? t('sigGood') : t('sigFair')) + '</b></div></div>' +
      '<form class="form-stack" data-form="device"><label class="field"><span>' + esc(t('devName')) + '</span><input class="input" name="name" value="' + esc(L(dev.name)) + '" required></label>' +
      '<div class="grid-2"><label class="field"><span>' + esc(t('wifiName')) + '</span><input class="input mono" name="ssid" value="' + esc(dev.wifi.ssid) + '"></label>' +
      '<label class="field"><span>' + esc(t('wifiPass')) + '</span><input class="input" type="password" name="wifipass" placeholder="' + esc(t('wifiPassPh')) + '" autocomplete="new-password"></label></div>' +
      '<div class="btn-row"><button class="btn btn-primary" type="submit">' + esc(t('save')) + '</button>' +
      (fwOk ? '' : '<button class="btn btn-soft" type="button" data-act="fwUpdate">' + ic('refresh', 'ic-sm') + esc(t('updateNow')) + '</button>') +
      '<button class="btn btn-ghost" type="button" data-act="restart">' + ic('refresh', 'ic-sm') + esc(t('restart')) + '</button></div></form></section>';

    const p = dev.patient;
    const patient = '<section class="card"><div class="card-h"><h2>' + ic('user') + esc(t('patientCard')) + '</h2></div><form class="form-stack" data-form="patient">' +
      '<div class="grid-2"><label class="field"><span>' + esc(t('patientName')) + '</span><input class="input" name="name" value="' + esc(L(p.name)) + '" required></label>' +
      '<label class="field"><span>' + esc(t('age')) + '</span><input class="input" type="number" min="1" max="120" name="age" value="' + esc(p.age || '') + '"></label></div>' +
      '<div class="grid-2"><label class="field"><span>' + esc(t('gender')) + '</span><select class="select" name="gender">' + opt('m', t('male'), p.gender) + opt('f', t('female'), p.gender) + '</select></label>' +
      '<label class="field"><span>' + esc(t('msgLang')) + '</span><select class="select" name="lang">' + opt('ar', 'العربية', p.lang) + opt('en', 'English', p.lang) + '</select></label></div>' +
      '<label class="field"><span>' + esc(t('phoneWa')) + '</span><input class="input" type="tel" name="phone" value="' + esc(p.phone) + '" placeholder="+9665XXXXXXXX" required><small>' + esc(t('phoneHint')) + '</small></label>' +
      '<div><button class="btn btn-primary" type="submit">' + esc(t('save')) + '</button></div></form></section>';

    const meds = '<section class="card"><div class="card-h"><h2>' + ic('pill') + esc(t('schedCard')) + '</h2><button class="btn btn-soft btn-sm" data-act="modal" data-m="med">' + ic('plus', 'ic-sm') + esc(t('addMed')) + '</button></div>' +
      '<p class="card-sub">' + esc(t('schedSub')) + '</p>' +
      (dev.meds.length ? dev.meds.map((m) => '<div class="med"><span class="pill">' + ic('pill', 'ic-sm') + '</span><div><b>' + esc(L(m.name)) + ' <span class="ltr">' + esc(m.strength) + '</span></b>' +
        '<small>' + esc(pillsLabel(m.pills)) + ' · ' + esc(m.days.length === 7 ? t('everyDay') : m.days.map((d) => t('d' + d)).join('، ')) + (m.instr && m.instr !== 'none' ? ' · ' + esc(t('i_' + m.instr)) : '') + '</small>' +
        '<div class="times">' + m.times.slice().sort().map((tm) => '<span class="badge">' + ic('clock', 'ic-sm') + esc(fmtHM(tm)) + '</span>').join('') + '</div></div>' +
        '<div class="acts"><button class="icon-btn sm" data-act="modal" data-m="med" data-id="' + m.id + '" aria-label="' + esc(t('edit')) + '">' + ic('edit', 'ic-sm') + '</button>' +
        '<button class="icon-btn sm" data-act="delMed" data-id="' + m.id + '" aria-label="' + esc(t('del')) + '">' + ic('trash', 'ic-sm') + '</button></div></div>').join('')
        : '<p class="empty">' + esc(t('noMeds')) + '</p>') +
      '<div class="note" style="margin-top:12px">' + ic('lock', 'ic-sm') + esc(t('lockNote')) + '</div></section>';

    const cgs = '<section class="card"><div class="card-h"><h2>' + ic('users') + esc(t('caregiversCard')) + '</h2><button class="btn btn-soft btn-sm" data-act="modal" data-m="cg">' + ic('plus', 'ic-sm') + esc(t('addCaregiver')) + '</button></div>' +
      '<p class="card-sub">' + esc(t('caregiversSub')) + '</p>' +
      (dev.caregivers.length ? dev.caregivers.map((c, i) => '<div class="cg"><span class="order' + (i === 0 ? ' first' : '') + '">' + esc(num(i + 1)) + '</span><div><b>' + esc(L(c.name)) + '</b>' +
        '<small>' + esc(t('r_' + c.relation)) + ' · <span class="ltr">' + esc(c.phone) + '</span>' + (i === 0 ? ' · ' + esc(t('firstAlert')) : '') + '</small></div>' +
        '<div class="acts">' + (i > 0 ? '<button class="icon-btn sm" data-act="cgUp" data-id="' + c.id + '" aria-label="' + esc(t('moveUp')) + '">' + ic('up', 'ic-sm') + '</button>' : '') +
        '<button class="icon-btn sm" data-act="modal" data-m="cg" data-id="' + c.id + '" aria-label="' + esc(t('edit')) + '">' + ic('edit', 'ic-sm') + '</button>' +
        '<button class="icon-btn sm" data-act="delCg" data-id="' + c.id + '" aria-label="' + esc(t('del')) + '">' + ic('trash', 'ic-sm') + '</button></div></div>').join('')
        : '<p class="empty">' + esc(t('noCaregivers')) + '</p>') + '</section>';

    const a = dev.alerts;
    const voiceName = L(a.voiceOf) || (dev.caregivers[0] ? L(dev.caregivers[0].name) : '');
    const alerts = '<section class="card"><div class="card-h"><h2>' + ic('bell') + esc(t('alertsCard')) + '</h2></div><form data-form="alerts">' +
      '<label class="field" style="margin-bottom:6px"><span>' + esc(t('escalateAfter')) + '</span><select class="select" name="escalateAfter">' + [5, 10, 15, 20, 30].map((n) => opt(n, num(n) + ' ' + t('minutes'), a.escalateAfter)).join('') + '</select></label>' +
      '<div class="row-toggle"><div><b>' + esc(t('notifyPatient')) + '</b></div>' + sw('notifyPatient', a.notifyPatient) + '</div>' +
      '<div class="row-toggle"><div><b>' + esc(t('shareTaken')) + '</b></div>' + sw('shareTaken', a.shareTaken) + '</div>' +
      '<div class="row-toggle"><div><b>' + esc(t('light')) + '</b></div>' + sw('light', a.light) + '</div>' +
      '<div class="row-toggle"><div><b>' + esc(t('quiet')) + '</b><small><span>' + esc(t('from')) + ' ' + esc(fmtHM(a.quietFrom)) + ' · ' + esc(t('to')) + ' ' + esc(fmtHM(a.quietTo)) + '</span></small></div>' + sw('quiet', a.quiet) + '</div>' +
      '<div class="grid-2" style="margin-top:8px"><label class="field"><span>' + esc(t('voice')) + '</span><select class="select" name="voice">' + opt('family', t('v_family', { name: voiceName }), a.voice) + opt('standard', t('v_standard'), a.voice) + '</select></label>' +
      '<label class="field"><span>' + esc(t('volume')) + ' · <span data-vol>' + esc(num(a.volume)) + '</span>' + (S.lang === 'ar' ? '٪' : '%') + '</span><input type="range" name="volume" min="0" max="100" step="5" value="' + a.volume + '" data-change="vol" style="accent-color:#0c5a66"></label></div>' +
      '<div style="margin-top:14px"><button class="btn btn-primary" type="submit">' + esc(t('save')) + '</button></div></form></section>';

    const rm = dev.ramadan;
    const ramadan = '<section class="card"><div class="card-h"><h2>' + ic('moon') + esc(t('ramadanCard')) + '</h2></div><p class="card-sub">' + esc(t('ramadanSub')) + '</p><form class="form-stack" data-form="ramadan">' +
      '<div class="seg" role="radiogroup">' + ['auto', 'on', 'off'].map((m) => '<label style="position:relative"><input type="radio" name="mode" value="' + m + '"' + (rm.mode === m ? ' checked' : '') + ' style="position:absolute;opacity:0;inset:0;margin:0;cursor:pointer"><button type="button" tabindex="-1" class="' + (rm.mode === m ? 'on' : '') + '" data-act="segRadio">' + esc(t('ram_' + m)) + '</button></label>').join('') + '</div>' +
      '<div class="grid-2"><label class="field"><span>' + esc(t('suhoor')) + '</span><input class="input" type="time" name="suhoor" value="' + esc(rm.suhoor) + '"></label><label class="field"><span>' + esc(t('iftar')) + '</span><input class="input" type="time" name="iftar" value="' + esc(rm.iftar) + '"></label></div>' +
      '<div><button class="btn btn-primary" type="submit">' + esc(t('save')) + '</button></div></form></section>';

    const danger = '<section class="card"><div class="danger-zone"><button class="btn btn-danger" data-act="removeDevice">' + ic('trash', 'ic-sm') + esc(t('removeDevice')) + '</button></div></section>';

    return '<div class="page-head"><div><h1>' + esc(L(dev.name)) + '</h1><p>' + esc(t('patientOf', { name: L(dev.patient.name) })) + ' · <span class="ltr">' + esc(dev.serial) + '</span></p></div></div>' +
      '<div class="cols"><div>' + meds + cgs + alerts + '</div><div>' + info + patient + ramadan + danger + '</div></div>';
  }

  /* ------------------------------------------------------------------ */
  /* Views: account                                                       */
  /* ------------------------------------------------------------------ */
  function notifControl() {
    if (!('Notification' in window)) return '<span class="badge grey">' + esc(t('notifNone')) + '</span>';
    if (Notification.permission === 'granted') return '<span class="badge mint">' + esc(t('notifGranted')) + '</span>';
    if (Notification.permission === 'denied') return '<span class="badge warn">' + esc(t('notifDenied')) + '</span>';
    return '<button class="btn btn-soft btn-sm" data-act="enableNotif">' + ic('bell', 'ic-sm') + esc(t('notifOn')) + '</button>';
  }
  function viewAccount() {
    const u = S.user; const st = u.settings; const devs = db.myDevices(); const cur = curDevice();
    const profile = '<section class="card"><div class="prof"><span class="avatar lg">' + esc(initials(L(u.name, 'en'))) + '</span><div><b>' + esc(L(u.name)) + '</b><small><span class="ltr">@' + esc(u.username) + '</span> · ' + esc(t(u.role === 'patient' ? 'rolePatient' : 'roleCaregiver')) + '</small></div></div>' +
      '<form class="form-stack" data-form="profile"><label class="field"><span>' + esc(t('fullName')) + '</span><input class="input" name="name" value="' + esc(L(u.name)) + '" required></label>' +
      '<div class="grid-2"><label class="field"><span>' + esc(t('email')) + '</span><input class="input mono" type="email" name="email" value="' + esc(u.email) + '"' + (CLOUD ? ' readonly' : '') + ' required></label>' +
      '<label class="field"><span>' + esc(t('phoneWa')) + '</span><input class="input" type="tel" name="phone" value="' + esc(u.phone) + '" required></label></div>' +
      '<div><button class="btn btn-primary" type="submit">' + esc(t('save')) + '</button></div></form></section>';

    const settings = '<section class="card"><div class="card-h"><h2>' + ic('sliders') + esc(t('appSettings')) + '</h2></div>' +
      '<div class="row-toggle"><div><b>' + esc(t('language')) + '</b></div><div class="seg"><button class="' + (S.lang === 'ar' ? 'on' : '') + '" data-act="setLang" data-v="ar">العربية</button><button class="' + (S.lang === 'en' ? 'on' : '') + '" data-act="setLang" data-v="en">English</button></div></div>' +
      '<div class="row-toggle"><div><b>' + esc(t('timeFormat')) + '</b></div><div class="seg"><button class="' + (st.timeFormat !== '24' ? 'on' : '') + '" data-act="setTime" data-v="12">' + esc(t('h12')) + '</button><button class="' + (st.timeFormat === '24' ? 'on' : '') + '" data-act="setTime" data-v="24">' + esc(t('h24')) + '</button></div></div>' +
      '<div class="row-toggle"><div><b>' + esc(t('roleH')) + '</b><small>' + esc(t('roleSub')) + '</small></div><div class="seg">' + ['patient', 'caregiver', 'both'].map((r) => '<button class="' + (S.role === r ? 'on' : '') + '" data-act="setRole" data-v="' + r + '">' + esc(t('role_' + r)) + '</button>').join('') + '</div></div>' +
      '<div class="row-toggle"><div><b>' + esc(t('sound')) + '</b></div><div class="btn-row" style="align-items:center"><button class="btn btn-soft btn-sm" data-act="testSound">' + ic('volume', 'ic-sm') + esc(t('testSound')) + '</button><span class="switch"><input type="checkbox" data-change="sound"' + (st.sound ? ' checked' : '') + '><i></i></span></div></div>' +
      '<div class="row-toggle"><div><b>' + esc(t('notif')) + '</b><small>' + esc(t('notifSub')) + '</small></div>' + notifControl() + '</div>' +
      '<div class="row-toggle"><div><b>' + esc(t('fastDemo')) + '</b><small>' + esc(t('fastDemoSub')) + '</small></div><span class="switch"><input type="checkbox" data-change="fastDemo"' + (st.fastDemo ? ' checked' : '') + '><i></i></span></div></section>';

    const pass = '<section class="card"><div class="card-h"><h2>' + ic('lock') + esc(t('changePass')) + '</h2></div><form class="form-stack" data-form="password" novalidate>' +
      passField('cur', esc(t('currentPass')), 'current-password') + '<div class="grid-2">' + passField('pass', esc(t('newPass')), 'new-password') + passField('pass2', esc(t('confirmPassword')), 'new-password') + '</div>' +
      '<div><button class="btn btn-primary" type="submit">' + esc(t('updatePass')) + '</button></div></form></section>';

    const mydev = '<section class="card"><div class="card-h"><h2>' + ic('box') + esc(t('myDevices')) + '</h2><button class="btn btn-soft btn-sm" data-act="modal" data-m="pair">' + ic('plus', 'ic-sm') + esc(t('addDevice')) + '</button></div>' +
      (devs.length ? devs.map((d) => '<div class="mydev"><span class="dev-ico">' + ic('box', 'ic-sm') + '<i class="st' + (d.state === 'online' ? '' : ' off') + '"></i></span><div class="txt"><b>' + esc(L(d.name)) + '</b><small>' + esc(t('patientOf', { name: L(d.patient.name) })) + ' · <span class="ltr">' + esc(d.serial) + '</span></small></div>' +
        (cur && cur.id === d.id ? '<span class="badge mint">' + esc(t('active')) + '</span>' : '<button class="btn btn-ghost btn-sm" data-act="switchDev" data-id="' + d.id + '" data-go="home">' + esc(t('open')) + '</button>') + '</div>').join('')
        : '<p class="empty">' + esc(t('noDevice')) + '</p>') + '</section>';

    const sec = '<section class="card"><div class="card-h"><h2>' + ic('shield') + esc(t('security')) + '</h2></div><div class="note" style="margin-bottom:14px">' + ic('info', 'ic-sm') + esc(t(CLOUD ? 'cloudNote' : 'demoNote')) + '</div>' +
      '<div class="danger-zone"><button class="btn btn-ghost" data-act="signOut">' + ic('logout', 'ic-sm') + esc(t('signOut')) + '</button>' + (!CLOUD || S.user.demo ? '<button class="btn btn-danger" data-act="resetDemo">' + ic('refresh', 'ic-sm') + esc(t('resetDemo')) + '</button>' : '') + '</div></section>';

    return '<div class="page-head"><div><h1>' + esc(t('accountH')) + '</h1><p>' + esc(t('accountSub')) + '</p></div></div>' +
      '<div class="cols"><div>' + profile + pass + '</div><div>' + settings + mydev + sec + '</div></div>';
  }

  /* ------------------------------------------------------------------ */
  /* Full-screen dose alerts (patient reminder / caregiver escalation)    */
  /* ------------------------------------------------------------------ */
  function viewAlert() {
    const a = S.alert; if (!a) return '';
    const dev = S.db.devices.find((d) => d.id === a.devId);
    const tst = dev && dev.test;
    if (!dev || !tst || tst.id !== a.testId) return '';
    const pl = a.type === 'patient' ? dev.patient.lang || S.lang : S.lang;
    const meds = tst.meds.length ? '<div class="alert-meds">' + tst.meds.map((m) => '<div><span>' + ic('pill', 'ic-sm') + '</span><b>' + esc(L(m.name, pl)) + ' <span class="ltr">' + esc(m.strength) + '</span></b></div>').join('') + '</div>' : '';
    if (a.type === 'patient') {
      const waiting = tst.status === 'waiting';
      return '<div class="alert-bg patient" role="alertdialog" aria-modal="true" aria-label="' + esc(t('alertPatientTitle', null, pl)) + '" dir="' + (pl === 'ar' ? 'rtl' : 'ltr') + '" lang="' + pl + '"><div class="alert-card">' +
        '<div class="alert-ico">' + ic('bell', 'ic-lg') + '</div>' +
        '<small>' + esc(L(dev.patient.name, pl)) + ' · ' + esc(L(dev.name, pl)) + '</small>' +
        '<h2>' + esc(t('alertPatientTitle', null, pl)) + '</h2><div class="alert-time">' + esc(fmtHM(tst.slotTime, pl)) + '</div>' + meds +
        (waiting ? '<p class="alert-sub">' + esc(t('alertPatientSub', { name: L(tst.caregiverName || (dev.caregivers[0] || {}).name, pl) }, pl)) + ' <b class="ltr" data-mmss="' + tst.dueAt + '">' + mmss(tst.dueAt - Date.now()) + '</b></p>' : '') +
        '<div class="alert-btns">' + (waiting ? '<button class="btn btn-mint btn-block alert-big" data-act="alertTaken">' + ic('drawer') + esc(t('alertTaken', null, pl)) + '</button>' : '') +
        '<button class="btn btn-ghost btn-block" data-act="alertClose">' + esc(t(waiting ? 'alertMute' : 'close', null, pl)) + '</button></div></div></div>';
    }
    const cg = dev.caregivers[0];
    const phone = dev.patient.phone || '';
    return '<div class="alert-bg caregiver" role="alertdialog" aria-modal="true" aria-label="' + esc(t('alertCgKicker')) + '"><div class="alert-card">' +
      '<div class="alert-ico">' + ic('alert', 'ic-lg') + '</div><small>' + esc(t('alertCgKicker')) + (cg ? ' · ' + esc(L(cg.name)) : '') + '</small>' +
      '<h2>' + esc(t(dev.patient.gender === 'f' ? 'alertCgTitle_f' : 'alertCgTitle', { patient: L(dev.patient.name), t: fmtHM(tst.slotTime) })) + '</h2>' +
      '<p class="alert-sub">' + esc(t('alertCgSub', { n: num(tst.minutes) })) + '</p>' + meds +
      '<div class="alert-btns"><a class="btn btn-wa btn-block alert-big" href="tel:' + esc(phone.replace(/[^+\d]/g, '')) + '" data-act="alertClose">' + ic('phone') + esc(t('alertCall', { name: L(dev.patient.name) })) + ' <span class="ltr">' + esc(phone) + '</span></a>' +
      '<button class="btn btn-ghost btn-block" data-act="alertClose">' + esc(t('alertDismiss')) + '</button></div></div></div>';
  }

  /* ------------------------------------------------------------------ */
  /* Modals                                                               */
  /* ------------------------------------------------------------------ */
  const timeRow = (v) => '<div class="time-row"><input class="input" type="time" name="time" value="' + esc(v) + '" required><button type="button" class="icon-btn sm" data-act="rmTime" aria-label="' + esc(t('del')) + '">' + ic('x', 'ic-sm') + '</button></div>';
  function viewModal() {
    const m = S.modal; if (!m) return '';
    const dev = curDevice();
    let title = '', body = '', form = '';
    if (m.type === 'med' && dev) {
      const med = dev.meds.find((x) => x.id === m.id) || { name: '', strength: '', pills: 1, times: ['08:00'], days: ALL_DAYS, instr: 'none' };
      title = m.id ? t('editMed') : t('addMed'); form = 'med';
      body = '<div class="grid-2"><label class="field"><span>' + esc(t('medName')) + '</span><input class="input" name="name" value="' + esc(L(med.name)) + '" required></label>' +
        '<label class="field"><span>' + esc(t('strength')) + '</span><input class="input mono" name="strength" value="' + esc(med.strength) + '" placeholder="' + esc(t('strengthPh')) + '"></label></div>' +
        '<div class="grid-2"><label class="field"><span>' + esc(t('pillsPerDose')) + '</span><select class="select" name="pills">' + [1, 2, 3, 4].map((n) => opt(n, pillsLabel(n), med.pills)).join('') + '</select></label>' +
        '<label class="field"><span>' + esc(t('instr')) + '</span><select class="select" name="instr">' + ['none', 'with_food', 'empty_stomach', 'before_sleep'].map((k) => opt(k, t('i_' + k), med.instr)).join('') + '</select></label></div>' +
        '<div class="field"><span>' + esc(t('times')) + '</span><div class="time-rows" id="timeRows">' + med.times.map(timeRow).join('') + '</div><div><button type="button" class="btn btn-soft btn-sm" data-act="addTime">' + ic('plus', 'ic-sm') + esc(t('addTime')) + '</button></div></div>' +
        '<div class="field"><span>' + esc(t('days')) + '</span><div class="days">' + ALL_DAYS.map((d) => '<label><input type="checkbox" name="day" value="' + d + '"' + (med.days.includes(d) ? ' checked' : '') + '><span>' + esc(t('d' + d)) + '</span></label>').join('') + '</div></div>';
    } else if (m.type === 'cg' && dev) {
      const cg = dev.caregivers.find((x) => x.id === m.id) || { name: '', relation: 'son', phone: '' };
      title = m.id ? t('editCaregiver') : t('addCaregiver'); form = 'cg';
      body = '<label class="field"><span>' + esc(t('cgName')) + '</span><input class="input" name="name" value="' + esc(L(cg.name)) + '" required></label>' +
        '<label class="field"><span>' + esc(t('relation')) + '</span><select class="select" name="relation">' + ['son', 'daughter', 'spouse', 'sibling', 'other'].map((r) => opt(r, t('r_' + r), cg.relation)).join('') + '</select></label>' +
        '<label class="field"><span>' + esc(t('phoneWa')) + '</span><input class="input" type="tel" name="phone" value="' + esc(cg.phone) + '" placeholder="+9665XXXXXXXX" required><small>' + esc(t('phoneHint')) + '</small></label>';
    } else if (m.type === 'pair') {
      title = t('pairTitle'); form = 'pair';
      body = '<p class="card-sub" style="margin:0">' + esc(t('pairSub')) + '</p>' +
        '<label class="field"><span>' + esc(t('serial')) + '</span><input class="input mono" name="serial" placeholder="OD-XXXX-XXXX" required></label>' +
        '<label class="field"><span>' + esc(t('nickname')) + '</span><input class="input" name="name" placeholder="' + esc(t('nicknamePh')) + '" required></label>' +
        '<div class="grid-2"><label class="field"><span>' + esc(t('patientName')) + '</span><input class="input" name="patient" required></label>' +
        '<label class="field"><span>' + esc(t('phoneWa')) + '</span><input class="input" type="tel" name="phone" placeholder="+9665XXXXXXXX" required></label></div>';
    } else if (m.type === 'confirm') {
      return '<div class="modal-bg" data-act="modalBg"><div class="modal" role="alertdialog" aria-modal="true" style="max-width:400px"><p style="font-size:16px;font-weight:600;margin-bottom:18px">' + esc(t(m.msg)) + '</p>' +
        '<div class="modal-f"><button type="button" class="btn btn-ghost" data-act="closeModal">' + esc(t('cancel')) + '</button><button type="button" class="btn btn-danger" data-act="' + esc(m.act) + '" data-id="' + esc(m.id) + '" data-ok="1">' + esc(t('confirmYes')) + '</button></div></div></div>';
    } else return '';
    return '<div class="modal-bg" data-act="modalBg"><form class="modal form-stack" data-form="' + form + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '" novalidate>' +
      '<div class="modal-h"><h3>' + esc(title) + '</h3><button type="button" class="icon-btn sm" data-act="closeModal" aria-label="' + esc(t('close')) + '">' + ic('x', 'ic-sm') + '</button></div>' +
      errBox(S.modalError) + body +
      '<div class="modal-f"><button type="button" class="btn btn-ghost" data-act="closeModal">' + esc(t('cancel')) + '</button><button type="submit" class="btn btn-primary">' + esc(t('save')) + '</button></div></form></div>';
  }

  /* ------------------------------------------------------------------ */
  /* Render                                                               */
  /* ------------------------------------------------------------------ */
  function render() {
    const html = document.documentElement;
    html.lang = S.lang; html.dir = S.lang === 'ar' ? 'rtl' : 'ltr';
    document.title = (S.lang === 'ar' ? 'أومنيدوس' : 'OmniDose') + ' · ' + t('tagline');
    const focusName = document.activeElement && document.activeElement.name;
    $('#app').innerHTML = S.booting ? '<div style="min-height:100vh;display:grid;place-items:center"><div style="display:grid;gap:14px;justify-items:center;color:var(--muted)">' + brand(40) + esc(t('loading')) + '</div></div>'
      : S.user ? viewShell() : S.authView === 'register' ? viewRegister() : viewLogin();
    if (S.modal) {
      const f = (focusName && $('.modal [name="' + focusName + '"]')) || $('.modal input, .modal select');
      if (f) f.focus();
    }
  }
  function tick() {
    const changed = checkTests();
    const now = Date.now();
    const minute = Math.floor(now / MIN);
    const typing = document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if (S.user && (changed || (minute !== S.lastMinute && S.tab === 'home')) && !S.modal && !typing) { S.lastMinute = minute; render(); return; }
    document.querySelectorAll('[data-mmss]').forEach((el) => { el.textContent = mmss(Number(el.dataset.mmss) - now); });
    document.querySelectorAll('[data-until]').forEach((el) => { el.textContent = t('inDur', { d: dur(Number(el.dataset.until) - now) }); });
  }

  /* ------------------------------------------------------------------ */
  /* Auth + session                                                       */
  /* ------------------------------------------------------------------ */
  function signIn(user, welcome) {
    S.user = user; S.authError = ''; S.tab = 'home';
    const devs = db.myDevices();
    S.deviceId = devs.some((d) => d.id === user.lastDevice) ? user.lastDevice : devs[0] ? devs[0].id : null;
    store.set(KEY_SESSION, user.id);
    render();
    if (welcome) toast(t('tWelcome', { name: L(user.name) }));
  }
  function validPhone(p) { return /^\+\d{8,15}$/.test(String(p).replace(/[\s-]/g, '')); }
  const cleanPhone = (p) => String(p).replace(/[\s-]/g, '');

  const FORMS = {
    async login(fd, form) {
      const id = String(fd.get('login') || '').trim().toLowerCase();
      const pass = String(fd.get('pass') || '');
      if (CLOUD) {
        if (!id || !pass) { S.authError = t('errRequired'); rerenderKeep(form); return; }
        busyBtn(form, true);
        try {
          const au = await cloudLogin(id, pass);
          if (!au) { S.authError = t('errLogin'); rerenderKeep(form); return; }
          signIn(await cloudLoadUser(au), true);
        } catch (e) { console.error(e); S.authError = t('tServerFail') + ' ' + (e.message || e); rerenderKeep(form); }
        return;
      }
      const u = S.db.users.find((x) => x.username.toLowerCase() === id || x.email.toLowerCase() === id);
      if (!u || u.pass !== hash(pass)) { S.authError = t('errLogin'); render(); return; }
      signIn(u, true);
    },
    async register(fd, form) {
      const v = (k) => String(fd.get(k) || '').trim();
      const name = v('name'), username = v('username'), email = v('email').toLowerCase(), phone = cleanPhone(v('phone')), pass = String(fd.get('pass') || ''), pass2 = String(fd.get('pass2') || '');
      let err = '';
      if (!name || !username || !email || !phone || !pass) err = t('errRequired');
      else if (!validPhone(phone)) err = t('errPhone');
      else if (pass.length < 6) err = t('errPassShort');
      else if (pass !== pass2) err = t('errPassMatch');
      else if (!/^[A-Za-z0-9_.\u0600-\u06FF-]{3,30}$/.test(username)) err = t('errUsername');
      else if (!CLOUD && S.db.users.some((u) => u.username.toLowerCase() === username.toLowerCase() || u.email.toLowerCase() === email)) err = t('errUserTaken');
      else if (!fd.get('agree')) err = t('errAgree');
      if (err) { S.authError = err; rerenderKeep(form); return; }
      if (CLOUD) {
        busyBtn(form, true);
        try {
          const taken = await sb.rpc('email_for_username', { uname: username });
          if (taken.data) { S.authError = t('errUserTaken'); rerenderKeep(form); return; }
          const { data, error } = await sb.auth.signUp({ email, password: pass, options: { data: { username, name, phone, role: v('role') || 'caregiver' } } });
          if (error) { S.authError = /registered|exists|duplicate|database/i.test(error.message) ? t('errUserTaken') : error.message; rerenderKeep(form); return; }
          if (!data.session) { S.authError = t('errConfirmEmail'); rerenderKeep(form); return; }
          signIn(await cloudLoadUser(data.user), true);
        } catch (e) { console.error(e); S.authError = t('tServerFail') + ' ' + (e.message || e); rerenderKeep(form); }
        return;
      }
      const u = { id: uid('u'), username, name, email, phone, role: v('role') || 'caregiver', pass: hash(pass), settings: { timeFormat: '12', sound: true, fastDemo: false }, lastDevice: null };
      S.db.users.push(u); db.save(); signIn(u, true);
    },
    device(fd) {
      const dev = curDevice(); dev.name = String(fd.get('name')).trim() || L(dev.name);
      dev.wifi.ssid = String(fd.get('ssid') || '').trim() || dev.wifi.ssid;
      logAct(dev, 'a_saved', { what: 'w_device' }); db.save(); toast(t('tSaved')); render();
    },
    patient(fd) {
      const dev = curDevice(); const phone = cleanPhone(fd.get('phone'));
      if (!validPhone(phone)) { toast(t('errPhone'), 'warn'); return; }
      Object.assign(dev.patient, { name: String(fd.get('name')).trim() || L(dev.patient.name), age: Number(fd.get('age')) || '', gender: fd.get('gender'), lang: fd.get('lang'), phone });
      logAct(dev, 'a_saved', { what: 'w_patient' }); db.save(); toast(t('tSaved')); render();
    },
    alerts(fd) {
      const dev = curDevice(); const a = dev.alerts;
      a.escalateAfter = Number(fd.get('escalateAfter')) || 15;
      ['notifyPatient', 'shareTaken', 'light', 'quiet'].forEach((k) => { a[k] = !!fd.get(k); });
      a.voice = fd.get('voice'); a.volume = Number(fd.get('volume'));
      logAct(dev, 'a_saved', { what: 'w_alerts' }); db.save(); toast(t('tSaved')); render();
    },
    ramadan(fd) {
      const dev = curDevice();
      Object.assign(dev.ramadan, { mode: fd.get('mode') || 'off', suhoor: fd.get('suhoor') || dev.ramadan.suhoor, iftar: fd.get('iftar') || dev.ramadan.iftar });
      logAct(dev, 'a_saved', { what: 'w_ramadan' }); db.save(); toast(t('tSaved')); render();
    },
    med(fd, form) {
      const dev = curDevice();
      const name = String(fd.get('name') || '').trim();
      const times = fd.getAll('time').filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
      const days = fd.getAll('day').map(Number);
      if (!name || !times.length || !days.length) { S.modalError = t('errRequired'); rerenderKeep(form); return; }
      const data = { name, strength: String(fd.get('strength') || '').trim(), pills: Number(fd.get('pills')) || 1, times, days, instr: fd.get('instr') || 'none' };
      if (S.modal.id) Object.assign(dev.meds.find((m) => m.id === S.modal.id), data);
      else dev.meds.push(Object.assign({ id: uid('m') }, data));
      logAct(dev, 'a_saved', { what: 'w_schedule' }); db.save(); closeModal(); toast(t('tSaved'));
    },
    cg(fd, form) {
      const dev = curDevice();
      const name = String(fd.get('name') || '').trim(); const phone = cleanPhone(fd.get('phone'));
      if (!name) { S.modalError = t('errRequired'); rerenderKeep(form); return; }
      if (!validPhone(phone)) { S.modalError = t('errPhone'); rerenderKeep(form); return; }
      const data = { name, relation: fd.get('relation'), phone };
      if (S.modal.id) Object.assign(dev.caregivers.find((c) => c.id === S.modal.id), data);
      else dev.caregivers.push(Object.assign({ id: uid('cg') }, data));
      logAct(dev, 'a_saved', { what: 'w_caregivers' }); db.save(); closeModal(); toast(t('tSaved'));
    },
    async pair(fd, form) {
      const serial = String(fd.get('serial') || '').trim().toUpperCase();
      const name = String(fd.get('name') || '').trim(), patient = String(fd.get('patient') || '').trim(), phone = cleanPhone(fd.get('phone') || '');
      if (!/^OD-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(serial)) { S.modalError = t('errSerial'); rerenderKeep(form); return; }
      if (S.db.devices.some((d) => d.serial === serial)) { S.modalError = t('errSerialTaken'); rerenderKeep(form); return; }
      if (!name || !patient) { S.modalError = t('errRequired'); rerenderKeep(form); return; }
      if (!validPhone(phone)) { S.modalError = t('errPhone'); rerenderKeep(form); return; }
      const u = S.user;
      const dev = {
        id: uid('dev'), ownerId: u.id, demo: false, serial, name, firmware: CONFIG.latestFirmware, battery: 100, wifi: { ssid: '', signal: -55 }, cellular: true,
        state: 'online', lastSync: Date.now(), compartmentsLoaded: CONFIG.compartmentsTotal,
        patient: { name: patient, age: '', gender: 'm', phone, lang: S.lang },
        caregivers: u.role === 'caregiver' ? [{ id: uid('cg'), name: L(u.name), relation: 'other', phone: u.phone }] : [],
        meds: [], alerts: { escalateAfter: 15, notifyPatient: true, shareTaken: true, voice: 'standard', voiceOf: '', volume: 70, light: true, quiet: false, quietFrom: '23:00', quietTo: '06:00' },
        ramadan: { mode: 'auto', suhoor: '04:30', iftar: '17:55' }, log: {}, activity: [], test: null,
      };
      if (CLOUD) {
        busyBtn(form, true);
        const { error } = await sb.from('devices').insert({ id: dev.id, owner_id: u.id, serial, data: JSON.parse(devJSON(dev)) });
        if (error) { S.modalError = error.code === '23505' ? t('errSerialTaken') : error.message; rerenderKeep(form); return; }
        saved.devices[dev.id] = devJSON(dev);
      }
      S.db.devices.push(dev); S.deviceId = dev.id; u.lastDevice = dev.id; db.save();
      S.modal = null; S.modalError = ''; S.tab = 'device'; render(); toast(t('tDeviceAdded'));
    },
    profile(fd) {
      const u = S.user; const phone = cleanPhone(fd.get('phone'));
      if (!validPhone(phone)) { toast(t('errPhone'), 'warn'); return; }
      u.name = String(fd.get('name')).trim() || L(u.name); if (!CLOUD) u.email = String(fd.get('email')).trim().toLowerCase() || u.email; u.phone = phone;
      db.save(); toast(t('tSaved')); render();
    },
    async password(fd, form) {
      const u = S.user;
      const cur = String(fd.get('cur') || ''), p1 = String(fd.get('pass') || ''), p2 = String(fd.get('pass2') || '');
      if (p1.length < 6) { toast(t('errPassShort'), 'warn'); return; }
      if (p1 !== p2) { toast(t('errPassMatch'), 'warn'); return; }
      if (CLOUD) {
        busyBtn(form, true);
        const check = await sb.auth.signInWithPassword({ email: u.email, password: cur });
        if (check.error) { busyBtn(form, false); toast(t('errCurrent'), 'warn'); return; }
        const { error } = await sb.auth.updateUser({ password: p1 });
        if (error) { busyBtn(form, false); toast(error.message, 'warn'); return; }
        toast(t('tPass')); render(); return;
      }
      if (u.pass !== hash(cur)) { toast(t('errCurrent'), 'warn'); return; }
      u.pass = hash(p1); db.save(); toast(t('tPass')); render();
    },
  };
  // In-page confirmation (browser confirm() is blocked in some embeds).
  function ask(msgKey, act, id) { S.modal = { type: 'confirm', msg: msgKey, act, id: id || '' }; S.modalError = ''; render(); }
  function closeModal() { S.modal = null; S.modalError = ''; render(); }

  const ACTIONS = {
    lang() { setLang(S.lang === 'ar' ? 'en' : 'ar'); },
    setLang(el) { setLang(el.dataset.v); },
    authView(el) { S.authView = el.dataset.v; S.authError = ''; render(); },
    demoFill() { const f = $('form[data-form="login"]'); f.elements.login.value = 'Asim'; f.elements.pass.value = '123456'; f.requestSubmit ? f.requestSubmit() : FORMS.login(new FormData(f), f); },
    peek(el) { const i = el.parentElement.querySelector('input'); i.type = i.type === 'password' ? 'text' : 'password'; },
    tab(el) { S.tab = el.dataset.tab; S.menuOpen = false; render(); window.scrollTo(0, 0); },
    menu() { S.menuOpen = !S.menuOpen; render(); },
    switchDev(el) {
      S.deviceId = el.dataset.id; S.user.lastDevice = el.dataset.id; S.menuOpen = false;
      if (el.dataset.go) S.tab = el.dataset.go;
      db.save(); render(); toast(t('tSwitched', { name: L(curDevice().name) }));
    },
    modal(el) { S.modal = { type: el.dataset.m, id: el.dataset.id || null }; S.modalError = ''; S.menuOpen = false; render(); },
    closeModal() { closeModal(); },
    modalBg(el, e) { if (e.target === el) closeModal(); },
    addTime() { const box = $('#timeRows'); box.insertAdjacentHTML('beforeend', timeRow('12:00')); box.lastElementChild.querySelector('input').focus(); },
    rmTime(el) { const box = $('#timeRows'); if (box.children.length > 1) el.parentElement.remove(); },
    delMed(el) { if (!el.dataset.ok) return ask('confirmDelMed', 'delMed', el.dataset.id); const d = curDevice(); d.meds = d.meds.filter((m) => m.id !== el.dataset.id); logAct(d, 'a_saved', { what: 'w_schedule' }); S.modal = null; db.save(); render(); },
    delCg(el) { if (!el.dataset.ok) return ask('confirmDelCg', 'delCg', el.dataset.id); const d = curDevice(); d.caregivers = d.caregivers.filter((c) => c.id !== el.dataset.id); logAct(d, 'a_saved', { what: 'w_caregivers' }); S.modal = null; db.save(); render(); },
    cgUp(el) { const d = curDevice(); const i = d.caregivers.findIndex((c) => c.id === el.dataset.id); if (i > 0) { const [c] = d.caregivers.splice(i, 1); d.caregivers.splice(i - 1, 0, c); db.save(); render(); } },
    segRadio(el) { const r = el.parentElement.querySelector('input'); r.checked = true; el.closest('.seg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === el)); },
    setTime(el) { S.user.settings.timeFormat = el.dataset.v; db.save(); render(); },
    testStart() { startTest(curDevice()); },
    testDrawer() { drawerOpened(curDevice()); },
    alertTaken() { const a = S.alert; stopAlarm(); const d = a && S.db.devices.find((x) => x.id === a.devId); S.alert = null; if (d) drawerOpened(d); else render(); },
    alertClose() { closeAlert(); },
    setRole(el) { S.role = el.dataset.v; store.set('omnidose.role', S.role); render(); toast(t('tSaved')); },
    enableNotif() {
      if (!('Notification' in window)) { toast(t('notifNone'), 'warn'); return; }
      Notification.requestPermission().then(() => { render(); if (Notification.permission === 'granted') notify('OmniDose', t('notifOk')); });
    },
    testSound() { audio(); alarm('patient'); setTimeout(stopAlarm, 3000); },
    testCancel() { cancelTest(curDevice()); },
    testClear() { const d = curDevice(); d.test = null; db.save(); render(); },
    restart() {
      const d = curDevice(); d.state = 'restarting'; db.save(); render(); toast(t('tRestart'));
      setTimeout(() => { d.state = 'online'; d.lastSync = Date.now(); logAct(d, 'a_restart', {}); db.save(); render(); }, 2500);
    },
    fwUpdate() { const d = curDevice(); d.firmware = CONFIG.latestFirmware; logAct(d, 'a_fw', { v: d.firmware }, 'ok'); db.save(); toast(t('tSaved')); render(); },
    removeDevice(el) {
      if (!el.dataset.ok) return ask('confirmRemove', 'removeDevice');
      S.modal = null; const d = curDevice(); S.db.devices = S.db.devices.filter((x) => x.id !== d.id);
      const next = db.myDevices()[0]; S.deviceId = next ? next.id : null; S.user.lastDevice = S.deviceId; S.tab = 'home';
      db.save(); render(); toast(t('tRemoved'));
    },
    signOut() { if (CLOUD) { sb.auth.signOut(); S.db.devices = []; } store.del(KEY_SESSION); S.user = null; S.authView = 'login'; S.tab = 'home'; render(); toast(t('tSignedOut')); },
    async resetDemo(el) {
      if (!el.dataset.ok) return ask('confirmReset', 'resetDemo');
      S.modal = null;
      if (CLOUD) {
        render();
        try { await seedDemo(true); const { data } = await sb.auth.getUser(); signIn(await cloudLoadUser(data.user), false); toast(t('tSaved')); }
        catch (e) { toast(t('tServerFail') + ' ' + e.message, 'warn'); }
        return;
      }
      db.reset(); store.del(KEY_SESSION); S.user = null; S.authView = 'login'; render(); },
  };
  function setLang(l) { S.lang = l === 'en' ? 'en' : 'ar'; store.set(KEY_LANG, S.lang); render(); }

  /* ------------------------------------------------------------------ */
  /* Events                                                               */
  /* ------------------------------------------------------------------ */
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (S.menuOpen && !e.target.closest('.devmenu')) { S.menuOpen = false; if (!el) { render(); return; } }
    if (!el) return;
    const fn = ACTIONS[el.dataset.act];
    if (fn) { if (el.tagName === 'A' && !/^tel:/.test(el.getAttribute('href') || '')) e.preventDefault(); fn(el, e); }
  });
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-form]'); if (!f) return;
    e.preventDefault();
    const fn = FORMS[f.dataset.form]; if (fn) fn(new FormData(f), f);
  });
  document.addEventListener('change', (e) => {
    const k = e.target.dataset && e.target.dataset.change; if (!k || !S.user) return;
    if (k === 'sound' || k === 'fastDemo') { S.user.settings[k] = e.target.checked; db.save(); toast(t('tSaved')); }
  });
  document.addEventListener('input', (e) => {
    if (e.target.dataset && e.target.dataset.change === 'vol') { const o = $('[data-vol]'); if (o) o.textContent = num(Number(e.target.value)); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (S.alert) closeAlert(); else if (S.modal) closeModal(); else if (S.menuOpen) { S.menuOpen = false; render(); } }
  });
  window.addEventListener('storage', (e) => { if (!CLOUD && e.key === KEY_DB) { db.load(); if (S.user) S.user = S.db.users.find((u) => u.id === S.user.id) || null; render(); } });

  /* ------------------------------------------------------------------ */
  /* Boot                                                                 */
  /* ------------------------------------------------------------------ */
  if (CLOUD) {
    S.db = { v: 2, users: [], devices: [] };
    S.booting = true; render();
    sb.auth.getSession().then(async ({ data }) => {
      if (data && data.session) {
        try { const u = await cloudLoadUser(data.session.user); S.booting = false; signIn(u, false); return; }
        catch (e) { console.error(e); }
      }
      S.booting = false; render();
    }).catch(() => { S.booting = false; render(); });
  } else {
    db.load(); db.save();
    const sid = store.get(KEY_SESSION);
    const su = sid && S.db.users.find((u) => u.id === sid);
    checkTests();
    if (su) signIn(su, false); else render();
  }
  setInterval(tick, 1000);

  // Exposed for debugging in the browser console.
  window.OmniDose = { S, db, CONFIG, cloud: CLOUD };
})();
