import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { bookstoreService } from '../../services/bookstoreService';
import { dataService } from '../../services/dataService';
import type { Campus, Class } from '../../types';
import StudentSuggestField, { type SuggestedStudent } from '../../components/fees/StudentSuggestField';
import { apiError, currentAcademicSession, money } from './courseShared';
import { useI18n } from '../../context/I18nContext';
import { campusesForUser, getStoredUser, getUserCampusScope } from '../../utils/campusScope';
import Field from './Field';

type PackLine = { bookId: string; title: string; quantity: number; sellingPrice?: number | null };
type Payment = { amount: number; method: string; transactionRef?: string; paidAt?: string };
type Pack = { id: string; name: string; campus_id?: string; class_id?: string; campusId?: string; classId?: string };
type VoucherItem = { title?: string; quantity: number; unit_price: number; line_total: number };
type Voucher = {
  id: string;
  voucher_no: string;
  kind: string;
  mode: string;
  studentName?: string;
  admissionNo?: string;
  className?: string;
  campusName?: string;
  total: number;
  paid_amount: number;
  payment_status: string;
  issue_status: string;
  due_date?: string;
  stock_alert?: string | null;
  kuickpay_consumer_number?: string | null;
  kuickpayCharge?: number;
  studentCourseStatus?: string | null;
  items: VoucherItem[];
  payments?: Payment[];
};

export default function CourseVouchers() {
  const { t } = useI18n();
  const [campuses, setCampuses] = useState<Campus[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [packs, setPacks] = useState<Pack[]>([]);
  const [packLines, setPackLines] = useState<PackLine[]>([]);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [pickedStudent, setPickedStudent] = useState<SuggestedStudent | null>(null);
  const [form, setForm] = useState({
    kind: 'individual' as 'bulk' | 'individual' | 'existing',
    mode: 'full' as 'full' | 'custom',
    campusId: '',
    classId: '',
    academicSession: currentAcademicSession(),
    studentId: '',
    packId: '',
    dueDate: '',
  });
  const [pay, setPay] = useState<{ id: string; amount: number; method: string; transactionRef: string } | null>(null);

  const load = async () => {
    const user = getStoredUser();
    const scope = user ? getUserCampusScope(user) : null;
    setVouchers(await bookstoreService.fetchCourseVouchers(scope || undefined));
  };

  useEffect(() => {
    const user = getStoredUser();
    dataService.fetchCampuses().then((rows) => {
      const allowed = user ? campusesForUser(user, rows) : rows;
      setCampuses(rows);
      setForm((current) => ({ ...current, campusId: current.campusId || (user && getUserCampusScope(user)) || allowed[0]?.id || '' }));
    }).catch(() => undefined);
    dataService.fetchClasses().then(setClasses).catch(() => undefined);
    bookstoreService.fetchPacks().then((rows) => setPacks(Array.isArray(rows) ? rows : [])).catch(() => undefined);
    void load().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!form.packId) {
      setPackLines([]);
      setChecked({});
      return;
    }
    bookstoreService.fetchPackItems(form.packId, form.academicSession).then((rows: PackLine[]) => {
      setPackLines(rows);
      const next: Record<string, boolean> = {};
      rows.forEach((row) => { next[row.bookId] = true; });
      setChecked(next);
    }).catch(() => {
      setPackLines([]);
      setChecked({});
    });
  }, [form.packId, form.academicSession]);

  const classOptions = useMemo(
    () => classes.filter((c) => !form.campusId || c.campusId === form.campusId),
    [classes, form.campusId]
  );
  const packOptions = packs.filter((p) => {
    const campusId = p.campusId || p.campus_id;
    const classId = p.classId || p.class_id;
    return (!form.campusId || campusId === form.campusId) && (!form.classId || classId === form.classId);
  });

  const create = async () => {
    const selected = packLines.filter((line) => checked[line.bookId]);
    if (!form.packId || selected.length === 0) {
      toast.error('Choose the class set and keep at least one title checked');
      return;
    }
    const full = selected.length === packLines.length;
    try {
      const result = await bookstoreService.createCourseVoucher({
        ...form,
        mode: full ? 'full' : 'custom',
        packId: full ? form.packId : null,
        studentId: form.kind === 'bulk' ? undefined : form.studentId,
        items: full ? undefined : selected.map((line) => ({ bookId: line.bookId, quantity: line.quantity })),
      });
      toast.success(`${result.count} voucher(s) created`);
      await load();
    } catch (err) {
      toast.error(apiError(err, 'Could not create voucher'));
    }
  };

  const submitPay = async () => {
    if (!pay) return;
    try {
      await bookstoreService.payCourseVoucher(pay.id, {
        amount: pay.amount,
        method: pay.method,
        transactionRef: pay.transactionRef || undefined,
      });
      toast.success('Payment recorded');
      setPay(null);
      await load();
    } catch (err) {
      toast.error(apiError(err, 'Payment failed'));
    }
  };

  const issue = async (id: string) => {
    try {
      await bookstoreService.issueCourseVoucher(id);
      toast.success('Course issued and stock deducted for voucher titles only');
      await load();
    } catch (err) {
      toast.error(apiError(err, 'Issue failed'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="vibrant-card p-4 space-y-3">
        <p className="text-xs text-slate-500">Choose who this voucher is for. Then tick the books they should get. Untick a book or register to leave it off. Extra and locked stock cannot be sold.</p>
        <div className="flex flex-wrap gap-2">
          {([
            ['bulk', 'All new admissions', 'One voucher for every enrolled student in this class who does not already have one.'],
            ['individual', 'One new student', 'A student who is active or still pending admission.'],
            ['existing', 'One current student', 'A student who is already studying at the school.'],
          ] as const).map(([kind, label, hint]) => (
            <button key={kind} type="button" title={hint} className={form.kind === kind ? 'vibrant-btn-primary' : 'vibrant-btn-secondary'} onClick={() => setForm((f) => ({ ...f, kind }))}>
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-500">
          {form.kind === 'bulk'
            ? 'One voucher for every enrolled student in this class who does not already have one.'
            : form.kind === 'individual'
              ? 'A student who is active or still pending admission.'
              : 'A student who is already studying at the school.'}
        </p>
        <div className="grid md:grid-cols-4 gap-3">
          <Field label="Session" hint="The year this course fee belongs to, for example 2026-2027.">
            <input className="vibrant-input" value={form.academicSession} onChange={(e) => setForm((f) => ({ ...f, academicSession: e.target.value }))} />
          </Field>
          <Field label="Campus">
            <select className="vibrant-input" value={form.campusId} onChange={(e) => setForm((f) => ({ ...f, campusId: e.target.value, classId: '' }))}>
              <option value="">Choose a campus</option>
              {campuses.map((c) => <option key={c.id} value={c.id}>{c.campusName}</option>)}
            </select>
          </Field>
          <Field label="Class">
            <select className="vibrant-input" value={form.classId} onChange={(e) => setForm((f) => ({ ...f, classId: e.target.value }))}>
              <option value="">Choose a class</option>
              {classOptions.map((c) => <option key={c.id} value={c.id}>{c.className}</option>)}
            </select>
          </Field>
          <Field label="Pay by" hint="The date the parent should pay this voucher.">
            <input type="date" className="vibrant-input" value={form.dueDate} onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))} />
          </Field>
        </div>
        <Field label="Class set" hint="The full book list for this class. Tick or untick titles below.">
          <select className="vibrant-input" value={form.packId} onChange={(e) => setForm((f) => ({ ...f, packId: e.target.value }))}>
            <option value="">Choose the class set</option>
            {packOptions.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <div className="space-y-2">
          {packLines.map((line) => (
            <label key={line.bookId} className="flex items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={checked[line.bookId] !== false}
                onChange={(e) => setChecked((current) => ({ ...current, [line.bookId]: e.target.checked }))}
              />
              <span className="font-semibold">{line.title}</span>
              <span className="text-slate-400">× {line.quantity}{line.sellingPrice != null ? ` · ${money(line.sellingPrice)}` : ''}</span>
            </label>
          ))}
        </div>
        {form.kind !== 'bulk' && (
          <StudentSuggestField
            includeInactive={form.kind !== 'existing'}
            value={pickedStudent}
            onChange={(student) => {
              setPickedStudent(student);
              setForm((current) => ({
                ...current,
                studentId: student?.id || '',
                campusId: student?.campusId || current.campusId,
                classId: student?.classId || current.classId,
              }));
            }}
          />
        )}
        <button type="button" className="vibrant-btn-primary" onClick={() => void create()}>Generate voucher</button>
      </div>

      <div className="space-y-3">
        {vouchers.map((voucher) => (
          <div key={voucher.id} className="vibrant-card p-4 space-y-2">
            <div className="flex flex-wrap justify-between gap-3">
              <div>
                <p className="font-black">{voucher.voucher_no} · {voucher.studentName}</p>
                <p className="text-xs text-slate-500">
                  Admission {voucher.admissionNo || '—'} · {voucher.className} · {voucher.campusName} · {voucher.kind} · {voucher.mode === 'full' ? 'Full course' : 'Customize'}
                </p>
                <p className="text-xs text-slate-500">Due {voucher.due_date ? String(voucher.due_date).slice(0, 10) : '—'} · {voucher.payment_status} · {voucher.issue_status === 'issued' ? 'Course issued' : 'Not issued'}{voucher.studentCourseStatus === 'issued' ? ' · student status updated' : ''}</p>
                {voucher.kuickpay_consumer_number && (
                  <p className="text-xs font-bold text-primary mt-1">
                    KuickPay ID {voucher.kuickpay_consumer_number}
                    {voucher.payment_status !== 'paid' && (
                      <>
                        {' · bank collects '}
                        {money(Math.max(0, Number(voucher.total) - Number(voucher.paid_amount)) + Number(voucher.kuickpayCharge || 0))}
                      </>
                    )}
                  </p>
                )}
                {voucher.stock_alert && <p className="text-xs text-amber-600 mt-1">{voucher.stock_alert}</p>}
              </div>
              <div className="text-end">
                <p className="font-black text-primary">{money(voucher.total)}</p>
                <p className="text-[10px] uppercase text-slate-400">Paid {money(voucher.paid_amount)}</p>
              </div>
            </div>
            <p className="text-sm">{voucher.items.map((item) => `${item.title} × ${item.quantity}`).join(' · ')}</p>
            {(voucher.payments || []).length > 0 && (
              <div className="text-xs text-slate-500 space-y-1">
                {(voucher.payments || []).map((payment, index) => (
                  <p key={`${payment.paidAt}-${index}`}>Course ledger · {payment.method} · {money(payment.amount)}{payment.transactionRef ? ` · ${payment.transactionRef}` : ''}</p>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {voucher.payment_status !== 'paid' && voucher.issue_status !== 'issued' && (
                <button
                  type="button"
                  className="vibrant-btn-secondary"
                  onClick={() => setPay({
                    id: voucher.id,
                    amount: Number(voucher.total) - Number(voucher.paid_amount),
                    method: 'KuickPay',
                    transactionRef: '',
                  })}
                >
                  Record payment
                </button>
              )}
              {voucher.payment_status === 'paid' && voucher.issue_status !== 'issued' && (
                <button type="button" className="vibrant-btn-primary" onClick={() => void issue(voucher.id)}>
                  Issue course ({voucher.mode === 'full' ? 'full course' : 'customize'})
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {pay && (
        <div className="vibrant-card p-4 grid md:grid-cols-4 gap-3 items-end">
          <input type="number" className="vibrant-input" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: Number(e.target.value) })} />
          <select className="vibrant-input" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
            <option value="KuickPay">KuickPay</option>
            <option value="Cash">Cash</option>
            <option value="Bank">Bank</option>
          </select>
          <input className="vibrant-input" placeholder="KuickPay / transaction reference" value={pay.transactionRef} onChange={(e) => setPay({ ...pay, transactionRef: e.target.value })} />
          <div className="flex gap-2">
            <button type="button" className="vibrant-btn-primary" onClick={() => void submitPay()}>Save payment</button>
            <button type="button" className="vibrant-btn-secondary" onClick={() => setPay(null)}>{t('common.cancel')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
