/**
 * /api/users — account management (live mode)
 * ----------------------------------------------------------------------
 *   GET                                   list all accounts       (Management)
 *   POST { action: 'create', email, fullName, role, clientId?, password? }
 *        Management may create any role; an Audit Coordinator may create
 *        client logins (Auditee / Client Coordinator) only.
 *        Returns the password once, so it can be handed to the person.
 *   POST { action: 'update', id, role?, clientId?, fullName?, active? }   (Management)
 *   POST { action: 'reset-password', id }                                 (Management)
 *   POST { action: 'demo-login', id, show, password? }                    (Management)
 *   POST { action: 'my-companies' }               client login: the companies linked to it
 *   POST { action: 'switch-client', clientId }    client login: work on another linked company
 *
 * One email for several companies: creating a client login with an email that
 * already belongs to a client login links the new company to that same login
 * (profiles.client_ids). The person then switches company after signing in.
 *        show=true  → sets the account's password and lists it on the sign-in page
 *        show=false → removes it from the sign-in page
 */
import {
  adminClient, callerProfile, readBody, send, tempPassword, isEmail,
  ALL_ROLES, CLIENT_ROLES,
} from './_lib/supabaseAdmin.js';

/** All companies linked to a client login (its current one first). */
const companyIds = (p) => {
  const ids = [p?.client_id, ...(Array.isArray(p?.client_ids) ? p.client_ids : [])].map(Number).filter((n) => Number.isFinite(n) && n > 0);
  return [...new Set(ids)];
};

export default async function handler(req, res) {
  const admin = adminClient();
  if (!admin) return send(res, 503, { error: 'Account management is not configured on the server (SUPABASE_SERVICE_ROLE_KEY missing).' });

  const me = await callerProfile(admin, req);
  if (!me) return send(res, 401, { error: 'Please sign in again.' });

  if (req.method === 'GET') {
    if (me.role !== 'Management') return send(res, 403, { error: 'Only Management can view all accounts.' });
    const { data, error } = await admin.from('profiles').select('*').order('created_at', { ascending: true });
    if (error) return send(res, 500, { error: error.message });
    const { data: demo } = await admin.from('demo_logins').select('user_id,password');
    return send(res, 200, { users: data, demo: demo || [] });
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });

  const body = readBody(req);

  if (body.action === 'create') {
    const email = String(body.email || '').trim().toLowerCase();
    const role = String(body.role || '');
    const clientId = body.clientId === undefined || body.clientId === null || body.clientId === '' ? null : Number(body.clientId);
    if (!isEmail(email)) return send(res, 400, { error: 'Enter a valid email address.' });
    if (!ALL_ROLES.includes(role)) return send(res, 400, { error: 'Choose a valid role.' });
    if (me.role !== 'Management' && !(me.role === 'Audit Coordinator' && CLIENT_ROLES.includes(role))) {
      return send(res, 403, { error: 'You are not allowed to create this type of account.' });
    }
    if (CLIENT_ROLES.includes(role) && !Number.isFinite(clientId)) return send(res, 400, { error: 'Client logins must be linked to a client.' });

    // Same email already a client login → link this company to it (one email, many companies)
    if (CLIENT_ROLES.includes(role)) {
      const { data: existing } = await admin.from('profiles').select('*').ilike('email', email).maybeSingle();
      if (existing) {
        if (!CLIENT_ROLES.includes(existing.role)) return send(res, 409, { error: `${email} is a staff login and cannot be used for a client.` });
        const ids = companyIds(existing);
        if (!ids.includes(clientId)) ids.push(clientId);
        const { error: lErr } = await admin.from('profiles').update({ client_ids: ids, active: true, updated_at: new Date().toISOString() }).eq('id', existing.id);
        if (lErr) return send(res, 400, { error: /client_ids/.test(lErr.message || '') ? 'One email for several companies is not switched on yet: run supabase/multi_company_logins.sql in Supabase first.' : lErr.message });
        return send(res, 200, { id: existing.id, email, linked: true, companies: ids.length });
      }
    }

    const password = body.password && String(body.password).length >= 8 ? String(body.password) : tempPassword();
    const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !created?.user) {
      const exists = /already|registered|exists/i.test(error?.message || '');
      return send(res, exists ? 409 : 400, { error: exists ? 'An account with this email already exists.' : (error?.message || 'Could not create the account.') });
    }
    const { error: pErr } = await admin.from('profiles').insert({
      id: created.user.id, email, full_name: String(body.fullName || '').trim() || email,
      role, client_id: CLIENT_ROLES.includes(role) ? clientId : null, active: true,
    });
    if (pErr) {
      await admin.auth.admin.deleteUser(created.user.id);
      return send(res, 400, { error: pErr.message });
    }
    return send(res, 200, { id: created.user.id, email, password });
  }

  // ---- a client login with several companies ----
  if (body.action === 'my-companies' || body.action === 'switch-client') {
    if (!CLIENT_ROLES.includes(me.role)) return send(res, 403, { error: 'Only client logins have companies.' });
    const { data: prof } = await admin.from('profiles').select('*').eq('id', me.id).maybeSingle();
    const ids = companyIds(prof || me);
    if (body.action === 'switch-client') {
      const target = Number(body.clientId);
      if (!ids.includes(target)) return send(res, 403, { error: 'This company is not linked to your login.' });
      const { error } = await admin.from('profiles').update({ client_id: target, updated_at: new Date().toISOString() }).eq('id', me.id);
      if (error) return send(res, 400, { error: error.message });
      return send(res, 200, { clientId: target });
    }
    const { data: regs } = await admin.from('app_data').select('row_key,data').eq('store', 'cms_client_registrations');
    const name = (id) => (regs || []).find((r) => Number(r.row_key) === id || Number(r.data?.id) === id)?.data?.organizationName || `Client #${id}`;
    return send(res, 200, { active: (prof || me).client_id, companies: ids.map((id) => ({ id, name: name(id) })) });
  }

  if (me.role !== 'Management') return send(res, 403, { error: 'Only Management can change accounts.' });

  if (body.action === 'update') {
    const patch = { updated_at: new Date().toISOString() };
    if (body.fullName !== undefined) patch.full_name = String(body.fullName).trim();
    if (body.role !== undefined) {
      if (!ALL_ROLES.includes(body.role)) return send(res, 400, { error: 'Choose a valid role.' });
      patch.role = body.role;
    }
    if (body.clientId !== undefined) patch.client_id = body.clientId === null || body.clientId === '' ? null : Number(body.clientId);
    if (body.active !== undefined) patch.active = !!body.active;
    if (body.removeClientId !== undefined) {
      // unlink one company from a login that has several
      const { data: cur } = await admin.from('profiles').select('*').eq('id', body.id).maybeSingle();
      if (!cur) return send(res, 404, { error: 'Account not found.' });
      const rm = Number(body.removeClientId);
      const ids = companyIds(cur).filter((x) => x !== rm);
      if (!ids.length) return send(res, 400, { error: 'A client login needs at least one company. Disable the login instead.' });
      patch.client_ids = ids;
      if (Number(cur.client_id) === rm) patch.client_id = ids[0];
    }
    if (body.id === me.id && (patch.active === false || (patch.role && patch.role !== 'Management'))) {
      return send(res, 400, { error: 'You cannot disable your own account or remove your own Management role.' });
    }
    const { data, error } = await admin.from('profiles').update(patch).eq('id', body.id).select().maybeSingle();
    if (error) return send(res, 400, { error: error.message });
    if (!data) return send(res, 404, { error: 'Account not found.' });
    // keep the sign-in page's demo list in step with the account
    if (data.active === false) await admin.from('demo_logins').delete().eq('user_id', data.id);
    else if (patch.role) await admin.from('demo_logins').update({ role: data.role, updated_at: patch.updated_at }).eq('user_id', data.id);
    return send(res, 200, { user: data });
  }

  if (body.action === 'change-email') {
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(res, 400, { error: 'Enter a valid email address.' });
    const { data: taken } = await admin.from('profiles').select('id').ilike('email', email).neq('id', body.id).maybeSingle();
    if (taken) return send(res, 409, { error: `${email} is already the login of another account. Change or disable that account first.` });
    const { error: aErr } = await admin.auth.admin.updateUserById(body.id, { email, email_confirm: true });
    if (aErr) {
      const exists = /already|registered|exists/i.test(aErr.message || '');
      return send(res, exists ? 409 : 400, { error: exists ? `${email} is already the login of another account.` : aErr.message });
    }
    const now = new Date().toISOString();
    const { data, error } = await admin.from('profiles').update({ email, updated_at: now }).eq('id', body.id).select().maybeSingle();
    if (error) return send(res, 400, { error: error.message });
    await admin.from('demo_logins').update({ email, updated_at: now }).eq('user_id', body.id);
    return send(res, 200, { user: data });
  }

  if (body.action === 'reset-password') {
    const password = tempPassword();
    const { error } = await admin.auth.admin.updateUserById(body.id, { password });
    if (error) return send(res, 400, { error: error.message });
    await admin.from('demo_logins').delete().eq('user_id', body.id); // old demo password no longer works
    return send(res, 200, { password });
  }

  if (body.action === 'demo-login') {
    if (!body.show) {
      const { error } = await admin.from('demo_logins').delete().eq('user_id', body.id);
      if (error) return send(res, 400, { error: error.message });
      return send(res, 200, { ok: true });
    }
    const password = String(body.password || '');
    if (password.length < 8) return send(res, 400, { error: 'Demo password must be at least 8 characters.' });
    const { data: prof, error: gErr } = await admin.from('profiles').select('id,email,role,active').eq('id', body.id).maybeSingle();
    if (gErr) return send(res, 400, { error: gErr.message });
    if (!prof) return send(res, 404, { error: 'Account not found.' });
    if (!prof.active) return send(res, 400, { error: 'Enable this account before showing it on the sign-in page.' });
    const { error: aErr } = await admin.auth.admin.updateUserById(prof.id, { password });
    if (aErr) return send(res, 400, { error: aErr.message });
    const { error: dErr } = await admin.from('demo_logins').upsert(
      { user_id: prof.id, email: prof.email, role: prof.role, password, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' });
    if (dErr) return send(res, 400, { error: dErr.message });
    return send(res, 200, { ok: true });
  }

  return send(res, 400, { error: 'Unknown action.' });
}
