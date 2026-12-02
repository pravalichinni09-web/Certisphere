/**
 * CompanySwitcher — one email for several companies.
 * A client login (Auditee / Client Coordinator) linked to more than one
 * company picks which company it is working on. Hidden when there is only one.
 */
import React, { useEffect, useState } from 'react';
import { Building2 } from 'lucide-react';
import { isLiveMode, apiFetch } from '../lib/liveAuth';
import { flushCloudSync } from '../lib/cloudSync';

const CLIENT_ROLES = ['Auditee', 'Client Coordinator'];

const CompanySwitcher: React.FC<{ role: string }> = ({ role }) => {
  const [list, setList] = useState<{ id: number; name: string }[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!isLiveMode() || !CLIENT_ROLES.includes(role)) return;
    let off = false;
    void apiFetch('/api/users', { action: 'my-companies' }).then((r) => {
      if (off || !r.ok) return;
      setList(r.data?.companies || []);
      setActive(Number(r.data?.active) || null);
    });
    return () => { off = true; };
  }, [role]);

  if (list.length < 2) return null;

  const change = async (id: number) => {
    if (id === active) return;
    setBusy(true); setErr(null);
    try { await flushCloudSync(); } catch { /* ignore */ }
    const r = await apiFetch('/api/users', { action: 'switch-client', clientId: id });
    if (!r.ok) { setErr(r.data?.error || 'Could not switch company.'); setBusy(false); return; }
    window.location.reload();
  };

  return (
    <div style={{ padding: '0 14px', margin: '4px 0 10px' }}>
      <label style={{ display: 'grid', gap: 4, fontSize: 11.5, fontWeight: 700, color: '#cbd5e1' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><Building2 size={13} /> Company ({list.length})</span>
        <select data-testid="company-switcher" value={active ?? ''} disabled={busy} onChange={(e) => void change(Number(e.target.value))}
          style={{ width: '100%', padding: '6px 8px', borderRadius: 8, border: '1px solid rgba(255,255,255,.25)', background: '#0f172a', color: '#f8fafc', fontSize: 12.5 }}>
          {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      {busy && <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 3 }}>Switching…</div>}
      {err && <div style={{ fontSize: 11, color: '#fecaca', marginTop: 3 }}>{err}</div>}
    </div>
  );
};

export default CompanySwitcher;
