// OmniDose console — WhatsApp alerts and escalation.
// Deploy in Supabase → Edge Functions → name: omnidose-alerts, with "Verify JWT" turned OFF
// (this function checks the user's login itself, and the every-minute job uses CRON_SECRET).
//
// Secrets (Edge Functions → Secrets):
//   WHATSAPP_TOKEN            Meta access token (never put it in the web page or GitHub)
//   WHATSAPP_PHONE_NUMBER_ID  Meta test number's "Phone number ID"
//   CRON_SECRET               any long random text; the same value goes in supabase/cron.sql
//   DEMO_PHONE                (optional) WhatsApp number used for the Asim demo devices, e.g. +9665XXXXXXXX
//   WHATSAPP_TEMPLATE         (optional) approved template name with one body variable {{1}}
//   WHATSAPP_TEMPLATE_LANG    (optional) template language code, default "ar"
//
// Actions (POST JSON { action, ... }):
//   seed-demo  create the demo caregiver "Asim" (password 123456) and his two devices
//   start      send the patient reminder and start the escalation timer
//   drawer     the drawer was opened: stop the timer (and tell the family, if enabled)
//   cancel     stop a running test
//   tick       escalate every test whose time is up (called by the minute job and by the app)
//
// Meta webhook (same URL): GET verifies the subscription; POST delivers message statuses
// (sent / delivered / read / failed + Meta's error), saved to wa_status and shown in the app.

import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const WA_TOKEN = Deno.env.get('WHATSAPP_TOKEN') ?? '';
const WA_PHONE_ID = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') ?? '';
const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';
const DEMO_PHONE = Deno.env.get('DEMO_PHONE') ?? '';
const WA_TEMPLATE = Deno.env.get('WHATSAPP_TEMPLATE') ?? '';
const WA_TEMPLATE_LANG = Deno.env.get('WHATSAPP_TEMPLATE_LANG') ?? 'ar';
// Token you type into Meta → WhatsApp → Configuration → Webhook ("Verify token").
const WA_VERIFY_TOKEN = Deno.env.get('WHATSAPP_VERIFY_TOKEN') || CRON_SECRET;
const GRAPH = 'https://graph.facebook.com/v21.0';

const DEMO_EMAIL = 'asim@omnidose.demo';
const DEMO_PASSWORD = '123456';
const DEMO_DEVICE_IDS = ['dev_dad', 'dev_mom'];

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

type Json = Record<string, any>;
type Msg = { to: string; name: unknown; kind: string; text: string; at: string; state: string; error?: string; waId?: string };

// ---------------------------------------------------------------- WhatsApp

async function sendWhatsApp(to: string, name: unknown, kind: string, text: string): Promise<Msg> {
  const rec: Msg = { to, name, kind, text, at: new Date().toISOString(), state: 'failed' };
  if (!WA_TOKEN || !WA_PHONE_ID) {
    rec.error = 'WhatsApp is not set up: add WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID secrets';
    return rec;
  }
  const digits = String(to || '').replace(/\D/g, '');
  if (digits.length < 8) { rec.error = 'Invalid phone number'; return rec; }

  const message = WA_TEMPLATE
    ? {
      type: 'template',
      template: {
        name: WA_TEMPLATE,
        language: { code: WA_TEMPLATE_LANG },
        // Template variables cannot contain new lines.
        components: [{ type: 'body', parameters: [{ type: 'text', text: text.replace(/\s*\n+\s*/g, ' · ').slice(0, 1000) }] }],
      },
    }
    : { type: 'text', text: { body: text, preview_url: false } };

  try {
    const res = await fetch(`${GRAPH}/${WA_PHONE_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${WA_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: digits, ...message }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      rec.state = 'sent';
      rec.waId = data?.messages?.[0]?.id;
    } else {
      const e = data?.error ?? {};
      rec.error = [e.code, e.error_data?.details || e.message].filter(Boolean).join(': ') || `HTTP ${res.status}`;
    }
  } catch (err) {
    rec.error = String(err);
  }
  return rec;
}

// ---------------------------------------------------------------- helpers

async function userFrom(req: Request) {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token || token.startsWith('sb_')) return null; // publishable key, not a user session
  const { data, error } = await admin.auth.getUser(token);
  return error ? null : data.user;
}

async function getTest(id: string, ownerId: string) {
  const { data } = await admin.from('alert_tests').select('*').eq('id', id).eq('owner_id', ownerId).maybeSingle();
  return data;
}

async function appendMessages(id: string, msgs: Msg[], patch: Json = {}) {
  const { data: row } = await admin.from('alert_tests').select('messages').eq('id', id).single();
  const messages = [...((row?.messages as Msg[]) ?? []), ...msgs];
  const { data } = await admin.from('alert_tests').update({ ...patch, messages }).eq('id', id).select('*').single();
  return data;
}

async function findUserByEmail(email: string) {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) return null;
    const hit = data.users.find((u) => (u.email ?? '').toLowerCase() === email);
    if (hit) return hit;
    if (data.users.length < 200) break;
  }
  return null;
}

function withDemoPhones(dev: Json) {
  if (!DEMO_PHONE) return dev;
  const d = structuredClone(dev);
  if (d.patient) d.patient.phone = DEMO_PHONE;
  (d.caregivers ?? []).forEach((c: Json) => { c.phone = DEMO_PHONE; });
  return d;
}

// ---------------------------------------------------------------- actions

async function seedDemo(req: Request, body: Json) {
  const devices: Json[] = Array.isArray(body.devices) ? body.devices.filter((d: Json) => DEMO_DEVICE_IDS.includes(d?.id)) : [];

  // Find or create the demo user (and repair it if the login exists without a profile).
  const { data: prof, error: profErr } = await admin.from('profiles').select('id').ilike('username', 'asim').maybeSingle();
  if (profErr) return json({ error: 'Database not ready (run supabase/schema.sql): ' + profErr.message }, 500);
  let demoId = prof?.id as string | undefined;
  if (!demoId) {
    const meta = { username: 'Asim', name: 'Asim', phone: DEMO_PHONE || '+966500000001', role: 'caregiver' };
    const { data, error } = await admin.auth.admin.createUser({ email: DEMO_EMAIL, password: DEMO_PASSWORD, email_confirm: true, user_metadata: meta });
    if (data?.user) {
      demoId = data.user.id;
    } else {
      // The login already exists (e.g. created before the database was set up): reuse it.
      const existing = await findUserByEmail(DEMO_EMAIL);
      if (!existing) return json({ error: 'Could not create demo user: ' + (error?.message ?? 'unknown error') }, 500);
      demoId = existing.id;
      await admin.auth.admin.updateUserById(demoId, { password: DEMO_PASSWORD, email_confirm: true, user_metadata: meta });
    }
    // Make sure the profile exists (the sign-up trigger may not have been installed yet).
    const { error: upErr } = await admin.from('profiles').upsert({ id: demoId, username: meta.username, name: meta.name, phone: meta.phone, role: meta.role }, { onConflict: 'id' });
    if (upErr) return json({ error: 'Could not create demo profile: ' + upErr.message }, 500);
  }

  // Reset is only allowed for the demo user themself.
  if (body.reset) {
    const user = await userFrom(req);
    if (!user || user.id !== demoId) return json({ error: 'Not allowed' }, 403);
    await admin.from('devices').delete().eq('owner_id', demoId);
    await admin.from('profiles').update({ settings: { timeFormat: '12', sound: true, fastDemo: false }, last_device: 'dev_dad' }).eq('id', demoId);
  }

  const { count } = await admin.from('devices').select('id', { count: 'exact', head: true }).eq('owner_id', demoId);
  if (!count && devices.length) {
    const rows = devices.map((d) => {
      const data = withDemoPhones(d);
      delete data.test;
      return { id: d.id, owner_id: demoId, serial: String(d.serial), data };
    });
    const { error } = await admin.from('devices').upsert(rows);
    if (error) return json({ error: 'Could not create demo devices: ' + error.message }, 500);
    await admin.from('profiles').update({ last_device: 'dev_dad' }).eq('id', demoId);
  }
  return json({ ok: true });
}

async function start(userId: string, body: Json) {
  const { data: dev } = await admin.from('devices').select('*').eq('id', body.deviceId).eq('owner_id', userId).maybeSingle();
  if (!dev) return json({ error: 'Device not found' }, 404);
  const data = dev.data as Json;
  const patient = data.patient ?? {};
  const cg = (data.caregivers ?? [])[0] ?? null;
  if (!cg) return json({ error: 'Add a caregiver first' }, 400);

  const minutes = Math.min(Math.max(Number(body.minutes) || 15, 1), 120);
  const unit = body.fast ? 1000 : 60000;
  const texts = body.texts ?? {};

  // Only one running test per device.
  await admin.from('alert_tests').update({ status: 'cancelled' }).eq('device_id', dev.id).eq('status', 'waiting');

  const { data: row, error } = await admin.from('alert_tests').insert({
    device_id: dev.id,
    owner_id: userId,
    due_at: new Date(Date.now() + minutes * unit).toISOString(),
    caregiver: { name: cg.name, phone: cg.phone },
    payload: {
      minutes, fast: !!body.fast, slotTime: body.slotTime ?? null, meds: body.meds ?? [],
      escalateText: String(texts.escalate ?? '').slice(0, 1500),
      shareTaken: !!data.alerts?.shareTaken,
    },
  }).select('*').single();
  if (error) return json({ error: error.message }, 500);

  const msg = await sendWhatsApp(patient.phone, patient.name, 'patient_reminder', String(texts.patient ?? '').slice(0, 1500));
  const updated = await appendMessages(row.id, [msg]);
  return json({ test: updated });
}

async function drawer(userId: string, body: Json) {
  const now = new Date().toISOString();
  // Claim the test only if it is still waiting (prevents a race with the escalation job).
  const { data: claimed } = await admin.from('alert_tests').update({ status: 'taken', taken_at: now })
    .eq('id', body.testId).eq('owner_id', userId).eq('status', 'waiting').select('*');
  const row = claimed?.[0];
  if (!row) return json({ test: await getTest(body.testId, userId) });
  if (row.payload?.shareTaken && row.caregiver?.phone && body.text) {
    const msg = await sendWhatsApp(row.caregiver.phone, row.caregiver.name, 'caregiver_taken', String(body.text).slice(0, 1500));
    return json({ test: await appendMessages(row.id, [msg]) });
  }
  return json({ test: row });
}

async function cancel(userId: string, body: Json) {
  await admin.from('alert_tests').update({ status: 'cancelled' }).eq('id', body.testId).eq('owner_id', userId).eq('status', 'waiting');
  return json({ test: await getTest(body.testId, userId) });
}

async function tick(userId: string | null) {
  let q = admin.from('alert_tests').select('id').eq('status', 'waiting').lte('due_at', new Date().toISOString()).limit(50);
  if (userId) q = q.eq('owner_id', userId);
  const { data: due } = await q;
  const done: Json[] = [];
  for (const { id } of due ?? []) {
    const { data: claimed } = await admin.from('alert_tests').update({ status: 'escalating' }).eq('id', id).eq('status', 'waiting').select('*');
    const row = claimed?.[0];
    if (!row) continue; // someone else got it first
    const msg = await sendWhatsApp(row.caregiver?.phone, row.caregiver?.name, 'caregiver_escalation', row.payload?.escalateText || 'OmniDose: a dose was not taken.');
    done.push(await appendMessages(row.id, [msg], { status: 'escalated', escalated_at: new Date().toISOString() }));
  }
  return json({ escalated: done.length, tests: userId ? done : undefined });
}

// ---------------------------------------------------------------- Meta webhook (delivery status)

async function metaStatuses(body: Json) {
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const st of change.value?.statuses ?? []) {
        const err = (st.errors ?? [])[0] ?? null;
        const error = err ? [err.code, err.error_data?.details || err.message || err.title].filter(Boolean).join(': ') : null;
        await admin.from('wa_status').upsert({
          id: st.id, status: st.status, recipient: st.recipient_id, error, raw: st, updated_at: new Date().toISOString(),
        });
        // Attach the status to the matching message in an alert test, if any.
        const { data: rows } = await admin.from('alert_tests').select('id, messages').contains('messages', [{ waId: st.id }]).limit(1);
        const row = rows?.[0];
        if (row) {
          const rank: Record<string, number> = { sent: 1, delivered: 2, read: 3, failed: 4 };
          const messages = (row.messages as Json[]).map((m) => {
            if (m.waId !== st.id) return m;
            if ((rank[m.delivery] ?? 0) > (rank[st.status] ?? 0) && st.status !== 'failed') return m;
            return { ...m, delivery: st.status, deliveryError: error };
          });
          await admin.from('alert_tests').update({ messages }).eq('id', row.id);
        }
      }
    }
  }
  return new Response('ok', { headers: cors });
}

// ---------------------------------------------------------------- router

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  // Meta webhook verification handshake.
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams;
    if (q.get('hub.mode') === 'subscribe' && WA_VERIFY_TOKEN && q.get('hub.verify_token') === WA_VERIFY_TOKEN) {
      return new Response(q.get('hub.challenge') ?? '', { status: 200 });
    }
    return new Response('Forbidden', { status: 403 });
  }
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  let body: Json = {};
  try { body = await req.json(); } catch { /* empty body */ }
  const action = String(body.action ?? '');

  try {
    if (body.object === 'whatsapp_business_account') return await metaStatuses(body);

    if (action === 'seed-demo') return await seedDemo(req, body);

    if (action === 'tick' && CRON_SECRET && req.headers.get('x-cron-secret') === CRON_SECRET) return await tick(null);

    const user = await userFrom(req);
    if (!user) return json({ error: 'Please sign in again' }, 401);

    switch (action) {
      case 'start': return await start(user.id, body);
      case 'drawer': return await drawer(user.id, body);
      case 'cancel': return await cancel(user.id, body);
      case 'tick': return await tick(user.id);
      default: return json({ error: 'Unknown action' }, 400);
    }
  } catch (err) {
    console.error(err);
    return json({ error: String(err) }, 500);
  }
});
