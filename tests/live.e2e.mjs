/**
 * CertiSphere — live-mode test (real accounts + shared data)
 * ----------------------------------------------------------------------
 * Starts a local stand-in for Supabase (tests/support/fake-supabase.mjs,
 * same API and same access rules as the SQL migration) and the app in live
 * mode, then checks sign-in, roles, client self-registration, Users &
 * Access, shared data between users, client data separation, attempts to
 * break the rules, refresh and sign-out.
 *
 *   npm run test:live            (HEADED=1 to watch)
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { server as fake, ANON_KEY, SERVICE_KEY } from './support/fake-supabase.mjs';

const SB_PORT = 54329, APP_PORT = 3107;
const SB = `http://127.0.0.1:${SB_PORT}`, APP = `http://127.0.0.1:${APP_PORT}`;
const results = [];
const check = (id, title, ok, detail = '') => {
  results.push({ id, ok: !!ok });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${id.padEnd(5)} ${title}${detail ? `  — ${detail}` : ''}`);
};
const section = (s) => console.log(`\n▶ ${s}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dump = async () => (await fetch(`${SB}/__dump`)).json();
const rowsOf = async (store) => (await dump()).app_data.filter((r) => r.store === store);

let page, app;
const dialogs = [];

const open = async (label) => {
  await page.locator('aside, nav, [class*=sidebar], [class*=Sidebar]').getByText(label, { exact: true }).first().click();
  await page.waitForTimeout(1200);
};
const signIn = async (email, password) => {
  await page.goto(`${APP}/login`, { waitUntil: 'networkidle' });
  await page.fill('#live-email', email);
  await page.fill('#live-password', password);
  await page.getByRole('button', { name: /^Sign in$/ }).click();
  await page.waitForTimeout(2500);
  await page.getByText("Let's get started").click({ timeout: 1000 }).catch(() => {});
};
const signOut = async () => {
  await page.getByRole('button', { name: /Logout/ }).first().click();
  await page.waitForTimeout(1800);
};
const localStore = (key) => page.evaluate((k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } }, key);
const accessToken = () => page.evaluate(() => {
  const k = Object.keys(localStorage).find((x) => /^sb-.*-auth-token$/.test(x));
  try { return JSON.parse(localStorage.getItem(k)).access_token; } catch { return null; }
});
const register = async (org, contact, email, pw) => {
  await page.goto(`${APP}/login`, { waitUntil: 'networkidle' });
  await page.getByText('New client? Register here').click(); await page.waitForTimeout(400);
  await page.fill('input[placeholder="Acme Industries Pvt Ltd"]', org);
  await page.fill('input[placeholder="Jane Doe"]', contact);
  await page.fill('input[placeholder="contact@acme.com"]', email);
  await page.fill('#reg-pw', pw); await page.fill('#reg-pw2', pw);
  await page.getByRole('button', { name: /Submit Registration/ }).click();
  await page.waitForTimeout(1500);
  return page.locator('body').innerText();
};
const createUser = async (email, name, role, clientName) => {
  await page.fill('#ua-email', email);
  await page.fill('#ua-name', name);
  await page.selectOption('#ua-role', role);
  if (clientName) await page.selectOption('#ua-client', { label: clientName });
  await page.getByRole('button', { name: /Create account/ }).click();
  await page.waitForTimeout(800);
  return (await page.locator('code').last().innerText().catch(() => '')).trim();
};

const run = async () => {
  await new Promise((r) => fake.listen(SB_PORT, '127.0.0.1', r));
  app = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', '--port', String(APP_PORT), '--strictPort', '--host', '127.0.0.1'], {
    stdio: 'ignore', shell: process.platform === 'win32',
    env: { ...process.env, VITE_SUPABASE_URL: SB, VITE_SUPABASE_ANON_KEY: ANON_KEY, SUPABASE_URL: SB, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY, VITE_DEMO_MODE: 'false' },
  });
  for (let i = 0; i < 60; i++) { await wait(1000); try { if ((await fetch(`${APP}/login`)).ok) break; } catch { /* starting */ } }
  await fetch(`${SB}/__reset`);
  await fetch(`${SB}/__seed-admin`, { method: 'POST', body: JSON.stringify({ email: 'admin@qmics.test', password: 'Admin@12345', fullName: 'QMICS Admin' }) });
  await fetch(`${SB}/__seed-admin`, { method: 'POST', body: JSON.stringify({ email: 'management@certisphere.test', password: 'Certi@Demo2026', fullName: 'Demo Management', demo: true }) });

  const browser = await chromium.launch({ headless: !process.env.HEADED });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });

  section('Sign-in page');
  await page.goto(`${APP}/login`, { waitUntil: 'networkidle' });
  const body = await page.locator('body').innerText();
  check('A1', 'Live sign-in form shown (email + password)', await page.locator('#live-email').isVisible() && await page.locator('#live-password').isVisible());
  check('A2', 'Old demo-mode role buttons and passwords are not on the live site', !/Demo accounts|SHOW DEMO LOGIN|AuditCoord@123/i.test(body));
  await page.fill('#live-email', 'admin@qmics.test'); await page.fill('#live-password', 'wrong-password');
  await page.getByRole('button', { name: /^Sign in$/ }).click(); await page.waitForTimeout(1200);
  check('A3', 'Wrong password is rejected with a message', /Incorrect email or password/.test(await page.locator('[role=alert]').innerText().catch(() => '')));
  check('A4', 'Demo credentials panel lists the demo logins from the server', (await page.locator('#live-demo-logins button').count()) === 1 && /Certi@Demo2026/.test(await page.locator('#live-demo-logins').innerText()));
  await page.locator('#live-demo-logins button', { hasText: 'Management' }).click(); await wait(800);
  check('A4b', 'Clicking a demo role only fills the form (no sign-in yet)', page.url().includes('/login') && (await page.inputValue('#live-email')) === 'management@certisphere.test' && (await page.inputValue('#live-password')) === 'Certi@Demo2026');
  await page.getByRole('button', { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/management\//, { timeout: 15000 }).catch(() => {});
  check('A5', 'Pressing Sign in after picking a demo role signs in', page.url().includes('/management/'), page.url().replace(APP, ''));
  await signOut();

  section('Management account & a clean start');
  await signIn('admin@qmics.test', 'Admin@12345');
  check('B1', 'Management signs in and lands on the Management dashboard', page.url().includes('/management/'), page.url().replace(APP, ''));
  check('B2', 'No demo data on the live site', ((await localStore('cms_client_registrations')) || []).length === 0);
  await page.goto(`${APP}/management/users`, { waitUntil: 'networkidle' }); await page.waitForTimeout(1200);
  check('B3', 'Users & Access lists the admin account', (await page.locator('table').innerText()).includes('admin@qmics.test'));
  const pwCoord = await createUser('cora@qmics.test', 'Cora Dinh', 'Audit Coordinator');
  const pwLead = await createUser('leo@qmics.test', 'Leo Ashford', 'Lead Auditor');
  const pwAud = await createUser('aaron@qmics.test', 'Aaron Diaz', 'Auditor');
  check('B4', 'Management creates Coordinator, Lead Auditor and Auditor accounts', [pwCoord, pwLead, pwAud].every((p) => p.length >= 12), `${(await dump()).profiles.length} accounts`);
  // Users & Access → change a login email (pencil next to the email)
  const changeEmail = async (from, to) => {
    await page.getByRole('button', { name: `Change email for ${from}` }).click();
    await page.getByLabel(`New email for ${from}`).fill(to);
    await page.getByRole('button', { name: 'Save', exact: true }).click(); await wait(1200);
    return page.locator('[role=status]').innerText().catch(() => '');
  };
  const ce1 = await changeEmail('aaron@qmics.test', 'aaron.new@qmics.test');
  check('B4d', 'Management changes a login email', /aaron.new@qmics.test/.test(ce1) && (await dump()).profiles.some((x) => x.email === 'aaron.new@qmics.test'), ce1);
  const ce2 = await changeEmail('aaron.new@qmics.test', 'leo@qmics.test');
  check('B4e', 'An email that is already another login is refused', /already the login of another account/.test(ce2), ce2);
  await page.getByRole('button', { name: 'Cancel' }).click().catch(() => {});
  await changeEmail('aaron.new@qmics.test', 'aaron@qmics.test');
  check('B4f', 'Changed back; password unchanged', (await dump()).profiles.some((x) => x.email === 'aaron@qmics.test'));
  // plain-text settings (EmailJS keys) must survive sign-out / sign-in
  await page.evaluate(() => { localStorage.setItem('cms_ejs_service_id', 'service_keep01'); localStorage.setItem('cms_ejs_tpl_application', 'template_keep02'); });
  await wait(1500);
  const ejsRow = (await dump()).app_data.find((r) => r.store === 'cms_ejs_service_id');
  await signOut();
  await signIn('admin@qmics.test', 'Admin@12345'); await wait(1500);
  const raw = await page.evaluate(() => [localStorage.getItem('cms_ejs_service_id'), localStorage.getItem('cms_ejs_tpl_application')]);
  check('B4g', 'Email Configuration keys stay saved after sign-out and sign-in', raw[0] === 'service_keep01' && raw[1] === 'template_keep02' && ejsRow?.data?.__raw === 'service_keep01', JSON.stringify(raw));
  await page.goto(`${APP}/management/users`, { waitUntil: 'networkidle' }); await page.waitForTimeout(1200);
  // Users & Access → sign-in page demo credentials
  await page.fill('#ua-demo-pw', 'Demo@Pass99');
  await page.getByRole('button', { name: 'Login page for leo@qmics.test' }).click(); await wait(1200);
  await page.getByRole('button', { name: /Apply to all shown accounts/ }).click(); await wait(1500);
  check('B4a', 'Management puts accounts on the sign-in page and changes the demo password', /Password changed to "Demo@Pass99" for 2 demo logins/.test(await page.locator('[role=status]').innerText().catch(() => '')));
  await signOut();
  await page.goto(`${APP}/login`, { waitUntil: 'networkidle' }); await wait(800);
  const demoTxt = await page.locator('#live-demo-logins').innerText().catch(() => '');
  check('B4b', 'Sign-in page shows the edited demo credentials', /Demo@Pass99/.test(demoTxt) && /Lead Auditor/.test(demoTxt) && !/Certi@Demo2026/.test(demoTxt));
  await page.locator('#live-demo-logins button', { hasText: 'Lead Auditor' }).click(); await wait(500);
  await page.getByRole('button', { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/lead-auditor\//, { timeout: 15000 }).catch(() => {});
  check('B4c', 'Clicking the edited demo login signs in (real password changed too)', page.url().includes('/lead-auditor/'), page.url().replace(APP, ''));
  await signOut();
  check('B5', 'Sign-out wipes this browser\'s copy of the data', (await localStore('cms_client_registrations')) === null);

  section('Client self-registration');
  const reg1 = await register('Sunrise Textiles Pvt Ltd', 'Ravi Teja', 'ravi@sunrise.test', 'Sunrise@123');
  check('C1', 'Registration creates the client and its login', /Your account is ready/.test(reg1));
  const d1 = await dump();
  const c1 = d1.app_data.find((r) => r.store === 'cms_client_registrations' && r.data.organizationName === 'Sunrise Textiles Pvt Ltd');
  const p1 = d1.profiles.find((p) => p.email === 'ravi@sunrise.test');
  check('C2', 'Server stored client, workflow (Registration Submitted) and an Auditee login linked to it',
    !!c1 && d1.app_data.some((r) => r.store === 'cms_audit_workflow' && r.client_id === c1.client_id && r.data.currentStage === 'Registration Submitted') && p1?.role === 'Auditee' && p1.client_id === c1.client_id);
  const reg1b = await register('Copycat Ltd', 'Someone', 'ravi@sunrise.test', 'Another@123');
  check('C3', 'The same email cannot register twice', /already exists/.test(reg1b));
  await register('Lotus Agro Foods', 'Suresh Reddy', 'suresh@lotus.test', 'Lotus@1234');
  const c2 = (await dump()).app_data.find((r) => r.store === 'cms_client_registrations' && r.data.organizationName === 'Lotus Agro Foods');
  check('C4', 'A second client gets its own client number', !!c2 && c2.client_id !== c1.client_id, `#${c1?.client_id} and #${c2?.client_id}`);

  section('Shared data between people');
  await signIn('admin@qmics.test', 'Admin@12345');
  await page.goto(`${APP}/management/client-onboarding`, { waitUntil: 'networkidle' }); await page.waitForTimeout(1200);
  const panel = page.locator('section[aria-label="Workflow step: Approve client & assign an Audit Coordinator"]');
  check('D1', 'Management sees both new clients waiting in Step 3', (await panel.innerText()).includes('Sunrise Textiles') && (await panel.innerText()).includes('Lotus Agro'));
  const rowSel = panel.locator('div').filter({ has: page.locator('strong', { hasText: 'Sunrise Textiles Pvt Ltd' }) }).filter({ has: page.locator('button') }).last();
  await rowSel.getByRole('button', { name: 'Assign coordinator' }).click();
  await rowSel.getByRole('button', { name: /Confirm: Assign coordinator/ }).click();
  await wait(1500);
  const wf1 = (await rowsOf('cms_audit_workflow')).find((r) => r.client_id === c1.client_id);
  check('D2', 'The change is saved on the server', wf1?.data.currentStage === 'Coordinator Assigned', wf1?.data.currentStage);
  await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(2500);
  check('D3', 'Refresh keeps Management signed in on the same page', page.url().includes('/management/client-onboarding'));
  await signOut();

  await signIn('cora@qmics.test', pwCoord);
  check('D4', 'Coordinator signs in with the password Management issued', page.url().includes('/auditor-coordinator/'));
  const dir = await page.evaluate(() => JSON.parse(localStorage.getItem('certi_staff_directory') || '[]'));
  check('D4a', 'Staff directory (real names for pickers & AI team suggestions) loads for staff', dir.some((p) => p.name === 'Leo Ashford' && p.role === 'Lead Auditor') && !dir.some((p) => /Auditee|Client/.test(p.role)), `${dir.length} staff`);
  const wfLocal = (await localStore('cms_audit_workflow')) || [];
  check('D5', 'Coordinator sees Management\'s change (shared, not per-browser)', wfLocal.some((w) => w.clientId === c1.client_id && w.currentStage === 'Coordinator Assigned'));
  await open('Audit Workflow');
  await page.getByText('Sunrise Textiles Pvt Ltd').first().click(); await page.waitForTimeout(500);
  await page.getByRole('button', { name: /Save Requirements Review/ }).click(); await wait(1500);
  const wf1b = (await rowsOf('cms_audit_workflow')).find((r) => r.client_id === c1.client_id);
  check('D6', 'Coordinator\'s requirements review is saved on the server', wf1b?.data.currentStage === 'Requirements Reviewed', wf1b?.data.currentStage);
  const coordTok = await accessToken();
  const usersApi = await page.evaluate(async (t) => (await fetch('/api/users', { headers: { authorization: `Bearer ${t}` } })).status, coordTok);
  check('D7', 'A Coordinator cannot list or manage staff accounts', usersApi === 403, `HTTP ${usersApi}`);
  const promote = await page.evaluate(async (t) => (await fetch('/api/users', { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'create', email: 'evil@x.test', role: 'Management' }) })).status, coordTok);
  check('D8', 'A Coordinator cannot create a Management account', promote === 403, `HTTP ${promote}`);
  await signOut();

  section('Client data separation');
  await signIn('ravi@sunrise.test', 'Sunrise@123');
  check('E1', 'Auditee signs in to the Auditee workspace', page.url().includes('/audit-client/'));
  const regsSeen = ((await localStore('cms_client_registrations')) || []).map((r) => r.organizationName);
  check('E2', 'Auditee sees only their own company', regsSeen.length === 1 && regsSeen[0] === 'Sunrise Textiles Pvt Ltd', regsSeen.join(', '));
  const wfSeen = ((await localStore('cms_audit_workflow')) || []).map((w) => w.clientId);
  check('E3', 'Auditee sees only their own workflow, with the Coordinator\'s latest change',
    wfSeen.length === 1 && wfSeen[0] === c1.client_id && (await localStore('cms_audit_workflow'))[0].currentStage === 'Requirements Reviewed');
  const tok = await accessToken();
  const readOther = await page.evaluate(async ([sb, key, t, id]) => {
    const r = await fetch(`${sb}/rest/v1/app_data?select=*&client_id=eq.${id}`, { headers: { apikey: key, authorization: `Bearer ${t}` } });
    return (await r.json()).length;
  }, [SB, ANON_KEY, tok, c2.client_id]);
  check('E4', 'Reading another client\'s data directly returns nothing', readOther === 0);
  const writeOther = await page.evaluate(async ([sb, key, t, id]) => {
    const r = await fetch(`${sb}/rest/v1/app_data?on_conflict=store,row_key`, {
      method: 'POST', headers: { apikey: key, authorization: `Bearer ${t}`, 'content-type': 'application/json', prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify([{ store: 'cms_audit_workflow', row_key: String(id), kind: 'array', pos: 0, client_id: id, data: { clientId: id, currentStage: 'Certification released', history: [] } }]),
    });
    return r.status;
  }, [SB, ANON_KEY, tok, c2.client_id]);
  check('E5', 'Changing another client\'s workflow is refused', writeOther === 403, `HTTP ${writeOther}`);
  const selfPromote = await page.evaluate(async ([sb, key, t]) => {
    const r = await fetch(`${sb}/rest/v1/profiles`, { method: 'POST', headers: { apikey: key, authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'x', email: 'x', role: 'Management' }) });
    return r.status;
  }, [SB, ANON_KEY, tok]);
  check('E6', 'An Auditee cannot give themselves another role', selfPromote === 403, `HTTP ${selfPromote}`);
  await signOut();

  section('One email for several companies');
  await signIn('admin@qmics.test', 'Admin@12345');
  await page.goto(`${APP}/management/users`, { waitUntil: 'networkidle' }); await wait(1200);
  await createUser('ravi@sunrise.test', 'Ravi Teja', 'Auditee', 'Lotus Agro Foods');
  const linkMsg = await page.locator('body').innerText();
  const pr = (await dump()).profiles.find((p) => p.email === 'ravi@sunrise.test');
  const usersCell = await page.locator('[data-testid="user-companies-ravi@sunrise.test"]').innerText().catch(() => '');
  check('M1', 'Creating a client login with an email that already has one links the new company to the same login',
    /added to that same login \(2 companies\)/.test(linkMsg) && [c1.client_id, c2.client_id].every((id) => (pr?.client_ids || []).map(Number).includes(Number(id))) && pr.client_id === c1.client_id && /Sunrise/.test(usersCell) && /Lotus/.test(usersCell),
    JSON.stringify({ ids: pr?.client_ids, cell: usersCell.replace(/\s+/g, ' ') }));
  await createUser('cora@qmics.test', 'Cora', 'Auditee', 'Lotus Agro Foods');
  check('M2', 'A staff email cannot be used as a client login', /staff login/.test(await page.locator('body').innerText()));
  await signOut();
  await signIn('ravi@sunrise.test', 'Sunrise@123');
  const sw = page.locator('[data-testid=company-switcher]');
  await sw.waitFor({ timeout: 5000 }).catch(() => {});
  const swOpts = await sw.locator('option').allInnerTexts().catch(() => []);
  check('M3', 'After sign-in the client picks the company (switcher with both companies)', swOpts.length === 2 && swOpts.includes('Sunrise Textiles Pvt Ltd') && swOpts.includes('Lotus Agro Foods'), swOpts.join(' | '));
  await Promise.all([page.waitForEvent('load', { timeout: 10000 }).catch(() => {}), sw.selectOption({ label: 'Lotus Agro Foods' })]);
  await page.waitForLoadState('networkidle'); await wait(2000);
  const regs2 = ((await localStore('cms_client_registrations')) || []).map((r) => r.organizationName);
  check('M4', 'Switching shows only the chosen company\'s data', regs2.length === 1 && regs2[0] === 'Lotus Agro Foods', regs2.join(', '));
  const tok2 = await accessToken();
  const badSwitch = await page.evaluate(async ([t]) => (await fetch('/api/users', { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'switch-client', clientId: 999999 }) })).status, [tok2]);
  check('M5', 'A client cannot switch to a company not linked to its login', badSwitch === 403, `HTTP ${badSwitch}`);
  await page.evaluate(async ([t, id]) => fetch('/api/users', { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'switch-client', clientId: id }) }), [tok2, c1.client_id]);
  await signOut();

  section('Visitors and disabled accounts');
  const anonRead = await page.evaluate(async ([sb, key]) => (await (await fetch(`${sb}/rest/v1/app_data?select=*`, { headers: { apikey: key, authorization: `Bearer ${key}` } })).json()).length, [SB, ANON_KEY]);
  check('F1', 'A signed-out visitor cannot read any data', anonRead === 0);
  await page.goto(`${APP}/enquiry`, { waitUntil: 'networkidle' });
  await page.fill('input[placeholder="Acme Corporation"]', 'Orbit Pharma');
  await page.fill('input[placeholder="Jane Doe"]', 'Meena Rao');
  await page.fill('input[placeholder="jane@acme.example"]', 'meena@orbit.test');
  await page.getByRole('button', { name: /Submit/ }).last().click(); await wait(1500);
  const enq = (await rowsOf('cms_client_enquiries_v1')).filter((r) => r.data.company === 'Orbit Pharma');
  check('F2', 'A visitor\'s website enquiry reaches the server (and only that record)', enq.length === 1 && (await rowsOf('cms_client_enquiries_v1')).length === 1);

  await signIn('cora@qmics.test', pwCoord);
  await open('Application');
  await page.locator('button').filter({ hasText: /^\s*Client Enquiry/ }).first().click(); await page.waitForTimeout(800);
  const enqRow = page.locator('tr').filter({ hasText: 'Orbit Pharma' }).first();
  check('F3', 'Coordinator sees the visitor\'s enquiry', await enqRow.isVisible());
  // Send the application form with an attachment (EmailJS not set up → email app + record)
  page.context().on('page', (pg) => pg.close().catch(() => {}));   // the mailto: window
  await enqRow.locator('button[title^="Send application form"]').click(); await wait(600);
  await page.locator('[data-testid=send-app-file]').setInputFiles({ name: 'QCS_Application_Form.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test application form') });
  await wait(300);
  await page.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; }; });
  await page.getByRole('button', { name: /Open email & record|Send email/ }).click(); await wait(2500);
  const mailto = decodeURIComponent((await page.evaluate(() => window.__opened[0] || '')).replace(/\+/g, ' '));
  const shortLink = (/https?:\/\/\S+\/api\/dl\?\S+/.exec(mailto) || [''])[0];
  const disp = (await rowsOf('cms_application_dispatch_v7')).map((r) => r.data).find((d) => d.organization === 'Orbit Pharma');
  check('F3a', 'Send application uploads the form to private storage and records it under Sent Application',
    !!disp?.attachment?.path && !disp.attachment.dataUrl && disp.attachment.name === 'QCS_Application_Form.pdf', disp?.attachment?.path || 'no record');
  const dl = disp?.attachment?.url ? await fetch(disp.attachment.url).then((r) => r.text()).catch(() => '') : '';
  check('F3b', 'The emailed download link returns the form', dl.includes('test application form'));
  const viaShort = shortLink ? await fetch(shortLink).then((r) => r.text()).catch(() => '') : '';
  check('F3b2', 'The email has a short download link (/api/dl) that opens the form', shortLink.length > 0 && shortLink.length < 200 && viaShort.includes('test application form'), `${shortLink.length} chars`);
  const forged = shortLink ? await fetch(shortLink.replace(/s=[^&]+/, 's=AAAAAAAAAAAAAAAAAAAAAA')).then((r) => r.status).catch(() => 0) : 0;
  check('F3b3', 'A changed / forged download link is refused', forged === 403, String(forged));
  check('F3c', 'Enquiry shows "Application sent" with the file', /Application sent/.test(await enqRow.innerText()) && (await enqRow.innerText()).includes('QCS_Application_Form.pdf'));
  const std = await page.evaluate(() => JSON.parse(localStorage.getItem('cms_standard_application_form') || 'null'));
  check('F3d', 'The form is saved as the standard application form for next time', std?.name === 'QCS_Application_Form.pdf');
  await enqRow.locator('button[title="Convert to client registration"]').click(); await wait(2000);
  const conv = (await dump()).profiles.find((p) => p.email === 'meena@orbit.test');
  check('F4', 'Converting it creates the client\'s real Auditee login', conv?.role === 'Auditee' && dialogs.some((d) => /Password: \S{12}/.test(d)));
  // The application form follows the client into the workflow
  const orbitId = conv?.client_id;
  await page.goto(`${APP}/auditor-coordinator/dashboard`, { waitUntil: 'networkidle' }).catch(() => {});
  await signOut();
  await signIn('admin@qmics.test', 'Admin@12345');
  await page.goto(`${APP}/management/workflow`, { waitUntil: 'networkidle' }); await wait(1200);
  await page.locator(`[data-testid=tracker-row-${orbitId}]`).click(); await wait(500);
  const appBox = page.locator(`[data-testid=client-app-${orbitId}]`);
  check('F4a', 'Workflow Tracker shows the application form sent to the client', (await appBox.innerText().catch(() => '')).includes('QCS_Application_Form.pdf'), (await appBox.innerText().catch(() => '')).replace(/\s+/g, ' '));
  await page.locator(`[data-testid=client-app-filled-${orbitId}]`).setInputFiles({ name: 'Orbit_filled_application.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 filled by client') });
  await wait(2000);
  const regOrbit = (await rowsOf('cms_client_registrations')).map((r) => r.data).find((r) => Number(r.id) === Number(orbitId));
  check('F4b', 'Management uploads the filled application returned by the client', regOrbit?.filledApplication?.name === 'Orbit_filled_application.pdf' && !!regOrbit.filledApplication.path && (await appBox.innerText()).includes('Orbit_filled_application.pdf'));
  await signOut();
  // Manual registration by the coordinator starts the workflow (no enquiry needed)
  await signIn('cora@qmics.test', pwCoord);
  await page.goto(`${APP}/auditor-coordinator/client-registration`, { waitUntil: 'networkidle' }); await wait(1000);
  await page.getByRole('button', { name: /Client Registration/ }).first().click(); await wait(500);
  await page.fill('input[name=organizationName]', 'Connect Solutions');
  await page.fill('input[name=contactPerson]', 'Sir');
  await page.fill('input[name=email]', 'rk@qmics.test');
  await page.fill('input[name=registrationNumber]', 'REG-CS-01');
  await page.selectOption('select[name=clientType]', 'Initial Certification');
  await page.locator('.standard-picker-trigger').click();
  const stdOpts = (await page.locator('.standard-picker-option-title').allInnerTexts()).join('|');
  check('F5a0', 'Client Registration offers CMMI, HACCP and GDP (approved by sir)', ['CMMI', 'HACCP', 'GDP', 'ISO 22000:2018'].every((x) => stdOpts.split('|').includes(x)), stdOpts);
  await page.locator('.standard-picker-option').first().click();
  await page.locator('button.submit-btn').click(); await wait(1500);
  const sendDlg = page.locator('[role=dialog][aria-label="Send application form"]');
  const autoOpened = await sendDlg.isVisible().catch(() => false);
  const dlgTo = autoOpened ? await sendDlg.locator('input[type=email]').first().inputValue().catch(() => '') : '';
  await sendDlg.getByRole('button', { name: 'Cancel' }).click().catch(() => {}); await wait(300);
  const note = await page.locator('body').innerText();
  const csReg = (await rowsOf('cms_client_registrations')).map((r) => r.data).find((r) => r.organizationName === 'Connect Solutions');
  const csWf = csReg && (await rowsOf('cms_audit_workflow')).map((r) => r.data).find((w) => Number(w.clientId) === Number(csReg.id));
  check('F5a', 'Manual Client Registration starts the workflow (stage 2/14) and no longer claims an email was sent',
    !!csWf && csWf.currentStage === 'Registration Submitted' && /workflow stage 2\/14/.test(note) && !/Email sent to/.test(note), csWf?.currentStage || 'no workflow');
  const rowBtn = page.locator(`[data-testid=reg-send-app-${csReg?.id}]`);
  await rowBtn.click().catch(() => {}); await wait(400);
  const reopened = await sendDlg.isVisible().catch(() => false);
  await sendDlg.getByRole('button', { name: 'Cancel' }).click().catch(() => {});
  check('F5a1', 'Client Registration: after saving, the application email opens for the new client; each row has a Send form button', autoOpened && dlgTo === 'rk@qmics.test' && reopened, JSON.stringify({ autoOpened, dlgTo, reopened }));
  await signOut();
  await signIn('admin@qmics.test', 'Admin@12345');
  await page.goto(`${APP}/management/client-onboarding`, { waitUntil: 'networkidle' }); await wait(1200);
  const onb = page.locator(`[data-wf-row="${csReg?.id}"]`);
  check('F5b', 'Management sees the manually registered client in Client Onboarding with its Application box', await onb.isVisible() && (await onb.innerText()).includes('Filled application from client'));
  // Manual mode: AI switched off hides every AI feature, the workflow still works
  const aiBefore = await page.locator('[data-testid^=ai-], [data-testid=role-ai-insights]').count();
  await page.locator('[data-testid=ai-toggle]').click(); await page.waitForLoadState('networkidle'); await wait(1500);
  const aiAfter = await page.locator('[data-testid^=ai-]:not([data-testid=ai-toggle]), [data-testid=role-ai-insights]').count();
  const qcsai = await page.getByText('QCSAI', { exact: true }).count();
  const assignBtn = await page.locator(`[data-wf-row="${csReg?.id}"]`).getByRole('button', { name: 'Assign coordinator' }).isVisible().catch(() => false);
  check('F5b1', 'AI switch OFF hides all AI (suggestions, insights, QCSAI) while workflow buttons still work', aiBefore > 0 && aiAfter === 0 && qcsai === 0 && assignBtn && /OFF/.test(await page.locator('[data-testid=ai-toggle]').innerText()), `ai before ${aiBefore}, after ${aiAfter}, QCSAI ${qcsai}`);
  await page.locator('[data-testid=ai-toggle]').click(); await page.waitForLoadState('networkidle'); await wait(1500);
  await onb.getByRole('button', { name: 'Assign coordinator' }).first().click(); await wait(400);
  const coordOpts = await onb.locator('select option').allInnerTexts().catch(() => []);
  await onb.getByRole('button', { name: /Cancel/ }).first().click().catch(() => {});
  check('F5b2', 'Coordinator dropdown lists only real Audit Coordinator accounts (no built-in names)', coordOpts.some((o) => o.includes('Cora Dinh')) && !coordOpts.some((o) => /Praveen/.test(o)), coordOpts.join(' | '));
  await page.evaluate(() => { window.open = () => null; });
  await onb.locator(`[data-testid=client-app-send-${csReg?.id}]`).click(); await wait(500);
  await page.getByRole('button', { name: /Open email & record|Send email/ }).click(); await wait(2000);
  const csReg2 = (await rowsOf('cms_client_registrations')).map((r) => r.data).find((r) => r.organizationName === 'Connect Solutions');
  check('F5c', '"Send form by email" works for a registered client and records the form sent', csReg2?.applicationFile?.name === 'QCS_Application_Form.pdf' && !!csReg2.applicationSentAt, csReg2?.applicationFile?.name || 'none');
  // Client Onboarding Letter: filled in automatically, emailed, recorded
  await page.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; }; });
  check('F5c2', 'Onboarding letter cannot be emailed before the filled application is received (sir\'s order)',
    await onb.locator(`[data-testid=client-letter-send-${csReg?.id}]`).isDisabled() && await onb.locator(`[data-testid=client-app-order-${csReg?.id}]`).isVisible());
  await onb.locator(`[data-testid=client-app-filled-${csReg?.id}]`).setInputFiles({ name: 'Connect_filled_application.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 filled') });
  await wait(2000);
  await onb.locator(`[data-testid=client-letter-send-${csReg?.id}]`).click(); await wait(1500);
  const letterName = await page.locator('[data-testid=send-letter-file]').innerText().catch(() => '');
  check('F5d', 'Onboarding letter is generated for the client and attached automatically', letterName.includes('Connect Solutions - Onboarding Letter.pdf'), letterName);
  await page.getByRole('button', { name: /Open email & record|Send email/ }).click(); await wait(2500);
  const letterMail = decodeURIComponent((await page.evaluate(() => window.__opened.find((u) => u.startsWith('mailto:')) || '')).replace(/\+/g, ' '));
  const letterLink = (/https?:\/\/\S+\/api\/dl\?\S+/.exec(letterMail) || [''])[0];
  const pdfHead = letterLink ? await fetch(letterLink).then((r) => r.text()).catch(() => '') : '';
  const csReg3 = (await rowsOf('cms_client_registrations')).map((r) => r.data).find((r) => r.organizationName === 'Connect Solutions');
  check('F5e', 'Letter email has a working download link and the send is recorded', /Welcome to QMICS Solutions Pvt\. Ltd\./.test(letterMail) && pdfHead.startsWith('%PDF') && !!csReg3?.onboardingLetterSentAt && (await onb.innerText()).includes('emailed'),
    JSON.stringify({ subj: /Welcome to QMICS Solutions Pvt\. Ltd\./.test(letterMail), pdf: pdfHead.slice(0, 160), link: letterLink, sent: !!csReg3?.onboardingLetterSentAt, shown: (await onb.innerText()).includes('emailed'), mail: letterMail.slice(0, 120) }));
  await onb.locator(`[data-testid=client-letter-${csReg?.id}]`).getByRole('button', { name: 'View' }).click(); await wait(1500);
  const viewerOpen = await page.locator('#cs-pdf-viewer iframe').isVisible().catch(() => false);
  const [dlEvt] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.locator('[data-testid=pdf-viewer-download]').click().catch(() => {})]);
  check('F5f', 'View opens the letter inside the page (no pop-up tab) and Download saves it', viewerOpen && dlEvt?.suggestedFilename() === 'Connect Solutions - Onboarding Letter.pdf', dlEvt?.suggestedFilename() || 'no download');
  await page.getByRole('button', { name: 'Close' }).click().catch(() => {});
  await signOut();

  await signIn('admin@qmics.test', 'Admin@12345');
  await page.goto(`${APP}/management/users`, { waitUntil: 'networkidle' }); await page.waitForTimeout(1200);
  await page.locator('tr').filter({ hasText: 'aaron@qmics.test' }).getByRole('button', { name: /Disable/ }).click(); await wait(800);
  await signOut();
  await page.goto(`${APP}/login`, { waitUntil: 'networkidle' });
  await page.fill('#live-email', 'aaron@qmics.test'); await page.fill('#live-password', pwAud);
  await page.getByRole('button', { name: /^Sign in$/ }).click(); await page.waitForTimeout(1500);
  check('F5', 'A disabled account cannot sign in', /disabled/i.test(await page.locator('[role=alert]').innerText().catch(() => '')) && page.url().includes('/login'));

  section('Certificate QR verification (public)');
  const svc = { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, 'content-type': 'application/json', prefer: 'resolution=merge-duplicates' };
  const vid = 977;
  await fetch(`${SB}/rest/v1/app_data?on_conflict=store,row_key`, { method: 'POST', headers: svc, body: JSON.stringify([
    { store: 'cms_client_registrations', row_key: String(vid), kind: 'array', pos: 90, client_id: vid, data: { id: vid, organizationName: 'Verify Test Ltd', standard: 'ISO 9001:2015', email: 'secret@verify.test' } },
    { store: 'cms_audit_workflow', row_key: String(vid), kind: 'array', pos: 90, client_id: vid, data: { clientId: vid, currentStage: 'Certification released', requirements: { scope: 'Testing services', standards: ['ISO 9001:2015'] }, history: [{ stage: 'Certification released', at: new Date().toISOString(), by: 'Management' }] } },
    { store: 'cms_workflow_flags_v1', row_key: String(vid), kind: 'map', pos: 0, client_id: vid, data: { certificateNumber: 'CS-2026-0977', certificateGeneratedAt: new Date().toISOString() } },
  ]) });
  await page.goto(`${APP}/verify/CS-2026-0977`, { waitUntil: 'networkidle' }); await wait(1200);
  const vText = await page.locator('body').innerText();
  check('Q1', 'Scanning the certificate QR opens a public page that confirms a valid certificate', /Valid certificate/.test(vText) && vText.includes('Verify Test Ltd') && vText.includes('ISO 9001:2015') && !vText.includes('secret@verify.test'), vText.replace(/\s+/g, ' ').slice(0, 160));
  await page.goto(`${APP}/verify/CS-2026-9999`, { waitUntil: 'networkidle' }); await wait(1200);
  check('Q2', 'A made-up certificate number is shown as not found', /Certificate not found/.test(await page.locator('body').innerText()));
  await fetch(`${SB}/rest/v1/app_data?on_conflict=store,row_key`, { method: 'POST', headers: svc, body: JSON.stringify([
    { store: 'cms_certificate_delivery_v1', row_key: 'cd-1', kind: 'array', pos: 0, client_id: null, data: { id: 'cd-1', clientId: String(vid), certificateNumber: 'QMICS-ISS-0042', standard: 'ISO 27001:2022', scope: 'IT services', issuedDate: '2026-11-01', expirationDate: '2029-10-31' } },
  ]) });
  await page.goto(`${APP}/verify/QMICS-ISS-0042`, { waitUntil: 'networkidle' }); await wait(1200);
  const v3 = await page.locator('body').innerText();
  check('Q3', 'Certificates issued from Certificate Delivery verify too', /Valid certificate/.test(v3) && v3.includes('Verify Test Ltd') && v3.includes('ISO 27001:2022'), v3.replace(/\s+/g, ' ').slice(60, 200));

  const vid2 = 978;
  await fetch(`${SB}/rest/v1/app_data?on_conflict=store,row_key`, { method: 'POST', headers: svc, body: JSON.stringify([
    { store: 'cms_client_registrations', row_key: String(vid2), kind: 'array', pos: 91, client_id: vid2, data: { id: vid2, organizationName: 'Scheme Number Ltd', standard: 'ISO 27001:2022' } },
    { store: 'cms_audit_workflow', row_key: String(vid2), kind: 'array', pos: 91, client_id: vid2, data: { clientId: vid2, currentStage: 'Certification released', requirements: { scope: 'Software services', standards: ['ISO 27001:2022'] }, history: [{ stage: 'Certification released', at: new Date().toISOString(), by: 'Management' }] } },
    { store: 'cms_workflow_flags_v1', row_key: String(vid2), kind: 'map', pos: 0, client_id: vid2, data: { certificateNumber: 'QMICS/ISMS/A/0978', certificateGeneratedAt: new Date().toISOString() } },
  ]) });
  await page.goto(`${APP}/verify/QMICS-ISMS-A-0978`, { waitUntil: 'networkidle' }); await wait(1200);
  const v4 = await page.locator('body').innerText();
  const gen = await page.evaluate(async () => { const m = await import('/src/utils/certificateNumber.ts'); return [m.makeCertificateNumber(28, 'ISO 27001:2022'), m.makeCertificateNumber(5, 'ISO 9001:2015'), m.makeCertificateNumber(33, 'CMMI'), m.verifyKey('QMICS/ISMS/A/0028')]; });
  check('Q4', 'New numbers by scheme (QMICS/ISMS/A/0028); the QR link form QMICS-ISMS-A-0978 verifies', /Valid certificate/.test(v4) && v4.includes('QMICS/ISMS/A/0978') && gen.join('|') === 'QMICS/ISMS/A/0028|QMICS/QMS/A/0005|QMICS/CMMI/A/0033|QMICS-ISMS-A-0028', gen.join('|'));

  check('Z1', 'No JavaScript errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  await browser.close();
};

run()
  .catch((e) => check('X', 'Test stopped', false, (e?.message || String(e)).split('\n')[0]))
  .finally(() => {
    app?.kill(); fake.close();
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n${'═'.repeat(60)}\n${results.length - failed}/${results.length} live-mode checks passed${failed ? ` · ${failed} FAILED` : ' ✔'}`);
    process.exit(failed ? 1 : 0);
  });
