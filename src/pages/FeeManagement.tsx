import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, FileText, Download, CheckCircle, AlertCircle, Filter, XCircle, CreditCard, Clock, Edit2, RotateCcw, Upload } from 'lucide-react';
import { Fee, Campus, Class, FeeStructure, FeeSetting, FeeGenerationRun, FeeStats } from '../types';
import { dataService } from '../services/dataService';
import { motion, AnimatePresence } from 'motion/react';
import { jsPDF } from 'jspdf';
import { toast } from 'sonner';
import { useSearchParams } from 'react-router-dom';
import { canPickCampus, getStoredUser, getUserCampusScope, campusesForUser, resolveCampusFilter } from '../utils/campusScope';
import { deriveAcademicSession, normalizeSessionLabel } from '../utils/academicSession';
import { useCollection } from '../hooks/useCollection';
import TranslatedPageHeader from '../components/TranslatedPageHeader';
import PageLoader from '../components/ui/PageLoader';
import Pagination from '../components/ui/Pagination';
import TableShell from '../components/ui/TableShell';
import EmptyState from '../components/ui/EmptyState';
import { useConfirm } from '../context/ConfirmContext';
import { PermissionGate, usePermissions } from '../context/PermissionContext';
import SearchableSelect from '../components/ui/SearchableSelect';
import StudentSuggestField, { type SuggestedStudent } from '../components/fees/StudentSuggestField';
import { formatRollNumberForDisplay } from '../utils/rollNumber';
import { downloadFeeVoucherPdf, drawFeeVoucherPage, loadFeeVoucherPdfAssets } from '../utils/feeVoucherPdf';
import SingleVoucherPanel from '../components/fees/SingleVoucherPanel';
import { useI18n } from '../context/I18nContext';
import { formatMoney } from '../utils/money';

function defaultDueDate(year: number, month: number): string {
  return new Date(year, month - 1, 10).toISOString().split('T')[0];
}

function defaultValidityDate(year: number, month: number): string {
  return new Date(year, month, 0).toISOString().split('T')[0];
}

const scopeUser = getStoredUser();
const VOUCHERS_PAGE_SIZE = 50;
const BULK_PDF_PAGE_SIZE = 200;

function voucherClassSort(a: Fee, b: Fee) {
  const classCmp = String(a.className || '').localeCompare(String(b.className || ''), undefined, { numeric: true });
  if (classCmp) return classCmp;
  return String(a.rollNumber || '').localeCompare(String(b.rollNumber || ''), undefined, { numeric: true });
}

function fileSlug(value: string) {
  return value.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'All';
}

function classOptionLabel(row: Class, campusName?: string) {
  const section = row.sectionName ? ` ${row.sectionName}` : '';
  return campusName ? `${row.className}${section} — ${campusName}` : `${row.className}${section}`;
}

const BULK_KIND_GROUPS = [
  {
    label: 'Payment',
    options: [
      { value: 'status:Paid', label: 'Paid' },
      { value: 'status:Unpaid', label: 'Unpaid' },
      { value: 'status:Partially Paid', label: 'Partially Paid' },
      { value: 'status:Pending', label: 'Processing (Kuickpay)' },
    ],
  },
  {
    label: 'Voucher type',
    options: [
      { value: 'type:Monthly', label: 'Monthly' },
      { value: 'type:Admission', label: 'Admission' },
      { value: 'type:Arrears', label: 'Arrears' },
      { value: 'type:Fine', label: 'Fine' },
      { value: 'type:Security Deposit', label: 'Security Deposit' },
      { value: 'type:Summer Camp', label: 'Summer Camp' },
      { value: 'type:ID Card', label: 'ID Card' },
      { value: 'type:Educational Trip', label: 'Educational Trip' },
    ],
  },
];

function splitBulkKinds(kinds: string[]) {
  return {
    statuses: kinds.filter((kind) => kind.startsWith('status:')).map((kind) => kind.slice(7)),
    feeTypes: kinds.filter((kind) => kind.startsWith('type:')).map((kind) => kind.slice(5)),
  };
}

export default function FeeManagement() {
  const { t } = useI18n();
  const confirm = useConfirm();
  const { can } = usePermissions();
  const allowHistory = can('fees-history');
  const allowRuns = can('fees-runs');
  const allowBulk = can('fees-bulk');
  const allowSingle = can('fees-single');
  const allowCustom = can('fees-custom');
  const allowLedger = can('fees-ledger');
  const allowDownload = can('fees-download');
  const [searchParams, setSearchParams] = useSearchParams();
  const urlCampusId = searchParams.get('campusId');
  const urlStudentId = searchParams.get('studentId') || '';
  const [campuses, setCampuses] = useState<Campus[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [feeStructures, setFeeStructures] = useState<FeeStructure[]>([]);
  const [feeSettings, setFeeSettings] = useState<FeeSetting[]>([]);
  const [feeStats, setFeeStats] = useState<FeeStats>({ totalCount: 0, totalPaid: 0, totalOutstanding: 0, defaulters: 0 });
  const [refDataLoading, setRefDataLoading] = useState(true);
  const initialLoaded = useRef<Record<string, boolean>>({});
  
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isStructureModalOpen, setIsStructureModalOpen] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [selectedVoucher, setSelectedVoucher] = useState<Fee | null>(null);
  const [paymentForm, setPaymentForm] = useState({
    receivedAmount: 0,
    discountAmount: 0,
    fineAmount: 0,
    paymentMethod: 'Kuickpay',
    transactionRef: ''
  });
  const [isExtraChargeOpen, setIsExtraChargeOpen] = useState(false);
  const [isEditVoucherOpen, setIsEditVoucherOpen] = useState(false);
  const [editVoucherForm, setEditVoucherForm] = useState({
    tuitionFee: 0,
    admissionFee: 0,
    securityFee: 0,
    registrationFee: 0,
    examFee: 0,
    transportFee: 0,
    miscFee: 0,
    arrears: 0,
    dueDate: '',
    validityDate: '',
  });
  const [isAdjustOpen, setIsAdjustOpen] = useState(false);
  const [adjustForm, setAdjustForm] = useState({
    amount: 0,
    adjustmentType: 'increase' as 'increase' | 'decrease',
    reason: '',
    date: new Date().toISOString().slice(0, 10),
  });
  const [isAuditLogOpen, setIsAuditLogOpen] = useState(false);
  const [voucherAuditLoading, setVoucherAuditLoading] = useState(false);
  const [voucherAuditLog, setVoucherAuditLog] = useState<Array<{
    id: string;
    actionType: string;
    amount: number;
    previousAmount?: number;
    newAmount?: number;
    previousPaid?: number;
    newPaid?: number;
    previousBalance?: number;
    newBalance?: number;
    reason?: string;
    performedBy?: string;
    performedOn?: string;
    notes?: string;
  }>>([]);
  const [extraChargeForm, setExtraChargeForm] = useState({
    studentId: '',
    feeType: 'Security Deposit' as Fee['feeType'],
    amount: 0,
    description: '',
  });
  const [extraStudent, setExtraStudent] = useState<SuggestedStudent | null>(null);
  const [selectedMonths, setSelectedMonths] = useState<number[]>([new Date().getMonth() + 1]);
  
  const [currentPage, setCurrentPage] = useState(1);
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState<'vouchers' | 'generate' | 'runs' | 'single' | 'custom' | 'ledger'>('vouchers');
  const [generationRuns, setGenerationRuns] = useState<FeeGenerationRun[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);
  const [bulkDownloadOpen, setBulkDownloadOpen] = useState(false);
  const [bulkDownloading, setBulkDownloading] = useState(false);
  const [bulkMonth, setBulkMonth] = useState(new Date().getMonth() + 1);
  const [bulkYear, setBulkYear] = useState(new Date().getFullYear());
  const [bulkCampusId, setBulkCampusId] = useState('all');
  const [bulkClassId, setBulkClassId] = useState('all');
  const [bulkKinds, setBulkKinds] = useState<string[]>([]);
  const [bulkKindsOpen, setBulkKindsOpen] = useState(false);
  const [generationJobId, setGenerationJobId] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCampus, setSelectedCampus] = useState<string>(() =>
    scopeUser ? resolveCampusFilter(scopeUser, searchParams.get('campusId')) : (searchParams.get('campusId') || 'all')
  );
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [filterMonth, setFilterMonth] = useState<number | ''>(new Date().getMonth() + 1);
  const [filterYear, setFilterYear] = useState<number | ''>(new Date().getFullYear());

  const voucherParams = useMemo(
    () => ({
      page: currentPage,
      limit: VOUCHERS_PAGE_SIZE,
      ...(selectedCampus !== 'all' ? { campusId: selectedCampus } : {}),
      ...(selectedStatus !== 'all' ? { status: selectedStatus } : {}),
      ...(filterMonth ? { month: filterMonth } : {}),
      ...(filterYear ? { year: filterYear } : {}),
      ...(urlStudentId ? { studentId: urlStudentId } : {}),
      ...(debouncedSearchTerm.trim() ? { search: debouncedSearchTerm.trim() } : {}),
    }),
    [currentPage, selectedCampus, selectedStatus, filterMonth, filterYear, urlStudentId, debouncedSearchTerm]
  );

  const {
    data: vouchers,
    loading: vouchersLoading,
    total: vouchersTotal,
    kuickpayCustomerCharge,
    refresh: refreshVouchers,
  } = useCollection<Fee>('fees', { params: voucherParams, paginated: true });

  const [structureForm, setStructureForm] = useState({
    campusId: '',
    sessionLabel: deriveAcademicSession(new Date().getFullYear(), new Date().getMonth() + 1),
    tuitionFee: 0,
    admissionFee: 0,
    securityFee: 0,
    registrationFee: 0,
    examFee: 0,
    transportFee: 0,
    miscFee: 0,
    summerCampFee: 0,
    idCardFee: 0,
    tripFee: 0,
  });

  const [isGenerating, setIsGenerating] = useState(false);
  const [isImportingFees, setIsImportingFees] = useState(false);
  const feeImportInputRef = useRef<HTMLInputElement>(null);
  const now = new Date();
  const [generationParams, setGenerationParams] = useState({
    campusId: scopeUser && getUserCampusScope(scopeUser) ? getUserCampusScope(scopeUser)! : 'all',
    month: now.getMonth() + 1,
    year: now.getFullYear(),
    session: deriveAcademicSession(now.getFullYear(), now.getMonth() + 1),
    includeAdmissions: true,
    includeArrears: true,
    dueDate: defaultDueDate(now.getFullYear(), now.getMonth() + 1),
    validityDate: defaultValidityDate(now.getFullYear(), now.getMonth() + 1),
  });
  const [generationSummary, setGenerationSummary] = useState<Record<string, unknown> | null>(null);

  const parsePaymentHistory = (raw?: string) => {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const getVoucherGrossPayable = (voucher: Fee) =>
    (voucher.amount || 0) + (voucher.arrears || 0) + (voucher.fineAmount || 0) - (voucher.discountAmount || 0);

  const getVoucherRemaining = (voucher: Fee) =>
    voucher.balanceAmount ?? Math.max(0, getVoucherGrossPayable(voucher) - (voucher.paidAmount || 0));

  useEffect(() => {
    const allowed: Record<typeof activeTab, boolean> = {
      vouchers: allowHistory,
      runs: allowRuns,
      generate: allowBulk,
      single: allowSingle,
      custom: allowCustom,
      ledger: allowLedger,
    };
    if (allowed[activeTab]) return;
    const next = (['vouchers', 'runs', 'generate', 'single', 'custom', 'ledger'] as const).find((id) => allowed[id]);
    if (next) setActiveTab(next);
  }, [activeTab, allowHistory, allowRuns, allowBulk, allowSingle, allowCustom, allowLedger]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedCampus, selectedStatus, filterMonth, filterYear]);

  useEffect(() => {
    if (!scopeUser) return;
    setSelectedCampus(resolveCampusFilter(scopeUser, urlCampusId));
  }, [urlCampusId]);

  const handleCampusChange = (campusId: string) => {
    setSelectedCampus(campusId);
    if (scopeUser && canPickCampus(scopeUser)) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (campusId === 'all') next.delete('campusId');
        else next.set('campusId', campusId);
        return next;
      }, { replace: true });
    }
  };

  useEffect(() => {
    if (scopeUser && canPickCampus(scopeUser) && selectedCampus !== 'all') {
      setGenerationParams((prev) =>
        prev.campusId === selectedCampus ? prev : { ...prev, campusId: selectedCampus }
      );
    }
  }, [selectedCampus]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearchTerm(searchTerm), 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  useEffect(() => {
    initialLoaded.current = {
      campuses: false,
      classes: false,
      structures: false,
      settings: selectedCampus === 'all',
    };
    setRefDataLoading(true);

    const markLoaded = (key: string, loading: boolean) => {
      if (!loading) initialLoaded.current[key] = true;
      const allDone = Object.values(initialLoaded.current).every(Boolean);
      if (allDone) setRefDataLoading(false);
    };

    const unsubCampuses = dataService.subscribe('campuses', setCampuses, undefined, undefined, (state) => markLoaded('campuses', state.loading));
    const unsubClasses = dataService.subscribe('classes', setClasses, undefined, undefined, (state) => markLoaded('classes', state.loading));
    const unsubStructures = dataService.subscribe('feeStructures', setFeeStructures, undefined, undefined, (state) => markLoaded('structures', state.loading));
    let unsubSettings = () => {};
    if (selectedCampus !== 'all') {
      unsubSettings = dataService.subscribe('fee-settings', setFeeSettings, { campusId: selectedCampus }, undefined, (state) => markLoaded('settings', state.loading));
    } else {
      setFeeSettings([]);
      markLoaded('settings', false);
    }

    return () => {
      unsubCampuses();
      unsubClasses();
      unsubStructures();
      unsubSettings();
    };
  }, [selectedCampus]);

  useEffect(() => {
    const loadStats = async () => {
      try {
        const params: Record<string, unknown> = {};
        if (selectedCampus !== 'all') params.campusId = selectedCampus;
        if (selectedStatus !== 'all') params.status = selectedStatus;
        if (filterMonth) params.month = filterMonth;
        if (filterYear) params.year = filterYear;
        if (debouncedSearchTerm.trim()) params.search = debouncedSearchTerm.trim();
        if (urlStudentId) params.studentId = urlStudentId;
        const stats = await dataService.fetchFeeStats(params);
        setFeeStats(stats);
      } catch (err) {
        console.error('Error loading fee stats:', err);
      }
    };
    loadStats();
  }, [selectedCampus, selectedStatus, filterMonth, filterYear, debouncedSearchTerm, urlStudentId, vouchersLoading]);

  useEffect(() => {
    if (!refDataLoading) return;
    const timeout = setTimeout(() => setRefDataLoading(false), 12000);
    return () => clearTimeout(timeout);
  }, [refDataLoading]);

  useEffect(() => {
    if (!generationJobId) return;
    const poll = setInterval(async () => {
      try {
        const job = await dataService.fetchFeeGenerationJob(generationJobId);
        if (job.status === 'completed') {
          setGenerationSummary(job);
          setGenerationJobId(null);
          setIsGenerating(false);
          const skipped = Number(job.skippedMissingFeeSettings || 0);
          const processed = Number(job.processedCount || 0);
          const corrected = Number(job.correctedCount || 0);
          if (processed === 0 && corrected > 0) {
            toast.success(`Updated ${corrected} voucher(s) to each student's actual fee.`);
          } else if (corrected > 0) {
            toast.success(`Generated ${processed} voucher(s). Updated ${corrected} existing voucher(s) to each student's fee.`);
          } else if (processed === 0 && skipped > 0) {
            toast.error(`No vouchers created — ${skipped} student(s) have no fee structure for session ${job.sessionLabel || generationParams.session}. Add it in Fee Settings first.`);
          } else if (skipped > 0) {
            toast.success(`Generated ${processed} voucher(s). ${skipped} skipped (missing campus session fee structure).`);
          } else {
            toast.success(`Generated ${processed} voucher(s)`);
          }
          await refreshVouchers();
          dataService.invalidateCollection('fees');
        } else if (job.status === 'failed') {
          setGenerationJobId(null);
          setIsGenerating(false);
          toast.error(job.errorMessage || 'Fee generation failed');
        }
      } catch (err) {
        console.error(err);
      }
    }, 2000);
    return () => clearInterval(poll);
  }, [generationJobId, refreshVouchers]);

  useEffect(() => {
    if (activeTab !== 'runs') return;
    const loadRuns = async () => {
      try {
        setRunsLoading(true);
        const rows = await dataService.fetchFeeGenerationRuns({
          campusId: selectedCampus !== 'all' ? selectedCampus : undefined,
          limit: 100,
        });
        setGenerationRuns(rows);
      } catch (error) {
        console.error('Error loading generation runs:', error);
        toast.error('Failed to load generation run history');
      } finally {
        setRunsLoading(false);
      }
    };
    loadRuns();
  }, [activeTab, selectedCampus]);

  useEffect(() => {
    const derived = deriveAcademicSession(generationParams.year, generationParams.month);
    setGenerationParams((prev) => {
      const next = { ...prev };
      if (prev.session !== derived) next.session = derived;
      next.dueDate = defaultDueDate(prev.year, prev.month);
      next.validityDate = defaultValidityDate(prev.year, prev.month);
      return next;
    });
  }, [generationParams.year, generationParams.month]);

  const generateVouchers = async () => {
    if (generationParams.campusId === 'all') {
      const ok = await confirm({
        title: 'Generate for all campuses?',
        message: 'This queues a large background job across every campus. Continue?',
        confirmLabel: 'Generate all',
        variant: 'primary',
      });
      if (!ok) return;
    }
    setIsGenerating(true);
    setGenerationSummary(null);
    try {
      const result = await dataService.fetchGenerateFees({
        ...generationParams,
        sessionLabel: generationParams.session,
        months: selectedMonths.length > 0 ? selectedMonths : [generationParams.month],
        dueDate: generationParams.dueDate,
        validityDate: generationParams.validityDate,
      });
      setGenerationJobId(result.jobId);
      toast.success('Fee generation started — processing in background…');
    } catch (error) {
      console.error('Error generating fees:', error);
      const msg = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Failed to queue fee generation');
      setIsGenerating(false);
    }
  };

  if (refDataLoading || vouchersLoading) {
    return <PageLoader label="Loading fee data…" />;
  }

  const handlePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedVoucher) return;

    try {
      await dataService.recordFeePayment(selectedVoucher.id, paymentForm);
      await refreshVouchers();
      dataService.invalidateCollection('fees');

      toast.success('Payment recorded successfully');
      setIsPaymentModalOpen(false);
    } catch (error) {
      console.error('Error recording payment:', error);
      const msg =
        (error as { response?: { data?: { message?: string } } })?.response?.data?.message
        || (error as Error)?.message
        || 'Failed to record payment';
      toast.error(String(msg));
    }
  };

  const openPaymentModal = (voucher: Fee) => {
    setSelectedVoucher(voucher);
    const totalPayable = getVoucherRemaining(voucher);
    setPaymentForm({
      receivedAmount: totalPayable,
      discountAmount: 0,
      fineAmount: 0,
      paymentMethod: 'Kuickpay',
      transactionRef: ''
    });
    setIsPaymentModalOpen(true);
  };

  const openEditVoucherModal = (voucher: Fee) => {
    setSelectedVoucher(voucher);
    setEditVoucherForm({
      tuitionFee: voucher.tuitionFee ?? voucher.amount ?? 0,
      admissionFee: voucher.admissionFee ?? 0,
      securityFee: voucher.securityFee ?? 0,
      registrationFee: voucher.registrationFee ?? 0,
      examFee: voucher.examFee ?? 0,
      transportFee: voucher.transportFee ?? 0,
      miscFee: voucher.miscFee ?? 0,
      arrears: voucher.arrears ?? 0,
      dueDate: voucher.dueDate || defaultDueDate(voucher.year, voucher.month),
      validityDate: voucher.validityDate || defaultValidityDate(voucher.year, voucher.month),
    });
    setIsEditVoucherOpen(true);
  };

  const openAdjustModal = (voucher: Fee) => {
    setSelectedVoucher(voucher);
    setAdjustForm({
      amount: 0,
      adjustmentType: 'increase',
      reason: '',
      date: new Date().toISOString().slice(0, 10),
    });
    setIsAdjustOpen(true);
  };

  const handleReversePayment = async (historyIndex: number) => {
    if (!selectedVoucher) return;
    const reason = window.prompt('Reason for collection reversal?');
    if (!reason?.trim()) return;
    try {
      await dataService.reverseFeePayment(selectedVoucher.id, {
        historyIndex,
        reason: reason.trim(),
      });
      toast.success('Collection reversed');
      setIsPaymentModalOpen(false);
      await refreshVouchers();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Failed to reverse collection');
    }
  };

  const handleReverseVoucher = async (voucher: Fee) => {
    const ok = await confirm({
      title: voucher.status === 'Paid' || (voucher.paidAmount || 0) > 0 ? 'Reverse voucher?' : 'Cancel voucher?',
      message:
        voucher.status === 'Paid' || (voucher.paidAmount || 0) > 0
          ? `Reverse all collections on this voucher for ${voucher.studentName || 'student'} and set it back to Unpaid?`
          : `Cancel unpaid voucher for ${voucher.studentName || 'student'}?`,
      confirmLabel: 'Reverse',
      variant: 'danger',
    });
    if (!ok) return;
    const reason = window.prompt('Reason for voucher reverse?');
    if (!reason?.trim()) return;
    try {
      const result = await dataService.reverseVoucher(voucher.id, { reason: reason.trim() }) as { message?: string };
      toast.success(result.message || 'Voucher reversed');
      await refreshVouchers();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Failed to reverse voucher');
    }
  };

  const handleAdjustFee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedVoucher) return;
    if (adjustForm.amount <= 0 || !adjustForm.reason.trim()) {
      toast.error('Enter amount and reason');
      return;
    }
    try {
      const result = await dataService.adjustFee(selectedVoucher.id, {
        amount: adjustForm.amount,
        adjustmentType: adjustForm.adjustmentType,
        reason: adjustForm.reason.trim(),
        date: adjustForm.date,
      }) as {
        previousAmount?: number;
        amount?: number;
        previousBalance?: number;
        balanceAmount?: number;
        adjustmentType?: string;
        delta?: number;
        message?: string;
      };
      const prev = Number(result.previousAmount ?? selectedVoucher.amount ?? 0);
      const next = Number(result.amount ?? 0);
      const prevBal = Number(result.previousBalance ?? selectedVoucher.balanceAmount ?? 0);
      const nextBal = Number(result.balanceAmount ?? 0);
      toast.success(
        `${adjustForm.adjustmentType === 'increase' ? 'Increased' : 'Decreased'} ${formatMoney(adjustForm.amount)}: voucher ${prev.toLocaleString()} → ${next.toLocaleString()} | balance ${prevBal.toLocaleString()} → ${nextBal.toLocaleString()}`
      );
      setIsAdjustOpen(false);
      await refreshVouchers();
      if (selectedVoucher?.id) {
        const logs = await dataService.fetchFeeAuditLog({ feeId: selectedVoucher.id, limit: 20 });
        setVoucherAuditLog(logs as typeof voucherAuditLog);
      }
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Failed to adjust fee');
    }
  };

  const openAuditLog = async (voucher: Fee) => {
    setSelectedVoucher(voucher);
    setIsAuditLogOpen(true);
    setVoucherAuditLoading(true);
    try {
      const logs = await dataService.fetchFeeAuditLog({ feeId: voucher.id, limit: 50 });
      setVoucherAuditLog(logs as typeof voucherAuditLog);
    } catch {
      setVoucherAuditLog([]);
      toast.error('Failed to load audit log');
    } finally {
      setVoucherAuditLoading(false);
    }
  };

  const handleEditVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedVoucher) return;
    try {
      await dataService.updateVoucherDetails(selectedVoucher.id, editVoucherForm);
      await refreshVouchers();
      toast.success('Voucher updated');
      setIsEditVoucherOpen(false);
    } catch (error) {
      console.error('Error updating voucher:', error);
      const msg = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Failed to update voucher');
    }
  };

  const handleRegenerateVoucher = async (voucher: Fee) => {
    if (!await confirm({
      title: 'Regenerate voucher?',
      message: 'This recalculates fee components from the current fee structure. Only unpaid vouchers with no payments can be regenerated.',
      confirmLabel: 'Regenerate',
      variant: 'primary',
    })) return;
    try {
      await dataService.regenerateVoucher(voucher.id);
      await refreshVouchers();
      toast.success('Voucher regenerated from current fee structure');
    } catch (error) {
      console.error('Error regenerating voucher:', error);
      const msg = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Failed to regenerate voucher');
    }
  };

  const handleAdvanceYearPayment = async () => {
    if (!selectedVoucher) return;
    const year = selectedVoucher.year;
    const unpaid = vouchers.filter(
      (v) => v.studentId === selectedVoucher.studentId && v.year === year &&
        (v.status === 'Unpaid' || v.status === 'Partially Paid') &&
        (v.feeType === 'Monthly' || v.feeType === 'Admission')
    );
    const total = unpaid.reduce((sum, v) => {
      const bal = v.balanceAmount ?? (v.amount + (v.arrears || 0) - (v.paidAmount || 0));
      return sum + Math.max(0, bal);
    }, 0);
    if (total <= 0) {
      toast.error('No unpaid monthly vouchers for this year');
      return;
    }
    if (!await confirm({
      title: 'Pay full year advance?',
      message: `Pay ${formatMoney(total)} for all ${unpaid.length} remaining month(s) in ${year}?`,
      confirmLabel: 'Pay advance',
    })) return;
    try {
      const result = await dataService.advanceYearPayment({
        studentId: selectedVoucher.studentId,
        year,
        receivedAmount: total,
        paymentMethod: paymentForm.paymentMethod,
        transactionRef: paymentForm.transactionRef || `ADV-${year}`,
      });
      toast.success(`Advance applied to ${result.vouchersUpdated} voucher(s)`);
      setIsPaymentModalOpen(false);
      await refreshVouchers();
      dataService.invalidateCollection('fees');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Advance payment failed');
    }
  };

  const handleExtraCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extraChargeForm.studentId || extraChargeForm.amount <= 0) {
      toast.error('Select student and enter amount');
      return;
    }
    try {
      await dataService.createExtraFeeCharge({
        ...extraChargeForm,
        month: generationParams.month,
        year: generationParams.year,
      });
      toast.success('Extra charge created');
      setIsExtraChargeOpen(false);
      setExtraStudent(null);
      setExtraChargeForm((prev) => ({ ...prev, studentId: '' }));
      await refreshVouchers();
      dataService.invalidateCollection('fees');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Failed to create charge');
    }
  };

  const toggleMonth = (m: number) => {
    setSelectedMonths((prev) =>
      prev.includes(m) ? (prev.length > 1 ? prev.filter((x) => x !== m) : prev) : [...prev, m].sort((a, b) => a - b)
    );
  };

  const downloadPDF = async (voucher: Fee, existingDoc?: jsPDF) => {
    const campus = campuses.find((c) => c.id === voucher.campusId);
    const campusName = campus?.campusName || voucher.campusName;
    const pdfOpts = { campusName, kuickpayCustomerCharge };
    if (existingDoc) {
      const assets = await loadFeeVoucherPdfAssets();
      drawFeeVoucherPage(existingDoc, voucher, { ...assets, ...pdfOpts });
      return;
    }
    await downloadFeeVoucherPdf(voucher, pdfOpts);
  };

  const openBulkDownload = () => {
    setBulkMonth(filterMonth || new Date().getMonth() + 1);
    setBulkYear(filterYear || new Date().getFullYear());
    setBulkCampusId(selectedCampus || 'all');
    setBulkClassId('all');
    setBulkKindsOpen(false);
    setBulkDownloadOpen(true);
  };

  const downloadAllVouchers = async () => {
    const month = Number(bulkMonth);
    const year = Number(bulkYear);
    if (!month || month < 1 || month > 12 || !year) {
      toast.error('Select the month and year.');
      return;
    }

    setBulkDownloading(true);
    const monthLabel = new Date(year, month - 1).toLocaleString('default', { month: 'long' });
    try {
      const params: Record<string, unknown> = { month, year };
      const { statuses, feeTypes } = splitBulkKinds(bulkKinds);
      if (bulkCampusId !== 'all') params.campusId = bulkCampusId;
      if (bulkClassId !== 'all') params.classId = bulkClassId;
      if (statuses.length) params.statuses = statuses.join(',');
      else if (selectedStatus !== 'all') params.status = selectedStatus;
      if (feeTypes.length) params.feeTypes = feeTypes.join(',');
      if (urlStudentId) params.studentId = urlStudentId;
      if (debouncedSearchTerm.trim()) params.search = debouncedSearchTerm.trim();

      const toastId = toast.loading('Loading vouchers…');
      const list: Fee[] = [];
      let total = 0;
      let charge = kuickpayCustomerCharge;
      let page = 1;
      while (page <= 500) {
        const result = await dataService.getPaginated('fees', { ...params, page, limit: BULK_PDF_PAGE_SIZE });
        if (page === 1) {
          total = result.total;
          if (result.kuickpayCustomerCharge != null) charge = result.kuickpayCustomerCharge;
        }
        const batch = (result.data || []) as Fee[];
        if (!batch.length) break;
        list.push(...batch);
        toast.loading(`Loading vouchers ${Math.min(list.length, total || list.length)} of ${total || list.length}…`, { id: toastId });
        if (total && list.length >= total) break;
        page += 1;
      }

      if (!list.length) {
        toast.error(`No vouchers for ${monthLabel} ${year}.`, { id: toastId });
        return;
      }

      const campusName = bulkCampusId === 'all' ? '' : (campuses.find((campus) => campus.id === bulkCampusId)?.campusName || '');
      const classRow = bulkClassId === 'all' ? undefined : classes.find((row) => row.id === bulkClassId);
      const className = classRow ? `${classRow.className}${classRow.sectionName ? `-${classRow.sectionName}` : ''}` : '';
      const scope = [campusName, className].filter(Boolean).map(fileSlug).join('_');
      const scopeSuffix = scope ? `_${scope}` : '';
      const monthly = list.filter((voucher) => (voucher.feeType || 'Monthly') === 'Monthly').sort(voucherClassSort);
      const other = list.filter((voucher) => (voucher.feeType || 'Monthly') !== 'Monthly').sort(voucherClassSort);
      const files = [
        monthly.length ? { rows: monthly, name: `Bulk_Vouchers_Monthly_${monthLabel}_${year}${scopeSuffix}.pdf` } : null,
        other.length ? { rows: other, name: `Bulk_Vouchers_Other_${monthLabel}_${year}${scopeSuffix}.pdf` } : null,
      ].filter((file): file is { rows: Fee[]; name: string } => Boolean(file));
      if (files.length === 1 && monthly.length + other.length === list.length) {
        files[0].name = `Bulk_Vouchers_${monthLabel}_${year}${scopeSuffix}.pdf`;
      }

      const assets = await loadFeeVoucherPdfAssets();
      for (const file of files) {
        const doc = new jsPDF('p', 'mm', 'a4');
        for (let index = 0; index < file.rows.length; index++) {
          const voucher = file.rows[index];
          if (index > 0) doc.addPage();
          const campus = campuses.find((c) => c.id === voucher.campusId);
          drawFeeVoucherPage(doc, voucher, {
            ...assets,
            campusName: campus?.campusName || voucher.campusName,
            kuickpayCustomerCharge: charge,
          });
          if (index % 15 === 0) {
            toast.loading(`Writing ${file.name} (${index + 1} of ${file.rows.length})…`, { id: toastId });
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
        }
        doc.save(file.name);
      }
      toast.success(`PDF downloaded for ${list.length} voucher${list.length === 1 ? '' : 's'}.`, { id: toastId });
      setBulkDownloadOpen(false);
    } catch (err) {
      console.error(err);
      toast.error('Failed to download the voucher PDF');
    } finally {
      setBulkDownloading(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(vouchersTotal / VOUCHERS_PAGE_SIZE));

  const handleAddStructure = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!structureForm.campusId) {
      toast.error('Please select a campus');
      return;
    }
    const sessionLabel = normalizeSessionLabel(structureForm.sessionLabel);
    if (!/^\d{4}-\d{4}$/.test(sessionLabel)) {
      toast.error('Session must be in format 2026-2027');
      return;
    }

    try {
      await dataService.saveCampusFeeStructure({
        ...structureForm,
        sessionLabel,
        monthlyFee: structureForm.tuitionFee,
      });
      toast.success('Campus fee structure saved');
      setIsStructureModalOpen(false);
      setStructureForm({
        campusId: '',
        sessionLabel: deriveAcademicSession(new Date().getFullYear(), new Date().getMonth() + 1),
        tuitionFee: 0,
        admissionFee: 0,
        securityFee: 0,
        registrationFee: 0,
        examFee: 0,
        transportFee: 0,
        miscFee: 0,
        summerCampFee: 0,
        idCardFee: 0,
        tripFee: 0,
      });
    } catch (error) {
      console.error('Error saving fee structure:', error);
      toast.error('Failed to save fee structure');
    }
  };

  const handleImportFeesExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) {
      toast.error('Please upload an .xlsx Excel file (Fee Master report).');
      return;
    }

    setIsImportingFees(true);
    const toastId = toast.loading(
      `Importing ${file.name}… Large fee files (~7,000+ rows) may take several minutes. Keep this tab open.`
    );
    try {
      const response = await dataService.importFees(file);
      const {
        imported = 0,
        updated = 0,
        failed = 0,
        missingStudents = 0,
        totalRows = 0,
        closingArrears = 0,
        studentsUpdated = 0,
        errorDetails,
      } = response;
      await refreshVouchers();
      if (failed > 0 || missingStudents > 0) {
        toast.warning(
          `Fee import done: ${imported} new, ${updated} updated, ${missingStudents} missing students, ${failed} failed (${totalRows} rows).`,
          {
            id: toastId,
            description: errorDetails?.slice(0, 3).join(' · ') || undefined,
            duration: 12000,
          }
        );
      } else {
        toast.success(
          `Imported ${imported} vouchers (${updated} updated). Students outstanding updated: ${studentsUpdated}. Closing arrears rows: ${closingArrears}.`,
          { id: toastId, duration: 8000 }
        );
      }
    } catch (error) {
      console.error('Fee import failed:', error);
      const err = error as { response?: { data?: { message?: string } }; code?: string; message?: string };
      toast.error(err.response?.data?.message || err.message || 'Fee import failed', {
        id: toastId,
        description: err.code === 'ECONNABORTED' ? 'Import timed out — try again or split the file.' : undefined,
      });
    } finally {
      setIsImportingFees(false);
    }
  };

  return (
    <div className="space-y-8 pb-12">
      <TranslatedPageHeader
        module="fees"
        actions={
          <>
            <input
              type="file"
              ref={feeImportInputRef}
              onChange={handleImportFeesExcel}
              accept=".xlsx"
              className="hidden"
            />
            <PermissionGate module="fees-import" action="view">
              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                disabled={isImportingFees}
                onClick={() => feeImportInputRef.current?.click()}
                className="vibrant-btn-secondary px-5 py-2.5 rounded-2xl flex items-center gap-2 text-sm font-semibold disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                {isImportingFees ? 'Importing…' : 'Import fees Excel'}
              </motion.button>
            </PermissionGate>
            <PermissionGate module="fees-extra" action="view">
              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => setIsExtraChargeOpen(true)}
                className="vibrant-btn-secondary px-5 py-2.5 rounded-2xl flex items-center gap-2 text-sm font-semibold"
              >
                <Plus className="w-4 h-4" />
                Extra charge
              </motion.button>
            </PermissionGate>
            {allowDownload && (
            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={openBulkDownload}
              className="vibrant-btn-primary px-5 py-2.5 rounded-2xl flex items-center gap-2 text-sm font-semibold"
            >
              <Download className="w-4 h-4" />
              Bulk download
            </motion.button>
            )}
          </>
        }
      />

      {/* Stats Dashboard */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Fee period</p>
          <p className="mt-1 text-sm font-semibold text-slate-600 dark:text-slate-300">
            {filterMonth
              ? new Date(Number(filterYear) || new Date().getFullYear(), Number(filterMonth) - 1).toLocaleString('default', { month: 'long' })
              : 'All months'}
            {filterYear ? ` ${filterYear}` : ''}
            {' · '}
            {selectedCampus === 'all'
              ? 'All campuses'
              : (campuses.find((c) => c.id === selectedCampus)?.campusName || 'Your campus')}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:w-80">
          <SearchableSelect
            variant="compact"
            value={filterMonth === '' ? '' : String(filterMonth)}
            onChange={(month) => setFilterMonth(month ? parseInt(month, 10) : '')}
            searchPlaceholder="Search month…"
            options={[
              { value: '', label: 'All months' },
              ...Array.from({ length: 12 }, (_, i) => ({
                value: String(i + 1),
                label: new Date(0, i).toLocaleString('default', { month: 'long' }),
              })),
            ]}
          />
          <SearchableSelect
            variant="compact"
            value={filterYear === '' ? '' : String(filterYear)}
            onChange={(year) => setFilterYear(year ? parseInt(year, 10) : '')}
            searchPlaceholder="Search year…"
            options={[
              { value: '', label: 'All years' },
              ...[2023, 2024, 2025, 2026, 2027].map((y) => ({ value: String(y), label: String(y) })),
            ]}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="vibrant-card p-6 bg-slate-50 dark:bg-slate-800/50 relative overflow-hidden group"
        >
          <div className="flex flex-col">
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Billed</span>
            <span className="text-3xl font-black text-slate-900 dark:text-white mt-1">{formatMoney(Number(feeStats.totalBilled || 0))}</span>
            <span className="text-[10px] font-medium text-slate-400 mt-2">Payable on vouchers</span>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="vibrant-card p-6 bg-success/5 border-success/10 relative overflow-hidden group"
        >
          <div className="flex flex-col">
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Collected</span>
            <div className="mt-3 space-y-2">
              <div className="flex items-end justify-between gap-3">
                <span className="text-[10px] font-black uppercase tracking-widest text-success/70">Monthly fee</span>
                <span className="text-lg font-black text-success">{formatMoney(Number(feeStats.monthlyCollected || 0))}</span>
              </div>
              <div className="flex items-end justify-between gap-3">
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Other</span>
                <span className="text-lg font-black text-slate-700 dark:text-slate-200">{formatMoney(Number(feeStats.otherCollected || 0))}</span>
              </div>
              <div className="flex items-end justify-between gap-3 border-t border-success/10 pt-2">
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Total</span>
                <span className="text-lg font-black text-slate-900 dark:text-white">{formatMoney(Number(feeStats.totalPaid || 0))}</span>
              </div>
            </div>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="vibrant-card p-6 bg-accent/5 border-accent/10 relative overflow-hidden group"
        >
          <div className="flex flex-col">
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Still due</span>
            <span className="text-3xl font-black text-accent mt-1">{formatMoney(Number(feeStats.totalOutstanding || 0))}</span>
            <span className="text-[10px] font-medium text-accent/60 mt-2">Not yet received</span>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="vibrant-card p-6 bg-primary/5 border-primary/10 relative overflow-hidden group"
        >
          <div className="flex flex-col">
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Students due</span>
            <span className="text-3xl font-black text-primary mt-1">{feeStats.defaulters}</span>
            <span className="text-[10px] font-medium text-primary/60 mt-2">Students, not vouchers</span>
          </div>
        </motion.div>
      </div>

      {/* Main Tabs */}
      <div className="segmented">
        {allowHistory && (
        <button
          onClick={() => setActiveTab('vouchers')}
          className={`segmented-item ${
            activeTab === 'vouchers' 
              ? 'segmented-item-active' 
              : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
          }`}
        >
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4" />
            Voucher History
          </div>
        </button>
        )}
        {allowRuns && (
        <button
          onClick={() => setActiveTab('runs')}
          className={`segmented-item ${
            activeTab === 'runs'
              ? 'segmented-item-active'
              : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
          }`}
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4" />
            Run Logs
          </div>
        </button>
        )}
        {allowBulk && (
        <button
          onClick={() => setActiveTab('generate')}
          className={`segmented-item ${
            activeTab === 'generate' 
              ? 'segmented-item-active' 
              : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
          }`}
        >
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4" />
            Bulk Generate
          </div>
        </button>
        )}
        {allowSingle && (
        <button
          onClick={() => setActiveTab('single')}
          className={`segmented-item ${
            activeTab === 'single'
              ? 'segmented-item-active'
              : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
          }`}
        >
          Single
        </button>
        )}
        {allowCustom && (
        <button
          onClick={() => setActiveTab('custom')}
          className={`segmented-item ${
            activeTab === 'custom'
              ? 'segmented-item-active'
              : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
          }`}
        >
          Customize
        </button>
        )}
        {allowLedger && (
        <button
          onClick={() => setActiveTab('ledger')}
          className={`segmented-item ${
            activeTab === 'ledger'
              ? 'segmented-item-active'
              : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
          }`}
        >
          Fee Ledger
        </button>
        )}
      </div>

      {!allowHistory && !allowRuns && !allowBulk && !allowSingle && !allowCustom && !allowLedger && (
        <div className="vibrant-card p-10 text-center text-sm text-slate-500">
          No fee-page tools are turned on for this role.
        </div>
      )}

      {((activeTab === 'single' && allowSingle) || (activeTab === 'custom' && allowCustom) || (activeTab === 'ledger' && allowLedger)) && (
        <SingleVoucherPanel
          mode={activeTab === 'single' ? 'single' : activeTab === 'custom' ? 'custom' : 'ledger'}
          onCreated={() => {
            refreshVouchers();
            if (allowHistory) setActiveTab('vouchers');
          }}
        />
      )}

      {activeTab === 'generate' && allowBulk && (
        <motion.div 
          id="bulk-generation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="vibrant-card p-10 bg-primary/5 border-primary/10"
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
            <div className="space-y-6">
              <div className="flex items-center gap-4">
                <div className="p-4 bg-primary/10 rounded-3xl">
                  <Clock className="w-8 h-8 text-primary" />
                </div>
                <div>
                  <h3 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight uppercase">Bulk Voucher Generation</h3>
                  <p className="text-sm font-medium text-slate-500">Generate monthly vouchers for all active students instantly.</p>
                </div>
              </div>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 ms-1">Campus</label>
                  {(!scopeUser || canPickCampus(scopeUser)) ? (
                    <SearchableSelect
                      className="w-full min-w-0"
                      value={generationParams.campusId}
                      onChange={(campusId) => setGenerationParams({ ...generationParams, campusId })}
                      placeholder="All Campuses"
                      searchPlaceholder="Search campuses…"
                      options={[
                        { value: 'all', label: 'All Campuses' },
                        ...(scopeUser ? campusesForUser(scopeUser, campuses) : campuses).map((c) => ({ value: c.id, label: c.campusName })),
                      ]}
                    />
                  ) : (
                    <div
                      className="vibrant-input flex items-center text-sm font-bold text-slate-600 dark:text-slate-300 truncate"
                      title={campuses.find((c) => c.id === generationParams.campusId)?.campusName || 'Your campus'}
                    >
                      {campuses.find((c) => c.id === generationParams.campusId)?.campusName || 'Your campus'}
                    </div>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 ms-1">Academic Session</label>
                  <input
                    type="text"
                    className="vibrant-input font-black w-full min-w-0"
                    value={generationParams.session}
                    onChange={(e) => setGenerationParams({ ...generationParams, session: e.target.value })}
                    placeholder="2026-2027"
                    title={generationParams.session}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 ms-1">Month</label>
                  <SearchableSelect
                    value={String(generationParams.month)}
                    onChange={(month) => setGenerationParams({ ...generationParams, month: parseInt(month, 10) })}
                    searchPlaceholder="Search month…"
                    options={Array.from({ length: 12 }, (_, i) => ({
                      value: String(i + 1),
                      label: new Date(0, i).toLocaleString('default', { month: 'long' }),
                    }))}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 ms-1">Year</label>
                  <SearchableSelect
                    value={String(generationParams.year)}
                    onChange={(year) => setGenerationParams({ ...generationParams, year: parseInt(year, 10) })}
                    searchPlaceholder="Search year…"
                    options={[2023, 2024, 2025, 2026, 2027].map((y) => ({ value: String(y), label: String(y) }))}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 ms-1">Due Date</label>
                  <input
                    type="date"
                    required
                    className="vibrant-input w-full"
                    value={generationParams.dueDate}
                    onChange={(e) => setGenerationParams({ ...generationParams, dueDate: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 ms-1">Voucher Validity Date</label>
                  <input
                    type="date"
                    required
                    className="vibrant-input w-full"
                    value={generationParams.validityDate}
                    onChange={(e) => setGenerationParams({ ...generationParams, validityDate: e.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-3">
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Split by months (select one or more)</label>
                <div className="flex flex-wrap gap-2">
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => toggleMonth(m)}
                      className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest border transition-all ${
                        selectedMonths.includes(m)
                          ? 'bg-primary text-white border-primary'
                          : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:border-primary/40'
                      }`}
                    >
                      {new Date(0, m - 1).toLocaleString('default', { month: 'short' })}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-8 py-4 px-2">
                <label className="flex items-center gap-3 cursor-pointer group">
                  <div className="relative flex items-center">
                    <input 
                      type="checkbox" 
                      className="peer w-5 h-5 rounded border-slate-300 text-primary focus:ring-primary/20 transition-all font-black"
                      checked={generationParams.includeAdmissions}
                      onChange={(e) => setGenerationParams({...generationParams, includeAdmissions: e.target.checked})}
                    />
                  </div>
                  <span className="text-[10px] font-black text-slate-600 uppercase tracking-widest group-hover:text-primary transition-colors">Include New Admissions</span>
                </label>
                <label className="flex items-center gap-3 cursor-pointer group">
                  <div className="relative flex items-center">
                    <input 
                      type="checkbox" 
                      className="peer w-5 h-5 rounded border-slate-300 text-primary focus:ring-primary/20 transition-all"
                      checked={generationParams.includeArrears}
                      onChange={(e) => setGenerationParams({...generationParams, includeArrears: e.target.checked})}
                    />
                  </div>
                  <span className="text-[10px] font-black text-slate-600 uppercase tracking-widest group-hover:text-primary transition-colors">Process Arrears</span>
                </label>
              </div>

              <motion.button
                whileHover={{ scale: 1.02, y: -2 }}
                whileTap={{ scale: 0.98 }}
                onClick={generateVouchers}
                disabled={isGenerating}
                className="vibrant-btn-primary w-full py-5 rounded-2xl flex items-center justify-center gap-3 shadow-xl shadow-primary/20 text-xs font-black uppercase tracking-widest"
              >
                {isGenerating ? (
                  <>
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                    Generating...
                  </>
                ) : (
                  <>
                    <Plus className="w-5 h-5" />
                    Run Billing Engine
                  </>
                )}
              </motion.button>
            </div>

            <div className="bg-white dark:bg-slate-900 p-8 rounded-3xl border border-primary/10 flex flex-col justify-center min-h-[300px]">
              {generationSummary ? (
                <div className="space-y-8">
                  <div className="flex items-center gap-3 text-success">
                    <CheckCircle className="w-6 h-6" />
                    <span className="text-sm font-black uppercase tracking-widest">Generation Successful</span>
                  </div>
                  <div className="grid grid-cols-2 gap-8">
                    <div className="space-y-1">
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Total Vouchers</p>
                      <p className="text-4xl font-black text-slate-900 dark:text-white">{generationSummary.processedCount}</p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">New Admissions</p>
                      <p className="text-4xl font-black text-success">{generationSummary.newAdmissionsCount}</p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Arrears Fixed</p>
                      <p className="text-4xl font-black text-accent">{generationSummary.arrearsCount}</p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Skipped (Missing Fee Settings)</p>
                      <p className="text-4xl font-black text-danger">{generationSummary.skippedMissingFeeSettings || 0}</p>
                    </div>
                  </div>
                  {Array.isArray(generationSummary.skippedMissingFeeSettingsByClass) && generationSummary.skippedMissingFeeSettingsByClass.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Top missing classes</p>
                      <div className="max-h-40 overflow-y-auto space-y-1">
                        {generationSummary.skippedMissingFeeSettingsByClass.slice(0, 8).map((row: { campusName: string; className: string; count: number }, idx: number) => (
                          <div key={`${row.campusName}-${row.className}-${idx}`} className="flex items-center justify-between text-xs px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                            <span className="font-semibold text-slate-700 dark:text-slate-300">{row.campusName} — {row.className}</span>
                            <span className="font-black text-danger">{row.count}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {allowHistory && (
                  <button 
                    onClick={() => setActiveTab('vouchers')}
                    className="text-[10px] font-black text-primary uppercase tracking-widest hover:underline"
                  >
                    View generated vouchers →
                  </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center text-center space-y-4">
                  <div className="w-16 h-16 rounded-full bg-slate-50 dark:bg-slate-800 flex items-center justify-center text-slate-300">
                    <Clock className="w-8 h-8" />
                  </div>
                  <div>
                    <h4 className="text-sm font-black text-slate-900 dark:text-white uppercase tracking-tight">Ready to start</h4>
                    <p className="text-[10px] font-medium text-slate-500 uppercase tracking-widest mt-1">Vouchers will appear here after generation</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </motion.div>
      )}

      {activeTab === 'runs' && allowRuns && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="vibrant-card overflow-hidden shadow-2xl shadow-slate-200/50"
        >
          <div className="px-8 py-5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 flex items-center justify-between">
            <div>
              <h4 className="text-sm font-black uppercase tracking-widest text-slate-700 dark:text-slate-200">Fee Generation Runs</h4>
              <p className="text-[10px] font-medium uppercase tracking-widest text-slate-500 mt-1">Recent billing runs and skip diagnostics</p>
            </div>
            {allowBulk && (
            <button
              onClick={() => setActiveTab('generate')}
              className="text-[10px] font-black uppercase tracking-widest text-primary hover:underline"
            >
              New Run →
            </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="bg-slate-50/80 dark:bg-slate-800/50 text-slate-400 text-[10px] font-black uppercase tracking-widest">
                  <th className="px-8 py-4">Run Time</th>
                  <th className="px-8 py-4">Campus</th>
                  <th className="px-8 py-4">Months</th>
                  <th className="px-8 py-4">Created</th>
                  <th className="px-8 py-4">Skipped</th>
                  <th className="px-8 py-4">Admissions</th>
                  <th className="px-8 py-4">Arrears</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {runsLoading && (
                  <tr>
                    <td colSpan={7} className="px-8 py-10 text-center text-sm text-slate-500">Loading run history…</td>
                  </tr>
                )}
                {!runsLoading && generationRuns.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-8 py-10 text-center text-sm text-slate-500">No generation runs yet.</td>
                  </tr>
                )}
                {!runsLoading && generationRuns.map((run) => (
                  <tr key={run.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/30 transition-colors">
                    <td className="px-8 py-4 text-sm font-semibold text-slate-700 dark:text-slate-200">
                      {new Date(run.runOn).toLocaleString()}
                    </td>
                    <td className="px-8 py-4 text-sm">{run.campusName || 'All Campuses'}</td>
                    <td className="px-8 py-4 text-sm font-semibold">{run.monthsCsv} / {run.year}</td>
                    <td className="px-8 py-4 text-sm text-success font-bold">{run.processedCount}</td>
                    <td className="px-8 py-4 text-sm text-danger font-bold">{run.skippedMissingFeeSettings}</td>
                    <td className="px-8 py-4 text-sm text-primary font-bold">{run.newAdmissionsCount}</td>
                    <td className="px-8 py-4 text-sm text-accent font-bold">{run.arrearsCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </motion.div>
      )}

      {activeTab === 'vouchers' && allowHistory && (
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="vibrant-card shadow-2xl shadow-slate-200/50"
        >
          <div className="p-8 border-b border-slate-100 dark:border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-6 bg-slate-50/50 dark:bg-slate-900/50 overflow-visible">
            <div className="relative group">
              <Search className="absolute start-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 group-focus-within:text-primary transition-colors" />
              <input
                type="text"
                placeholder="Search by student name or roll..."
                className="vibrant-input ps-12"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            {(!scopeUser || canPickCampus(scopeUser)) ? (
              <SearchableSelect
                variant="compact"
                value={selectedCampus}
                onChange={handleCampusChange}
                placeholder="All Campuses"
                searchPlaceholder="Search campuses…"
                options={[
                  { value: 'all', label: 'All Campuses' },
                  ...(scopeUser ? campusesForUser(scopeUser, campuses) : campuses).map((c) => ({ value: c.id, label: c.campusName })),
                ]}
              />
            ) : (
              <div className="vibrant-input flex items-center text-sm font-bold text-slate-600 dark:text-slate-300">
                {campuses.find((c) => c.id === selectedCampus)?.campusName || 'Your campus'}
              </div>
            )}
            <SearchableSelect
              variant="compact"
              value={selectedStatus}
              onChange={setSelectedStatus}
              placeholder="Any Payment Status"
              searchPlaceholder="Search status…"
              options={[
                { value: 'all', label: 'Any Payment Status' },
                { value: 'Paid', label: 'Paid Only' },
                { value: 'Partially Paid', label: 'Partially Paid' },
                { value: 'Unpaid', label: 'Unpaid Only' },
                { value: 'Pending', label: 'Processing (Kuickpay)' },
              ]}
            />
          </div>

          <TableShell>
            <table className="w-full min-w-[960px] text-start border-collapse table-sticky-head">
              <thead>
                <tr className="bg-slate-50/80 dark:bg-slate-800/50 text-slate-400 text-[10px] font-black uppercase tracking-widest">
                  <th className="px-8 py-5">Voucher ID</th>
                  <th className="px-8 py-5">Student</th>
                  <th className="px-8 py-5">Class</th>
                  <th className="px-8 py-5">Month/Year</th>
                  <th className="px-8 py-5">Payable</th>
                  <th className="px-8 py-5">History</th>
                  <th className="px-8 py-5">Remaining</th>
                  <th className="px-8 py-5">Status</th>
                  <th className="px-8 py-5 text-end">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {vouchers.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-4 py-8">
                      <EmptyState
                        compact
                        icon={FileText}
                        title="No vouchers found"
                        description="Configure a campus fee session in Fee Settings, then generate monthly vouchers below."
                        actionLabel="Go to generation"
                        onAction={() => document.getElementById('bulk-generation')?.scrollIntoView({ behavior: 'smooth' })}
                      />
                    </td>
                  </tr>
                )}
                {vouchers.map((voucher) => {
                  return (
                    <tr key={voucher.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors group">
                      <td className="px-8 py-5 font-mono text-[10px] font-black text-slate-400">{voucher.id.substring(0, 8)}</td>
                      <td className="px-8 py-5">
                        <div className="font-bold text-slate-900 dark:text-white group-hover:text-primary transition-colors">{voucher.studentName || 'Unknown Student'}</div>
                        <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest mt-0.5">{formatRollNumberForDisplay(voucher.rollNumber)}</div>
                      </td>
                      <td className="px-8 py-5">
                        <div className="text-sm font-bold text-slate-700 dark:text-slate-300">{voucher.className || 'N/A'}</div>
                      </td>
                      <td className="px-8 py-5 text-sm font-medium text-slate-500 dark:text-slate-400">
                        <div>{voucher.monthsLabel || `${voucher.month}/${voucher.year}`}</div>
                        {voucher.feeType && voucher.feeType !== 'Monthly' && (
                          <div className="text-[9px] font-black text-primary uppercase">{voucher.feeType}</div>
                        )}
                      </td>
                      <td className="px-8 py-5 font-medium text-slate-900 dark:text-white">
                        <div className="text-primary font-black">{formatMoney(getVoucherGrossPayable(voucher))}</div>
                        {(voucher.fineAmount || 0) > 0 && <div className="text-[9px] text-accent font-bold">+ Rs. {voucher.fineAmount} Fine</div>}
                        {(voucher.discountAmount || 0) > 0 && <div className="text-[9px] text-success font-bold">- Rs. {voucher.discountAmount} Disc</div>}
                      </td>
                      <td className="px-8 py-5">
                        <div className="font-bold text-success/80">Paid: Rs. {voucher.paidAmount || 0}</div>
                        {voucher.paymentHistory && (
                          <div className="text-[9px] text-slate-400 font-medium">
                            {parsePaymentHistory(voucher.paymentHistory).length} installments
                          </div>
                        )}
                      </td>
                      <td className="px-8 py-5 font-black text-slate-900 dark:text-white">
                        {formatMoney(getVoucherRemaining(voucher))}
                      </td>
                      <td className="px-8 py-5">
                        {voucher.status === 'Paid' ? (
                          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-widest bg-success/10 text-success">
                            <CheckCircle className="w-3 h-3" /> Paid
                          </span>
                        ) : voucher.status === 'Partially Paid' ? (
                          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-widest status-badge status-info">
                            <Clock className="w-3 h-3" /> Partial
                          </span>
                        ) : voucher.status === 'Pending' ? (
                          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-widest bg-amber-500/10 text-amber-500">
                            <Clock className="w-3 h-3" /> Pending
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-widest bg-accent/10 text-accent">
                            <AlertCircle className="w-3 h-3" /> Unpaid
                          </span>
                        )}
                      </td>
                      <td className="px-8 py-5 text-end">
                        <div className="flex items-center justify-end gap-2">
                          <PermissionGate module="fees" action="update">
                            <motion.button
                              whileHover={{ scale: 1.05, y: -2 }}
                              whileTap={{ scale: 0.95 }}
                              onClick={() => openAdjustModal(voucher)}
                              className="flex items-center gap-2 px-3 py-2 bg-amber-500/10 text-amber-600 rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-amber-500 hover:text-white transition-all"
                              title="Fee adjustment"
                            >
                              Adjust
                            </motion.button>
                          </PermissionGate>
                          {voucher.status !== 'Cancelled' && (
                            <PermissionGate module="fees" action="update">
                              <motion.button
                                whileHover={{ scale: 1.05, y: -2 }}
                                whileTap={{ scale: 0.95 }}
                                onClick={() => handleReverseVoucher(voucher)}
                                className="flex items-center gap-2 px-3 py-2 bg-danger/10 text-danger rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-danger hover:text-white transition-all"
                                title="Reverse / cancel voucher"
                              >
                                <RotateCcw className="w-4 h-4" />
                                Reverse
                              </motion.button>
                            </PermissionGate>
                          )}
                          <PermissionGate module="fees" action="view">
                            <motion.button
                              whileHover={{ scale: 1.05, y: -2 }}
                              whileTap={{ scale: 0.95 }}
                              onClick={() => openAuditLog(voucher)}
                              className="flex items-center gap-2 px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-slate-200 dark:hover:bg-slate-700 transition-all"
                              title="Audit log"
                            >
                              Log
                            </motion.button>
                          </PermissionGate>
                          {voucher.status !== 'Paid' && (voucher.paidAmount || 0) === 0 && (
                            <>
                              <PermissionGate module="fees" action="update">
                                <motion.button
                                  whileHover={{ scale: 1.05, y: -2 }}
                                  whileTap={{ scale: 0.95 }}
                                  onClick={() => openEditVoucherModal(voucher)}
                                  className="flex items-center gap-2 px-3 py-2 bg-primary/10 text-primary rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-primary hover:text-white transition-all"
                                  title="Edit voucher"
                                >
                                  <Edit2 className="w-4 h-4" /> {t('common.edit')}</motion.button>
                              </PermissionGate>
                              <PermissionGate module="fees" action="update">
                                <motion.button
                                  whileHover={{ scale: 1.05, y: -2 }}
                                  whileTap={{ scale: 0.95 }}
                                  onClick={() => handleRegenerateVoucher(voucher)}
                                  className="flex items-center gap-2 px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-slate-200 dark:hover:bg-slate-700 transition-all"
                                  title="Regenerate voucher"
                                >
                                  <RotateCcw className="w-4 h-4" />
                                  Regen
                                </motion.button>
                              </PermissionGate>
                            </>
                          )}
                          {voucher.status !== 'Paid' && (
                            <PermissionGate module="fees" action="update">
                              <motion.button 
                                whileHover={{ scale: 1.05, y: -2 }}
                                whileTap={{ scale: 0.95 }}
                                onClick={() => openPaymentModal(voucher)}
                                className="flex items-center gap-2 px-4 py-2 bg-success/10 text-success rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-success hover:text-white transition-all"
                              >
                                <CreditCard className="w-4 h-4" />
                                Pay
                              </motion.button>
                            </PermissionGate>
                          )}
                          <motion.button 
                            whileHover={{ scale: 1.1 }}
                            whileTap={{ scale: 0.9 }}
                            onClick={() => downloadPDF(voucher)}
                            className="p-3 text-primary hover:bg-primary/10 rounded-xl transition-all border border-transparent hover:border-primary/20"
                            title="Download PDF"
                          >
                            <Download className="w-5 h-5" />
                          </motion.button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableShell>

          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            totalItems={vouchersTotal}
            itemsPerPage={VOUCHERS_PAGE_SIZE}
            itemLabel="Vouchers"
            onPageChange={setCurrentPage}
          />
        </motion.div>
      )}

      <AnimatePresence>
        {isStructureModalOpen && (
          <div className="app-modal">
            <motion.div initial={{ opacity: 0, scale: 0.95, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 20 }} className="vibrant-card w-full max-w-lg overflow-hidden border-none shadow-2xl">
              <div className="p-8 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-900/50">
                <div className="flex items-center gap-4">
                  <div className="p-3 bg-primary/10 rounded-2xl">
                    <AlertCircle className="w-6 h-6 text-primary" />
                  </div>
                  <h3 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight uppercase">Fee Structures</h3>
                </div>
                <button onClick={() => setIsStructureModalOpen(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors">
                  <XCircle className="w-8 h-8" />
                </button>
              </div>
              <form onSubmit={handleAddStructure} className="p-10 space-y-8 bg-white dark:bg-slate-900">
                <div className="grid grid-cols-2 gap-8">
                  <div className="space-y-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Campus</label>
                    <SearchableSelect
                      required
                      value={structureForm.campusId}
                      onChange={(campusId) => setStructureForm({ ...structureForm, campusId })}
                      placeholder="Select Campus"
                      searchPlaceholder="Search campuses…"
                      options={campuses.map((c) => ({ value: c.id, label: c.campusName }))}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Session</label>
                    <input
                      type="text"
                      required
                      className="vibrant-input font-black"
                      value={structureForm.sessionLabel}
                      onChange={(e) => setStructureForm({ ...structureForm, sessionLabel: e.target.value })}
                      placeholder="2026-2027"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-8">
                  <div className="space-y-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Tuition Fee</label>
                    <input type="number" required className="vibrant-input font-black text-primary" value={structureForm.tuitionFee} onChange={(e) => setStructureForm({ ...structureForm, tuitionFee: Number(e.target.value) })} />
                  </div>
                  <div className="space-y-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Admission Fee</label>
                    <input type="number" required className="vibrant-input font-black text-primary" value={structureForm.admissionFee} onChange={(e) => setStructureForm({ ...structureForm, admissionFee: Number(e.target.value) })} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-8">
                  <div className="space-y-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Security Fee</label>
                    <input type="number" required className="vibrant-input font-black text-primary" value={structureForm.securityFee} onChange={(e) => setStructureForm({ ...structureForm, securityFee: Number(e.target.value) })} />
                  </div>
                  <div className="space-y-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Registration Fee</label>
                    <input type="number" required className="vibrant-input font-black text-primary" value={structureForm.registrationFee} onChange={(e) => setStructureForm({ ...structureForm, registrationFee: Number(e.target.value) })} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-8">
                  <div className="space-y-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Exam Fee</label>
                    <input type="number" required className="vibrant-input font-black text-primary" value={structureForm.examFee} onChange={(e) => setStructureForm({ ...structureForm, examFee: Number(e.target.value) })} />
                  </div>
                  <div className="space-y-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Transport Fee</label>
                    <input type="number" required className="vibrant-input font-black text-primary" value={structureForm.transportFee} onChange={(e) => setStructureForm({ ...structureForm, transportFee: Number(e.target.value) })} />
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Misc Fee</label>
                  <input type="number" required className="vibrant-input font-black text-primary" value={structureForm.miscFee} onChange={(e) => setStructureForm({ ...structureForm, miscFee: Number(e.target.value) })} />
                </div>
                <div className="flex gap-4 pt-10 border-t border-slate-100 dark:border-slate-800">
                  <motion.button 
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    type="button" 
                    onClick={() => setIsStructureModalOpen(false)} 
                    className="vibrant-btn-secondary flex-1"
                  >{t('common.cancel')}</motion.button>
                  <motion.button 
                    whileHover={{ scale: 1.02, y: -2 }}
                    whileTap={{ scale: 0.98 }}
                    type="submit" 
                    className="vibrant-btn-primary flex-1 px-8 py-4 rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-xl shadow-primary/20"
                  >
                    Save Structure
                  </motion.button>
                </div>
              </form>
            </motion.div>
          </div>
        )}

        {isPaymentModalOpen && selectedVoucher && (
          <div className="app-modal">
            <motion.div initial={{ opacity: 0, scale: 0.95, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 20 }} className="vibrant-card w-full max-w-md overflow-hidden border-none shadow-2xl">
              <div className="p-8 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-success/5">
                <div className="flex items-center gap-4">
                  <div className="p-3 bg-success/10 rounded-2xl">
                    <CheckCircle className="w-6 h-6 text-success" />
                  </div>
                  <h3 className="text-2xl font-black text-success tracking-tight uppercase">Record Payment</h3>
                </div>
                <button onClick={() => setIsPaymentModalOpen(false)} className="text-success/40 hover:text-success transition-colors">
                  <XCircle className="w-8 h-8" />
                </button>
              </div>
              <form onSubmit={handlePayment} className="p-10 space-y-8 bg-white dark:bg-slate-900">
                <div className="p-6 bg-slate-50 dark:bg-slate-800/50 rounded-3xl border border-slate-100 dark:border-slate-700 space-y-4">
                  <div className="flex justify-between text-[10px] font-black uppercase tracking-widest">
                    <span className="text-slate-400">Voucher Total</span>
                    <span className="text-slate-900 dark:text-white">{formatMoney(((selectedVoucher.amount || 0) + (selectedVoucher.arrears || 0)))}</span>
                  </div>
                  {(selectedVoucher.paidAmount || 0) > 0 && (
                    <>
                      <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-success border-t border-slate-100 dark:border-slate-700 pt-2">
                        <span>Already Paid</span>
                        <span>- Rs. {selectedVoucher.paidAmount}</span>
                      </div>
                      <div className="space-y-1 mt-2">
                        {parsePaymentHistory(selectedVoucher.paymentHistory).map((h: any, i: number) => (
                           <div key={i} className="flex justify-between items-center gap-2 text-[8px] font-medium text-slate-400 font-mono">
                             <span className={h.reversed ? 'line-through opacity-60' : ''}>
                               {h.date ? new Date(h.date).toLocaleDateString() : '—'} ({h.method || h.type || 'Payment'})
                               {h.reversed ? ' · REVERSED' : ''}
                             </span>
                             <span className="flex items-center gap-2">
                               <span>Rs. {h.amount}</span>
                               {!h.reversed && Number(h.amount || 0) > 0 && String(h.type || 'payment') !== 'adjustment' && String(h.type || '') !== 'reversal' && (
                                 <button
                                   type="button"
                                   onClick={() => handleReversePayment(i)}
                                   className="text-[8px] font-black uppercase text-danger hover:underline"
                                 >
                                   Reverse
                                 </button>
                               )}
                             </span>
                           </div>
                        ))}
                      </div>
                    </>
                  )}
                  <div className="flex justify-between text-sm font-black border-t border-slate-100 dark:border-slate-700 pt-4">
                    <span className="text-slate-400 uppercase tracking-widest text-[10px]">Net Remaining</span>
                    <span className="text-primary text-lg">
                      Rs. {Math.max(0, (selectedVoucher.amount || 0) + (selectedVoucher.arrears || 0) - (selectedVoucher.paidAmount || 0))}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Add Fine</label>
                    <input 
                      type="number" 
                      className="vibrant-input font-black text-accent" 
                      value={paymentForm.fineAmount} 
                      onChange={(e) => setPaymentForm({ ...paymentForm, fineAmount: Number(e.target.value) })} 
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Apply Discount</label>
                    <input 
                      type="number" 
                      className="vibrant-input font-black text-success" 
                      value={paymentForm.discountAmount} 
                      onChange={(e) => setPaymentForm({ ...paymentForm, discountAmount: Number(e.target.value) })} 
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Received Amount</label>
                  <input 
                    type="number" 
                    required 
                    className="vibrant-input font-black text-primary text-xl" 
                    value={paymentForm.receivedAmount} 
                    onChange={(e) => setPaymentForm({ ...paymentForm, receivedAmount: Number(e.target.value) })} 
                  />
                  <div className="flex gap-2 mt-2">
                   <button 
                    type="button"
                    onClick={() => {
                        const remaining = ((selectedVoucher.amount || 0) + (selectedVoucher.arrears || 0) + paymentForm.fineAmount - paymentForm.discountAmount - (selectedVoucher.paidAmount || 0));
                        setPaymentForm({...paymentForm, receivedAmount: remaining});
                    }}
                    className="text-[9px] font-bold text-primary uppercase border border-primary/20 px-2 py-1 rounded-lg hover:bg-primary/5"
                   >
                     Pay Full Amount
                   </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleAdvanceYearPayment}
                  className="w-full py-3 rounded-2xl border border-primary/30 text-primary text-[10px] font-black uppercase tracking-widest hover:bg-primary/5 transition-all"
                >
                  Pay Full Year Advance
                </button>

                <div className="grid grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Method</label>
                    <SearchableSelect
                      value={paymentForm.paymentMethod}
                      onChange={(paymentMethod) => setPaymentForm({ ...paymentForm, paymentMethod })}
                      searchPlaceholder="Search method…"
                      options={[
                        { value: 'Kuickpay', label: 'Kuickpay (Online)' },
                        { value: 'Cash', label: 'Cash' },
                        { value: 'Bank Transfer', label: 'Bank Transfer' },
                      ]}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ms-1">Transaction Ref #</label>
                    <input 
                      type="text" 
                      placeholder="QP-XXXXXX"
                      required
                      className="vibrant-input" 
                      value={paymentForm.transactionRef} 
                      onChange={(e) => setPaymentForm({ ...paymentForm, transactionRef: e.target.value })} 
                    />
                  </div>
                </div>

                <div className="flex gap-4 pt-6">
                  <motion.button 
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    type="button" 
                    onClick={() => setIsPaymentModalOpen(false)} 
                    className="vibrant-btn-secondary flex-1"
                  >{t('common.cancel')}</motion.button>
                  <motion.button 
                    whileHover={{ scale: 1.02, y: -2 }}
                    whileTap={{ scale: 0.98 }}
                    type="submit" 
                    className="vibrant-btn-primary bg-success hover:bg-success/90 flex-1 px-8 py-4 rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-xl shadow-success/20"
                  >
                    Confirm Payment
                  </motion.button>
                </div>
              </form>
            </motion.div>
          </div>
        )}

        {isExtraChargeOpen && (
          <div className="app-modal">
            <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="vibrant-card w-full max-w-md p-8 space-y-6">
              <h3 className="text-xl font-black uppercase">Extra Fee Charge</h3>
              <form onSubmit={handleExtraCharge} className="space-y-4">
                <StudentSuggestField
                  includeInactive={false}
                  campusId={selectedCampus !== 'all' ? selectedCampus : undefined}
                  value={extraStudent}
                  onChange={(student) => {
                    setExtraStudent(student);
                    setExtraChargeForm((prev) => ({ ...prev, studentId: student?.id || '' }));
                  }}
                />
                <SearchableSelect
                  value={extraChargeForm.feeType}
                  onChange={(feeType) => setExtraChargeForm({ ...extraChargeForm, feeType: feeType as Fee['feeType'] })}
                  searchPlaceholder="Search fee type…"
                  options={[
                    { value: 'Security Deposit', label: 'Security Deposit' },
                    { value: 'Summer Camp', label: 'Summer Camp' },
                    { value: 'ID Card', label: 'ID Card' },
                    { value: 'Educational Trip', label: 'Educational Trip' },
                  ]}
                />
                <input
                  type="number"
                  required
                  min={1}
                  className="vibrant-input"
                  placeholder="Amount (Rs.)"
                  value={extraChargeForm.amount || ''}
                  onChange={(e) => setExtraChargeForm({ ...extraChargeForm, amount: Number(e.target.value) })}
                />
                <input
                  className="vibrant-input"
                  placeholder="Description / months (optional)"
                  value={extraChargeForm.description}
                  onChange={(e) => setExtraChargeForm({ ...extraChargeForm, description: e.target.value })}
                />
                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    aria-label="Cancel"
                    onClick={() => setIsExtraChargeOpen(false)}
                    className="vibrant-btn-secondary flex-1"
                  >{t('common.cancel')}</button>
                  <button type="submit" className="flex-1 vibrant-btn-primary py-3 text-[10px] font-black uppercase tracking-widest">
                    Create Charge
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isEditVoucherOpen && selectedVoucher && (
          <div className="app-modal">
            <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} className="vibrant-card w-full max-w-lg p-8 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-6">
                <h3 className="text-xl font-black uppercase tracking-tight">Edit Voucher</h3>
                <button type="button" onClick={() => setIsEditVoucherOpen(false)} className="text-slate-400 hover:text-slate-600"><XCircle className="w-7 h-7" /></button>
              </div>
              <p className="text-sm text-slate-500 mb-6">{selectedVoucher.studentName} · {formatRollNumberForDisplay(selectedVoucher.rollNumber)}</p>
              <form onSubmit={handleEditVoucher} className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  {[
                    ['tuitionFee', 'Tuition Fee'],
                    ['admissionFee', 'Admission Fee'],
                    ['securityFee', 'Security Deposit'],
                    ['registrationFee', 'Registration Fee'],
                    ['examFee', 'Exam Fee'],
                    ['transportFee', 'Transport Fee'],
                    ['miscFee', 'Misc Fee'],
                    ['arrears', 'Arrears'],
                  ].map(([key, label]) => (
                    <div key={key}>
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">{label}</label>
                      <input
                        type="number"
                        min={0}
                        className="vibrant-input"
                        value={editVoucherForm[key as keyof typeof editVoucherForm] as number}
                        onChange={(e) => setEditVoucherForm({ ...editVoucherForm, [key]: Number(e.target.value) || 0 })}
                      />
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Due Date</label>
                    <input type="date" required className="vibrant-input" value={editVoucherForm.dueDate} onChange={(e) => setEditVoucherForm({ ...editVoucherForm, dueDate: e.target.value })} />
                  </div>
                  <div>
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Validity Date</label>
                    <input type="date" required className="vibrant-input" value={editVoucherForm.validityDate} onChange={(e) => setEditVoucherForm({ ...editVoucherForm, validityDate: e.target.value })} />
                  </div>
                </div>
                <div className="flex gap-3 pt-2">
                  <button type="button" onClick={() => setIsEditVoucherOpen(false)} className="vibrant-btn-secondary flex-1">{t('common.cancel')}</button>
                  <button type="submit" className="flex-1 vibrant-btn-primary py-3 text-[10px] font-black uppercase">Save Changes</button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isAdjustOpen && selectedVoucher && (
          <div className="app-modal">
            <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} className="vibrant-card w-full max-w-md p-8">
              <div className="flex items-center justify-between mb-6">
                <h3 className="text-xl font-black uppercase tracking-tight">Fee Adjustment</h3>
                <button type="button" onClick={() => setIsAdjustOpen(false)} className="text-slate-400 hover:text-slate-600"><XCircle className="w-7 h-7" /></button>
              </div>
              <p className="text-sm text-slate-500 mb-2">{selectedVoucher.studentName} · {formatRollNumberForDisplay(selectedVoucher.rollNumber)}</p>
              <div className="mb-6 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-700 text-[10px] font-black uppercase tracking-widest space-y-2">
                <div className="flex justify-between"><span className="text-slate-400">Current voucher</span><span>{formatMoney((selectedVoucher.amount || 0))}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Paid</span><span>{formatMoney((selectedVoucher.paidAmount || 0))}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Balance</span><span>{formatMoney((selectedVoucher.balanceAmount || 0))}</span></div>
                <div className="flex justify-between text-primary pt-2 border-t border-slate-200 dark:border-slate-700">
                  <span>After this adjust</span>
                  <span>
                    {formatMoney(Math.max(0, (selectedVoucher.amount || 0) + (adjustForm.adjustmentType === 'increase' ? adjustForm.amount : -adjustForm.amount)))}
                  </span>
                </div>
              </div>
              <form onSubmit={handleAdjustFee} className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Type</label>
                    <SearchableSelect
                      value={adjustForm.adjustmentType}
                      onChange={(adjustmentType) => setAdjustForm({ ...adjustForm, adjustmentType: adjustmentType as 'increase' | 'decrease' })}
                      options={[
                        { value: 'increase', label: 'Increase' },
                        { value: 'decrease', label: 'Decrease' },
                      ]}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Amount</label>
                    <input type="number" min={1} required className="vibrant-input" value={adjustForm.amount} onChange={(e) => setAdjustForm({ ...adjustForm, amount: Number(e.target.value) || 0 })} />
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Date</label>
                  <input type="date" required className="vibrant-input" value={adjustForm.date} onChange={(e) => setAdjustForm({ ...adjustForm, date: e.target.value })} />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Reason</label>
                  <textarea required className="vibrant-input min-h-[80px]" value={adjustForm.reason} onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })} />
                </div>
                <div className="flex gap-3 pt-2">
                  <button type="button" onClick={() => setIsAdjustOpen(false)} className="vibrant-btn-secondary flex-1">{t('common.cancel')}</button>
                  <button type="submit" className="flex-1 vibrant-btn-primary py-3 text-[10px] font-black uppercase">Apply Adjustment</button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {bulkDownloadOpen && (
          <div className="app-modal">
            <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} className="vibrant-card w-full max-w-lg overflow-visible p-8">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h3 className="text-xl font-black uppercase tracking-tight">Bulk download</h3>
                  <p className="text-sm text-slate-500 mt-1">Download voucher PDFs for a campus and class.</p>
                </div>
                <button type="button" onClick={() => setBulkDownloadOpen(false)} className="text-slate-400 hover:text-slate-600"><XCircle className="w-7 h-7" /></button>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Month</label>
                  <SearchableSelect
                    value={String(bulkMonth)}
                    onChange={(month) => setBulkMonth(parseInt(month, 10))}
                    searchPlaceholder="Search month…"
                    options={Array.from({ length: 12 }, (_, i) => ({
                      value: String(i + 1),
                      label: new Date(0, i).toLocaleString('default', { month: 'long' }),
                    }))}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Year</label>
                  <SearchableSelect
                    value={String(bulkYear)}
                    onChange={(year) => setBulkYear(parseInt(year, 10))}
                    searchPlaceholder="Search year…"
                    options={[2023, 2024, 2025, 2026, 2027].map((y) => ({ value: String(y), label: String(y) }))}
                  />
                </div>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Campus</label>
                  {(!scopeUser || canPickCampus(scopeUser)) ? (
                    <SearchableSelect
                      value={bulkCampusId}
                      onChange={(campusId) => {
                        setBulkCampusId(campusId);
                        setBulkClassId('all');
                      }}
                      placeholder="All Campuses"
                      searchPlaceholder="Search campuses…"
                      options={[
                        { value: 'all', label: 'All Campuses' },
                        ...(scopeUser ? campusesForUser(scopeUser, campuses) : campuses).map((campus) => ({ value: campus.id, label: campus.campusName })),
                      ]}
                    />
                  ) : (
                    <div className="vibrant-input flex items-center text-sm font-bold text-slate-600 dark:text-slate-300">
                      {campuses.find((campus) => campus.id === bulkCampusId)?.campusName || 'Your campus'}
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Class</label>
                  <SearchableSelect
                    value={bulkClassId}
                    onChange={setBulkClassId}
                    placeholder="All Classes"
                    searchPlaceholder="Search classes…"
                    options={[
                      { value: 'all', label: 'All Classes' },
                      ...classes
                        .filter((row) => bulkCampusId === 'all' || row.campusId === bulkCampusId)
                        .slice()
                        .sort((a, b) => classOptionLabel(a).localeCompare(classOptionLabel(b), undefined, { numeric: true }))
                        .map((row) => ({
                          value: row.id,
                          label: classOptionLabel(row, bulkCampusId === 'all' ? campuses.find((campus) => campus.id === row.campusId)?.campusName : undefined),
                        })),
                    ]}
                  />
                </div>
              </div>
              <div className="relative mt-4">
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Voucher type</label>
                <button
                  type="button"
                  onClick={() => setBulkKindsOpen((open) => !open)}
                  className="vibrant-input w-full truncate text-start text-sm font-semibold"
                >
                  {bulkKinds.length === 0 ? 'All vouchers' : bulkKinds.map((kind) => kind.slice(kind.indexOf(':') + 1)).join(', ')}
                </button>
                {bulkKindsOpen && (
                  <div className="mt-2 w-full rounded-2xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900 max-h-64 overflow-y-auto">
                    {BULK_KIND_GROUPS.map((group) => (
                      <div key={group.label} className="mb-3 last:mb-0">
                        <div className="px-1 pb-1 text-[10px] font-black uppercase tracking-widest text-slate-400">{group.label}</div>
                        {group.options.map((option) => (
                          <label key={option.value} className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800">
                            <input
                              type="checkbox"
                              checked={bulkKinds.includes(option.value)}
                              onChange={() => setBulkKinds((prev) => prev.includes(option.value) ? prev.filter((item) => item !== option.value) : [...prev, option.value])}
                            />
                            {option.label}
                          </label>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <p className="mt-3 text-xs text-slate-500">Pick a campus, a class, or both. Leave them on All to include every voucher for the month. The file is a PDF. Monthly fee and other collection are separate PDF files.</p>
              <div className="flex gap-3 pt-6">
                <button type="button" onClick={() => setBulkDownloadOpen(false)} className="vibrant-btn-secondary flex-1" disabled={bulkDownloading}>Cancel</button>
                <button type="button" onClick={downloadAllVouchers} disabled={bulkDownloading} className="flex-1 vibrant-btn-primary py-3 text-[10px] font-black uppercase disabled:opacity-50">
                  {bulkDownloading ? 'Preparing…' : 'Download'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isAuditLogOpen && selectedVoucher && (
          <div className="app-modal">
            <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} className="vibrant-card w-full max-w-2xl p-8 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h3 className="text-xl font-black uppercase tracking-tight">Voucher Audit Log</h3>
                  <p className="text-sm text-slate-500 mt-1">{selectedVoucher.studentName} · {formatRollNumberForDisplay(selectedVoucher.rollNumber)}</p>
                </div>
                <button type="button" onClick={() => setIsAuditLogOpen(false)} className="text-slate-400 hover:text-slate-600"><XCircle className="w-7 h-7" /></button>
              </div>
              {voucherAuditLoading ? (
                <p className="text-center text-[10px] font-black uppercase tracking-widest text-slate-400 py-10">Loading log…</p>
              ) : voucherAuditLog.length === 0 ? (
                <p className="text-center text-sm text-slate-400 py-10">No audit events yet for this voucher.</p>
              ) : (
                <div className="space-y-3">
                  {voucherAuditLog.map((row) => {
                    const label =
                      row.actionType === 'adjustment_increase' ? 'Increase' :
                      row.actionType === 'adjustment_decrease' ? 'Decrease' :
                      row.actionType === 'collection_reversal' ? 'Collection Reversal' :
                      row.actionType === 'income_reversal' ? 'Income Reversal' :
                      row.actionType === 'payment' ? 'Payment' : row.actionType;
                    return (
                      <div key={row.id} className="p-4 rounded-2xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-[10px] font-black uppercase tracking-widest text-primary">{label}</p>
                            <p className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                              {formatMoney(Number(row.amount || 0))}
                              {row.previousAmount != null && row.newAmount != null && (
                                <span className="text-slate-400 font-medium"> · voucher {Number(row.previousAmount).toLocaleString()} → {Number(row.newAmount).toLocaleString()}</span>
                              )}
                            </p>
                            {(row.previousPaid != null || row.previousBalance != null) && (
                              <p className="text-[11px] text-slate-500 mt-1">
                                Paid {Number(row.previousPaid ?? 0).toLocaleString()} → {Number(row.newPaid ?? 0).toLocaleString()}
                                {' · '}
                                Balance {Number(row.previousBalance ?? 0).toLocaleString()} → {Number(row.newBalance ?? 0).toLocaleString()}
                              </p>
                            )}
                            {row.reason && <p className="text-xs text-slate-600 dark:text-slate-300 mt-2">Reason: {row.reason}</p>}
                          </div>
                          <div className="text-end text-[10px] font-bold text-slate-400 uppercase tracking-widest shrink-0">
                            <div>{row.performedBy || '—'}</div>
                            <div className="mt-1">{row.performedOn ? new Date(row.performedOn).toLocaleString() : '—'}</div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
