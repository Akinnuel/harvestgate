'use client';

import { useEffect, useMemo, useState } from 'react';
import { CURRENT_DATE, DISTRICTS, rollHarvestDate } from '@/lib/data';
import { CAMPAIGN_WEEK, dueThisWeek, farmerSheetStatus, formatNaira, maskPhone } from '@/lib/sunday';
import type { Language, SheetFarmer, SupplyRecord } from '@/lib/types';

const LANGUAGES: Language[] = ['Yoruba', 'Hausa', 'Igbo', 'Pidgin'];
const DISTRICT_NAMES: string[] = DISTRICTS.map((district) => district.name);
const PAGE_SIZE = 50;
const STATUS_OPTIONS = [
  'supplied cycle complete',
  'next cycle',
  'queued',
  'confirmed',
  'partial',
  'declined',
  'unreachable',
  'callback',
  'conflict',
  'escalated',
  'needs_review',
  'rejected',
  'not due',
];

type SortKey = 'nearest' | 'name' | 'district' | 'status';

function safeText(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function safeNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function safeLanguage(value: unknown, fallback: Language = 'Yoruba'): Language {
  return typeof value === 'string' && (LANGUAGES as string[]).includes(value) ? (value as Language) : fallback;
}

function safeDistrict(value: unknown, fallback = DISTRICT_NAMES[0]): string {
  return typeof value === 'string' && DISTRICT_NAMES.includes(value) ? value : fallback;
}

function editableFarmer(farmer: SheetFarmer): SheetFarmer {
  const startDay = safeNumber(farmer?.harvestWindow?.startDay, CAMPAIGN_WEEK.startDay);
  const endDay = Math.max(startDay, safeNumber(farmer?.harvestWindow?.endDay, CAMPAIGN_WEEK.endDay));
  const expectedBaskets = Math.max(0, Math.round(safeNumber(farmer?.expectedBaskets, 0)));
  const basketKg = Math.max(1, safeNumber(farmer?.basketKg, 20));
  const district = safeDistrict(farmer?.district);
  const fallbackLanguage = DISTRICTS.find((item) => item.name === district)?.language ?? 'Yoruba';
  return {
    ...farmer,
    id: safeText(farmer?.id, 'F-MANUAL'),
    name: safeText(farmer?.name, 'Unnamed farmer'),
    clusterId: safeText(farmer?.clusterId, 'MANUAL'),
    clusterName: safeText(farmer?.clusterName, 'Manual cluster'),
    district,
    phoneType: farmer?.phoneType === 'smartphone' || farmer?.phoneType === 'shared village phone'
      ? farmer.phoneType
      : 'feature phone',
    language: safeLanguage(farmer?.language, fallbackLanguage),
    farmSizeBand: safeText(farmer?.farmSizeBand, '1–2 ha'),
    expectedYieldTonnes: safeNumber(
      farmer?.expectedYieldTonnes,
      Number(((expectedBaskets * basketKg) / 1000).toFixed(2)),
    ),
    harvestWindow: { startDay, endDay },
    contractStatus: farmer?.contractStatus === 'active' || farmer?.contractStatus === 'inactive'
      ? farmer.contractStatus
      : 'verbal',
    paymentDelayFlag: Boolean(farmer?.paymentDelayFlag),
    lastConfirmationDaysAgo: safeNumber(farmer?.lastConfirmationDaysAgo, 0),
    missedConfirmations: safeNumber(farmer?.missedConfirmations, 0),
    priceGapExposure: safeNumber(farmer?.priceGapExposure, 0),
    phone: safeText(farmer?.phone, '+234800000000'),
    crop: safeText(farmer?.crop, 'Tomato'),
    expectedBaskets,
    basketKg,
    harvestDate: rollHarvestDate(farmer?.harvestDate),
  };
}

function emptyFarmer(index: number): SheetFarmer {
  const clusterDistrict = DISTRICTS[index % DISTRICTS.length];
  return {
    id: `F-MANUAL-${Date.now().toString(36).toUpperCase()}`,
    name: 'New farmer',
    clusterId: `MANUAL-${index}`,
    clusterName: 'Manual cluster',
    district: clusterDistrict.name,
    phoneType: 'feature phone',
    language: clusterDistrict.language,
    farmSizeBand: '1–2 ha',
    expectedYieldTonnes: 1,
    harvestWindow: { startDay: CAMPAIGN_WEEK.startDay, endDay: CAMPAIGN_WEEK.endDay },
    contractStatus: 'verbal',
    paymentDelayFlag: false,
    lastConfirmationDaysAgo: 0,
    missedConfirmations: 0,
    priceGapExposure: 0,
    phone: '+234800000000',
    crop: 'Tomato',
    expectedBaskets: 50,
    basketKg: 20,
    harvestDate: CURRENT_DATE,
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
  const [dueOnly, setDueOnly] = useState(false);
  const [sort, setSort] = useState<SortKey>('nearest');
  const [search, setSearch] = useState('');
  const [language, setLanguage] = useState('all');
  const [district, setDistrict] = useState('all');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<SheetFarmer | null>(null);
  const [draft, setDraft] = useState<SheetFarmer | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    setDraft(editing ? editableFarmer(editing) : null);
  }, [editing]);

  const safeFarmers = useMemo(() => (Array.isArray(farmers) ? farmers : []), [farmers]);
  const safeRecords = useMemo(() => (Array.isArray(records) ? records : []), [records]);

  const latestByFarmer = useMemo(() => {
    const map = new Map<string, SupplyRecord>();
    safeRecords.forEach((record) => {
      const farmerId = safeText(record?.farmerId);
      if (!farmerId) return;
      const existing = map.get(farmerId);
      if (!existing || safeNumber(record.createdAt) >= safeNumber(existing.createdAt)) map.set(farmerId, record);
    });
    return map;
  }, [safeRecords]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const base = dueOnly ? dueThisWeek(safeFarmers) : safeFarmers;
    const rows = base.filter((farmer) => {
      const record = latestByFarmer.get(safeText(farmer?.id));
      const rowStatus = farmerSheetStatus(farmer, record);
      const name = safeText(farmer?.name);
      const id = safeText(farmer?.id);
      const phone = safeText(farmer?.phone);
      return (
        (!term ||
          name.toLowerCase().includes(term) ||
          id.toLowerCase().includes(term) ||
          phone.toLowerCase().includes(term)) &&
        (language === 'all' || safeText(farmer?.language) === language) &&
        (district === 'all' || safeText(farmer?.district) === district) &&
        (status === 'all' || rowStatus === status)
      );
    });
    const effectiveDate = (farmer: SheetFarmer) => rollHarvestDate(farmer?.harvestDate);
    const rowStatus = (farmer: SheetFarmer) => farmerSheetStatus(farmer, latestByFarmer.get(safeText(farmer?.id)));
    return rows.sort((a, b) => {
      const dateCompare = effectiveDate(a).localeCompare(effectiveDate(b));
      const nameCompare = safeText(a?.name).localeCompare(safeText(b?.name));
      if (sort === 'name') return nameCompare || dateCompare;
      if (sort === 'district') return safeText(a?.district).localeCompare(safeText(b?.district)) || dateCompare || nameCompare;
      if (sort === 'status') return rowStatus(a).localeCompare(rowStatus(b)) || dateCompare || nameCompare;
      return dateCompare || nameCompare;
    });
  }, [dueOnly, sort, safeFarmers, language, district, status, search, latestByFarmer]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  function save() {
    if (!draft) return;
    const base = editableFarmer(draft);
    const expectedBaskets = Math.max(0, Math.round(safeNumber(draft.expectedBaskets, 0)));
    const basketKg = Math.max(1, safeNumber(draft.basketKg, 1));
    const normalized: SheetFarmer = {
      ...base,
      name: safeText(draft.name).trim() || 'Unnamed farmer',
      phone: safeText(draft.phone, '+234800000000'),
      crop: safeText(draft.crop, 'Tomato'),
      expectedBaskets,
      basketKg,
      expectedYieldTonnes: Number(((expectedBaskets * basketKg) / 1000).toFixed(2)),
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
          <span className="pill">{safeFarmers.length.toLocaleString()} farmer rows</span>
        </div>
        <p className="helper">1,000 farmers staggered across 365 days / 52 weeks. Dates before the current cycle roll to the same month and day next year. This view is paginated at 50 rows; phone numbers are masked.</p>
        <div className="sheet-filters">
          <label className="field"><span>Search</span><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Name, ID, phone" /></label>
          <label className="field"><span>Sort</span><select value={sort} onChange={(event) => { setSort(event.target.value as SortKey); setPage(0); }}><option value="nearest">Nearest harvest</option><option value="name">Name</option><option value="district">District</option><option value="status">Status</option></select></label>
          <label className="field"><span>Language</span><select value={language} onChange={(event) => { setLanguage(event.target.value); setPage(0); }}><option value="all">All</option>{LANGUAGES.map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="field"><span>District</span><select value={district} onChange={(event) => { setDistrict(event.target.value); setPage(0); }}><option value="all">All</option>{DISTRICTS.map((item) => <option key={item.name}>{item.name}</option>)}</select></label>
          <label className="field"><span>Status</span><select value={status} onChange={(event) => { setStatus(event.target.value); setPage(0); }}><option value="all">All</option>{STATUS_OPTIONS.map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="check-field"><input type="checkbox" checked={dueOnly} onChange={(event) => { setDueOnly(event.target.checked); setPage(0); }} /><span>Due this cycle</span></label>
          <button onClick={() => { setEditing(emptyFarmer(safeFarmers.length)); setAdding(true); }}>Add row</button>
        </div>
      </div>

      <div className="card table-card">
        <div className="card-head">
          <span>{dueOnly ? 'Due this cycle' : 'Full harvest calendar'}</span>
          <span className="muted">{filtered.length} rows · page {safePage + 1}/{pageCount}</span>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th>ID</th><th>Name</th><th>Phone</th><th>Lang</th><th>District</th><th>Crop</th><th>Harvest date</th><th>Baskets</th><th>Status</th><th>Price agreed</th><th>Edit</th></tr></thead>
            <tbody>
              {visible.map((farmer) => {
                const farmerKey = safeText(farmer?.id, 'F-UNKNOWN');
                const record = latestByFarmer.get(farmerKey);
                const rowStatus = farmerSheetStatus(farmer, record);
                const good = rowStatus === 'confirmed' || rowStatus === 'supplied cycle complete';
                const alert = ['declined', 'unreachable', 'conflict', 'escalated', 'rejected'].includes(rowStatus);
                return (
                  <tr key={farmerKey}>
                    <td>{farmerKey}</td>
                    <td>{safeText(farmer?.name, 'Unnamed farmer')}</td>
                    <td>{maskPhone(farmer?.phone)}</td>
                    <td>{safeText(farmer?.language, '—')}</td>
                    <td>{safeText(farmer?.district, '—')}</td>
                    <td>{safeText(farmer?.crop, '—')}</td>
                    <td>{rollHarvestDate(farmer?.harvestDate)}</td>
                    <td>{Math.max(0, Math.round(safeNumber(farmer?.expectedBaskets, 0))).toLocaleString()}</td>
                    <td><span className={`pill ${good ? 'pill-good' : alert ? 'pill-alert' : ''}`}>{rowStatus}</span></td>
                    <td>{formatNaira(record?.priceAgreedPerTonne)}</td>
                    <td><button className="ghost" onClick={() => { setEditing(editableFarmer(farmer)); setAdding(false); }}>Edit</button></td>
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
          <div className="card-head"><span>{adding ? 'Add farmer row' : `Edit ${safeText(draft.id, 'farmer')}`}</span><button className="ghost" onClick={() => { setEditing(null); setAdding(false); }}>Cancel</button></div>
          <div className="settings-grid">
            <label className="field"><span>Name</span><input value={safeText(draft.name)} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
            <label className="field"><span>Phone</span><input value={safeText(draft.phone)} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} /></label>
            <label className="field"><span>Language</span><select value={safeLanguage(draft.language)} onChange={(event) => setDraft({ ...draft, language: event.target.value as Language })}>{LANGUAGES.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label className="field"><span>District</span><select value={safeDistrict(draft.district)} onChange={(event) => setDraft({ ...draft, district: event.target.value })}>{DISTRICTS.map((item) => <option key={item.name}>{item.name}</option>)}</select></label>
            <label className="field"><span>Crop</span><input value={safeText(draft.crop)} onChange={(event) => setDraft({ ...draft, crop: event.target.value })} /></label>
            <label className="field"><span>Harvest date</span><input type="date" value={rollHarvestDate(draft.harvestDate)} onChange={(event) => setDraft({ ...draft, harvestDate: event.target.value })} /></label>
            <label className="field"><span>Expected baskets</span><input inputMode="numeric" value={safeNumber(draft.expectedBaskets)} onChange={(event) => setDraft({ ...draft, expectedBaskets: Number(event.target.value) || 0 })} /></label>
            <label className="field"><span>Kg / basket</span><input inputMode="decimal" value={safeNumber(draft.basketKg)} onChange={(event) => setDraft({ ...draft, basketKg: Number(event.target.value) || 0 })} /></label>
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
