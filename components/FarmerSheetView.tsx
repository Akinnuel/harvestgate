'use client';

import { useEffect, useMemo, useState } from 'react';
import { DISTRICTS } from '@/lib/data';
import { DEMO_WEEK, dueThisWeek, formatNaira, maskPhone } from '@/lib/sunday';
import type { Language, RecordStatus, SheetFarmer, SupplyRecord } from '@/lib/types';

const LANGUAGES: Language[] = ['Yoruba', 'Hausa', 'Igbo', 'Pidgin'];
const PAGE_SIZE = 50;

function emptyFarmer(index: number): SheetFarmer {
  const clusterDistrict = DISTRICTS[index % DISTRICTS.length];
  return {
    id: `F-MANUAL-${Date.now().toString(36).toUpperCase()}`,
    dummyName: 'New farmer (dummy)',
    clusterId: `MANUAL-${index}`,
    clusterName: 'Manual cluster (dummy)',
    district: clusterDistrict.name,
    phoneType: 'feature phone',
    language: clusterDistrict.language,
    farmSizeBand: '1–2 ha',
    expectedYieldTonnes: 1,
    harvestWindow: { startDay: DEMO_WEEK.startDay, endDay: DEMO_WEEK.endDay },
    contractStatus: 'verbal',
    paymentDelayFlag: false,
    lastConfirmationDaysAgo: 0,
    missedConfirmations: 0,
    priceGapExposure: 0,
    phone: '+234800000000',
    crop: 'Tomato',
    expectedBaskets: 50,
    basketKg: 20,
    harvestDate: '2026-01-05',
    manual: true,
  };
}

export default function FarmerSheetView({
  farmers,
  records,
  onSaveFarmer,
  onAddFarmer,
}: {
  farmers: SheetFarmer[];
  records: SupplyRecord[];
  onSaveFarmer: (farmer: SheetFarmer) => void;
  onAddFarmer: (farmer: SheetFarmer) => void;
}) {
  const [dueOnly, setDueOnly] = useState(true);
  const [search, setSearch] = useState('');
  const [language, setLanguage] = useState('all');
  const [district, setDistrict] = useState('all');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<SheetFarmer | null>(null);
  const [draft, setDraft] = useState<SheetFarmer | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    setDraft(editing);
  }, [editing]);

  const latestByFarmer = useMemo(() => {
    const map = new Map<string, SupplyRecord>();
    records.forEach((record) => {
      const existing = map.get(record.farmerId);
      if (!existing || record.createdAt >= existing.createdAt) map.set(record.farmerId, record);
    });
    return map;
  }, [records]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const base = dueOnly ? dueThisWeek(farmers) : farmers;
    return base.filter((farmer) => {
      const record = latestByFarmer.get(farmer.id);
      const rowStatus = record?.status ?? (farmer.harvestWindow.startDay <= DEMO_WEEK.endDay ? 'queued' : 'not due');
      return (
        (!term ||
          farmer.dummyName.toLowerCase().includes(term) ||
          farmer.id.toLowerCase().includes(term) ||
          farmer.phone.includes(term)) &&
        (language === 'all' || farmer.language === language) &&
        (district === 'all' || farmer.district === district) &&
        (status === 'all' || rowStatus === status)
      );
    });
  }, [dueOnly, farmers, language, district, status, search, latestByFarmer]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  function save() {
    if (!draft) return;
    const normalized: SheetFarmer = {
      ...draft,
      dummyName: `${draft.dummyName.replace(' (dummy)', '')} (dummy)`,
      expectedBaskets: Math.max(0, Math.round(Number(draft.expectedBaskets) || 0)),
      basketKg: Math.max(1, Number(draft.basketKg) || 1),
      expectedYieldTonnes: Number(((Number(draft.expectedBaskets) || 0) * (Number(draft.basketKg) || 1) / 1000).toFixed(2)),
    };
    if (adding) onAddFarmer(normalized);
    else onSaveFarmer(normalized);
    setAdding(false);
    setEditing(null);
    setDraft(null);
  }

  return (
    <section className="stack">
      <div className="card">
        <div className="card-head">
          <span>Farmer sheet / database</span>
          <span className="pill">1,000 dummy seed rows</span>
        </div>
        <p className="helper">Deterministic seed staggered across 365 days / 52 weeks. This view is paginated at 50 rows for performance; phone numbers are dummy and masked.</p>
        <div className="sheet-filters">
          <label className="field"><span>Search</span><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Name, ID, dummy phone" /></label>
          <label className="field"><span>Language</span><select value={language} onChange={(event) => { setLanguage(event.target.value); setPage(0); }}><option value="all">All</option>{LANGUAGES.map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="field"><span>District</span><select value={district} onChange={(event) => { setDistrict(event.target.value); setPage(0); }}><option value="all">All</option>{DISTRICTS.map((item) => <option key={item.name}>{item.name}</option>)}</select></label>
          <label className="field"><span>Status</span><select value={status} onChange={(event) => { setStatus(event.target.value); setPage(0); }}><option value="all">All</option>{(['queued', 'confirmed', 'partial', 'declined', 'unreachable', 'callback', 'conflict', 'escalated', 'needs_review', 'rejected', 'not due'] as string[]).map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="check-field"><input type="checkbox" checked={dueOnly} onChange={(event) => { setDueOnly(event.target.checked); setPage(0); }} /><span>Due this week</span></label>
          <button onClick={() => { setEditing(emptyFarmer(farmers.length)); setAdding(true); }}>Add row</button>
        </div>
      </div>

      <div className="card table-card">
        <div className="card-head">
          <span>{dueOnly ? 'Demo-week slice' : 'Full year calendar'}</span>
          <span className="muted">{filtered.length} rows · page {safePage + 1}/{pageCount}</span>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th>ID</th><th>Name</th><th>Phone</th><th>Lang</th><th>District</th><th>Crop</th><th>Harvest date</th><th>Baskets</th><th>Status</th><th>Price agreed</th><th>Edit</th></tr></thead>
            <tbody>
              {visible.map((farmer) => {
                const record = latestByFarmer.get(farmer.id);
                return (
                  <tr key={farmer.id}>
                    <td>{farmer.id}</td>
                    <td>{farmer.dummyName}</td>
                    <td>{maskPhone(farmer.phone)}</td>
                    <td>{farmer.language}</td>
                    <td>{farmer.district}</td>
                    <td>{farmer.crop}</td>
                    <td>{farmer.harvestDate}</td>
                    <td>{farmer.expectedBaskets}</td>
                    <td><span className={`pill ${record?.status === 'confirmed' ? 'pill-good' : record && ['declined', 'unreachable', 'conflict', 'escalated'].includes(record.status) ? 'pill-alert' : ''}`}>{record?.status ?? (farmer.harvestWindow.startDay <= DEMO_WEEK.endDay ? 'queued' : 'not due')}</span></td>
                    <td>{formatNaira(record?.priceAgreedPerTonne)}</td>
                    <td><button className="ghost" onClick={() => { setEditing(farmer); setAdding(false); }}>Edit</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="pagination">
          <button onClick={() => setPage(0)} disabled={safePage === 0}>First</button>
          <button onClick={() => setPage((current) => Math.max(0, current - 1))} disabled={safePage === 0}>Prev</button>
          <button onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))} disabled={safePage >= pageCount - 1}>Next</button>
          <button onClick={() => setPage(pageCount - 1)} disabled={safePage >= pageCount - 1}>Last</button>
        </div>
      </div>

      {draft && (
        <div className="card edit-panel">
          <div className="card-head"><span>{adding ? 'Add dummy farmer row' : `Edit ${draft.id}`}</span><button className="ghost" onClick={() => { setEditing(null); setAdding(false); }}>Cancel</button></div>
          <div className="settings-grid">
            <label className="field"><span>Name</span><input value={draft.dummyName.replace(' (dummy)', '')} onChange={(event) => setDraft({ ...draft, dummyName: `${event.target.value} (dummy)` })} /></label>
            <label className="field"><span>Dummy phone</span><input value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} /></label>
            <label className="field"><span>Language</span><select value={draft.language} onChange={(event) => setDraft({ ...draft, language: event.target.value as Language })}>{LANGUAGES.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label className="field"><span>District</span><select value={draft.district} onChange={(event) => setDraft({ ...draft, district: event.target.value })}>{DISTRICTS.map((item) => <option key={item.name}>{item.name}</option>)}</select></label>
            <label className="field"><span>Crop</span><input value={draft.crop} onChange={(event) => setDraft({ ...draft, crop: event.target.value })} /></label>
            <label className="field"><span>Harvest date</span><input type="date" value={draft.harvestDate} onChange={(event) => setDraft({ ...draft, harvestDate: event.target.value })} /></label>
            <label className="field"><span>Expected baskets</span><input inputMode="numeric" value={draft.expectedBaskets} onChange={(event) => setDraft({ ...draft, expectedBaskets: Number(event.target.value) || 0 })} /></label>
            <label className="field"><span>Kg / basket</span><input inputMode="decimal" value={draft.basketKg} onChange={(event) => setDraft({ ...draft, basketKg: Number(event.target.value) || 0 })} /></label>
          </div>
          <div className="settings-actions">
            <button className="button primary" onClick={save}>{adding ? 'Add row' : 'Save row'}</button>
            <span className="muted">Tonnes will be calculated from baskets × kg.</span>
          </div>
        </div>
      )}
    </section>
  );
}
