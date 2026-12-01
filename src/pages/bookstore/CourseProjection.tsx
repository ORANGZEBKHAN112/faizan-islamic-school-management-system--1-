import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { bookstoreService } from '../../services/bookstoreService';
import { dataService } from '../../services/dataService';
import type { Campus, Class } from '../../types';
import { campusesForUser, getStoredUser, isSchoolWideUser } from '../../utils/campusScope';
import { apiError, currentAcademicSession } from './courseShared';
import CourseOrders from './CourseOrders';
import Field from './Field';

type PackItem = { bookId: string; title: string; quantity: number };
type DemandLine = {
  id: string;
  campus_id: string;
  class_id: string;
  book_id: string;
  campusName?: string;
  className?: string;
  title?: string;
  quantity: number;
  qty_dispatched?: number;
  status?: string;
  academic_session?: string;
};

export default function CourseProjection() {
  const user = getStoredUser();
  const master = user ? isSchoolWideUser(user) : false;
  const [campuses, setCampuses] = useState<Campus[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [lines, setLines] = useState<DemandLine[]>([]);
  const [draft, setDraft] = useState<Array<{ bookId: string; title: string; quantity: number }>>([]);
  const [sendQty, setSendQty] = useState<Record<string, number>>({});
  const [invoiceRef, setInvoiceRef] = useState('');
  const [students, setStudents] = useState(1);
  const [session, setSession] = useState(currentAcademicSession());
  const [campusId, setCampusId] = useState('');
  const [classId, setClassId] = useState('');

  const visibleCampuses = user ? campusesForUser(user, campuses) : campuses;
  const classOptions = useMemo(
    () => classes.filter((row) => !campusId || row.campusId === campusId),
    [classes, campusId]
  );

  const load = async (nextCampus = campusId) => {
    const rows = await bookstoreService.fetchProjections({
      academicSession: session,
      campusId: nextCampus || undefined,
    }) as DemandLine[];
    setLines(rows);
    const next: Record<string, number> = {};
    for (const row of rows) {
      const left = Math.max(0, Number(row.quantity) - Number(row.qty_dispatched || 0));
      if (left > 0 && row.status === 'submitted') next[row.id] = left;
    }
    setSendQty(next);
  };

  useEffect(() => {
    const current = getStoredUser();
    dataService.fetchCampuses().then((rows) => {
      const allowed = current ? campusesForUser(current, rows) : rows;
      setCampuses(rows);
      setCampusId((existing) => existing || (master ? '' : allowed[0]?.id || ''));
    }).catch(() => undefined);
    dataService.fetchClasses().then(setClasses).catch(() => undefined);
  }, [master]);

  useEffect(() => {
    void load().catch(() => setLines([]));
  }, [session, campusId]);

  const fillFromPack = async () => {
    if (!campusId || !classId) {
      toast.error('Choose campus and class');
      return;
    }
    try {
      const packs = await bookstoreService.fetchPacks({ campusId, academicSession: session }) as Array<{ id: string; class_id?: string; classId?: string; name?: string }>;
      const pack = packs.find((row) => (row.classId || row.class_id) === classId);
      if (!pack) {
        toast.error('No class set for this class. Apply the class set from Books first.');
        return;
      }
      const items = await bookstoreService.fetchPackItems(pack.id, session) as PackItem[];
      const next = items.map((item) => ({
        bookId: item.bookId,
        title: item.title,
        quantity: Math.max(1, Number(item.quantity) || 1) * Math.max(1, students),
      }));
      setDraft(next);
      toast.success('Class set quantities filled. Change a line if this class needs a different count.');
    } catch (err) {
      toast.error(apiError(err, 'Could not load the class set'));
    }
  };

  const saveDraft = async () => {
    const entries = draft.filter((line) => line.quantity > 0);
    if (!campusId || !classId || entries.length === 0) {
      toast.error('Enter at least one title quantity');
      return;
    }
    try {
      for (const line of entries) {
        await bookstoreService.saveProjection({ academicSession: session, campusId, classId, bookId: line.bookId, quantity: line.quantity });
      }
      toast.success('Draft demand saved');
      await load();
    } catch (err) {
      toast.error(apiError(err, 'Could not save demand'));
    }
  };

  const submit = async () => {
    try {
      await bookstoreService.submitDemand({ academicSession: session, campusId, classId });
      toast.success('Demand submitted to the master user');
      await load();
    } catch (err) {
      toast.error(apiError(err, 'Could not submit'));
    }
  };

  const send = async () => {
    const items = Object.entries(sendQty)
      .filter(([, qty]) => Number(qty) > 0)
      .map(([projectionId, qty]) => ({ projectionId, qty: Number(qty) }));
    if (items.length === 0) {
      toast.error('Enter a quantity to send');
      return;
    }
    try {
      const result = await bookstoreService.dispatchDemands({ invoiceRef, items });
      toast.success(`Sent ${result.orderNo || ''} ${result.dispatchNo || ''}`.trim());
      setInvoiceRef('');
      await load();
    } catch (err) {
      toast.error(apiError(err, 'Could not send'));
    }
  };

  const mine = lines.filter((row) => row.class_id === classId);
  const openForMaster = lines.filter((row) => row.status === 'submitted' && Number(row.quantity) > Number(row.qty_dispatched || 0));

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-500">
        {master
          ? 'These are the quantities campuses already asked for. Type how many copies to send now. You can send less. The rest stays open for a later shipment.'
          : 'Tell head office how many copies this class needs. Fill the list from the class set, change any title, save, then submit. After submit you cannot edit it.'}
      </p>
      <div className="vibrant-card p-4 grid md:grid-cols-4 gap-3">
        <Field label="Session" hint="School year, for example 2026-2027.">
          <input className="vibrant-input" value={session} onChange={(e) => setSession(e.target.value)} />
        </Field>
        <Field label="Campus" hint={master ? 'Leave on all campuses to see every request.' : 'Your campus.'}>
          <select className="vibrant-input" value={campusId} onChange={(e) => { setCampusId(e.target.value); setClassId(''); }}>
            {master && <option value="">All campuses</option>}
            {visibleCampuses.map((campus) => <option key={campus.id} value={campus.id}>{campus.campusName}</option>)}
          </select>
        </Field>
        {!master && (
          <Field label="Class" hint="The class you are ordering books for.">
            <select className="vibrant-input" value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">Choose a class</option>
              {classOptions.map((row) => <option key={row.id} value={row.id}>{row.className}</option>)}
            </select>
          </Field>
        )}
        {!master && (
          <Field label="Students in this class" hint="Used to multiply the class set. 40 students means 40 of each single copy.">
            <input type="number" min={1} className="vibrant-input" value={students} onChange={(e) => setStudents(Number(e.target.value) || 1)} />
          </Field>
        )}
      </div>

      {!master && (
        <div className="vibrant-card p-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" className="vibrant-btn-secondary" onClick={() => void fillFromPack()}>Fill quantities from the class set</button>
            <button type="button" className="vibrant-btn-secondary" onClick={() => void saveDraft()}>Save, do not send yet</button>
            <button type="button" className="vibrant-btn-primary" onClick={() => void submit()}>Send this demand to head office</button>
          </div>
          <p className="text-xs text-slate-400">First fill the list, change any number, save it, then send it. Head office only sees a demand after you send it.</p>
          {draft.length > 0 && (
            <div className="space-y-2">
              {draft.map((line) => (
                <div key={line.bookId} className="flex items-end justify-between gap-3 text-sm">
                  <span className="font-semibold">{line.title}</span>
                  <Field label="Copies to ask for">
                    <input
                      type="number"
                      min={1}
                      className="vibrant-input w-28"
                      value={line.quantity}
                      onChange={(e) => setDraft((current) => current.map((row) => row.bookId === line.bookId ? { ...row, quantity: Number(e.target.value) } : row))}
                    />
                  </Field>
                </div>
              ))}
            </div>
          )}
          <div className="space-y-2">
            {mine.map((row) => (
              <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 text-sm border-t border-slate-100 dark:border-slate-800 pt-2">
                <span className="font-semibold">{row.title}</span>
                <span>{row.status || 'draft'} · asked {row.quantity} · sent {row.qty_dispatched || 0}</span>
                {row.status === 'draft' && (
                  <button type="button" className="text-[10px] font-black uppercase text-red-500" onClick={() => void bookstoreService.deleteProjection(row.id).then(() => load())}>Remove</button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {master && (
        <div className="vibrant-card p-4 space-y-3">
          <Field label="Warehouse invoice number" hint="The bill or challan number that goes with this shipment. Optional.">
            <input className="vibrant-input" value={invoiceRef} onChange={(e) => setInvoiceRef(e.target.value)} />
          </Field>
          {openForMaster.length === 0 && <p className="text-sm text-slate-400">No submitted demand is waiting.</p>}
          {openForMaster.map((row) => {
            const left = Number(row.quantity) - Number(row.qty_dispatched || 0);
            return (
              <div key={row.id} className="grid md:grid-cols-5 gap-2 items-center text-sm">
                <span>{row.campusName}</span>
                <span>{row.className}</span>
                <span className="font-semibold">{row.title}</span>
                <span>Left {left}</span>
                <Field label="Copies to send now" hint={`Campus still needs ${left}. Do not type more than that.`}>
                  <input type="number" min={0} max={left} className="vibrant-input" value={sendQty[row.id] ?? left} onChange={(e) => setSendQty((current) => ({ ...current, [row.id]: Number(e.target.value) }))} />
                </Field>
              </div>
            );
          })}
          <button type="button" className="vibrant-btn-primary" onClick={() => void send()}>Send to campus</button>
        </div>
      )}

      {master && <CourseOrders />}
    </div>
  );
}
