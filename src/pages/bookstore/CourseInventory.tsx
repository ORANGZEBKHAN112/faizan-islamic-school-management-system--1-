import { useEffect, useState } from 'react';
import { bookstoreService } from '../../services/bookstoreService';
import { getStoredUser, getUserCampusScope } from '../../utils/campusScope';
import { toast } from 'sonner';
import { apiError } from './courseShared';

type Row = {
  id: string;
  region?: string;
  campusName?: string;
  campus_id: string;
  class_id: string;
  className?: string;
  title?: string;
  book_id: string;
  on_hand: number;
  extra_qty: number;
  locked_qty: number;
  sold_qty: number;
  damaged: number;
};

type History = { movement: string; qtyDelta: number; reason?: string; createdAt?: string; performedBy?: string };

export default function CourseInventory() {
  const [rows, setRows] = useState<Row[]>([]);
  const [history, setHistory] = useState<History[]>([]);
  const [active, setActive] = useState<string>('');

  const load = () => {
    const user = getStoredUser();
    const scope = user ? getUserCampusScope(user) : null;
    bookstoreService.fetchClassInventory(scope || undefined).then(setRows).catch(() => setRows([]));
  };

  useEffect(() => {
    load();
  }, []);

  const move = async (row: Row, direction: 'to_extra' | 'to_stock') => {
    const quantity = Number(window.prompt(direction === 'to_extra' ? 'How many copies move to Extra?' : 'How many Extra copies move back to sellable stock?', '1'));
    if (!(quantity > 0)) return;
    try {
      await bookstoreService.moveExtra({ campusId: row.campus_id, classId: row.class_id, bookId: row.book_id, quantity, direction });
      toast.success(direction === 'to_extra' ? 'Marked as extra' : 'Moved back to sellable stock');
      load();
    } catch (err) {
      toast.error(apiError(err, 'Could not move stock'));
    }
  };

  const openHistory = async (row: Row) => {
    setActive(row.id);
    setHistory(await bookstoreService.fetchStockHistory(row.book_id, row.campus_id));
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">Sellable stock is what a voucher can use. Extra is set aside for the master user to shuffle. Locked is extra already sent and not yet received. Sold is what was issued. Remaining is the sellable quantity still here.</p>
      <div className="vibrant-card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-[10px] uppercase text-slate-400">
            <tr>
              <th className="p-3 text-start">Campus</th>
              <th className="p-3 text-start">Class</th>
              <th className="p-3 text-start">Title</th>
              <th className="p-3 text-end">Sellable<br /><span className="normal-case font-medium">Can put on a voucher</span></th>
              <th className="p-3 text-end">Extra<br /><span className="normal-case font-medium">Kept for shuffling</span></th>
              <th className="p-3 text-end">Locked<br /><span className="normal-case font-medium">Already sent, not received</span></th>
              <th className="p-3 text-end">Sold<br /><span className="normal-case font-medium">Issued to students</span></th>
              <th className="p-3 text-end">Damaged<br /><span className="normal-case font-medium">Cannot be sold</span></th>
              <th className="p-3 text-end">Remaining<br /><span className="normal-case font-medium">Still in this campus</span></th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className={`border-t border-slate-100 dark:border-slate-800 ${active === row.id ? 'bg-primary/5' : ''}`}>
                <td className="p-3">{row.campusName}</td>
                <td className="p-3">{row.className}</td>
                <td className="p-3 font-semibold cursor-pointer" onClick={() => void openHistory(row)}>{row.title}</td>
                <td className="p-3 text-end">{row.on_hand}</td>
                <td className="p-3 text-end">{row.extra_qty || 0}</td>
                <td className="p-3 text-end">{row.locked_qty || 0}</td>
                <td className="p-3 text-end">{row.sold_qty || 0}</td>
                <td className="p-3 text-end">{row.damaged}</td>
                <td className="p-3 text-end font-bold">{row.on_hand}</td>
                <td className="p-3 text-end whitespace-nowrap">
                  <button type="button" className="text-[10px] font-black uppercase text-primary mr-2" onClick={() => void move(row, 'to_extra')}>Mark as extra</button>
                  <button type="button" className="text-[10px] font-black uppercase text-slate-500" onClick={() => void move(row, 'to_stock')}>Put back for sale</button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td className="p-6 text-slate-400" colSpan={10}>No class stock yet. Save a campus receipt to create balances.</td></tr>}
          </tbody>
        </table>
      </div>
      {active && (
        <div className="vibrant-card p-4">
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-3">Stock history</p>
          {history.length === 0 && <p className="text-slate-400 text-sm">No movements for this title.</p>}
          <ul className="space-y-2 text-sm">
            {history.map((h, i) => (
              <li key={`${h.createdAt}-${i}`} className="flex justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-2">
                <span>{h.movement} · {h.reason || '—'} · {h.performedBy || ''}</span>
                <span className="font-bold">{h.qtyDelta}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
