import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { bookstoreService } from '../../services/bookstoreService';
import { dataService } from '../../services/dataService';
import type { Class } from '../../types';
import { getStoredUser, isSchoolWideUser } from '../../utils/campusScope';
import { apiError } from './courseShared';
import Field from './Field';

type Store = { id: string; name: string; campusId?: string | null; storeType?: string };
type TransferItem = {
  id: string;
  title?: string;
  class_id?: string;
  qty_requested: number;
  qty_dispatched: number;
  qty_received: number;
  qty_damaged?: number;
  qty_missing?: number;
  comment?: string;
};
type Transfer = {
  id: string;
  sourceCampus?: string;
  receivingCampus?: string;
  status: string;
  reason?: string;
  items?: TransferItem[];
};
type StockRow = { campus_id: string; class_id: string; book_id: string; title?: string; className?: string; extra_qty: number };
type Split = { good: number; damaged: number; missing: number; comment: string };

export default function BookTransfers() {
  const user = getStoredUser();
  const master = user ? isSchoolWideUser(user) : false;
  const [stores, setStores] = useState<Store[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [stock, setStock] = useState<StockRow[]>([]);
  const [split, setSplit] = useState<Record<string, Split>>({});
  const [form, setForm] = useState({ fromStoreId: '', toStoreId: '', bookId: '', classId: '', qty: 1, reason: '' });

  const campusStores = stores.filter((store) => store.storeType === 'campus');
  const source = campusStores.find((store) => store.id === form.fromStoreId);
  const extraRows = useMemo(
    () => stock.filter((row) => row.campus_id === source?.campusId && Number(row.extra_qty) > 0 && (!form.classId || row.class_id === form.classId)),
    [stock, source, form.classId]
  );

  const reload = async () => {
    const rows = await bookstoreService.fetchTransfers() as Transfer[];
    setTransfers(rows);
    const next: Record<string, Split> = {};
    for (const row of rows) {
      for (const item of row.items || []) {
        const qty = Number(item.qty_dispatched || item.qty_requested);
        next[item.id] = { good: qty, damaged: 0, missing: 0, comment: '' };
      }
    }
    setSplit(next);
    setStock(await bookstoreService.fetchClassInventory());
  };

  useEffect(() => {
    bookstoreService.fetchStores().then((rows: Store[]) => {
      setStores(rows);
      const campuses = rows.filter((row) => row.storeType === 'campus');
      setForm((current) => ({
        ...current,
        fromStoreId: campuses[0]?.id || '',
        toStoreId: campuses[1]?.id || campuses[0]?.id || '',
      }));
    }).catch(() => undefined);
    dataService.fetchClasses().then(setClasses).catch(() => undefined);
    void reload().catch(() => undefined);
  }, []);

  const create = async () => {
    if (!master) {
      toast.error('Only the master user can send a shuffle');
      return;
    }
    try {
      await bookstoreService.createTransfer({
        fromStoreId: form.fromStoreId,
        toStoreId: form.toStoreId,
        reason: form.reason,
        items: [{ bookId: form.bookId, classId: form.classId, qtyRequested: form.qty }],
      });
      toast.success('Shuffle sent. That extra quantity is locked until the other campus receives it.');
      await reload();
    } catch (err: unknown) {
      toast.error(apiError(err, 'Shuffle failed'));
    }
  };

  const receive = async (row: Transfer) => {
    try {
      const items = (row.items || []).map((item) => {
        const current = split[item.id];
        return { itemId: item.id, qtyGood: current.good, qtyDamaged: current.damaged, qtyMissing: current.missing, comment: current.comment };
      });
      await bookstoreService.updateTransferStatus(row.id, 'received', items);
      toast.success('Shuffle received');
      await reload();
    } catch (err: unknown) {
      toast.error(apiError(err, 'Receive failed'));
    }
  };

  const cancel = async (row: Transfer) => {
    try {
      await bookstoreService.updateTransferStatus(row.id, 'cancelled');
      toast.success('Shuffle cancelled. Extra stock is back.');
      await reload();
    } catch (err: unknown) {
      toast.error(apiError(err, 'Cancel failed'));
    }
  };

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-500">Move spare books from one campus to another. Only Extra stock can be sent. Once sent, those copies are locked and cannot be put on a voucher. The campus that receives them writes how many arrived good, damaged, or missing.</p>
      {master && (
        <div className="vibrant-card p-4 grid md:grid-cols-3 gap-3">
          <Field label="From campus" hint="The campus that has extra copies.">
            <select className="vibrant-input" value={form.fromStoreId} onChange={(e) => setForm((f) => ({ ...f, fromStoreId: e.target.value, bookId: '' }))}>
              {campusStores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
            </select>
          </Field>
          <Field label="To campus" hint="The campus that needs those copies.">
            <select className="vibrant-input" value={form.toStoreId} onChange={(e) => setForm((f) => ({ ...f, toStoreId: e.target.value }))}>
              {campusStores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
            </select>
          </Field>
          <Field label="Class" hint="The class these copies belong to.">
            <select className="vibrant-input" value={form.classId} onChange={(e) => setForm((f) => ({ ...f, classId: e.target.value, bookId: '' }))}>
              <option value="">Choose a class</option>
              {classes.filter((row) => !source?.campusId || row.campusId === source.campusId).map((row) => <option key={row.id} value={row.id}>{row.className}</option>)}
            </select>
          </Field>
          <Field label="Book or register" hint="Only titles marked Extra on the Stock page appear here.">
            <select className="vibrant-input" value={form.bookId} onChange={(e) => setForm((f) => ({ ...f, bookId: e.target.value }))}>
              <option value="">Choose an extra title</option>
              {extraRows.map((row) => <option key={`${row.class_id}-${row.book_id}`} value={row.book_id}>{row.title} · extra {row.extra_qty}</option>)}
            </select>
          </Field>
          <Field label="Copies to move" hint="Cannot be more than the extra quantity.">
            <input type="number" min={1} className="vibrant-input" value={form.qty} onChange={(e) => setForm((f) => ({ ...f, qty: Number(e.target.value) }))} />
          </Field>
          <Field label="Why you are moving them" hint="Example: Class 3 at the other campus is short.">
            <input className="vibrant-input" value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
          </Field>
          <button type="button" className="vibrant-btn-primary self-end" onClick={() => void create()}>Send shuffle</button>
        </div>
      )}

      <div className="space-y-3">
        {transfers.map((row) => (
          <div key={row.id} className="vibrant-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-bold text-sm">{row.sourceCampus} → {row.receivingCampus}</p>
                <p className="text-[10px] uppercase font-black text-slate-400">{row.status}{row.reason ? ` · ${row.reason}` : ''}</p>
              </div>
              <div className="flex gap-2">
                {row.status === 'dispatched' && master && <button type="button" className="vibrant-btn-secondary" onClick={() => void cancel(row)}>Cancel</button>}
                {row.status === 'dispatched' && <button type="button" className="vibrant-btn-primary" onClick={() => void receive(row)}>Receive</button>}
              </div>
            </div>
            {(row.items || []).map((item) => {
              const current = split[item.id] || { good: 0, damaged: 0, missing: 0, comment: '' };
              return (
                <div key={item.id} className="space-y-2 text-sm">
                  <p className="font-semibold">{item.title}</p>
                  <p className="text-xs text-slate-500">Sent {item.qty_dispatched || item.qty_requested}. Write what arrived. The three numbers must add up to the sent quantity.</p>
                  {row.status === 'dispatched' ? (
                    <div className="grid md:grid-cols-4 gap-3">
                      <Field label="Good copies" hint="Usable copies. These become stock at this campus.">
                        <input type="number" min={0} className="vibrant-input" value={current.good} onChange={(e) => setSplit((all) => ({ ...all, [item.id]: { ...current, good: Number(e.target.value) } }))} />
                      </Field>
                      <Field label="Damaged copies" hint="Arrived, but cannot be sold.">
                        <input type="number" min={0} className="vibrant-input" value={current.damaged} onChange={(e) => setSplit((all) => ({ ...all, [item.id]: { ...current, damaged: Number(e.target.value) } }))} />
                      </Field>
                      <Field label="Missing copies" hint="Did not arrive.">
                        <input type="number" min={0} className="vibrant-input" value={current.missing} onChange={(e) => setSplit((all) => ({ ...all, [item.id]: { ...current, missing: Number(e.target.value) } }))} />
                      </Field>
                      <Field label="Note" hint="Optional. What was wrong with this carton.">
                        <input className="vibrant-input" value={current.comment} onChange={(e) => setSplit((all) => ({ ...all, [item.id]: { ...current, comment: e.target.value } }))} />
                      </Field>
                    </div>
                  ) : (
                    <p className="text-slate-500">Good {item.qty_received || 0} · Damaged {item.qty_damaged || 0} · Missing {item.qty_missing || 0}</p>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
