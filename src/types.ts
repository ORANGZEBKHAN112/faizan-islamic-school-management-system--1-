export type UserRole = 'Super Admin' | 'Admin' | 'Principal' | 'Teacher' | 'Accountant' | 'Student' | (string & {});

export interface ModulePermission {
  view: boolean;
  create: boolean;
  update: boolean;
  delete: boolean;
}

export type PermissionMap = Record<string, ModulePermission>;

export interface User {
  id: string;
  fullName: string;
  username: string;
  email?: string;
  role: UserRole;
  campusId?: string;
  /** Assigned campuses (multi-campus access). Empty/undefined + school-wide role = all. */
  campusIds?: string[];
  isActive: boolean;
  createdOn: string;
  uid?: string;
  permissions?: PermissionMap;
  linkedStudentRoll?: string;
}

export interface ChatPerson {
  id: string;
  fullName: string;
  username: string;
  role: string;
}

export interface ChatAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdOn: string;
  attachments: ChatAttachment[];
}

export interface ChatConversation {
  id: string;
  otherUser: ChatPerson;
  lastMessagePreview: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
}

export interface ChatMessagesPage {
  messages: ChatMessage[];
  otherLastReadAt: string | null;
}

export interface AppRole {
  id: string;
  name: string;
  description?: string;
  isSystem: boolean;
  isActive: boolean;
  createdOn?: string;
}

export interface PermissionModuleDef {
  key: string;
  label: string;
  group: string;
}

export interface Campus {
  id: string;
  campusCode: string;
  campusName: string;
  city?: string;
  region?: string;
  address?: string;
  phone?: string;
  email?: string;
  isActive: boolean;
  createdOn: string;
  siblingDiscount2nd?: number;
  siblingDiscount3rd?: number;
}

export interface Class {
  id: string;
  campusId: string;
  className: string;
  sectionName?: string;
  capacity?: number;
  enrolledCount?: number;
  shift?: string;
}

export interface Student {
  id: string;
  campusId: string;
  classId: string;
  serialNo?: string;
  dateOfBirth?: string;
  admissionDate?: string;
  registrationDate?: string;
  gender?: string;
  studentCode?: string;
  rollNumber: string;
  contactNumber?: string;
  cnicBForm?: string;
  address?: string;
  campusName?: string;
  country?: string;
  province?: string;
  city?: string;
  tehsil?: string;
  firstName: string;
  lastName?: string;
  fatherName?: string;
  className?: string;
  sectionName?: string;
  session?: string;
  status: 'Active' | 'Pending' | 'Left' | 'Graduated';
  courseIssueStatus?: string | null;
  courseIssuedSession?: string | null;
  outstandingFees: number;
  campusType?: string;
  profileImage?: string;
}

export interface FeeStructure {
  id: string;
  campusId: string;
  classId?: string | null;
  sessionLabel: string;
  tuitionFee: number;
  monthlyFee?: number;
  admissionFee: number;
  securityFee?: number;
  registrationFee?: number;
  examFee: number;
  transportFee: number;
  miscFee: number;
  summerCampFee?: number;
  idCardFee?: number;
  tripFee?: number;
  lastUpdated?: string;
}

export interface Fee {
  id: string;
  studentId: string;
  campusId?: string;
  classId?: string;
  month: number;
  year: number;
  amount: number;
  status: 'Paid' | 'Unpaid' | 'Partially Paid' | 'Pending' | 'Overdue' | 'Cancelled';
  feeType: 'Monthly' | 'Admission' | 'Arrears' | 'Fine' | 'Security Deposit' | 'Summer Camp' | 'ID Card' | 'Educational Trip';
  monthsLabel?: string;
  campusName?: string;
  securityFee?: number;
  registrationFee?: number;
  summerCampFee?: number;
  idCardFee?: number;
  tripFee?: number;
  kuickpayConsumerNumber?: string;
  dueDate: string;
  validityDate?: string;
  paymentDate?: string;
  paymentMethod?: string;
  transactionRef?: string;
  createdAt?: string;
  voucherNo?: string;
  paidAmount?: number;
  discountAmount?: number;
  fineAmount?: number;
  balanceAmount?: number;
  paymentHistory?: string; // JSON string of payments
  tuitionFee?: number;
  admissionFee?: number;
  examFee?: number;
  transportFee?: number;
  miscFee?: number;
  arrears?: number;
  // Optional display fields from joins
  studentName?: string;
  fatherName?: string;
  rollNumber?: string;
  className?: string;
  sectionName?: string;
  outstandingFees?: number;
}

export interface FeeDefaulterRow {
  studentId: string;
  admissionNo: string;
  studentName: string;
  fatherName?: string | null;
  fatherMobile?: string | null;
  campusName?: string | null;
  className?: string | null;
  sectionName?: string | null;
  status: string;
  thisMonthBalance: number;
  olderBalance: number;
  totalBalance: number;
}

export interface ClassCollectionRow {
  classId?: string | null;
  className: string;
  sectionName?: string | null;
  campusName?: string | null;
  billed: number;
  collected: number;
  balance: number;
  students: number;
}

export interface DailyCollectionLine {
  id: string;
  performedOn: string;
  amount: number;
  schoolAmount?: number;
  kuickpayCharge?: number;
  actionType: string;
  performedBy?: string | null;
  notes?: string | null;
  reason?: string | null;
  studentName: string;
  admissionNo: string;
  campusName?: string | null;
}

export interface DailyCollectionReport {
  date: string;
  collected: number;
  studentPaid?: number;
  kuickpayCharges?: number;
  reversed: number;
  net: number;
  lines: DailyCollectionLine[];
}

/** One calendar month on the finance desk. Recovered follows the voucher month; cash follows the day money arrived. */
export interface FinanceDeskMonthCell {
  month: number;
  billed: number;
  collected: number;
  outstanding: number;
  vouchers: number;
  students: number;
  cashIn: number;
  reversals: number;
  expenses: number;
  discount: number;
  fine: number;
}

export interface FinanceDeskCampusRow {
  campusId: string;
  campusName: string;
  months: FinanceDeskMonthCell[];
  billed: number;
  collected: number;
  outstanding: number;
  cashIn: number;
  reversals: number;
  expenses: number;
  netCash: number;
  collectionRate: number;
  defaulters: number;
}

export interface FinanceDeskHead {
  head: string;
  amount: number;
}

export interface FinanceDeskFeeTypeRow {
  feeType: string;
  billed: number;
  collected: number;
  outstanding: number;
  vouchers: number;
}

export interface FinanceDeskMethodRow {
  method: string;
  amount: number;
  vouchers: number;
}

export interface FinanceDeskClassRow {
  campusName: string;
  className: string;
  sectionName?: string | null;
  students: number;
  billed: number;
  collected: number;
  outstanding: number;
}

export interface FinanceDeskExpenseRow {
  campusName: string;
  category: string;
  amount: number;
}

/** Open voucher balances grouped by how late they are, as of today. */
export interface FinanceAgingCampus {
  campusId: string;
  campusName: string;
  current: number;
  days1to30: number;
  days31to60: number;
  days61to90: number;
  days90plus: number;
  total: number;
}

export interface FinanceDeskReport {
  year: number;
  month: number | null;
  cashSource: 'audit' | 'none';
  summary: {
    billed: number;
    collected: number;
    outstanding: number;
    cashIn: number;
    reversals: number;
    netCashIn: number;
    gatewayCharges: number;
    expenses: number;
    netAfterExpenses: number;
    collectionRate: number;
    vouchers: number;
    students: number;
    defaulters: number;
    discount: number;
    fine: number;
  };
  untimed: {
    billed: number;
    collected: number;
    outstanding: number;
    vouchers: number;
  };
  campuses: FinanceDeskCampusRow[];
  heads: FinanceDeskHead[];
  feeTypes: FinanceDeskFeeTypeRow[];
  methods: FinanceDeskMethodRow[];
  classes: FinanceDeskClassRow[];
  expenses: FinanceDeskExpenseRow[];
  aging: FinanceAgingCampus[];
}

export interface QuickPayConfig {
  id: string;
  merchantId: string;
  apiKey: string;
  apiKeySet?: boolean;
  callbackUrl: string;
  mode: 'Sandbox' | 'Live';
  isEnabled: boolean;
  /** BPS header username (falls back to merchantId). */
  bpsUsername?: string;
  bpsPassword?: string;
  bpsPasswordSet?: boolean;
  /** 5-digit Kuickpay institution prefix for consumer numbers. */
  consumerPrefix?: string;
  /** Flat PKR added to Inquiry/Payment when customer bears Kuickpay charges. */
  kuickpayCustomerCharge?: number;
  nextConsumerSeq?: number;
}

export interface Attendance {
  id: string;
  studentId: string;
  classId: string;
  date: string;
  status: 'Present' | 'Absent' | 'Leave' | 'Late';
  remarks?: string;
  recordedBy?: string;
}

export interface Transaction {
  id: string;
  studentId: string;
  voucherId: string;
  amount: number;
  status: 'Pending' | 'Success' | 'Failed';
  transactionDate: string;
  responseLog?: string;
}

export interface LoginRequest {
  username: string;
  passwordHash: string;
}

export interface RegisterRequest {
  fullName: string;
  username: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  campusId?: string;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface FeeSetting {
  id: string;
  classId: string;
  className?: string;
  monthlyFee: number;
  admissionFee: number;
  securityFee: number;
  registrationFee?: number;
  examFee?: number;
  transportFee?: number;
  miscFee?: number;
  summerCampFee?: number;
  idCardFee?: number;
  tripFee?: number;
  lastUpdated: string;
}

export interface ExamAttendanceRecord {
  id?: string;
  examId: string;
  personType: 'Student' | 'Staff';
  personId: string;
  status: 'Present' | 'Absent' | 'Leave' | 'Late';
  recordedBy?: string;
  recordedOn?: string;
}

export interface StaffMember {
  id: string;
  fullName: string;
  cnic: string;
  qualification?: string;
  salary?: number;
  joiningDate?: string;
  campusId: string;
  campusName?: string;
  role: string;
  email?: string;
  isActive: boolean;
  profileImage?: string;
}

export interface ExamSubject {
  id: string;
  examId?: string;
  subjectName: string;
  totalMarks: number;
  passingMarks: number;
  sortOrder?: number;
  examDate?: string | null;
  startTime?: string | null;
  component?: string;
  gradingMode?: string;
}

export interface Exam {
  id: string;
  title: string;
  examType: string;
  classId: string;
  className?: string;
  campusId: string;
  campusName?: string;
  region?: string;
  examDate?: string;
  totalMarks: number;
  createdOn?: string;
  status?: 'Draft' | 'Locked' | 'Published' | string;
  academicSession?: string | null;
  weightPercent?: number | null;
  subjects?: ExamSubject[];
}

export interface ExamResult {
  id: string;
  examId: string;
  studentId: string;
  studentName?: string;
  rollNumber?: string;
  obtainedMarks: number;
  grade?: string;
  remarks?: string;
  recordedOn?: string;
  percentage?: number;
  subjectMarks?: Record<string, number>;
  resultStatus?: string;
  heldReason?: string | null;
}

export interface ExamReportSubjectMark {
  subjectId: string;
  subjectName: string;
  component: string;
  gradingMode: string;
  totalMarks: number;
  passingMarks: number;
  obtainedMarks: number;
  grade: string;
  passed: boolean;
  examDate?: string | null;
  startTime?: string | null;
}

export interface ExamReportStudent {
  studentId: string;
  studentName: string;
  rollNumber: string;
  sectionName?: string;
  obtainedMarks: number;
  totalMarks: number;
  percentage: number;
  grade: string;
  resultStatus: string;
  heldReason?: string | null;
  remarks?: string;
  classRank: number | null;
  sectionRank: number | null;
  attendancePresent: number;
  attendanceTotal: number;
  subjects: ExamReportSubjectMark[];
}

export interface ExamReport {
  exam: Exam & { sectionName?: string };
  subjects: ExamSubject[];
  summary: {
    students: number;
    pass: number;
    fail: number;
    absent: number;
    withheld: number;
    average: number;
  };
  subjectStats: Array<{ subjectId: string; subjectName: string; average: number; passPercent: number }>;
  students: ExamReportStudent[];
}

export interface ExamMeritRow {
  campusName: string;
  studentName: string;
  rollNumber: string;
  obtainedMarks: number;
  totalMarks: number;
  percentage: number;
  grade?: string;
  resultStatus: string;
  rank: number | null;
}

export interface ExamCumulative {
  classId: string;
  session: string | null;
  exams: Array<{ id: string; title: string; examType: string; weightPercent: number }>;
  students: Array<{
    studentId: string;
    studentName: string;
    rollNumber: string;
    weightedPercentage: number;
    grade: string;
  }>;
}

export interface StudentPortalExamResult {
  examId: string;
  title: string;
  examType: string;
  examDate?: string;
  totalMarks: number | null;
  obtainedMarks: number | null;
  grade?: string | null;
  resultStatus: string;
  heldReason?: string | null;
}

export interface ExamResultsPayload {
  subjects: ExamSubject[];
  totalMarks: number;
  results: ExamResult[];
}

export interface InventoryItem {
  id: string;
  itemName: string;
  category?: string;
  quantity: number;
  unit?: string;
  minThreshold: number;
  /** JSON string of IT hardware specs when category is IT Inventory */
  itSpecs?: string | null;
  lastUpdated?: string;
}

export interface FeeGenerationRun {
  id: string;
  runOn: string;
  runBy?: string;
  campusId?: string;
  campusName?: string;
  year: number;
  monthsCsv: string;
  processedCount: number;
  skippedMissingFeeSettings: number;
  newAdmissionsCount: number;
  arrearsCount: number;
  notes?: Array<{ className: string; campusName: string; count: number }> | null;
}

export interface FeeGenerationJob {
  id: string;
  campusId?: string;
  year: number;
  monthsCsv: string;
  includeAdmissions?: boolean;
  includeArrears?: boolean;
  status: 'pending' | 'running' | 'completed' | 'failed';
  processedCount: number;
  totalCount: number;
  skippedMissingFeeSettings: number;
  newAdmissionsCount: number;
  arrearsCount: number;
  correctedCount?: number;
  errorMessage?: string;
  runBy?: string;
  startedAt?: string;
  finishedAt?: string;
  createdAt?: string;
}

export interface FeeExportJob {
  id: string;
  campusId?: string;
  year?: number;
  month?: number;
  statusFilter?: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  processedCount: number;
  totalCount: number;
  filePath?: string;
  errorMessage?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface FeeStats {
  totalCount: number;
  totalBilled?: number;
  totalPaid: number;
  monthlyCollected?: number;
  otherCollected?: number;
  totalOutstanding: number;
  defaulters: number;
}

export interface AdmissionApplication {
  id: string;
  trackingNo?: string;
  campusId: string;
  campusName?: string;
  classId?: string;
  className?: string;
  applicantName: string;
  fatherName?: string;
  fatherCnic?: string;
  studentBform?: string;
  dateOfBirth?: string;
  gender?: string;
  contactNumber?: string;
  address?: string;
  previousSchool?: string;
  appliedOn?: string;
  status: 'Pending' | 'Under Review' | 'Approved' | 'Rejected' | 'Enrolled';
  testMarks?: number;
  remarks?: string;
  reviewedBy?: string;
  reviewedOn?: string;
  studentId?: string;
  linkedStudentId?: string;
  reviewMatchType?: 'new' | 're_enrollment' | 'sibling' | 'duplicate_active' | 'duplicate_application';
  reviewSnapshot?: string;
  waiveAdmissionFee?: boolean;
  feeDiscountAmount?: number;
  feeDiscountPercent?: number;
  siblingDiscountPercent?: number;
  includedFeeHeads?: string;
  rejectionReason?: string;
  referralSource?: string;
  admissionVoucherStatus?: string;
  admissionVoucherId?: string;
  interviewAt?: string;
  interviewSmsSent?: boolean;
  interviewSmsSentOn?: string;
  campusAddress?: string;
  campusPhone?: string;
}

export interface UnpaidFeeMonth {
  month: number;
  year: number;
  balanceAmount: number;
  label?: string;
}

export interface AdmissionFeePreview {
  classAssigned: boolean;
  tuitionFee: number;
  admissionFee: number;
  securityFee: number;
  registrationFee?: number;
  examFee: number;
  transportFee: number;
  miscFee: number;
  subtotal: number;
  manualDiscountAmount: number;
  manualDiscountPercent: number;
  siblingDiscountPercent: number;
  siblingDiscountAmount: number;
  totalDiscount: number;
  carryArrears: number;
  totalDue: number;
  lines: Array<{ label: string; amount: number }>;
  heads?: Array<{
    key: string;
    label: string;
    catalogAmount: number;
    included: boolean;
    amount: number;
  }>;
}

export interface AdmissionMatchedStudent {
  id: string;
  firstName: string;
  rollNumber: string;
  fatherName?: string;
  status: string;
  className?: string;
  campusName?: string;
  dateOfBirth?: string;
  outstandingFees: number;
  unpaidBalance: number;
  unpaidMonths: UnpaidFeeMonth[];
  nameScore: number;
  dobMatch: boolean;
  isExactMatch: boolean;
}

export interface AdmissionReviewCheckResult {
  matchType: 'new' | 're_enrollment' | 'sibling' | 'duplicate_active' | 'duplicate_application';
  cnicEntriesCount: number;
  normalizedCnic: string;
  matchedStudents: AdmissionMatchedStudent[];
  duplicateApplications: Array<{ id: string; applicantName: string; status: string; appliedOn?: string }>;
  suggestedLinkedStudentId: string | null;
  totalFamilyOutstanding: number;
  message: string;
  activeSiblingCount: number;
  suggestedSiblingDiscountPercent: number;
  feePreview: AdmissionFeePreview | null;
  fatherCnic?: string;
}

export interface AdmissionDocument {
  id: string;
  applicationId: string;
  docType: 'b_form' | 'birth_certificate' | 'previous_school' | 'other';
  fileName?: string;
  fileUrl: string;
  uploadedBy?: string;
  uploadedOn?: string;
}

export interface AdmissionTrackResult {
  trackingNo: string;
  applicantName: string;
  status: string;
  appliedOn?: string;
  interviewAt?: string;
  rejectionReason?: string;
  campusName?: string;
  className?: string;
}

export interface AdmissionReport {
  summary: {
    totalApplications?: number;
    enrolled?: number;
    matchNew?: number;
    matchSibling?: number;
    matchReEnrollment?: number;
    waivedAdmissionFee?: number;
    totalDiscountAmount?: number;
  };
  rows: Array<{
    trackingNo?: string;
    applicantName: string;
    campusName?: string;
    className?: string;
    status: string;
    reviewMatchType?: string;
    testMarks?: number;
    waiveAdmissionFee?: boolean;
    feeDiscountAmount?: number;
    feeDiscountPercent?: number;
    siblingDiscountPercent?: number;
    rejectionReason?: string;
    appliedOn?: string;
    reviewedOn?: string;
  }>;
  testPassMarks: number;
}

export interface FeeAuditLogEntry {
  id: string;
  feeId: string;
  studentId: string;
  campusId?: string;
  actionType: 'payment' | 'adjustment_increase' | 'adjustment_decrease' | 'collection_reversal' | 'income_reversal' | string;
  amount: number;
  previousAmount?: number;
  newAmount?: number;
  previousPaid?: number;
  newPaid?: number;
  previousBalance?: number;
  newBalance?: number;
  previousStatus?: string;
  newStatus?: string;
  reason?: string;
  performedBy?: string;
  notes?: string;
  performedOn?: string;
  studentName?: string;
  rollNumber?: string;
  fatherName?: string;
  campusName?: string;
  feeType?: string;
  feeMonth?: number;
  feeYear?: number;
  voucherStatus?: string;
}

export interface FeeAuditSummary {
  totalReversed: number;
  collectionReversed: number;
  incomeReversed: number;
  totalIncrease: number;
  totalDecrease: number;
  totalPaymentsLogged: number;
  totalEvents: number;
  affectedStudents: number;
}

export interface DashboardStats {
  activeStudents: number;
  totalCollected: number;
  totalOutstanding: number;
  campusCount: number;
  classCount: number;
  defaulters: number;
  pendingAdmissions: number;
  examsScheduled: number;
  onlineCollections: number;
  totalExpenses: number;
  monthlyFees: Array<{ month: number; monthName: string; collected: number; pending: number }>;
  recentPayments: Array<{ id: string; amount: number; studentName?: string; transactionDate?: string }>;
}

export interface StudentPortalData {
  student: Student;
  fees: Fee[];
  attendanceSummary: { present: number; absent: number; late: number; total: number };
  publishedResults?: StudentPortalExamResult[];
}
