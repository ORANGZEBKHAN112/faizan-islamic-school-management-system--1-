import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { bookstoreService } from '../../services/bookstoreService';
import { getStoredUser, getUserCampusScope } from '../../utils/campusScope';
import { apiError } from './courseShared';
import Field from './Field';

type Line = {
  id: string;
  title?: string;
  qty_dispatched: number;
  qty_good?: number | null;
  qty_damaged?: number | null;
  qty_missing?: number | null;
  comment?: string | null;
  verified: boolean | number;
};

type Receiving = {
  id: string;
  dispatchNo?: string;
  orderNo?: string;
  campusName?: string;
  region?: string;
  status: string;
  invoiceRef?: string;
  items: Line[];
};

type Entry = { good: number; damaged: number; missing: number; comment: string };

export default function CampusReceivingPage() {
  const [rows, setRows] = useState<Receiving[]>([]);
  const [entry, setEntry] = useState<Record<string, Entry>>({});
  const [editing, setEditing] = useState<Record<string, boolean>>({});

  const load = async () => {
    const user = getStoredUser();
    const scope = user ? getUserCampusScope(user) : null;
    const data = await bookstoreService.fetchReceiving(scope || undefined) as Receiving[];
    setRows(data);
    const next: Record<string, Entry> = {};
    for (const rec of data) {
      for (const item of rec.items || []) {
        next[item.id] = { good: Number(item.qty_dispatched), damaged: 0, missing: 0, comment: '' };
      }
    }
    setEntry(next);
  };

  useEffect(() => {
    void load().catch(() => setRows([]));
  }, []);

  const verify = async (item: Line) => {
    const current = entry[item.id] || { good: 0, damaged: 0, missing: 0, comment: '' };
    const sum = Number(current.good) + Number(current.damaged) + Number(current.missing);
    if (sum !== Number(item.qty_dispatched)) {
      toast.error('Good, damaged, and missing must add up to the quantity sent');
      return;
    }
    try {
      await bookstoreService.verifyReceiving(item.id, {
        qtyGood: Number(current.good),
        qtyDamaged: Number(current.damaged),
        qtyMissing: Number(current.missing),
        comment: current.comment,
      });
      toast.success('Receipt saved. Only good copies went into sellable stock.');
      setEditing((all) => ({ ...all, [item.id]: false }));
      await load();
    } catch (err) {
      toast.error(apiError(err, 'Verification failed'));
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">Head office has already sent these books. For each title, write what actually arrived. Good + damaged + missing must equal the sent quantity. Example: sent 100, good 80, damaged 15, missing 5. Only the good copies can be sold.</p>
      {rows.length === 0 && <div className="vibrant-card p-6 text-slate-400">No campus receiving is waiting.</div>}
      {rows.map((rec) => (
        <div key={rec.id} className="vibrant-card p-4 space-y-3">
          <div className="flex flex-wrap justify-between gap-2">
            <p className="font-black">{rec.campusName} <span className="text-slate-400 font-semibold">{rec.region ? `· ${rec.region}` : ''}</span></p>
            <p className="text-[10px] uppercase tracking-widest text-slate-400">{rec.orderNo} · {rec.dispatchNo} · {rec.status} · {rec.invoiceRef || 'No invoice'}</p>
          </div>
          <div className="space-y-3">
            {rec.items.map((item) => {
              const verified = item.verified === true || item.verified === 1;
              const open = !verified || editing[item.id];
              const current = entry[item.id] || { good: 0, damaged: 0, missing: 0, comment: '' };
              return (
                <div key={item.id} className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
                  <p className="font-semibold text-sm">{item.title}</p>
                  <p className="text-xs text-slate-500">Head office sent {item.qty_dispatched}. Split that number below.</p>
                  {verified && !open ? (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-sm text-slate-500">Good {item.qty_good ?? 0} · Damaged {item.qty_damaged || 0} · Missing {item.qty_missing || 0}{item.comment ? ` · ${item.comment}` : ''}</p>
                      <button type="button" className="vibrant-btn-secondary" onClick={() => setEditing((all) => ({ ...all, [item.id]: true }))}>Correct this title</button>
                    </div>
                  ) : (
                    <>
                      <div className="grid md:grid-cols-4 gap-3">
                        <Field label="Good copies" hint="Usable. These go into stock you can sell.">
                          <input type="number" min={0} className="vibrant-input" value={current.good} onChange={(e) => setEntry((all) => ({ ...all, [item.id]: { ...current, good: Number(e.target.value) } }))} />
                        </Field>
                        <Field label="Damaged copies" hint="Arrived, but torn or unusable. Not for sale.">
                          <input type="number" min={0} className="vibrant-input" value={current.damaged} onChange={(e) => setEntry((all) => ({ ...all, [item.id]: { ...current, damaged: Number(e.target.value) } }))} />
                        </Field>
                        <Field label="Missing copies" hint="Head office sent them, but they did not arrive.">
                          <input type="number" min={0} className="vibrant-input" value={current.missing} onChange={(e) => setEntry((all) => ({ ...all, [item.id]: { ...current, missing: Number(e.target.value) } }))} />
                        </Field>
                        <Field label="Note" hint="Optional. Example: 5 covers torn in the carton.">
                          <input className="vibrant-input" value={current.comment} onChange={(e) => setEntry((all) => ({ ...all, [item.id]: { ...current, comment: e.target.value } }))} />
                        </Field>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className={`text-xs ${Number(current.good) + Number(current.damaged) + Number(current.missing) === Number(item.qty_dispatched) ? 'text-slate-500' : 'text-amber-600'}`}>
                          {Number(current.good)} good + {Number(current.damaged)} damaged + {Number(current.missing)} missing = {Number(current.good) + Number(current.damaged) + Number(current.missing)}. Must equal {item.qty_dispatched} sent.
                        </p>
                        <button type="button" className="vibrant-btn-primary" onClick={() => void verify(item)}>{verified ? 'Save correction' : 'Save this title'}</button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
