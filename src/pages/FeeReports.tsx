import { useState } from 'react';
import { Building, Download } from 'lucide-react';
import { toast } from 'sonner';
import { Campus } from '../types';
import { dataService } from '../services/dataService';
import { canPickCampus, campusesForUser, defaultCampusFilter, getStoredUser } from '../utils/campusScope';
import { useCollection } from '../hooks/useCollection';
import TranslatedPageHeader from '../components/TranslatedPageHeader';
import SearchableSelect from '../components/ui/SearchableSelect';
import { buildFeeMasterRows, downloadFeeMasterWorkbook } from '../utils/feeMasterReport';
import { downloadDiscountReport } from '../utils/discountReport';

function campusFilePart(campusId: string, campuses: Campus[]) {
  const campus = campusId === 'all'
    ? 'all-campuses'
    : (campuses.find((item) => item.id === campusId)?.campusName || 'campus');
  return campus.replace(/[^\w.-]+/g, '-').replace(/-+/g, '-');
}

export default function FeeReports() {
  const user = getStoredUser();
  const { data: campuses } = useCollection<Campus>('campuses');
  const [filterCampus, setFilterCampus] = useState(() => (user ? defaultCampusFilter(user) : 'all'));
  const [feeMasterExporting, setFeeMasterExporting] = useState(false);
  const [discountExporting, setDiscountExporting] = useState(false);
  const campusId = filterCampus !== 'all' ? filterCampus : undefined;

  const exportFeeMaster = async () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const period = `${year}-${String(month).padStart(2, '0')}`;
    const monthName = now.toLocaleString('en', { month: 'long' });
    setFeeMasterExporting(true);
    try {
      const data = await dataService.fetchFeeMaster({ campusId, from: period, to: period });
      const rows = buildFeeMasterRows(data.rows || [], year * 100 + month, year * 100 + month);
      if (!rows.length) {
        toast.error(`No vouchers found for ${monthName} ${year}`);
        return;
      }
      const stamp = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/ /g, '-');
      downloadFeeMasterWorkbook(rows, `Fee Master Report FISS ${stamp} ${campusFilePart(filterCampus, campuses)}.xlsx`);
      toast.success(`Fee Master exported for ${monthName} ${year} (${rows.length} rows)`);
    } catch (err) {
      console.error(err);
      toast.error('Failed to export Fee Master');
    } finally {
      setFeeMasterExporting(false);
    }
  };

  const exportDiscount = async () => {
    setDiscountExporting(true);
    try {
      const data = await dataService.fetchDiscountReport({ campusId });
      const rows = data.rows || [];
      if (!rows.length) {
        toast.error('No students with a fee discount');
        return;
      }
      const stamp = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/ /g, '-');
      downloadDiscountReport(rows, `Discount Report FISS ${stamp} ${campusFilePart(filterCampus, campuses)}.xlsx`);
      toast.success(`Discount report exported (${rows.length} students)`);
    } catch (err) {
      console.error(err);
      toast.error('Failed to export Discount report');
    } finally {
      setDiscountExporting(false);
    }
  };

  return (
    <div className="space-y-8 pb-12">
      <TranslatedPageHeader
        module="feeReports"
        filters={
          (!user || canPickCampus(user)) ? (
            <div className="flex items-center gap-2 px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <Building className="w-4 h-4 text-slate-400 shrink-0" />
              <SearchableSelect
                variant="inline"
                value={filterCampus}
                onChange={setFilterCampus}
                placeholder="All campuses"
                searchPlaceholder="Search campuses…"
                options={[
                  { value: 'all', label: 'All campuses' },
                  ...(user ? campusesForUser(user, campuses) : campuses).map((c) => ({ value: c.id, label: c.campusName })),
                ]}
              />
            </div>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <article className="vibrant-card p-6 flex flex-col gap-4">
          <div>
            <h3 className="text-lg font-black uppercase tracking-tight text-slate-900 dark:text-white">Fee Master</h3>
            <p className="text-xs font-bold text-slate-400 mt-2">
              Current month collection sheet. ID card shows only when that charge was added this month.
            </p>
          </div>
          <button
            type="button"
            onClick={exportFeeMaster}
            disabled={feeMasterExporting}
            className="mt-auto px-4 py-2.5 bg-primary/10 text-primary rounded-xl hover:bg-primary hover:text-white transition-all text-[10px] font-black uppercase tracking-widest inline-flex items-center gap-2 w-fit disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {feeMasterExporting ? 'Exporting…' : 'Download'}
          </button>
        </article>

        <article className="vibrant-card p-6 flex flex-col gap-4">
          <div>
            <h3 className="text-lg font-black uppercase tracking-tight text-slate-900 dark:text-white">Discount</h3>
            <p className="text-xs font-bold text-slate-400 mt-2">
              Students who have a saved fee discount. The amount is their standing Old Fee Structure discount.
            </p>
          </div>
          <button
            type="button"
            onClick={exportDiscount}
            disabled={discountExporting}
            className="mt-auto px-4 py-2.5 bg-primary/10 text-primary rounded-xl hover:bg-primary hover:text-white transition-all text-[10px] font-black uppercase tracking-widest inline-flex items-center gap-2 w-fit disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {discountExporting ? 'Exporting…' : 'Download'}
          </button>
        </article>
      </div>
    </div>
  );
}
