import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import cors from "cors";
import fs from "fs";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import tediousSql from "mssql";
import multer from "multer";
import readXlsxFile from "read-excel-file/node";
import { parse, format, isValid } from "date-fns";
import crypto from "crypto";
import {
  ensureScalingSchema,
  startScalingWorkers,
  refreshDashboardCampusStats,
  archiveOldFees,
  FEE_STATUS_OPTIONS,
  FEE_TYPE_OPTIONS,
  parseAllowedList,
  bindInClause,
  resolveImportedMonthlyFee,
  backfillStudentStandardFees,
  applyStandardFeesToUnpaidVouchers,
} from "./server/scalingJobs.js";
import {
  APP_MODULES,
  COLLECTION_TO_MODULE,
  ensureRoleSchema,
  seedAppRoles,
  seedMissingModulePermissions,
  backfillFeePagePermissions,
  backfillChatPermissions,
  fetchPermissionsForRole,
  hasPermission,
  invalidatePermissionCache,
  isKuickpayRole,
  lockFeePageForKuickpay,
  permissionsToRows,
  emptyPermissionMap,
  isSuperAdminRole,
  fullPermissionMap,
  migrateRoleNameTypo,
  resetKuickpayRoles,
  type PermissionAction,
  type PermissionMap,
} from "./server/rolePermissions.js";
import {
  runAdmissionCnicReview,
  normalizeCnic,
  createEnrollmentFeeVoucher,
  parseIncludedFeeHeads,
  repairAdmissionVoucherSchedule,
  type AdmissionReviewResult,
} from "./server/admissionReview.js";
import {
  ADMISSION_TEST_PASS_MARKS,
  ADMISSION_DOC_TYPES,
  generateAdmissionTrackingNo,
  sendAdmissionSms,
  contactMatchesApplication,
  type AdmissionDocType,
} from "./server/admissionHelpers.js";
import {
  isStudentRollUsername,
  suggestLoginUsername,
  pickUniqueLoginUsername,
  normalizeStaffUsernames,
} from "./server/userLogin.js";
import { admissionCountsInPeriod, formatCalendarDate } from "./server/admissionCutoff.js";
import {
  authFromHeaders,
  applyKuickpayPayment,
  backfillKuickpayConsumerNumbers,
  buildInquirySuccess,
  credentialsMatch,
  ensureKuickpayConsumerNumber,
  findFeeByConsumerNumber,
  inquiryError,
  isKuickpayEnabled,
  kuickpayCustomerChargePkr,
  loadKuickpayConfig,
  parseKuickpayAmount,
  paymentError,
  quickPayConfigSelectSql,
  resolveBpsCredentials,
  splitKuickpayCollection,
} from "./server/kuickpayBps.js";
import { ensureBookstoreSchema, seedBookstoreStores } from "./server/bookstore/schema.js";
import { registerBookstoreRoutes } from "./server/bookstore/routes.js";
import { ensureChatSchema, registerChatRoutes } from "./server/chat.js";
import {
  applyCourseKuickpayPayment,
  courseVoucherBill,
  findCourseVoucherByConsumerNumber,
  markCourseVoucherPaidById,
} from "./server/bookstore/courseFlow.js";

interface JwtPayload {
  id: string;
  username: string;
  role: string;
  campusId?: string;
  campusIds?: string[];
}

interface AuthUserRow {
  id: string;
  username: string;
  role: string;
  campusId: string | null;
  campusIds: string[];
}

/** null = school-wide; string = one campus; string[] = multi-campus IN filter. */
type CampusFilterValue = string | string[] | null;

declare global {
  namespace Express {
    interface Request {
      auth?: JwtPayload;
    }
  }
}

const IS_PRODUCTION = process.env.NODE_ENV === "production";
const JWT_SECRET = process.env.JWT_SECRET || "faizan-school-secret-key-2026";

function parseBooleanEnv(name: string, fallback: boolean): boolean {
  const value = process.env[name];
  if (value == null || value.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function getApiPath(req: Request): string {
  const url = req.originalUrl || req.url || "";
  return url.split("?")[0].toLowerCase();
}

function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  const token = header.slice(7).trim();
  if (!token) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  try {
    req.auth = jwt.verify(token, JWT_SECRET) as JwtPayload;
    next();
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
}

const ADMIN_ROLES = new Set(["Super Admin", "Admin"]);
const FEE_ROLES = new Set(["Super Admin", "Admin", "Accountant", "Kuickpay Admin"]);
const QUICKPAY_ROLES = new Set(["Super Admin", "Admin", "Kuickpay Admin"]);
const SUPER_ADMIN_ROLES = new Set(["Super Admin"]);
const INACTIVE_CAMPUS_ACTION_MESSAGE =
  "This campus is inactive. You cannot perform this action. Please activate the campus first.";

/** Roles that must be campus-scoped (no empty campus = deny). Others may act school-wide. */
const CAMPUS_BOUND_ROLES = new Set(["Teacher", "Principal", "Student"]);

function roleInSet(role: string, allowed: Set<string>): boolean {
  const r = String(role || "").trim().toLowerCase();
  if (!r) return false;
  for (const name of allowed) {
    if (String(name).trim().toLowerCase() === r) return true;
  }
  return false;
}

function requireRoles(allowed: Set<string>) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth || !roleInSet(req.auth.role, allowed)) {
      return res.status(403).json({ message: "Forbidden — insufficient role" });
    }
    next();
  };
}

/**
 * Fee module access: built-in FEE_ROLES (case-insensitive), Kuickpay-named roles,
 * OR Role Management permissions on fees / quickpay.
 */
function roleLooksLikeFeeCollector(role: string): boolean {
  const r = String(role || "").trim().toLowerCase();
  if (!r) return false;
  return (
    r.includes("kuickpay")
    || r.includes("quickpay")
    || r.includes("cashier")
    || r.includes("fee collect")
    || r.includes("collection")
  );
}

function requireFeeAction(action: PermissionAction) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }
    const role = String(req.auth.role || "");
    if (isSuperAdminRole(role) || roleInSet(role, FEE_ROLES) || roleLooksLikeFeeCollector(role)) {
      next();
      return;
    }
    getRolePermissions(role)
      .then((perms) => {
        const feesOk = hasPermission(perms, "fees", action, role);
        const quickpayOk =
          action === "view"
            ? hasPermission(perms, "quickpay", "view", role)
            : hasPermission(perms, "quickpay", "update", role) || hasPermission(perms, "quickpay", "create", role);
        if (!feesOk && !quickpayOk) {
          res.status(403).json({
            message:
              "Forbidden — enable Fees (Update) or Quick Pay permissions for this role in Role Management.",
          });
          return;
        }
        next();
      })
      .catch((err) => next(err));
  };
}

/** Extra fee-page switch. Super Admin and Kuickpay skip it and keep today's access. */
function requireFeeFeature(moduleKey: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }
    if (isSuperAdminRole(req.auth.role) || isKuickpayRole(req.auth.role)) {
      next();
      return;
    }
    getRolePermissions(req.auth.role)
      .then((perms) => {
        if (!hasPermission(perms, moduleKey, "view", req.auth.role)) {
          res.status(403).json({ message: "Forbidden — this fee action is turned off for your role" });
          return;
        }
        next();
      })
      .catch((err) => next(err));
  };
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  return requireRoles(ADMIN_ROLES)(req, res, next);
}

async function getRolePermissions(role: string): Promise<PermissionMap> {
  if (!pool || !pool.connected) await connectToDb();
  if (!pool) return emptyPermissionMap();
  return fetchPermissionsForRole(pool, role);
}

function requireModulePermission(moduleKey: string, action: PermissionAction) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }
    if (isSuperAdminRole(req.auth.role)) {
      next();
      return;
    }
    getRolePermissions(req.auth.role)
      .then((perms) => {
        if (!hasPermission(perms, moduleKey, action, req.auth.role)) {
          res.status(403).json({ message: "Forbidden — insufficient permissions" });
          return;
        }
        next();
      })
      .catch((err) => next(err));
  };
}

async function assertCollectionPermission(
  req: Request,
  res: Response,
  collection: string,
  action: PermissionAction
): Promise<boolean> {
  const moduleKey = COLLECTION_TO_MODULE[collection];
  if (!moduleKey) return true;
  if (!req.auth) {
    res.status(401).json({ message: "Unauthorized" });
    return false;
  }
  if (isSuperAdminRole(req.auth.role)) return true;
  const perms = await getRolePermissions(req.auth.role);
  if (!hasPermission(perms, moduleKey, action, req.auth.role)) {
    res.status(403).json({ message: "Forbidden — insufficient permissions" });
    return false;
  }
  return true;
}

function isPublicApiRoute(req: Request): boolean {
  const path = getApiPath(req);
  if (path === "/api/health") return true;
  if (path === "/api/auth/login" && req.method === "POST") return true;
  if (path === "/api/payments/quickpay-callback" && req.method === "POST") return true;
  if (path === "/api/v1/billinquiry" && req.method === "POST") return true;
  if (path === "/api/v1/billpayment" && req.method === "POST") return true;
  if (path === "/api/v1/payment" && req.method === "POST") return true;
  if (path === "/api/public/campuses" && req.method === "GET") return true;
  if (path === "/api/public/classes" && req.method === "GET") return true;
  if (path === "/api/public/admissions" && req.method === "POST") return true;
  if (path === "/api/public/admissions/track" && req.method === "GET") return true;
  return false;
}

function gradeFromMarks(obtained: number, total: number): string {
  if (!total || total <= 0) return "";
  const pct = (obtained / total) * 100;
  if (pct >= 90) return "A+";
  if (pct >= 80) return "A";
  if (pct >= 70) return "B";
  if (pct >= 60) return "C";
  if (pct >= 50) return "D";
  if (pct > 0) return "F";
  return "";
}

const EXAM_COMPONENTS = new Set(["Written", "Practical", "Oral", "Hifz"]);

type ExamSubjectInput = {
  subjectName?: string;
  name?: string;
  totalMarks?: number;
  passingMarks?: number;
  examDate?: string | null;
  startTime?: string | null;
  component?: string;
  gradingMode?: string;
};

type NormalizedExamSubject = {
  subjectName: string;
  totalMarks: number;
  passingMarks: number;
  examDate: string | null;
  startTime: string | null;
  component: string;
  gradingMode: string;
};

function normalizeExamSubjects(raw: unknown): NormalizedExamSubject[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((s: ExamSubjectInput) => {
      const requested = String(s.component || "").trim();
      const component = EXAM_COMPONENTS.has(requested) ? requested : "Written";
      const gradingMode = component === "Hifz" || s.gradingMode === "Hifz" ? "Hifz" : "Marks";
      const totalMarks = Math.max(0, Number(s.totalMarks) || 0);
      return {
        subjectName: String(s.subjectName || s.name || "").trim(),
        totalMarks,
        passingMarks: Math.max(0, Number(s.passingMarks) || 0),
        examDate: s.examDate ? String(s.examDate).slice(0, 10) : null,
        startTime: s.startTime ? String(s.startTime).slice(0, 8) : null,
        component: gradingMode === "Hifz" ? "Hifz" : component,
        gradingMode,
      };
    })
    .filter((s) => s.subjectName.length > 0 && s.totalMarks > 0);
}

function evaluateExamOutcome(input: {
  absent: boolean;
  withheld: boolean;
  obtained: number;
  total: number;
  subjects: Array<{ obtained: number; passing: number }>;
}): { grade: string | null; resultStatus: "Pass" | "Fail" | "Absent" | "Withheld" } {
  if (input.absent) return { grade: "AB", resultStatus: "Absent" };
  const subjectFail = input.subjects.length > 0 && input.subjects.some((s) => s.obtained < s.passing);
  const percentFail = input.subjects.length === 0 && input.total > 0 && (input.obtained / input.total) * 100 < 50;
  const failed = subjectFail || percentFail;
  const grade = failed ? "F" : (gradeFromMarks(input.obtained, input.total) || null);
  if (input.withheld) return { grade, resultStatus: "Withheld" };
  return { grade, resultStatus: failed ? "Fail" : "Pass" };
}

async function insertExamSubjects(examId: string, subjects: NormalizedExamSubject[]): Promise<number> {
  if (!pool) return 0;
  let order = 0;
  for (const subject of subjects) {
    await pool.request()
      .input("id", crypto.randomUUID())
      .input("exam_id", examId)
      .input("subject_name", subject.subjectName)
      .input("total_marks", subject.totalMarks)
      .input("passing_marks", subject.passingMarks || Math.round(subject.totalMarks * 0.33))
      .input("sort_order", order++)
      .input("exam_date", subject.examDate)
      .input("start_time", subject.startTime)
      .input("component", subject.component)
      .input("grading_mode", subject.gradingMode)
      .query(`
        INSERT INTO ExamSubjects (
          id, exam_id, subject_name, total_marks, passing_marks, sort_order,
          exam_date, start_time, component, grading_mode
        )
        VALUES (
          @id, @exam_id, @subject_name, @total_marks, @passing_marks, @sort_order,
          @exam_date, @start_time, @component, @grading_mode
        )
      `);
  }
  return subjects.reduce((sum, s) => sum + s.totalMarks, 0);
}

async function fetchExamSubjects(examId: string) {
  if (!pool) return [];
  const result = await pool.request().input("examId", examId).query(`
    SELECT id, exam_id AS examId, subject_name AS subjectName,
           total_marks AS totalMarks, passing_marks AS passingMarks, sort_order AS sortOrder,
           CONVERT(VARCHAR, exam_date, 23) AS examDate, start_time AS startTime,
           ISNULL(component, 'Written') AS component, ISNULL(grading_mode, 'Marks') AS gradingMode
    FROM ExamSubjects
    WHERE exam_id = @examId
    ORDER BY sort_order ASC, subject_name ASC
  `);
  return result.recordset;
}

async function feeDueByStudent(studentIds: string[]): Promise<Map<string, number>> {
  const due = new Map<string, number>();
  if (!pool || studentIds.length === 0) return due;
  const request = pool.request();
  const params = studentIds.map((id, index) => {
    request.input(`feeSid${index}`, id);
    return `@feeSid${index}`;
  });
  const result = await request.query(`
    SELECT student_id AS studentId, SUM(ISNULL(balance_amount, 0)) AS due
    FROM Fees
    WHERE student_id IN (${params.join(", ")})
      AND ISNULL(balance_amount, 0) > 0
      AND status IN ('Unpaid', 'Partially Paid', 'Overdue', 'Pending')
    GROUP BY student_id
  `);
  for (const row of result.recordset as Array<{ studentId: string; due: number }>) {
    due.set(row.studentId, Number(row.due) || 0);
  }
  return due;
}

async function loadExamMeta(examId: string) {
  if (!pool) return null;
  const result = await pool.request().input("examId", examId).query(`
    SELECT e.id, e.title, e.exam_type AS examType, e.class_id AS classId,
           cl.class_name AS className, cl.section_name AS sectionName,
           e.campus_id AS campusId, c.campus_name AS campusName, e.region AS region,
           CONVERT(VARCHAR, e.exam_date, 23) AS examDate, e.total_marks AS totalMarks,
           ISNULL(e.status, 'Draft') AS status, e.academic_session AS academicSession,
           e.weight_percent AS weightPercent
    FROM Exams e
    LEFT JOIN Classes cl ON e.class_id = cl.id
    LEFT JOIN Campuses c ON e.campus_id = c.id
    WHERE e.id = @examId
  `);
  return result.recordset[0] || null;
}

async function classAttendanceByStudent(studentIds: string[]) {
  const map = new Map<string, { present: number; total: number }>();
  if (!pool || studentIds.length === 0) return map;
  const request = pool.request();
  const params = studentIds.map((id, index) => {
    request.input(`attSid${index}`, id);
    return `@attSid${index}`;
  });
  const result = await request.query(`
    SELECT student_id AS studentId,
           SUM(CASE WHEN status IN ('Present', 'Late') THEN 1 ELSE 0 END) AS presentCount,
           COUNT(*) AS totalCount
    FROM Attendance
    WHERE student_id IN (${params.join(", ")})
    GROUP BY student_id
  `);
  for (const row of result.recordset as Array<{ studentId: string; presentCount: number; totalCount: number }>) {
    map.set(row.studentId, { present: Number(row.presentCount) || 0, total: Number(row.totalCount) || 0 });
  }
  return map;
}

function rankByPercentage(rows: Array<{ studentId: string; percentage: number; resultStatus: string }>) {
  const ranked = [...rows]
    .filter((row) => row.resultStatus !== "Absent")
    .sort((a, b) => b.percentage - a.percentage);
  const ranks = new Map<string, number>();
  let rank = 0;
  let prev = Number.NaN;
  ranked.forEach((row, index) => {
    if (row.percentage !== prev) {
      rank = index + 1;
      prev = row.percentage;
    }
    ranks.set(row.studentId, rank);
  });
  return ranks;
}

async function buildExamReport(examId: string) {
  if (!pool) return null;
  const exam = await loadExamMeta(examId);
  if (!exam) return null;
  const subjects = await fetchExamSubjects(examId) as Array<{
    id: string; subjectName: string; totalMarks: number; passingMarks: number;
    examDate?: string | null; startTime?: string | null; component?: string; gradingMode?: string;
  }>;
  const totalMarks = subjects.length
    ? subjects.reduce((sum, subject) => sum + Number(subject.totalMarks || 0), 0)
    : Number(exam.totalMarks) || 0;

  const [studentResult, attendanceResult, marksResult, savedResult] = await Promise.all([
    pool.request().input("classId", exam.classId).query(`
      SELECT id, student_name AS studentName, admission_no AS rollNumber
      FROM Students WHERE class_id = @classId AND status = 'Active'
    `),
    pool.request().input("examId", examId).query(`
      SELECT person_id AS personId, status FROM ExamAttendance
      WHERE exam_id = @examId AND person_type = 'Student'
    `),
    pool.request().input("examId", examId).query(`
      SELECT student_id AS studentId, subject_id AS subjectId, obtained_marks AS obtainedMarks
      FROM ExamSubjectMarks WHERE exam_id = @examId
    `),
    pool.request().input("examId", examId).query(`
      SELECT student_id AS studentId, obtained_marks AS obtainedMarks, grade, remarks,
             result_status AS resultStatus, held_reason AS heldReason
      FROM ExamResults WHERE exam_id = @examId
    `),
  ]);

  const classStudents = studentResult.recordset as Array<{ id: string; studentName: string; rollNumber: string }>;
  const absent = new Set(
    (attendanceResult.recordset as Array<{ personId: string; status: string }>)
      .filter((row) => row.status === "Absent")
      .map((row) => row.personId)
  );
  const marksByStudent = new Map<string, Map<string, number>>();
  for (const row of marksResult.recordset as Array<{ studentId: string; subjectId: string; obtainedMarks: number }>) {
    if (!marksByStudent.has(row.studentId)) marksByStudent.set(row.studentId, new Map());
    marksByStudent.get(row.studentId)!.set(row.subjectId, Number(row.obtainedMarks) || 0);
  }
  const savedByStudent = new Map<string, { obtainedMarks: number; remarks?: string; heldReason?: string | null }>();
  for (const row of savedResult.recordset as Array<{ studentId: string; obtainedMarks: number; remarks?: string; heldReason?: string | null }>) {
    savedByStudent.set(row.studentId, row);
  }

  const included = classStudents.filter((student) => savedByStudent.has(student.id) || absent.has(student.id));
  const dues = String(exam.status) === "Published" ? await feeDueByStudent(included.map((student) => student.id)) : new Map<string, number>();
  const attendance = await classAttendanceByStudent(included.map((student) => student.id));

  const drafted = included.map((student) => {
    const isAbsent = absent.has(student.id);
    const subjectRows = subjects.map((subject) => {
      const obtained = isAbsent ? 0 : Number(marksByStudent.get(student.id)?.get(subject.id) || 0);
      const passing = Number(subject.passingMarks) || 0;
      const passed = !isAbsent && obtained >= passing;
      const grade = isAbsent ? "AB" : passed ? (gradeFromMarks(obtained, Number(subject.totalMarks) || 0) || "") : "F";
      return {
        subjectId: subject.id,
        subjectName: subject.subjectName,
        component: subject.component || "Written",
        gradingMode: subject.gradingMode || "Marks",
        totalMarks: Number(subject.totalMarks) || 0,
        passingMarks: passing,
        obtainedMarks: obtained,
        grade,
        passed,
        examDate: subject.examDate || null,
        startTime: subject.startTime || null,
      };
    });
    const obtained = isAbsent
      ? 0
      : subjectRows.length
        ? subjectRows.reduce((sum, subject) => sum + subject.obtainedMarks, 0)
        : Number(savedByStudent.get(student.id)?.obtainedMarks || 0);
    const due = dues.get(student.id) || 0;
    const outcome = evaluateExamOutcome({
      absent: isAbsent,
      withheld: String(exam.status) === "Published" && due > 0 && !isAbsent,
      obtained,
      total: totalMarks,
      subjects: subjectRows.map((subject) => ({ obtained: subject.obtainedMarks, passing: subject.passingMarks })),
    });
    const percentage = totalMarks > 0 ? Math.round((obtained / totalMarks) * 1000) / 10 : 0;
    const classAtt = attendance.get(student.id) || { present: 0, total: 0 };
    return {
      studentId: student.id,
      studentName: student.studentName,
      rollNumber: student.rollNumber,
      sectionName: exam.sectionName || "",
      obtainedMarks: obtained,
      totalMarks,
      percentage,
      grade: outcome.grade || "",
      resultStatus: outcome.resultStatus,
      heldReason: outcome.resultStatus === "Withheld" ? "Unpaid fee" : null,
      remarks: savedByStudent.get(student.id)?.remarks || "",
      classRank: null as number | null,
      sectionRank: null as number | null,
      attendancePresent: classAtt.present,
      attendanceTotal: classAtt.total,
      subjects: subjectRows,
    };
  });

  const ranks = rankByPercentage(drafted.map((row) => ({
    studentId: row.studentId,
    percentage: row.percentage,
    resultStatus: row.resultStatus,
  })));
  const students = drafted
    .map((row) => ({ ...row, classRank: ranks.get(row.studentId) ?? null, sectionRank: ranks.get(row.studentId) ?? null }))
    .sort((a, b) => a.studentName.localeCompare(b.studentName));

  const scored = students.filter((row) => row.resultStatus !== "Absent");
  const subjectStats = subjects.map((subject) => {
    const rows = scored.map((student) => student.subjects.find((item) => item.subjectId === subject.id)).filter(Boolean) as Array<{ obtainedMarks: number; passed: boolean; totalMarks: number }>;
    const average = rows.length
      ? Math.round((rows.reduce((sum, row) => sum + row.obtainedMarks, 0) / rows.length) * 10) / 10
      : 0;
    const passPercent = rows.length
      ? Math.round((rows.filter((row) => row.passed).length / rows.length) * 1000) / 10
      : 0;
    return { subjectId: subject.id, subjectName: subject.subjectName, average, passPercent };
  });

  const summary = {
    students: students.length,
    pass: students.filter((row) => row.resultStatus === "Pass").length,
    fail: students.filter((row) => row.resultStatus === "Fail").length,
    absent: students.filter((row) => row.resultStatus === "Absent").length,
    withheld: students.filter((row) => row.resultStatus === "Withheld").length,
    average: scored.length
      ? Math.round((scored.reduce((sum, row) => sum + row.percentage, 0) / scored.length) * 10) / 10
      : 0,
  };

  return { exam: { ...exam, totalMarks }, subjects, summary, subjectStats, students };
}

async function assertClassCapacity(
  classId: string,
  excludeStudentId?: string
): Promise<{ ok: boolean; message?: string; enrolled?: number; capacity?: number }> {
  if (!pool || !pool.connected) await connectToDb();
  if (!pool) return { ok: false, message: "Database unavailable" };
  const request = pool.request().input("classId", classId);
  if (excludeStudentId) request.input("excludeId", excludeStudentId);
  const excludeClause = excludeStudentId ? " AND s.id != @excludeId" : "";
  const result = await request.query(`
    SELECT cl.capacity,
      (SELECT COUNT(*) FROM Students s WHERE s.class_id = @classId AND s.status = 'Active'${excludeClause}) AS enrolled
    FROM Classes cl WHERE cl.id = @classId
  `);
  const row = result.recordset[0];
  if (!row) return { ok: false, message: "Class not found" };
  const capacity = Number(row.capacity) || 0;
  const enrolled = Number(row.enrolled) || 0;
  if (capacity > 0 && enrolled >= capacity) {
    return { ok: false, message: `Class is at capacity (${enrolled}/${capacity})`, enrolled, capacity };
  }
  return { ok: true, enrolled, capacity };
}

const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 200;

function parsePagination(req: Request, opts?: { defaultLimit?: number; maxLimit?: number }) {
  const defaultLimit = opts?.defaultLimit ?? DEFAULT_PAGE_LIMIT;
  const maxLimit = opts?.maxLimit ?? MAX_PAGE_LIMIT;
  const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
  const limitRaw = parseInt(String(req.query.limit || String(defaultLimit)), 10) || defaultLimit;
  const limit = Math.min(maxLimit, Math.max(1, limitRaw));
  return { page, limit, enabled: true, offset: (page - 1) * limit };
}

function deriveAcademicSession(year: number, month = new Date().getMonth() + 1): string {
  if (month >= 4) return `${year}-${year + 1}`;
  return `${year - 1}-${year}`;
}

function normalizeSessionLabel(raw: unknown, fallbackYear?: number, fallbackMonth?: number): string {
  const s = String(raw || "").trim();
  if (/^\d{4}-\d{4}$/.test(s)) return s;
  const y = fallbackYear ?? new Date().getFullYear();
  const m = fallbackMonth ?? new Date().getMonth() + 1;
  return deriveAcademicSession(y, m);
}

function appendStudentSearch(
  request: tediousSql.Request,
  whereParts: string[],
  searchRaw: unknown,
  alias = "s"
) {
  const search = String(searchRaw || "").trim();
  if (!search) return;
  const displayRoll = search.match(/^STD-(\d+)$/i);
  const clauses = [
    `${alias}.student_name LIKE @search`,
    `${alias}.father_name LIKE @search`,
    `${alias}.admission_no LIKE @search`,
    `${alias}.registration_no LIKE @search`,
  ];
  request.input("search", `%${search}%`);
  if (displayRoll) {
    clauses.push(`${alias}.admission_no LIKE @rollTail`);
    request.input("rollTail", `%-${displayRoll[1]}`);
  }
  whereParts.push(`(${clauses.join(" OR ")})`);
}

function buildFeeFilterClauses(
  req: Request,
  request: tediousSql.Request,
  campusFilter: CampusFilterValue
) {
  const whereParts: string[] = [];
  const campusClause = bindCampusColumnFilter(request, campusFilter, "s.campus_id", "campusId");
  if (campusClause) whereParts.push(campusClause);

  const studentId = String(req.query.studentId || "").trim();
  if (studentId) {
    whereParts.push("f.student_id = @studentId");
    request.input("studentId", studentId);
  }

  const classId = String(req.query.classId || "").trim();
  if (classId) {
    whereParts.push("s.class_id = @classId");
    request.input("classId", classId);
  }

  const statuses = parseAllowedList(req.query.statuses, FEE_STATUS_OPTIONS);
  if (statuses.length) {
    whereParts.push(`f.status IN (${bindInClause(request, statuses, "feeStatus")})`);
  } else {
    const status = String(req.query.status || "").trim();
    if (status && status !== "all") {
      whereParts.push("f.status = @status");
      request.input("status", status);
    }
  }

  const feeTypes = parseAllowedList(req.query.feeTypes, FEE_TYPE_OPTIONS);
  if (feeTypes.length) {
    whereParts.push(`ISNULL(f.fee_type, 'Monthly') IN (${bindInClause(request, feeTypes, "feeType")})`);
  }

  const month = parseInt(String(req.query.month || ""), 10);
  if (month >= 1 && month <= 12) {
    whereParts.push("f.month = @month");
    request.input("month", month);
  }

  const year = parseInt(String(req.query.year || ""), 10);
  if (year >= 2000 && year <= 2100) {
    whereParts.push("f.year = @year");
    request.input("year", year);
  }

  appendStudentSearch(request, whereParts, req.query.search);

  return whereParts.length ? ` WHERE ${whereParts.join(" AND ")}` : "";
}

/** All /api routes require JWT except health, login, and the QuickPay webhook. */
function requireAuthForProtectedApi(req: Request, res: Response, next: NextFunction) {
  const path = getApiPath(req);
  if (!path.startsWith("/api")) return next();
  if (isPublicApiRoute(req)) return next();
  return authenticate(req, res, next);
}

function sendServerError(res: Response, err: unknown, context: string) {
  console.error(context, err);
  res.status(500).json({
    message: "Internal server error",
    ...(process.env.NODE_ENV === "development" && {
      error: err instanceof Error ? err.message : String(err),
    }),
  });
}

async function sendInterviewScheduleSms(payload: {
  phoneNumber: string;
  applicantName: string;
  campusName: string;
  campusAddress?: string | null;
  campusPhone?: string | null;
  interviewAt: string;
  applicationId: string;
  trackingNo?: string;
}) {
  return sendAdmissionSms({
    phoneNumber: payload.phoneNumber,
    template: "admission_interview_schedule",
    applicationId: payload.applicationId,
    trackingNo: payload.trackingNo,
    applicantName: payload.applicantName,
    campusName: payload.campusName,
    campusAddress: payload.campusAddress,
    campusPhone: payload.campusPhone,
    interviewAt: payload.interviewAt,
  });
}

function redactQuickPayConfig(row: Record<string, unknown>) {
  const mapped: Record<string, unknown> = {};
  Object.keys(row).forEach((key) => {
    mapped[mapToResponseKey(key)] = row[key];
  });
  const hasKey = Boolean(mapped.apiKey);
  const hasBpsPassword = Boolean(mapped.bpsPassword);
  return {
    ...mapped,
    apiKey: "",
    apiKeySet: hasKey,
    bpsPassword: "",
    bpsPasswordSet: hasBpsPassword,
  };
}

const GENERIC_WRITE_ROLES: Record<string, Set<string>> = {
  expenses: FEE_ROLES,
  attendance: ADMIN_ROLES,
  transactions: QUICKPAY_ROLES,
  "quickpay-config": QUICKPAY_ROLES,
  feestructures: ADMIN_ROLES,
  "fee-settings": SUPER_ADMIN_ROLES,
  fees: FEE_ROLES,
  feevouchers: FEE_ROLES,
  staff: ADMIN_ROLES,
  inventory: SUPER_ADMIN_ROLES,
};

function isSchoolWideRole(role: string, campusId: string | null | undefined, campusIds: string[] = []): boolean {
  if (isSuperAdminRole(role)) return true;
  if (String(role || "").trim().toLowerCase() === "admin" && !campusId && campusIds.length === 0) return true;
  if (
    (roleInSet(role, new Set(["Accountant", "Kuickpay Admin"])) || roleLooksLikeFeeCollector(role))
    && !campusId
    && campusIds.length === 0
  ) {
    return true;
  }
  return false;
}

/**
 * null = school-wide (all campuses)
 * string[] = allowed campuses (length >= 1)
 * undefined = no campus assignment (denied)
 */
function resolveCampusScope(user: AuthUserRow): string[] | null | undefined {
  const ids = (user.campusIds && user.campusIds.length > 0)
    ? user.campusIds
    : (user.campusId ? [user.campusId] : []);
  if (isSchoolWideRole(user.role, user.campusId, ids)) return null;
  if (ids.length === 0) {
    // Teacher / Principal / Student must have a campus. Custom roles (e.g. Kuickpay Access)
    // and Accountant / Admin with no campus act as head-office (all campuses).
    if (CAMPUS_BOUND_ROLES.has(user.role)) return undefined;
    return null;
  }
  return ids;
}

function resolveCampusFilter(
  user: AuthUserRow,
  queryCampusId?: unknown
): { filter: CampusFilterValue; denied: boolean } {
  const scope = resolveCampusScope(user);
  if (scope === undefined) return { filter: null, denied: true };
  const q = queryCampusId && queryCampusId !== "all" ? String(queryCampusId) : null;
  if (scope === null) {
    return { filter: q, denied: false };
  }
  if (q) {
    if (!scope.includes(q)) return { filter: null, denied: true };
    return { filter: q, denied: false };
  }
  return { filter: scope.length === 1 ? scope[0] : scope, denied: false };
}

/** Returns SQL predicate or null when no campus restriction. */
function bindCampusColumnFilter(
  request: tediousSql.Request,
  campusFilter: CampusFilterValue,
  columnExpr: string,
  paramBase = "campusId"
): string | null {
  if (!campusFilter) return null;
  if (typeof campusFilter === "string") {
    request.input(paramBase, campusFilter);
    return `${columnExpr} = @${paramBase}`;
  }
  if (campusFilter.length === 0) return "1=0";
  if (campusFilter.length === 1) {
    request.input(paramBase, campusFilter[0]);
    return `${columnExpr} = @${paramBase}`;
  }
  campusFilter.forEach((id, i) => request.input(`${paramBase}_${i}`, id));
  return `${columnExpr} IN (${campusFilter.map((_, i) => `@${paramBase}_${i}`).join(", ")})`;
}

/** Replaces legacy `(@campusId IS NULL OR col = @campusId)` patterns. */
function campusMatchOrAll(
  request: tediousSql.Request,
  campusFilter: CampusFilterValue,
  columnExpr: string,
  paramBase = "campusId"
): string {
  return bindCampusColumnFilter(request, campusFilter, columnExpr, paramBase) || "1=1";
}

function resolveEffectiveCampusId(
  scope: string[] | null | undefined,
  requestedCampusId: unknown,
  opts?: { requireWhenMulti?: boolean }
): { campusId: string | null; error?: string } {
  if (scope === undefined) return { campusId: null, error: "User is not assigned to a campus" };
  const requested = requestedCampusId && requestedCampusId !== "all" ? String(requestedCampusId) : null;
  if (scope === null) return { campusId: requested };
  if (requested) {
    if (!scope.includes(requested)) {
      return { campusId: null, error: "Forbidden — cannot modify another campus" };
    }
    return { campusId: requested };
  }
  if (scope.length === 1) return { campusId: scope[0] };
  if (opts?.requireWhenMulti !== false) {
    return { campusId: null, error: "Select a campus" };
  }
  return { campusId: null };
}

async function assertCampusFilterWrite(
  user: AuthUserRow,
  campusFilter: CampusFilterValue
): Promise<string | null> {
  if (!campusFilter) return null;
  if (typeof campusFilter === "string") return assertCampusWrite(user, campusFilter);
  return null;
}

function mapUserFromRow(user: Record<string, unknown>, campusIds?: string[]) {
  const createdOnRaw = user.createdOn ?? user.created_on ?? user.CreatedOn;
  const primary = (user.campusId ?? user.campus_id ?? null) as string | null;
  const ids = campusIds && campusIds.length > 0
    ? campusIds
    : (primary ? [primary] : []);
  return {
    id: String(user.id ?? ""),
    fullName: String(user.fullName ?? user.full_name ?? user.FullName ?? ""),
    username: String(user.username ?? user.Username ?? ""),
    email: (user.email ?? user.Email ?? null) as string | null,
    role: String(user.role ?? user.Role ?? ""),
    campusId: primary || ids[0] || null,
    campusIds: ids,
    isActive: Boolean(user.isActive ?? user.is_active ?? user.IsActive ?? true),
    createdOn: createdOnRaw
      ? new Date(createdOnRaw as string | number | Date).toISOString().slice(0, 10)
      : null,
    uid: (user.uid ?? user.UID ?? null) as string | null,
  };
}

function isUserActive(user: Record<string, unknown>): boolean {
  const active = user.isActive ?? user.is_active ?? user.IsActive;
  if (active === false || active === 0 || active === "0") return false;
  return active === undefined ? true : Boolean(active);
}

async function loadUserCampusIds(userId: string): Promise<string[]> {
  if (!pool || !pool.connected) await connectToDb();
  if (!pool) return [];
  try {
    const result = await pool.request()
      .input("userId", userId)
      .query(`
        SELECT campusId FROM UserCampuses WHERE userId = @userId
        ORDER BY campusId
      `);
    return result.recordset.map((r) => String(r.campusId)).filter(Boolean);
  } catch {
    return [];
  }
}

async function loadCampusIdsByUserIds(userIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (!userIds.length || !pool) return map;
  try {
    const request = pool.request();
    userIds.forEach((id, i) => request.input(`u${i}`, id));
    const inList = userIds.map((_, i) => `@u${i}`).join(", ");
    const result = await request.query(`
      SELECT userId, campusId FROM UserCampuses
      WHERE userId IN (${inList})
      ORDER BY userId, campusId
    `);
    for (const row of result.recordset) {
      const uid = String(row.userId);
      const list = map.get(uid) || [];
      list.push(String(row.campusId));
      map.set(uid, list);
    }
  } catch {
    // table may not exist yet during early boot
  }
  return map;
}

async function replaceUserCampuses(userId: string, campusIds: string[]): Promise<void> {
  if (!pool) return;
  const unique = [...new Set(campusIds.map((c) => String(c || "").trim()).filter(Boolean))];
  await pool.request().input("userId", userId).query(`DELETE FROM UserCampuses WHERE userId = @userId`);
  for (const campusId of unique) {
    await pool.request()
      .input("userId", userId)
      .input("campusId", campusId)
      .query(`INSERT INTO UserCampuses (userId, campusId) VALUES (@userId, @campusId)`);
  }
}

function normalizeCampusIdsInput(body: Record<string, unknown>): string[] {
  if (Array.isArray(body.campusIds)) {
    return [...new Set(body.campusIds.map((c) => String(c || "").trim()).filter(Boolean))];
  }
  if (body.campusId) return [String(body.campusId).trim()].filter(Boolean);
  return [];
}

async function assertCampusWrite(user: AuthUserRow, targetCampusId: string): Promise<string | null> {
  const scope = resolveCampusScope(user);
  if (scope === undefined) return "User is not assigned to a campus";
  if (!targetCampusId) return "Campus is required";
  if (scope && !scope.includes(targetCampusId)) return "Forbidden — cannot modify another campus";

  if (!pool || !pool.connected) await connectToDb();
  if (!pool) return "Database connection not available";
  const campus = await pool.request()
    .input("campusId", targetCampusId)
    .query("SELECT isActive FROM Campuses WHERE id = @campusId");
  const row = campus.recordset[0];
  if (!row) return "Campus not found";
  if (!row.isActive) return INACTIVE_CAMPUS_ACTION_MESSAGE;
  return null;
}

async function loadAuthUser(req: Request): Promise<AuthUserRow | null> {
  if (!req.auth) return null;
  if (!pool || !pool.connected) await connectToDb();
  if (!pool) return null;
  const result = await pool.request()
    .input("username", req.auth.username)
    .query("SELECT id, username, role, campusId FROM Users WHERE username = @username AND isActive = 1");
  const row = result.recordset[0];
  if (!row) return null;
  const campusIds = await loadUserCampusIds(String(row.id));
  const primary = (row.campusId as string | null) || campusIds[0] || null;
  return {
    id: String(row.id),
    username: String(row.username),
    role: String(row.role),
    campusId: primary,
    campusIds: campusIds.length ? campusIds : (primary ? [primary] : []),
  };
}

// Multer setup for Excel uploads (using memory storage for better compatibility)
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
});

// Date parsing helper
const parseExcelDate = (dateVal: any): string | null => {
  if (!dateVal) return null;
  
  // Excel parsers may return date cells as Date objects.
  if (dateVal instanceof Date) {
    return format(dateVal, "yyyy-MM-dd");
  }

  let dateStr = String(dateVal).trim();
  // Strip trailing time ("8/4/26 14:25")
  if (/\d{1,2}:\d{2}/.test(dateStr)) {
    dateStr = dateStr.replace(/\s+\d{1,2}:\d{2}(:\d{2})?.*$/, "").trim();
  }
  const formats = [
    "dd-MM-yyyy", "MM-dd-yyyy", "yyyy-MM-dd",
    "MM-dd-yy", "dd-MM-yy",
    "dd MMM yyyy", "d MMM yyyy",
    "dd MMMM yyyy", "d MMMM yyyy",
    "MM/dd/yyyy", "dd/MM/yyyy", "M/d/yyyy",
    "M/d/yy", "MM/dd/yy", "d/M/yy",
  ];
  
  for (const f of formats) {
    const parsedDate = parse(dateStr, f, new Date());
    if (isValid(parsedDate)) {
      const year = parsedDate.getFullYear();
      // SQL datetime rejects years before 1753. A 2-digit year parsed as 0026 hits that.
      if (year < 1753 || year > 9999) continue;
      return format(parsedDate, "yyyy-MM-dd");
    }
  }
  
  return null;
};

/** Local calendar date. Noon avoids a UTC shift onto the previous day. */
function isoToSqlDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1753 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

function parseExcelMoney(raw: unknown): number {
  const n = parseFloat(String(raw ?? "0").replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}

/** Parse legacy MonthTitle values like "Aug-2026", "August 2026", "08-2026". */
function parseFeeMonthTitle(raw: unknown): { month: number; year: number; label: string } | null {
  const label = String(raw ?? "").trim();
  if (!label) return null;

  const monthYear = label.match(/^([A-Za-z]{3,9})[-\/\s]+(\d{2,4})$/);
  if (monthYear) {
    let year = Number(monthYear[2]);
    if (year < 100) year += 2000;
    const tryParse = (fmt: string) => parse(`${monthYear[1]} 1 ${year}`, fmt, new Date());
    const parsed = tryParse("MMM d yyyy");
    const parsedLong = isValid(parsed) ? parsed : tryParse("MMMM d yyyy");
    if (isValid(parsedLong)) {
      return { month: parsedLong.getMonth() + 1, year: parsedLong.getFullYear(), label };
    }
  }

  const numeric = label.match(/^(\d{1,2})[-\/](\d{4})$/) || label.match(/^(\d{4})[-\/](\d{1,2})$/);
  if (numeric) {
    const a = Number(numeric[1]);
    const b = Number(numeric[2]);
    const month = a > 12 ? b : a;
    const year = a > 12 ? a : b;
    if (month >= 1 && month <= 12 && year >= 2000) {
      return { month, year, label };
    }
  }

  return null;
}

function feeStatusFromPaidBalance(paid: number, balance: number): string {
  if (balance <= 0) return "Paid";
  if (paid > 0) return "Partially Paid";
  return "Unpaid";
}

/** Prefer SheetJS for Crystal Reports exports that break read-excel-file. */
async function readFeeMasterExcelRows(buffer: Buffer): Promise<Record<string, unknown>[]> {
  let XLSX: typeof import("xlsx");
  try {
    XLSX = await import("xlsx");
  } catch {
    throw new Error(
      "Missing dependency 'xlsx'. On the server run: npm ci  (or npm install xlsx)"
    );
  }
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const sheetName =
    workbook.SheetNames.find((name) => /fee|master|rpt/i.test(name)) || workbook.SheetNames[0];
  if (!sheetName) return [];
  const sheet = workbook.Sheets[sheetName];
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: "",
    raw: false,
  });
}

function normalizeExcelCell(value: unknown): unknown {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value;
  if (typeof value !== "object") return value;
  return String(value);
}

function excelRowsToJson(excelRows: unknown[][]): Record<string, unknown>[] {
  const [headerRow, ...dataRows] = excelRows;
  const headers = (headerRow || []).map((value) => String(normalizeExcelCell(value) || "").trim());
  const rows: Record<string, unknown>[] = [];
  dataRows.forEach((row) => {
    const item: Record<string, unknown> = {};
    let hasValue = false;
    headers.forEach((header, index) => {
      if (!header) return;
      const value = normalizeExcelCell(row[index]);
      if (value !== "" && value !== null && value !== undefined) hasValue = true;
      item[header] = value;
    });
    if (hasValue) rows.push(item);
  });
  return rows;
}

// Robust value getter for Excel rows (handles spaces, casing, and multiple variations)
const getVal = (row: any, ...keys: string[]) => {
  if (!row) return "";
  const rowKeys = Object.keys(row);
  
  // Normalize a string for loose matching
  const normalize = (s: string) => s.trim().toLowerCase().replace(/[\s_]/g, "");
  
  for (const key of keys) {
    const target = normalize(key);
    
    // Try exact match first
    if (row[key] !== undefined) return row[key];
    
    // Try loose match
    const foundKey = rowKeys.find(rk => normalize(rk) === target);
    if (foundKey) return row[foundKey];
  }
  return "";
};

function normalizeImportStudentStatus(raw: unknown): string {
  const v = String(raw || "").trim().toLowerCase();
  if (!v || v === "physical campus" || v === "active") return "Active";
  if (v.includes("left") || v.includes("inactive")) return "Left";
  if (v.includes("graduat")) return "Graduated";
  return "Active";
}

function legacyCampusCode(raw: unknown): string {
  const id = String(raw ?? "").trim();
  return id ? `LEG-${id}` : "";
}

async function recomputeStudentOutstanding(studentId: string, tx?: tediousSql.Transaction): Promise<void> {
  const req = tx ? new sql.Request(tx) : pool.request();
  await req
    .input("studentId", studentId)
    .query(`
      UPDATE Students
      SET outstanding_fees = ISNULL((
        SELECT SUM(CASE WHEN ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END)
        FROM Fees f
        WHERE f.student_id = @studentId
          AND f.status IN ('Unpaid', 'Partially Paid', 'Overdue', 'Pending')
      ), 0)
      WHERE id = @studentId
    `);
}

type FeeAuditAction =
  | "payment"
  | "adjustment_increase"
  | "adjustment_decrease"
  | "collection_reversal"
  | "income_reversal";

interface FeeAuditLogInput {
  feeId: string;
  studentId: string;
  campusId?: string | null;
  actionType: FeeAuditAction;
  amount: number;
  previousAmount?: number;
  newAmount?: number;
  previousPaid?: number;
  newPaid?: number;
  previousBalance?: number;
  newBalance?: number;
  previousStatus?: string | null;
  newStatus?: string | null;
  reason?: string | null;
  performedBy?: string | null;
  notes?: string | null;
}

async function insertFeeAuditLog(entry: FeeAuditLogInput): Promise<void> {
  if (!pool || !pool.connected) return;
  try {
    await pool.request()
      .input("id", crypto.randomUUID())
      .input("fee_id", entry.feeId)
      .input("student_id", entry.studentId)
      .input("campus_id", entry.campusId || null)
      .input("action_type", entry.actionType)
      .input("amount", Number(entry.amount) || 0)
      .input("previous_amount", entry.previousAmount ?? null)
      .input("new_amount", entry.newAmount ?? null)
      .input("previous_paid", entry.previousPaid ?? null)
      .input("new_paid", entry.newPaid ?? null)
      .input("previous_balance", entry.previousBalance ?? null)
      .input("new_balance", entry.newBalance ?? null)
      .input("previous_status", entry.previousStatus || null)
      .input("new_status", entry.newStatus || null)
      .input("reason", entry.reason || null)
      .input("performed_by", entry.performedBy || null)
      .input("notes", entry.notes || null)
      .query(`
        INSERT INTO FeeAuditLog (
          id, fee_id, student_id, campus_id, action_type, amount,
          previous_amount, new_amount, previous_paid, new_paid,
          previous_balance, new_balance, previous_status, new_status,
          reason, performed_by, notes, performed_on
        ) VALUES (
          @id, @fee_id, @student_id, @campus_id, @action_type, @amount,
          @previous_amount, @new_amount, @previous_paid, @new_paid,
          @previous_balance, @new_balance, @previous_status, @new_status,
          @reason, @performed_by, @notes, GETDATE()
        )
      `);
  } catch (err) {
    console.warn("FeeAuditLog insert skipped:", err);
  }
}

async function recomputeOutstandingForScope(campusId: string | null): Promise<void> {
  if (!pool || !pool.connected) return;
  const req = pool.request();
  const campusFilter = campusId ? "WHERE s.campus_id = @campusId" : "";
  if (campusId) req.input("campusId", campusId);
  await req.query(`
    UPDATE s
    SET outstanding_fees = ISNULL(agg.totalOutstanding, 0)
    FROM Students s
    OUTER APPLY (
      SELECT SUM(CASE WHEN ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END) AS totalOutstanding
      FROM Fees f
      WHERE f.student_id = s.id
        AND f.status IN ('Unpaid', 'Partially Paid', 'Overdue', 'Pending')
    ) agg
    ${campusFilter}
  `);
}

let sql: typeof tediousSql = tediousSql;
let sqlDriverReady = false;

function usesLocalDbTarget(): boolean {
  const server = String(sqlConfig.server || "").toLowerCase();
  return server.includes("localdb");
}

async function initSqlDriver(): Promise<void> {
  if (sqlDriverReady) return;

  const useMsNodeSqlV8 =
    process.env.SQL_DRIVER === "msnodesqlv8" || usesLocalDbTarget();

  if (useMsNodeSqlV8) {
    if (!isWindows) {
      console.warn("⚠️ msnodesqlv8 / LocalDB requires Windows. Falling back to default driver.");
    } else {
      sql = (await import("mssql/msnodesqlv8")).default as typeof tediousSql;
      (sqlConfig as tediousSql.config & { driver?: string }).driver = "msnodesqlv8";
      delete (sqlConfig as { port?: number }).port;
      console.log("Using msnodesqlv8 driver for LocalDB / Windows Authentication");
    }
  }

  sqlDriverReady = true;
}

// SQL Server Configuration
let sqlConfig: tediousSql.config = {
  user: process.env.SQL_USER || "", // Empty for Windows Auth/Integrated Security
  password: process.env.SQL_PASSWORD || "",
  database: process.env.SQL_DATABASE || (IS_PRODUCTION ? "" : "testdb12"),
  server: process.env.SQL_SERVER || (IS_PRODUCTION ? "" : "51.79.177.9"),
  port: parseInt(process.env.SQL_PORT || "1433"),
  pool: {
    max: 30,
    min: 0,
    idleTimeoutMillis: 30000
  },
  options: {
    encrypt: parseBooleanEnv("SQL_ENCRYPT", true),
    trustServerCertificate: parseBooleanEnv("SQL_TRUST_SERVER_CERTIFICATE", true),
    trustedConnection: parseBooleanEnv("SQL_TRUSTED_CONNECTION", false),
    enableArithAbort: true
  }
};

// Check if we are on Windows for localdb support
const isWindows = process.platform === 'win32';
if (!isWindows && sqlConfig.server.toLowerCase().includes('localdb')) {
  console.warn("⚠️ WARNING: (localdb) detected on non-Windows platform. This will likely fail.");
  console.warn("Please provide a real SQL Server address in environment variables or appsettings.json.");
}

function envSqlConfigured(): boolean {
  return Boolean(
    process.env.SQL_SERVER?.trim() ||
      process.env.SQL_DATABASE?.trim() ||
      process.env.SQL_USER?.trim() ||
      process.env.SQL_PASSWORD?.trim() ||
      process.env.SQL_PORT?.trim()
  );
}

function applySqlConfigFromEnv(): void {
  if (process.env.SQL_SERVER?.trim()) sqlConfig.server = process.env.SQL_SERVER.trim();
  if (process.env.SQL_USER !== undefined) sqlConfig.user = process.env.SQL_USER;
  if (process.env.SQL_PASSWORD !== undefined) sqlConfig.password = process.env.SQL_PASSWORD;
  if (process.env.SQL_DATABASE?.trim()) sqlConfig.database = process.env.SQL_DATABASE.trim();
  if (process.env.SQL_PORT?.trim()) sqlConfig.port = parseInt(process.env.SQL_PORT, 10);
  if (process.env.SQL_TRUSTED_CONNECTION !== undefined) {
    sqlConfig.options.trustedConnection = parseBooleanEnv("SQL_TRUSTED_CONNECTION", false);
  }
  if (process.env.SQL_ENCRYPT !== undefined) {
    sqlConfig.options.encrypt = parseBooleanEnv("SQL_ENCRYPT", true);
  }
  if (process.env.SQL_TRUST_SERVER_CERTIFICATE !== undefined) {
    sqlConfig.options.trustServerCertificate = parseBooleanEnv("SQL_TRUST_SERVER_CERTIFICATE", true);
  }
}

function parseAppSettingsConnectionString(connString: string): void {
  const parts = connString.split(";");
  parts.forEach((part: string) => {
    const eq = part.indexOf("=");
    if (eq <= 0) return;
    const k = part.slice(0, eq).trim().toLowerCase();
    const v = part.slice(eq + 1).trim();
    if (!v) return;

    if (k === "server" || k === "data source" || k === "datasource") {
      if (v.includes(",")) {
        const [host, portStr] = v.split(",", 2);
        sqlConfig.server = host.trim();
        const p = parseInt(portStr.trim(), 10);
        if (!Number.isNaN(p)) sqlConfig.port = p;
      } else {
        sqlConfig.server = v;
      }
    }
    if (k === "database" || k === "initial catalog") sqlConfig.database = v;
    if (k === "user id" || k === "uid") sqlConfig.user = v;
    if (k === "password" || k === "pwd") sqlConfig.password = v;
    if (k === "encrypt") sqlConfig.options.encrypt = v.toLowerCase() === "true";
    if (k === "trustservercertificate") {
      sqlConfig.options.trustServerCertificate = v.toLowerCase() === "true";
    }
    if (k === "trusted_connection" || k === "integrated security") {
      if (v.toLowerCase() === "true" || v.toLowerCase() === "sspi") {
        sqlConfig.user = "";
        sqlConfig.password = "";
        sqlConfig.options.trustedConnection = true;
      }
    }
  });
}

// Legacy .NET appsettings — only when .env does not define SQL (or SQL_USE_APPSETTINGS=true)
const appSettingsPath = path.join(process.cwd(), "Backend", "FaizanIslamicSchool.WebApi", "appsettings.json");
const useAppSettingsSql =
  parseBooleanEnv("SQL_USE_APPSETTINGS", false) ||
  (!envSqlConfigured() && fs.existsSync(appSettingsPath));

if (useAppSettingsSql && fs.existsSync(appSettingsPath)) {
  try {
    const appSettings = JSON.parse(fs.readFileSync(appSettingsPath, "utf8"));
    const connString = appSettings?.ConnectionStrings?.DefaultConnection;
    if (connString) {
      console.log("SQL config: Backend/appsettings.json (set SQL_* in .env to override locally)");
      parseAppSettingsConnectionString(connString);
    }
  } catch (err) {
    console.error("Error parsing appsettings.json:", err);
  }
} else if (envSqlConfigured()) {
  console.log("SQL config: .env (SQL_* variables)");
} else if (fs.existsSync(appSettingsPath)) {
  console.log(
    "SQL config: built-in defaults (create .env from .env.example or set SQL_USE_APPSETTINGS=true)"
  );
}

applySqlConfigFromEnv();

function getProductionStartupErrors(): string[] {
  if (!IS_PRODUCTION) return [];

  const errors: string[] = [];
  const sqlServer = String(sqlConfig.server || "").trim();
  const sqlDatabase = String(sqlConfig.database || "").trim();
  const distIndexPath = path.join(process.cwd(), "dist", "index.html");

  if (!process.env.JWT_SECRET?.trim()) {
    errors.push("Missing JWT_SECRET.");
  }
  if (!sqlServer) {
    errors.push("Missing SQL_SERVER or production connection string host.");
  } else if (sqlServer.toLowerCase().includes("localdb")) {
    errors.push(`SQL server "${sqlServer}" uses localdb, which is not valid for production hosting.`);
  }
  if (!sqlDatabase) {
    errors.push("Missing SQL_DATABASE or production connection string database name.");
  }
  if (!fs.existsSync(distIndexPath)) {
    errors.push("Missing dist/index.html. Build the frontend before starting production.");
  }

  return errors;
}

async function testConnection() {
  try {
    console.log(`Testing connection to ${sqlConfig.server} / ${sqlConfig.database}...`);
    if (!pool) await connectToDb();
    if (!pool) throw new Error("Pool not initialized");
    const result = await pool.request().query("SELECT 1 AS connected");
    if (result.recordset[0]?.connected === 1) {
      console.log("✅ Database connection test successful!");
    }
  } catch (err) {
    console.error("❌ Database connection test failed!");
    console.error("Error details:", err instanceof Error ? err.message : String(err));
    const msg = err instanceof Error ? err.message : String(err);
    if (!IS_PRODUCTION && /login failed/i.test(msg)) {
      console.log(
        "Hint: ELOGIN = wrong user/password, or SSH tunnel targets a different SQL host than live SQL_SERVER on the VPS. Run: npm run test:sql-env"
      );
    } else {
      console.log("Note: (localdb) usually only works on Windows with SQL Server LocalDB installed.");
    }
  }
}

/** Ensure pool is ready; reconnect if closed (e.g. after testConnection used to call .close()). */
async function ensurePool(): Promise<boolean> {
  try {
    if (!pool || !pool.connected) {
      await connectToDb();
    }
    if (!pool) return false;
    await pool.request().query("SELECT 1");
    return true;
  } catch (err) {
    console.error("Database unavailable:", err instanceof Error ? err.message : String(err));
    return false;
  }
}


// Mapping between API collection names and SQL Table names
const TABLE_MAP: Record<string, string> = {
  students: "Students",
  campuses: "Campuses",
  classes: "Classes",
  feevouchers: "Fees",
  fees: "Fees",
  transactions: "Transactions",
  feestructures: "FeeStructures",
  "fee-settings": "FeeSettings",
  "quickpay-config": "QuickPayConfig",
  "attendance": "Attendance",
  "expenses": "Expenses",
  staff: "Staff",
  inventory: "Inventory",
};

// Mapping between camelCase (JSON/Frontend) and snake_case (SQL DB)
const COLUMN_MAP: Record<string, string> = {
  // Students
  rollNumber: "admission_no",
  studentCode: "registration_no",
  serialNo: "gr_no",
  firstName: "student_name",
  fatherName: "father_name",
  cnicBForm: "father_cnic",
  contactNumber: "father_mobile",
  dateOfBirth: "dob",
  admissionDate: "admission_date",
  campusId: "campus_id",
  classId: "class_id",
  session: "batch_no",
  outstandingFees: "outstanding_fees",
  profileImage: "profile_image",
  applicantName: "applicant_name",
  previousSchool: "previous_school",
  appliedOn: "applied_on",
  referralSource: "referral_source",
  testMarks: "test_marks",
  reviewedBy: "reviewed_by",
  reviewedOn: "reviewed_on",
  // Fees
  studentId: "student_id",
  transactionRef: "transaction_ref",
  paymentMethod: "payment_method",
  paymentDate: "payment_date",
  dueDate: "due_date",
  validityDate: "validity_date",
  feeType: "fee_type",
  paidAmount: "paid_amount",
  discountAmount: "discount_amount",
  fineAmount: "fine_amount",
  balanceAmount: "balance_amount",
  paymentHistory: "payment_history",
  tuitionFee: "tuition_fee",
  admissionFee: "admission_fee",
  registrationFee: "registration_fee",
  examFee: "exam_fee",
  transportFee: "transport_fee",
  miscFee: "misc_fee",
  arrears: "arrears",
  // Settings
  monthlyFee: "monthly_fee",
  securityFee: "security_fee",
  lastUpdated: "last_updated",
  // Campuses
  campusName: "campus_name",
  campusCode: "campus_code",
  // Classes
  className: "class_name",
  sectionName: "section_name",
  // QuickPay Config
  merchantId: "merchant_id",
  apiKey: "api_key",
  callbackUrl: "callback_url",
  isEnabled: "isEnabled",
  mode: "mode",
  bpsUsername: "bps_username",
  bpsPassword: "bps_password",
  consumerPrefix: "consumer_prefix",
  kuickpayCustomerCharge: "kuickpay_customer_charge",
  nextConsumerSeq: "next_consumer_seq",
  kuickpayConsumerNumber: "kuickpay_consumer_number",
  // Attendance
  recordedBy: "recorded_by",
  // Expenses
  createdAt: "created_at",
  // Exams
  examType: "exam_type",
  examDate: "exam_date",
  totalMarks: "total_marks",
  obtainedMarks: "obtained_marks",
  recordedOn: "recorded_on",
  examId: "exam_id",
  // Inventory — DB columns are camelCase (itemName, minThreshold, itSpecs)
  // Transactions
  transactionDate: "transaction_date",
  voucherId: "voucher_id",
  responseLog: "response_log"
};

const mapToDbColumn = (key: string) => COLUMN_MAP[key] || key;
const mapToResponseKey = (key: string) => {
  const entry = Object.entries(COLUMN_MAP).find(([_, val]) => val === key);
  return entry ? entry[0] : key;
};

/** Allowed JSON keys per table for generic POST (prevents arbitrary column writes). */
const TABLE_INSERT_WHITELIST: Record<string, Set<string>> = {
  Expenses: new Set(["id", "title", "amount", "category", "description", "date", "recordedBy", "campusId"]),
  Attendance: new Set(["id", "studentId", "date", "status", "recordedBy", "campusId", "classId"]),
  Transactions: new Set([
    "id", "studentId", "voucherId", "amount", "status", "transactionDate",
    "paymentMethod", "transactionRef", "responseLog",
  ]),
  QuickPayConfig: new Set([
    "id", "merchantId", "apiKey", "callbackUrl", "isEnabled", "mode",
    "bpsUsername", "bpsPassword", "consumerPrefix", "nextConsumerSeq", "kuickpayCustomerCharge",
  ]),
  FeeStructures: new Set([
    "id", "campusId", "classId", "tuitionFee", "admissionFee", "examFee", "transportFee", "miscFee",
  ]),
  Staff: new Set([
    "id", "fullName", "cnic", "qualification", "salary", "joiningDate", "campusId", "role", "email", "isActive", "profileImage",
  ]),
  Inventory: new Set([
    "id", "itemName", "category", "quantity", "unit", "minThreshold", "itSpecs",
  ]),
};

let pool: tediousSql.ConnectionPool;

async function ensureAdmissionExtendedSchema(pool: tediousSql.ConnectionPool): Promise<void> {
  await pool.request().query(`
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'tracking_no')
      ALTER TABLE AdmissionApplications ADD tracking_no NVARCHAR(30);
    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'student_bform')
      ALTER TABLE AdmissionApplications ADD student_bform NVARCHAR(50);
  `);

  await pool.request().query(`
    IF OBJECT_ID('AdmissionDocuments', 'U') IS NULL
    BEGIN
      CREATE TABLE AdmissionDocuments (
        id NVARCHAR(50) PRIMARY KEY,
        application_id NVARCHAR(50) NOT NULL,
        doc_type NVARCHAR(50) NOT NULL,
        file_name NVARCHAR(255),
        file_url NVARCHAR(500) NOT NULL,
        uploaded_by NVARCHAR(255),
        uploaded_on DATETIME DEFAULT GETDATE()
      );
    END
  `);

  await pool.request().query(`
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_AdmissionDocuments_application' AND object_id = OBJECT_ID('AdmissionDocuments'))
      CREATE INDEX IX_AdmissionDocuments_application ON AdmissionDocuments(application_id);
  `);

  await pool.request().query(`
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_AdmissionApplications_tracking_no' AND object_id = OBJECT_ID('AdmissionApplications'))
      AND EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'tracking_no')
    BEGIN
      EXEC('CREATE UNIQUE INDEX UX_AdmissionApplications_tracking_no ON AdmissionApplications(tracking_no) WHERE tracking_no IS NOT NULL');
    END
  `);
}

/** Temporary: skip the startup DDL that checks and patches tables. Turn back on when schema changes need to be applied. */
const STARTUP_SCHEMA_VERIFY = false;

async function connectToDb() {
  try {
    await initSqlDriver();

    if (!sqlConfig.server) {
      console.warn("⚠️ Database server is not configured.");
    } else if (usesLocalDbTarget() && !isWindows) {
      console.warn("⚠️ (localdb) was configured on a non-Windows host. Connection will likely fail.");
    }
    
    pool = await sql.connect(sqlConfig);
    console.log("✅ Connected to MSSQL successfully");

    if (!STARTUP_SCHEMA_VERIFY) {
      console.log("Startup database schema verify is off.");
    }

    if (STARTUP_SCHEMA_VERIFY) {
    try {
      await ensureAdmissionExtendedSchema(pool);
    } catch (admissionSchemaEarlyErr) {
      console.error("Error applying admission extended schema (early):", admissionSchemaEarlyErr);
    }
    }

    // Ensure outstanding_fees column exists in Students table
    if (STARTUP_SCHEMA_VERIFY) {
    try {
      await pool.request().query(`
        IF NOT EXISTS (
          SELECT * FROM sys.columns 
          WHERE object_id = OBJECT_ID('Students') AND name = 'outstanding_fees'
        )
        BEGIN
          IF EXISTS (
            SELECT * FROM sys.columns 
            WHERE object_id = OBJECT_ID('Students') AND name = 'outstandingFees'
          )
          BEGIN
            EXEC sp_rename 'Students.outstandingFees', 'outstanding_fees', 'COLUMN';
          END
          ELSE
          BEGIN
            ALTER TABLE Students ADD outstanding_fees DECIMAL(18, 2) DEFAULT 0;
          END
        END

        IF OBJECT_ID('Transactions', 'U') IS NOT NULL
        BEGIN
          PRINT 'Transactions table exists'
        END
        ELSE
        BEGIN
          CREATE TABLE Transactions (
            id NVARCHAR(50) PRIMARY KEY,
            student_id NVARCHAR(50) NOT NULL,
            voucher_id NVARCHAR(50),
            amount DECIMAL(18, 2) NOT NULL,
            status NVARCHAR(20) DEFAULT 'Pending',
            transaction_date DATETIME DEFAULT GETDATE(),
            response_log NVARCHAR(MAX)
          );
        END

        IF OBJECT_ID('FeeSettings', 'U') IS NOT NULL
        BEGIN
          PRINT 'FeeSettings table exists'
        END
        ELSE
        BEGIN
          CREATE TABLE FeeSettings (
            id NVARCHAR(50) PRIMARY KEY,
            class_id NVARCHAR(50) NOT NULL,
            monthly_fee DECIMAL(18, 2) DEFAULT 0,
            admission_fee DECIMAL(18, 2) DEFAULT 0,
            security_fee DECIMAL(18, 2) DEFAULT 0,
            exam_fee DECIMAL(18, 2) DEFAULT 0,
            transport_fee DECIMAL(18, 2) DEFAULT 0,
            misc_fee DECIMAL(18, 2) DEFAULT 0,
            last_updated DATETIME DEFAULT GETDATE()
          );
        END

        -- Ensure extra columns for FeeSettings if it exists
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeSettings') AND name = 'exam_fee')
          ALTER TABLE FeeSettings ADD exam_fee DECIMAL(18, 2) DEFAULT 0;
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeSettings') AND name = 'transport_fee')
          ALTER TABLE FeeSettings ADD transport_fee DECIMAL(18, 2) DEFAULT 0;
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeSettings') AND name = 'misc_fee')
          ALTER TABLE FeeSettings ADD misc_fee DECIMAL(18, 2) DEFAULT 0;
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeSettings') AND name = 'registration_fee')
          ALTER TABLE FeeSettings ADD registration_fee DECIMAL(18, 2) DEFAULT 0;
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeSettings') AND name = 'summer_camp_fee')
          ALTER TABLE FeeSettings ADD summer_camp_fee DECIMAL(18, 2) DEFAULT 0;
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeSettings') AND name = 'id_card_fee')
          ALTER TABLE FeeSettings ADD id_card_fee DECIMAL(18, 2) DEFAULT 0;
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeSettings') AND name = 'trip_fee')
          ALTER TABLE FeeSettings ADD trip_fee DECIMAL(18, 2) DEFAULT 0;

        IF OBJECT_ID('CampusNameHistory', 'U') IS NULL
        BEGIN
          CREATE TABLE CampusNameHistory (
            id NVARCHAR(50) PRIMARY KEY,
            campus_id NVARCHAR(50) NOT NULL,
            old_name NVARCHAR(200) NOT NULL,
            new_name NVARCHAR(200) NOT NULL,
            changed_on DATETIME DEFAULT GETDATE(),
            changed_by NVARCHAR(100)
          );
        END

        IF OBJECT_ID('ExamAttendance', 'U') IS NULL
        BEGIN
          CREATE TABLE ExamAttendance (
            id NVARCHAR(50) PRIMARY KEY,
            exam_id NVARCHAR(50) NOT NULL,
            person_type NVARCHAR(20) NOT NULL,
            person_id NVARCHAR(50) NOT NULL,
            status NVARCHAR(20) NOT NULL,
            recorded_by NVARCHAR(100),
            recorded_on DATETIME DEFAULT GETDATE()
          );
        END

        -- Ensure breakdown columns exist in Fees table
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'tuition_fee')
        ALTER TABLE Fees ADD tuition_fee DECIMAL(18, 2) DEFAULT 0;
        
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'admission_fee')
        ALTER TABLE Fees ADD admission_fee DECIMAL(18, 2) DEFAULT 0;
        
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'exam_fee')
        ALTER TABLE Fees ADD exam_fee DECIMAL(18, 2) DEFAULT 0;
        
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'transport_fee')
        ALTER TABLE Fees ADD transport_fee DECIMAL(18, 2) DEFAULT 0;
        
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'misc_fee')
        ALTER TABLE Fees ADD misc_fee DECIMAL(18, 2) DEFAULT 0;
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'registration_fee')
        ALTER TABLE Fees ADD registration_fee DECIMAL(18, 2) DEFAULT 0;
        
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'arrears')
        ALTER TABLE Fees ADD arrears DECIMAL(18, 2) DEFAULT 0;

        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'paid_amount')
        ALTER TABLE Fees ADD paid_amount DECIMAL(18, 2) DEFAULT 0;

        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'discount_amount')
        ALTER TABLE Fees ADD discount_amount DECIMAL(18, 2) DEFAULT 0;

        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'fine_amount')
        ALTER TABLE Fees ADD fine_amount DECIMAL(18, 2) DEFAULT 0;

        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'balance_amount')
        ALTER TABLE Fees ADD balance_amount DECIMAL(18, 2) DEFAULT 0;

        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'payment_history')
        ALTER TABLE Fees ADD payment_history NVARCHAR(MAX);

        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'fee_type')
        BEGIN
          ALTER TABLE Fees ADD fee_type NVARCHAR(20) DEFAULT 'Monthly';
        END
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'campus_name_snapshot')
          ALTER TABLE Fees ADD campus_name_snapshot NVARCHAR(200);
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'months_label')
          ALTER TABLE Fees ADD months_label NVARCHAR(100);
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'security_fee')
          ALTER TABLE Fees ADD security_fee DECIMAL(18, 2) DEFAULT 0;
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'summer_camp_fee')
          ALTER TABLE Fees ADD summer_camp_fee DECIMAL(18, 2) DEFAULT 0;
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'id_card_fee')
          ALTER TABLE Fees ADD id_card_fee DECIMAL(18, 2) DEFAULT 0;
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'trip_fee')
          ALTER TABLE Fees ADD trip_fee DECIMAL(18, 2) DEFAULT 0;
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'validity_date')
          ALTER TABLE Fees ADD validity_date DATE;
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'kuickpay_consumer_number')
          ALTER TABLE Fees ADD kuickpay_consumer_number NVARCHAR(18) NULL;

        IF OBJECT_ID('QuickPayConfig', 'U') IS NULL
        BEGIN
          CREATE TABLE QuickPayConfig (
            id NVARCHAR(50) PRIMARY KEY,
            merchant_id NVARCHAR(100),
            api_key NVARCHAR(255),
            callback_url NVARCHAR(500),
            mode NVARCHAR(20) DEFAULT 'Sandbox',
            isEnabled BIT DEFAULT 0,
            bps_username NVARCHAR(50),
            bps_password NVARCHAR(100),
            consumer_prefix NVARCHAR(5) DEFAULT '01520',
            next_consumer_seq BIGINT DEFAULT 1
          );
        END
        ELSE
        BEGIN
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('QuickPayConfig') AND name = 'bps_username')
            ALTER TABLE QuickPayConfig ADD bps_username NVARCHAR(50) NULL;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('QuickPayConfig') AND name = 'bps_password')
            ALTER TABLE QuickPayConfig ADD bps_password NVARCHAR(100) NULL;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('QuickPayConfig') AND name = 'consumer_prefix')
            ALTER TABLE QuickPayConfig ADD consumer_prefix NVARCHAR(5) NULL;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('QuickPayConfig') AND name = 'next_consumer_seq')
            ALTER TABLE QuickPayConfig ADD next_consumer_seq BIGINT DEFAULT 1;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('QuickPayConfig') AND name = 'kuickpay_customer_charge')
            ALTER TABLE QuickPayConfig ADD kuickpay_customer_charge DECIMAL(18, 2) DEFAULT 0;
        END

        IF OBJECT_ID('KuickpayPaymentLog', 'U') IS NULL
        BEGIN
          CREATE TABLE KuickpayPaymentLog (
            id NVARCHAR(50) PRIMARY KEY,
            fee_id NVARCHAR(50) NOT NULL,
            student_id NVARCHAR(50) NOT NULL,
            consumer_number NVARCHAR(18) NOT NULL,
            tran_auth_id NVARCHAR(6) NOT NULL,
            amount DECIMAL(18, 2) NOT NULL,
            tran_date NVARCHAR(8) NOT NULL,
            tran_time NVARCHAR(6) NULL,
            bank_mnemonic NVARCHAR(20) NULL,
            reserved NVARCHAR(200) NULL,
            created_at DATETIME DEFAULT GETDATE()
          );
          CREATE INDEX IX_KuickpayPaymentLog_consumer_auth ON KuickpayPaymentLog(consumer_number, tran_auth_id, tran_date);
        END

        -- Migration: Populate paid_amount for already paid vouchers to fix analytics
        UPDATE Fees SET paid_amount = amount + ISNULL(arrears, 0) 
        WHERE (paid_amount IS NULL OR paid_amount = 0)
          AND status = 'Paid'
          AND ISNULL(payment_method, '') NOT IN ('Carried Forward', 'System Adjustment');

        -- Migration: Populate balance_amount for unpaid vouchers
        UPDATE Fees SET balance_amount = amount + ISNULL(arrears, 0)
        WHERE (balance_amount IS NULL OR balance_amount = 0) AND status = 'Unpaid';

        IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_Students_admission_no' AND object_id = OBJECT_ID('Students'))
          CREATE UNIQUE INDEX UX_Students_admission_no ON Students(admission_no);

        -- Stabilization indexes for fee workflows
        IF NOT EXISTS (
          SELECT 1 FROM sys.indexes
          WHERE name = 'IX_Fees_student_year_month_status'
            AND object_id = OBJECT_ID('Fees')
        )
          CREATE INDEX IX_Fees_student_year_month_status ON Fees(student_id, year, month, status);

        IF NOT EXISTS (
          SELECT 1 FROM sys.indexes
          WHERE name = 'IX_Students_campus_class_status'
            AND object_id = OBJECT_ID('Students')
        )
          CREATE INDEX IX_Students_campus_class_status ON Students(campus_id, class_id, status);

        IF NOT EXISTS (
          SELECT 1 FROM sys.indexes
          WHERE name = 'UX_FeeStructures_class_id'
            AND object_id = OBJECT_ID('FeeStructures')
        )
          AND NOT EXISTS (
            SELECT class_id
            FROM FeeStructures
            WHERE class_id IS NOT NULL
            GROUP BY class_id
            HAVING COUNT(*) > 1
          )
          CREATE UNIQUE INDEX UX_FeeStructures_class_id ON FeeStructures(class_id)
            WHERE class_id IS NOT NULL;

        IF NOT EXISTS (
          SELECT 1 FROM sys.indexes
          WHERE name = 'UX_Fees_monthly_admission_student_month_year'
            AND object_id = OBJECT_ID('Fees')
        )
          AND NOT EXISTS (
            SELECT student_id, month, year, fee_type
            FROM Fees
            WHERE fee_type IN ('Monthly', 'Admission')
            GROUP BY student_id, month, year, fee_type
            HAVING COUNT(*) > 1
          )
          CREATE UNIQUE INDEX UX_Fees_monthly_admission_student_month_year
            ON Fees(student_id, month, year, fee_type)
            WHERE fee_type IN ('Monthly', 'Admission');

        -- Kuickpay: same tran_auth_id may appear on different consumer numbers — drop global unique on transaction_ref
        IF EXISTS (
          SELECT 1 FROM sys.indexes
          WHERE name = 'UX_Fees_transaction_ref' AND object_id = OBJECT_ID('Fees')
        )
          DROP INDEX UX_Fees_transaction_ref ON Fees;

        IF NOT EXISTS (
          SELECT 1 FROM sys.indexes
          WHERE name = 'UX_Fees_kuickpay_consumer_transaction_ref'
            AND object_id = OBJECT_ID('Fees')
        )
          AND EXISTS (
            SELECT 1 FROM sys.columns
            WHERE object_id = OBJECT_ID('Fees') AND name = 'kuickpay_consumer_number'
          )
          CREATE UNIQUE INDEX UX_Fees_kuickpay_consumer_transaction_ref
            ON Fees(kuickpay_consumer_number, transaction_ref)
            WHERE kuickpay_consumer_number IS NOT NULL
              AND transaction_ref IS NOT NULL AND transaction_ref <> '';

        -- Campus code column (UI collects it; older schemas aliased campus_name as the code)
        IF OBJECT_ID('Campuses', 'U') IS NOT NULL AND NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Campuses') AND name = 'campus_code')
          ALTER TABLE Campuses ADD campus_code NVARCHAR(50);

        -- Users: legacy DBs used campus_id; app expects camelCase campusId
        IF OBJECT_ID('Users', 'U') IS NOT NULL
        BEGIN
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Users') AND name = 'campusId')
             AND EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Users') AND name = 'campus_id')
            EXEC sp_rename 'Users.campus_id', 'campusId', 'COLUMN';
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Users') AND name = 'campusId')
            ALTER TABLE Users ADD campusId NVARCHAR(50);
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Users') AND name = 'uid')
            ALTER TABLE Users ADD uid NVARCHAR(255);
        END

        -- Staff: same campus column naming
        IF OBJECT_ID('Staff', 'U') IS NOT NULL
        BEGIN
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Staff') AND name = 'campusId')
             AND EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Staff') AND name = 'campus_id')
            EXEC sp_rename 'Staff.campus_id', 'campusId', 'COLUMN';
        END

        -- Transactions: columns the API/QuickPay callback insert
        IF OBJECT_ID('Transactions', 'U') IS NOT NULL
        BEGIN
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Transactions') AND name = 'transaction_ref')
            ALTER TABLE Transactions ADD transaction_ref NVARCHAR(255);
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Transactions') AND name = 'payment_method')
            ALTER TABLE Transactions ADD payment_method NVARCHAR(50);
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Transactions') AND name = 'voucher_id')
            ALTER TABLE Transactions ADD voucher_id NVARCHAR(50);
        END

        -- Expenses (dashboard KPIs and Expenses page)
        IF OBJECT_ID('Expenses', 'U') IS NULL
        BEGIN
          CREATE TABLE Expenses (
            id NVARCHAR(50) PRIMARY KEY,
            title NVARCHAR(255) NOT NULL,
            category NVARCHAR(50) NOT NULL,
            amount DECIMAL(18, 2) NOT NULL,
            date DATE NOT NULL,
            recorded_by NVARCHAR(50),
            description NVARCHAR(MAX),
            campus_id NVARCHAR(50),
            created_at DATETIME DEFAULT GETDATE()
          );
        END
        ELSE
        BEGIN
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Expenses') AND name = 'title')
            ALTER TABLE Expenses ADD title NVARCHAR(255) NULL;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Expenses') AND name = 'campus_id')
            ALTER TABLE Expenses ADD campus_id NVARCHAR(50);
        END

        -- FeeAuditLog: adjustments, collection/income reversals, payment updates
        IF OBJECT_ID('FeeAuditLog', 'U') IS NULL
        BEGIN
          CREATE TABLE FeeAuditLog (
            id NVARCHAR(50) PRIMARY KEY,
            fee_id NVARCHAR(50) NOT NULL,
            student_id NVARCHAR(50) NOT NULL,
            campus_id NVARCHAR(50) NULL,
            action_type NVARCHAR(40) NOT NULL,
            amount DECIMAL(18, 2) NOT NULL DEFAULT 0,
            previous_amount DECIMAL(18, 2) NULL,
            new_amount DECIMAL(18, 2) NULL,
            previous_paid DECIMAL(18, 2) NULL,
            new_paid DECIMAL(18, 2) NULL,
            previous_balance DECIMAL(18, 2) NULL,
            new_balance DECIMAL(18, 2) NULL,
            previous_status NVARCHAR(40) NULL,
            new_status NVARCHAR(40) NULL,
            reason NVARCHAR(500) NULL,
            performed_by NVARCHAR(100) NULL,
            notes NVARCHAR(MAX) NULL,
            performed_on DATETIME NOT NULL DEFAULT GETDATE()
          );
          CREATE INDEX IX_FeeAuditLog_performed_on ON FeeAuditLog(performed_on DESC);
          CREATE INDEX IX_FeeAuditLog_student ON FeeAuditLog(student_id, performed_on DESC);
          CREATE INDEX IX_FeeAuditLog_action ON FeeAuditLog(action_type, performed_on DESC);
          CREATE INDEX IX_FeeAuditLog_campus ON FeeAuditLog(campus_id, performed_on DESC);
        END

        -- Attendance (daily class attendance page and student portal summary)
        IF OBJECT_ID('Attendance', 'U') IS NULL
        BEGIN
          CREATE TABLE Attendance (
            id NVARCHAR(50) PRIMARY KEY,
            student_id NVARCHAR(50) NOT NULL,
            class_id NVARCHAR(50),
            date DATE NOT NULL,
            status NVARCHAR(20) NOT NULL,
            recorded_by NVARCHAR(50),
            created_at DATETIME DEFAULT GETDATE()
          );
        END
        ELSE
        BEGIN
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Attendance') AND name = 'class_id')
            ALTER TABLE Attendance ADD class_id NVARCHAR(50);
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Attendance') AND name = 'created_at')
            ALTER TABLE Attendance ADD created_at DATETIME DEFAULT GETDATE();
        END

        IF OBJECT_ID('Attendance', 'U') IS NOT NULL
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM sys.indexes
            WHERE name = 'IX_Attendance_student_date'
              AND object_id = OBJECT_ID('Attendance')
          )
            CREATE INDEX IX_Attendance_student_date ON Attendance(student_id, date);

          IF NOT EXISTS (
            SELECT 1 FROM sys.indexes
            WHERE name = 'IX_Attendance_class_date'
              AND object_id = OBJECT_ID('Attendance')
          )
            CREATE INDEX IX_Attendance_class_date ON Attendance(class_id, date);
        END

        -- FeeStructures: used by the Fee Structures tab and seed script
        IF OBJECT_ID('FeeStructures', 'U') IS NULL
        BEGIN
          CREATE TABLE FeeStructures (
            id NVARCHAR(50) PRIMARY KEY,
            campus_id NVARCHAR(50),
            class_id NVARCHAR(50),
            session NVARCHAR(20),
            tuition_fee DECIMAL(18, 2) DEFAULT 0,
            admission_fee DECIMAL(18, 2) DEFAULT 0,
            exam_fee DECIMAL(18, 2) DEFAULT 0,
            transport_fee DECIMAL(18, 2) DEFAULT 0,
            misc_fee DECIMAL(18, 2) DEFAULT 0,
            security_fee DECIMAL(18, 2) DEFAULT 0,
            summer_camp_fee DECIMAL(18, 2) DEFAULT 0,
            id_card_fee DECIMAL(18, 2) DEFAULT 0,
            trip_fee DECIMAL(18, 2) DEFAULT 0,
            last_updated DATETIME DEFAULT GETDATE()
          );
        END
        ELSE
        BEGIN
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'session')
            ALTER TABLE FeeStructures ADD session NVARCHAR(20);
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'security_fee')
            ALTER TABLE FeeStructures ADD security_fee DECIMAL(18, 2) DEFAULT 0;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'registration_fee')
            ALTER TABLE FeeStructures ADD registration_fee DECIMAL(18, 2) DEFAULT 0;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'summer_camp_fee')
            ALTER TABLE FeeStructures ADD summer_camp_fee DECIMAL(18, 2) DEFAULT 0;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'id_card_fee')
            ALTER TABLE FeeStructures ADD id_card_fee DECIMAL(18, 2) DEFAULT 0;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'trip_fee')
            ALTER TABLE FeeStructures ADD trip_fee DECIMAL(18, 2) DEFAULT 0;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'last_updated')
            ALTER TABLE FeeStructures ADD last_updated DATETIME DEFAULT GETDATE();
        END

        IF OBJECT_ID('Staff', 'U') IS NULL
        BEGIN
          CREATE TABLE Staff (
            id NVARCHAR(50) PRIMARY KEY,
            fullName NVARCHAR(255) NOT NULL,
            cnic NVARCHAR(50) NOT NULL,
            qualification NVARCHAR(255),
            salary DECIMAL(18, 2),
            joiningDate DATE,
            campusId NVARCHAR(50) NOT NULL,
            role NVARCHAR(50) NOT NULL,
            email NVARCHAR(255),
            isActive BIT DEFAULT 1,
            profileImage NVARCHAR(MAX)
          );
        END

        IF OBJECT_ID('Inventory', 'U') IS NULL
        BEGIN
          CREATE TABLE Inventory (
            id NVARCHAR(50) PRIMARY KEY,
            itemName NVARCHAR(255) NOT NULL,
            category NVARCHAR(100),
            quantity INT DEFAULT 0,
            unit NVARCHAR(50),
            minThreshold INT DEFAULT 0,
            itSpecs NVARCHAR(MAX) NULL,
            lastUpdated DATETIME DEFAULT GETDATE()
          );
        END
        ELSE
        BEGIN
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Inventory') AND name = 'itSpecs')
            ALTER TABLE Inventory ADD itSpecs NVARCHAR(MAX) NULL;
        END

        IF OBJECT_ID('Exams', 'U') IS NULL
        BEGIN
          CREATE TABLE Exams (
            id NVARCHAR(50) PRIMARY KEY,
            title NVARCHAR(255) NOT NULL,
            exam_type NVARCHAR(50) DEFAULT 'Monthly',
            class_id NVARCHAR(50) NOT NULL,
            campus_id NVARCHAR(50) NOT NULL,
            region NVARCHAR(100) NULL,
            exam_date DATE,
            total_marks DECIMAL(18, 2) DEFAULT 100,
            status NVARCHAR(20) NULL,
            academic_session NVARCHAR(20) NULL,
            weight_percent DECIMAL(5, 2) NULL,
            created_on DATETIME DEFAULT GETDATE()
          );
        END
        ELSE
        BEGIN
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Exams') AND name = 'region')
            ALTER TABLE Exams ADD region NVARCHAR(100) NULL;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Exams') AND name = 'status')
            ALTER TABLE Exams ADD status NVARCHAR(20) NULL;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Exams') AND name = 'academic_session')
            ALTER TABLE Exams ADD academic_session NVARCHAR(20) NULL;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Exams') AND name = 'weight_percent')
            ALTER TABLE Exams ADD weight_percent DECIMAL(5, 2) NULL;
        END

        IF OBJECT_ID('ExamResults', 'U') IS NULL
        BEGIN
          CREATE TABLE ExamResults (
            id NVARCHAR(50) PRIMARY KEY,
            exam_id NVARCHAR(50) NOT NULL,
            student_id NVARCHAR(50) NOT NULL,
            obtained_marks DECIMAL(18, 2) DEFAULT 0,
            grade NVARCHAR(10),
            remarks NVARCHAR(255),
            result_status NVARCHAR(20) NULL,
            held_reason NVARCHAR(120) NULL,
            recorded_on DATETIME DEFAULT GETDATE()
          );
        END
        ELSE
        BEGIN
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('ExamResults') AND name = 'result_status')
            ALTER TABLE ExamResults ADD result_status NVARCHAR(20) NULL;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('ExamResults') AND name = 'held_reason')
            ALTER TABLE ExamResults ADD held_reason NVARCHAR(120) NULL;
        END

        IF OBJECT_ID('ExamSubjects', 'U') IS NULL
        BEGIN
          CREATE TABLE ExamSubjects (
            id NVARCHAR(50) PRIMARY KEY,
            exam_id NVARCHAR(50) NOT NULL,
            subject_name NVARCHAR(100) NOT NULL,
            total_marks DECIMAL(18, 2) DEFAULT 100,
            passing_marks DECIMAL(18, 2) DEFAULT 33,
            sort_order INT DEFAULT 0,
            exam_date DATE NULL,
            start_time NVARCHAR(8) NULL,
            component NVARCHAR(20) NULL,
            grading_mode NVARCHAR(20) NULL,
            CONSTRAINT FK_ExamSubjects_Exams FOREIGN KEY (exam_id) REFERENCES Exams(id)
          );
          CREATE INDEX IX_ExamSubjects_exam ON ExamSubjects(exam_id, sort_order);
        END
        ELSE
        BEGIN
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('ExamSubjects') AND name = 'exam_date')
            ALTER TABLE ExamSubjects ADD exam_date DATE NULL;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('ExamSubjects') AND name = 'start_time')
            ALTER TABLE ExamSubjects ADD start_time NVARCHAR(8) NULL;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('ExamSubjects') AND name = 'component')
            ALTER TABLE ExamSubjects ADD component NVARCHAR(20) NULL;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('ExamSubjects') AND name = 'grading_mode')
            ALTER TABLE ExamSubjects ADD grading_mode NVARCHAR(20) NULL;
        END

        IF OBJECT_ID('ExamSubjectMarks', 'U') IS NULL
        BEGIN
          CREATE TABLE ExamSubjectMarks (
            id NVARCHAR(50) PRIMARY KEY,
            exam_id NVARCHAR(50) NOT NULL,
            subject_id NVARCHAR(50) NOT NULL,
            student_id NVARCHAR(50) NOT NULL,
            obtained_marks DECIMAL(18, 2) DEFAULT 0,
            grade NVARCHAR(10) NULL,
            recorded_on DATETIME DEFAULT GETDATE(),
            CONSTRAINT FK_ExamSubjectMarks_Exams FOREIGN KEY (exam_id) REFERENCES Exams(id),
            CONSTRAINT FK_ExamSubjectMarks_Subjects FOREIGN KEY (subject_id) REFERENCES ExamSubjects(id),
            CONSTRAINT FK_ExamSubjectMarks_Students FOREIGN KEY (student_id) REFERENCES Students(id),
            CONSTRAINT UX_ExamSubjectMarks UNIQUE (exam_id, subject_id, student_id)
          );
        END

        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Students') AND name = 'profile_image')
          ALTER TABLE Students ADD profile_image NVARCHAR(MAX);

        IF OBJECT_ID('AdmissionApplications', 'U') IS NULL
        BEGIN
          CREATE TABLE AdmissionApplications (
            id NVARCHAR(50) PRIMARY KEY,
            campus_id NVARCHAR(50) NOT NULL,
            class_id NVARCHAR(50),
            applicant_name NVARCHAR(255) NOT NULL,
            father_name NVARCHAR(255),
            father_cnic NVARCHAR(50),
            date_of_birth DATE,
            gender NVARCHAR(20),
            contact_number NVARCHAR(50),
            address NVARCHAR(MAX),
            previous_school NVARCHAR(255),
            applied_on DATETIME DEFAULT GETDATE(),
            status NVARCHAR(30) DEFAULT 'Pending',
            test_marks DECIMAL(18, 2),
            remarks NVARCHAR(MAX),
            reviewed_by NVARCHAR(255),
            reviewed_on DATETIME,
            student_id NVARCHAR(50),
            interview_at DATETIME,
            interview_sms_sent BIT DEFAULT 0,
            interview_sms_sent_on DATETIME,
            linked_student_id NVARCHAR(50),
            review_match_type NVARCHAR(30),
            review_snapshot NVARCHAR(MAX),
            waive_admission_fee BIT DEFAULT 0,
            fee_discount_amount DECIMAL(18, 2) DEFAULT 0,
            fee_discount_percent DECIMAL(5, 2) DEFAULT 0,
            sibling_discount_percent DECIMAL(5, 2) DEFAULT 0,
            included_fee_heads NVARCHAR(MAX),
            rejection_reason NVARCHAR(100),
            tracking_no NVARCHAR(30),
            student_bform NVARCHAR(50)
          );
        END
        ELSE
        BEGIN
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'interview_at')
            ALTER TABLE AdmissionApplications ADD interview_at DATETIME;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'interview_sms_sent')
            ALTER TABLE AdmissionApplications ADD interview_sms_sent BIT DEFAULT 0;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'interview_sms_sent_on')
            ALTER TABLE AdmissionApplications ADD interview_sms_sent_on DATETIME;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'father_cnic')
            ALTER TABLE AdmissionApplications ADD father_cnic NVARCHAR(50);
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'linked_student_id')
            ALTER TABLE AdmissionApplications ADD linked_student_id NVARCHAR(50);
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'review_match_type')
            ALTER TABLE AdmissionApplications ADD review_match_type NVARCHAR(30);
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'review_snapshot')
            ALTER TABLE AdmissionApplications ADD review_snapshot NVARCHAR(MAX);
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'waive_admission_fee')
            ALTER TABLE AdmissionApplications ADD waive_admission_fee BIT DEFAULT 0;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'fee_discount_amount')
            ALTER TABLE AdmissionApplications ADD fee_discount_amount DECIMAL(18, 2) DEFAULT 0;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'fee_discount_percent')
            ALTER TABLE AdmissionApplications ADD fee_discount_percent DECIMAL(5, 2) DEFAULT 0;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'sibling_discount_percent')
            ALTER TABLE AdmissionApplications ADD sibling_discount_percent DECIMAL(5, 2) DEFAULT 0;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'included_fee_heads')
            ALTER TABLE AdmissionApplications ADD included_fee_heads NVARCHAR(MAX) NULL;
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'rejection_reason')
            ALTER TABLE AdmissionApplications ADD rejection_reason NVARCHAR(100);
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'referral_source')
            ALTER TABLE AdmissionApplications ADD referral_source NVARCHAR(50);
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'tracking_no')
            ALTER TABLE AdmissionApplications ADD tracking_no NVARCHAR(30);
          IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('AdmissionApplications') AND name = 'student_bform')
            ALTER TABLE AdmissionApplications ADD student_bform NVARCHAR(50);
        END

        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Campuses') AND name = 'sibling_discount_2nd')
          ALTER TABLE Campuses ADD sibling_discount_2nd DECIMAL(5, 2) DEFAULT 10;
        IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Campuses') AND name = 'sibling_discount_3rd')
          ALTER TABLE Campuses ADD sibling_discount_3rd DECIMAL(5, 2) DEFAULT 15;

        IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Students_father_cnic' AND object_id = OBJECT_ID('Students'))
          CREATE INDEX IX_Students_father_cnic ON Students(father_cnic);
        IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_AdmissionApplications_father_cnic' AND object_id = OBJECT_ID('AdmissionApplications'))
          CREATE INDEX IX_AdmissionApplications_father_cnic ON AdmissionApplications(father_cnic);

        IF OBJECT_ID('FeeGenerationRuns', 'U') IS NULL
        BEGIN
          CREATE TABLE FeeGenerationRuns (
            id NVARCHAR(50) PRIMARY KEY,
            run_on DATETIME DEFAULT GETDATE(),
            run_by NVARCHAR(255),
            campus_id NVARCHAR(50),
            year INT,
            months_csv NVARCHAR(100),
            processed_count INT DEFAULT 0,
            skipped_missing_fee_settings INT DEFAULT 0,
            new_admissions_count INT DEFAULT 0,
            arrears_count INT DEFAULT 0,
            notes NVARCHAR(MAX)
          );
        END
      `);
      console.log("Verified database schema (Students and Transactions tables)");
    } catch (schemaErr) {
      console.error("Error verifying database schema:", schemaErr);
    }
    }

    if (STARTUP_SCHEMA_VERIFY) {
    try {
      await pool.request().query(`
        IF EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('Fees') AND name = 'kuickpay_consumer_number')
          AND NOT EXISTS (
            SELECT 1 FROM sys.indexes WHERE name = 'UX_Fees_kuickpay_consumer_number' AND object_id = OBJECT_ID('Fees')
          )
          CREATE UNIQUE INDEX UX_Fees_kuickpay_consumer_number ON Fees(kuickpay_consumer_number)
          WHERE kuickpay_consumer_number IS NOT NULL;
      `);
    } catch (kuickpayIdxErr) {
      console.error("Error creating Kuickpay consumer number index:", kuickpayIdxErr);
    }
    }

    if (STARTUP_SCHEMA_VERIFY) {
    try {
      await pool.request().query(`
        IF OBJECT_ID('UserCampuses', 'U') IS NULL
        BEGIN
          CREATE TABLE UserCampuses (
            userId NVARCHAR(50) NOT NULL,
            campusId NVARCHAR(50) NOT NULL,
            CONSTRAINT PK_UserCampuses PRIMARY KEY (userId, campusId)
          );
          CREATE INDEX IX_UserCampuses_campusId ON UserCampuses(campusId);
        END

        -- Backfill from primary Users.campusId
        IF OBJECT_ID('UserCampuses', 'U') IS NOT NULL AND OBJECT_ID('Users', 'U') IS NOT NULL
        BEGIN
          INSERT INTO UserCampuses (userId, campusId)
          SELECT u.id, u.campusId
          FROM Users u
          WHERE u.campusId IS NOT NULL
            AND LTRIM(RTRIM(u.campusId)) <> ''
            AND NOT EXISTS (
              SELECT 1 FROM UserCampuses uc
              WHERE uc.userId = u.id AND uc.campusId = u.campusId
            );
        END
      `);
    } catch (userCampusesErr) {
      console.error("Error ensuring UserCampuses table:", userCampusesErr);
    }
    }

    await seedAdmin();
    await seedDemoUsers();
    if (STARTUP_SCHEMA_VERIFY) {
      await migrateFeeStructuresSession(pool);
      await ensureScalingSchema(pool);
      await ensureRoleSchema(pool);
      try {
        await ensureAdmissionExtendedSchema(pool);
        console.log("Admission extended schema verified (tracking_no, student_bform, documents)");
      } catch (admissionSchemaErr) {
        console.error("Error applying admission extended schema:", admissionSchemaErr);
      }
    }
    try {
      const renamed = await normalizeStaffUsernames(pool);
      if (renamed > 0) console.log(`Normalized ${renamed} staff login username(s) away from student roll numbers`);
    } catch (usernameErr) {
      console.error("Error normalizing staff usernames:", usernameErr);
    }
    await seedAppRoles(pool);
    try {
      await seedMissingModulePermissions(pool);
      await backfillFeePagePermissions(pool);
      await backfillChatPermissions(pool);
    } catch (missingPermErr) {
      console.error("Error seeding missing module permissions:", missingPermErr);
    }
    try {
      await migrateRoleNameTypo(pool);
    } catch (roleTypoErr) {
      console.error("Error migrating Principle → Principal role name:", roleTypoErr);
    }
    try {
      await resetAndSeedKuickpayAdminUser();
    } catch (kuickErr) {
      console.error("Error seeding Kuickpay Admin:", kuickErr);
    }
    try {
      if (STARTUP_SCHEMA_VERIFY) await ensureBookstoreSchema(pool);
      await seedBookstoreStores(pool);
    } catch (bookstoreSchemaErr) {
      console.error("Error applying bookstore schema:", bookstoreSchemaErr);
    }
  } catch (err) {
    console.error("Database connection failed:", err);
  }
}

async function migrateFeeStructuresSession(pool: tediousSql.ConnectionPool): Promise<void> {
  // Run in separate batches — SQL Server compiles the whole batch before execution,
  // so index DDL referencing `session` must not share a batch with ADD COLUMN session.
  await pool.request().query(`
    IF OBJECT_ID('FeeStructures', 'U') IS NOT NULL
    BEGIN
      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'session')
        ALTER TABLE FeeStructures ADD session NVARCHAR(20);
      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'security_fee')
        ALTER TABLE FeeStructures ADD security_fee DECIMAL(18, 2) DEFAULT 0;
      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'registration_fee')
        ALTER TABLE FeeStructures ADD registration_fee DECIMAL(18, 2) DEFAULT 0;
      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'summer_camp_fee')
        ALTER TABLE FeeStructures ADD summer_camp_fee DECIMAL(18, 2) DEFAULT 0;
      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'id_card_fee')
        ALTER TABLE FeeStructures ADD id_card_fee DECIMAL(18, 2) DEFAULT 0;
      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'trip_fee')
        ALTER TABLE FeeStructures ADD trip_fee DECIMAL(18, 2) DEFAULT 0;
      IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'last_updated')
        ALTER TABLE FeeStructures ADD last_updated DATETIME DEFAULT GETDATE();
    END
  `);

  await pool.request().query(`
    IF OBJECT_ID('FeeStructures', 'U') IS NOT NULL
      AND EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('FeeStructures') AND name = 'session')
    BEGIN
      IF EXISTS (
        SELECT 1 FROM sys.indexes
        WHERE name = 'UX_FeeStructures_class_id' AND object_id = OBJECT_ID('FeeStructures')
          AND has_filter = 0
      )
        DROP INDEX UX_FeeStructures_class_id ON FeeStructures;

      IF NOT EXISTS (
        SELECT 1 FROM sys.indexes
        WHERE name = 'UX_FeeStructures_campus_session' AND object_id = OBJECT_ID('FeeStructures')
      )
        AND NOT EXISTS (
          SELECT campus_id, session
          FROM FeeStructures
          WHERE class_id IS NULL AND session IS NOT NULL
          GROUP BY campus_id, session
          HAVING COUNT(*) > 1
        )
        CREATE UNIQUE INDEX UX_FeeStructures_campus_session
          ON FeeStructures(campus_id, session)
          WHERE class_id IS NULL AND session IS NOT NULL;

      IF NOT EXISTS (
        SELECT 1 FROM sys.indexes
        WHERE name = 'UX_FeeStructures_class_id' AND object_id = OBJECT_ID('FeeStructures')
      )
        AND NOT EXISTS (
          SELECT class_id FROM FeeStructures
          WHERE class_id IS NOT NULL
          GROUP BY class_id
          HAVING COUNT(*) > 1
        )
        CREATE UNIQUE INDEX UX_FeeStructures_class_id ON FeeStructures(class_id)
          WHERE class_id IS NOT NULL;
    END
  `);
}

async function resetAndSeedKuickpayAdminUser() {
  try {
    const force = String(process.env.FORCE_RESET_KUICKPAY || "").trim() === "1";

    const cleanUser = await pool.request()
      .input("username", "kuickpay")
      .query(`
        SELECT id, role FROM Users
        WHERE username = @username AND LTRIM(RTRIM(role)) = N'Kuickpay Admin' AND isActive = 1
      `);

    const messyRoles = await pool.request().query(`
      SELECT id, name FROM AppRoles
      WHERE (
          LOWER(LTRIM(RTRIM(name))) LIKE '%kuickpay%'
          OR LOWER(LTRIM(RTRIM(name))) LIKE '%quickpay%'
        )
        AND LTRIM(RTRIM(name)) <> N'Kuickpay Admin'
    `);

    const messyUsers = await pool.request().query(`
      SELECT id, username, role FROM Users
      WHERE (
          LOWER(username) LIKE '%kuickpay%'
          OR LOWER(username) LIKE '%quickpay%'
          OR LOWER(ISNULL(role, '')) LIKE '%kuickpay%'
          OR LOWER(ISNULL(role, '')) LIKE '%quickpay%'
        )
        AND NOT (
          username = N'kuickpay' AND LTRIM(RTRIM(role)) = N'Kuickpay Admin'
        )
    `);

    const needsReset =
      force
      || cleanUser.recordset.length === 0
      || messyRoles.recordset.length > 0
      || messyUsers.recordset.length > 0;

    if (!needsReset) {
      console.log("Kuickpay Admin user/role already clean — skip reset");
      return;
    }

    const oldUsers = await pool.request().query(`
      SELECT id, username, role FROM Users
      WHERE LOWER(username) LIKE '%kuickpay%'
         OR LOWER(username) LIKE '%quickpay%'
         OR LOWER(ISNULL(role, '')) LIKE '%kuickpay%'
         OR LOWER(ISNULL(role, '')) LIKE '%quickpay%'
    `);
    for (const u of oldUsers.recordset) {
      await pool.request().input("id", u.id).query(`
        IF OBJECT_ID('UserCampuses', 'U') IS NOT NULL
          DELETE FROM UserCampuses WHERE userId = @id;
        DELETE FROM Users WHERE id = @id;
      `);
      console.log(`Removed Kuickpay/QuickPay user: ${u.username} (${u.role})`);
    }

    const { deletedRoles } = await resetKuickpayRoles(pool);
    console.log(`Kuickpay roles reset (removed ${deletedRoles}); recreated Kuickpay Admin`);

    const username = "kuickpay";
    const password = "Kuickpay@123";
    const hashedPassword = await bcrypt.hash(password, 10);
    await pool.request()
      .input("id", "usr-kuickpay-admin")
      .input("fullName", "Kuickpay Fee Desk")
      .input("username", username)
      .input("email", "kuickpay@faizan.local")
      .input("passwordHash", hashedPassword)
      .input("role", "Kuickpay Admin")
      .query(`
        INSERT INTO Users (id, fullName, username, email, passwordHash, role, isActive, createdOn)
        VALUES (@id, @fullName, @username, @email, @passwordHash, @role, 1, GETDATE())
      `);
    console.log("Seeded Kuickpay Admin user → username: kuickpay  password: Kuickpay@123");
  } catch (err) {
    console.error("Error resetting Kuickpay Admin user/role:", err);
  }
}

async function seedAdmin() {
  try {
    const username = "admin";
    const password = "admin123";
    const hashedPassword = await bcrypt.hash(password, 10);

    const result = await pool.request()
      .input("username", username)
      .query("SELECT id FROM Users WHERE username = @username");

    if (result.recordset.length === 0) {
      console.log("Seeding admin user...");
      await pool.request()
        .input("id", crypto.randomUUID())
        .input("fullName", "Super Admin")
        .input("username", username)
        .input("email", "admin@faizan.com")
        .input("passwordHash", hashedPassword)
        .input("role", "Super Admin")
        .query(`
          INSERT INTO Users (id, fullName, username, email, passwordHash, role, isActive, createdOn)
          VALUES (@id, @fullName, @username, @email, @passwordHash, @role, 1, GETDATE())
        `);
      console.log("Admin user seeded successfully.");
    }
  } catch (err) {
    console.error("Error seeding admin:", err);
  }
}

/** Demo staff accounts for QA (mirrors Database/02_seed_users_roles.sql). */
async function seedDemoUsers() {
  const demoUsers = [
    { id: "usr-super-2", fullName: "System Super Admin", username: "superadmin", email: "superadmin@faizan.com", password: "superadmin123", role: "Super Admin" },
    { id: "usr-accountant", fullName: "Head Accountant", username: "accountant", email: "accountant@faizan.com", password: "accountant123", role: "Accountant" },
    { id: "usr-teacher", fullName: "Demo Teacher", username: "teacher", email: "teacher@faizan.com", password: "teacher123", role: "Teacher" },
    { id: "usr-campus-admin", fullName: "Campus Administrator", username: "campusadmin", email: "campusadmin@faizan.com", password: "campusadmin123", role: "Admin" },
  ];

  try {
    for (const u of demoUsers) {
      const existing = await pool.request()
        .input("username", u.username)
        .query("SELECT id FROM Users WHERE username = @username");
      if (existing.recordset.length > 0) continue;

      const hashedPassword = await bcrypt.hash(u.password, 10);
      await pool.request()
        .input("id", u.id)
        .input("fullName", u.fullName)
        .input("username", u.username)
        .input("email", u.email)
        .input("passwordHash", hashedPassword)
        .input("role", u.role)
        .query(`
          INSERT INTO Users (id, fullName, username, email, passwordHash, role, isActive, createdOn)
          VALUES (@id, @fullName, @username, @email, @passwordHash, @role, 1, GETDATE())
        `);
      console.log(`Seeded demo user: ${u.username}`);
    }
  } catch (err) {
    console.error("Error seeding demo users:", err);
  }
}

// Ensure uploads directory exists
const uploadsDir = path.join(process.cwd(), 'wwwroot', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const studentPhotosDir = path.join(uploadsDir, "students");
if (!fs.existsSync(studentPhotosDir)) {
  fs.mkdirSync(studentPhotosDir, { recursive: true });
}

const admissionDocsDir = path.join(uploadsDir, "admissions");
if (!fs.existsSync(admissionDocsDir)) {
  fs.mkdirSync(admissionDocsDir, { recursive: true });
}

const uploadAdmissionDoc = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, admissionDocsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || ".pdf";
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = /^(image\/(jpeg|jpg|png|webp|gif|bmp)|application\/pdf)$/.test(file.mimetype);
    if (ok) cb(null, true);
    else cb(new Error("Only PDF or image files are allowed"));
  },
});

const uploadStudentPhoto = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, studentPhotosDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || ".jpg";
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(jpeg|jpg|png|webp|gif|bmp|heic|heif)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error("Only image files are allowed"));
  },
});

async function startServer() {
  const startupErrors = getProductionStartupErrors();
  if (startupErrors.length > 0) {
    console.error("Production startup validation failed:");
    for (const error of startupErrors) {
      console.error(`- ${error}`);
    }
    process.exit(1);
  }

  await connectToDb();
  await testConnection();
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  const corsOrigins = (process.env.CORS_ORIGINS || "http://localhost:3000")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  const isAllowedOrigin = (origin: string | undefined, req: Request): boolean => {
    if (!origin || corsOrigins.includes(origin)) return true;
    const hostHeader = String(req.headers["x-forwarded-host"] || req.headers.host || "")
      .split(",")[0]
      .trim();
    if (hostHeader && origin) {
      try {
        if (new URL(origin).host === hostHeader) return true;
      } catch {
        /* ignore malformed Origin */
      }
    }
    if (process.env.NODE_ENV === "production") return false;
    try {
      const hostname = new URL(origin).hostname;
      return hostname.endsWith(".loca.lt") || hostname.endsWith(".trycloudflare.com");
    } catch {
      return false;
    }
  };

  app.use((req, res, next) => {
    cors({
      origin(origin, callback) {
        if (isAllowedOrigin(origin, req)) {
          callback(null, true);
        } else {
          callback(new Error("Not allowed by CORS"));
        }
      },
      credentials: true,
    })(req, res, next);
  });
  app.use(express.json({ limit: "2mb" }));
  app.use(requireAuthForProtectedApi);
  app.use("/uploads", express.static(uploadsDir));

  // API Routes
  app.get("/api/health", async (_req, res) => {
    let db: "connected" | "disconnected" | "error" = "disconnected";
    try {
      if (await ensurePool()) {
        db = "connected";
      }
    } catch {
      db = "error";
    }
    res.json({
      status: db === "connected" ? "ok" : "degraded",
      db,
      message: "Faizan Islamic School API is running",
    });
  });

  app.get("/api/public/campuses", async (_req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const result = await pool.request().query(`
        SELECT id, campus_name AS campusName, campus_code AS campusCode, city, region
        FROM Campuses WHERE isActive = 1
        ORDER BY campus_name ASC
      `);
      res.json(result.recordset);
    } catch (err) {
      sendServerError(res, err, "Error fetching campuses");
    }
  });

  app.get("/api/public/classes", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const campusId = String(req.query.campusId || "").trim();
      if (!campusId) return res.status(400).json({ message: "campusId is required" });

      const result = await pool.request()
        .input("campusId", campusId)
        .query(`
          SELECT cl.id, cl.class_name AS className, cl.section_name AS sectionName, cl.capacity,
            (SELECT COUNT(*) FROM Students s WHERE s.class_id = cl.id AND s.status = 'Active') AS enrolledCount
          FROM Classes cl
          JOIN Campuses c ON c.id = cl.campus_id AND c.isActive = 1
          WHERE cl.campus_id = @campusId
          ORDER BY cl.class_name ASC
        `);
      res.json(result.recordset);
    } catch (err) {
      sendServerError(res, err, "Error fetching classes");
    }
  });

  app.post("/api/public/admissions", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const a = req.body;
      if (!a.campusId) return res.status(400).json({ message: "Campus is required" });
      if (!a.applicantName?.trim()) return res.status(400).json({ message: "Applicant name is required" });
      if (!a.contactNumber?.trim()) return res.status(400).json({ message: "Contact number is required" });
      const fatherCnic = normalizeCnic(a.fatherCnic);
      if (fatherCnic.length !== 13) return res.status(400).json({ message: "Father CNIC (13 digits) is required" });
      const studentBform = a.studentBform ? String(a.studentBform).trim() : null;

      const campusCheck = await pool.request()
        .input("campusId", a.campusId)
        .query("SELECT id, campus_name, phone FROM Campuses WHERE id = @campusId AND isActive = 1");
      const campusRow = campusCheck.recordset[0];
      if (!campusRow) return res.status(400).json({ message: INACTIVE_CAMPUS_ACTION_MESSAGE });

      const id = crypto.randomUUID();
      const trackingNo = await generateAdmissionTrackingNo(pool);
      await pool.request()
        .input("id", id)
        .input("tracking_no", trackingNo)
        .input("campus_id", a.campusId)
        .input("class_id", a.classId || null)
        .input("applicant_name", a.applicantName.trim())
        .input("father_name", a.fatherName || null)
        .input("father_cnic", fatherCnic)
        .input("student_bform", studentBform)
        .input("date_of_birth", a.dateOfBirth || null)
        .input("gender", a.gender || null)
        .input("contact_number", a.contactNumber || null)
        .input("address", a.address || null)
        .input("previous_school", a.previousSchool || null)
        .input("referral_source", a.referralSource || null)
        .query(`
          INSERT INTO AdmissionApplications (
            id, tracking_no, campus_id, class_id, applicant_name, father_name, father_cnic, student_bform,
            date_of_birth, gender, contact_number, address, previous_school, referral_source, status
          ) VALUES (
            @id, @tracking_no, @campus_id, @class_id, @applicant_name, @father_name, @father_cnic, @student_bform,
            @date_of_birth, @gender, @contact_number, @address, @previous_school, @referral_source, 'Pending'
          )
        `);

      let smsSent = false;
      let smsError: string | null = null;
      try {
        const smsResult = await sendAdmissionSms({
          phoneNumber: String(a.contactNumber),
          template: "admission_application_received",
          applicationId: id,
          trackingNo,
          applicantName: a.applicantName.trim(),
          campusName: String(campusRow.campus_name),
          campusPhone: campusRow.phone || null,
        });
        smsSent = smsResult.sent;
        if (!smsResult.sent) smsError = smsResult.reason || null;
      } catch (smsErr) {
        smsError = smsErr instanceof Error ? smsErr.message : String(smsErr);
        console.warn("Application received SMS failed:", smsErr);
      }

      res.status(201).json({
        id,
        trackingNo,
        status: "Pending",
        message: "Application submitted successfully",
        smsSent,
        smsError,
      });
    } catch (err) {
      sendServerError(res, err, "Error submitting application");
    }
  });

  app.get("/api/public/admissions/track", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const trackingNo = String(req.query.trackingNo || "").trim().toUpperCase();
      const contact = String(req.query.contact || "").trim();
      if (!trackingNo) return res.status(400).json({ message: "Tracking number is required" });
      if (!contact) return res.status(400).json({ message: "Contact number is required for verification" });

      const result = await pool.request()
        .input("tracking_no", trackingNo)
        .query(`
          SELECT a.tracking_no AS trackingNo, a.applicant_name AS applicantName, a.status,
                 CONVERT(VARCHAR, a.applied_on, 120) AS appliedOn,
                 CONVERT(VARCHAR, a.interview_at, 120) AS interviewAt,
                 a.rejection_reason AS rejectionReason,
                 a.contact_number AS contactNumber,
                 c.campus_name AS campusName, cl.class_name AS className
          FROM AdmissionApplications a
          LEFT JOIN Campuses c ON c.id = a.campus_id
          LEFT JOIN Classes cl ON cl.id = a.class_id
          WHERE a.tracking_no = @tracking_no
        `);
      const row = result.recordset[0];
      if (!row) return res.status(404).json({ message: "Application not found" });
      if (!contactMatchesApplication(contact, String(row.contactNumber || ""))) {
        return res.status(403).json({ message: "Contact number does not match this application" });
      }

      res.json({
        trackingNo: row.trackingNo,
        applicantName: row.applicantName,
        status: row.status,
        appliedOn: row.appliedOn,
        interviewAt: row.interviewAt,
        rejectionReason: row.rejectionReason,
        campusName: row.campusName,
        className: row.className,
      });
    } catch (err) {
      sendServerError(res, err, "Error tracking application");
    }
  });

  app.get("/api/auth/me", async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.auth) {
        return res.status(401).json({ message: "Unauthorized" });
      }
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const result = await pool.request()
        .input("username", req.auth.username)
        .query("SELECT * FROM Users WHERE username = @username");

      const user = result.recordset[0];
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      if (!isUserActive(user)) {
        return res.status(403).json({ message: "Account is disabled" });
      }

      const permissions = await getRolePermissions(user.role);
      const campusIds = await loadUserCampusIds(String(user.id));
      const mapped = mapUserFromRow(user, campusIds);

      res.json({
        ...mapped,
        permissions,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/permission-modules", requireModulePermission("roles", "view"), (_req, res) => {
    res.json(APP_MODULES);
  });

  app.get("/api/app-roles", requireModulePermission("roles", "view"), async (_req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const result = await pool.request().query(`
        SELECT id, name, description, isSystem, isActive, createdOn
        FROM AppRoles
        ORDER BY isSystem DESC, name ASC
      `);
      res.json(result.recordset.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        isSystem: Boolean(row.isSystem),
        isActive: Boolean(row.isActive),
        createdOn: row.createdOn,
      })));
    } catch (err) {
      sendServerError(res, err, "Error fetching roles");
    }
  });

  app.get("/api/app-roles/:id/permissions", requireModulePermission("roles", "view"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const roleRow = await pool.request()
        .input("roleId", req.params.id)
        .query("SELECT name FROM AppRoles WHERE id = @roleId");
      const roleName = roleRow.recordset[0]?.name as string | undefined;
      if (isSuperAdminRole(roleName)) {
        return res.json(fullPermissionMap());
      }
      const result = await pool.request()
        .input("roleId", req.params.id)
        .query(`
          SELECT moduleKey, canView, canCreate, canUpdate, canDelete
          FROM AppRolePermissions WHERE roleId = @roleId
        `);
      const map = emptyPermissionMap();
      for (const row of result.recordset) {
        map[String(row.moduleKey)] = {
          view: Boolean(row.canView),
          create: Boolean(row.canCreate),
          update: Boolean(row.canUpdate),
          delete: Boolean(row.canDelete),
        };
      }
      res.json(map);
    } catch (err) {
      sendServerError(res, err, "Error fetching role permissions");
    }
  });

  app.post("/api/app-roles", requireModulePermission("roles", "create"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const name = String(req.body.name || "").trim();
      if (!name) return res.status(400).json({ message: "Role name is required" });
      const dup = await pool.request().input("name", name).query("SELECT id FROM AppRoles WHERE name = @name");
      if (dup.recordset.length) return res.status(409).json({ message: "Role name already exists" });

      const id = crypto.randomUUID();
      await pool.request()
        .input("id", id)
        .input("name", name)
        .input("description", String(req.body.description || "").trim() || null)
        .input("isSystem", 0)
        .query(`
          INSERT INTO AppRoles (id, name, description, isSystem, isActive, createdOn)
          VALUES (@id, @name, @description, @isSystem, 1, GETDATE())
        `);

      const permissions = lockFeePageForKuickpay(
        name,
        (req.body.permissions || emptyPermissionMap()) as PermissionMap
      );
      for (const row of permissionsToRows(id, permissions)) {
        await pool.request()
          .input("id", row.id)
          .input("roleId", row.roleId)
          .input("moduleKey", row.moduleKey)
          .input("canView", row.canView ? 1 : 0)
          .input("canCreate", row.canCreate ? 1 : 0)
          .input("canUpdate", row.canUpdate ? 1 : 0)
          .input("canDelete", row.canDelete ? 1 : 0)
          .query(`
            INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
            VALUES (@id, @roleId, @moduleKey, @canView, @canCreate, @canUpdate, @canDelete)
          `);
      }
      invalidatePermissionCache(name);
      res.status(201).json({ id, name, description: req.body.description || "", isSystem: false, isActive: true });
    } catch (err) {
      sendServerError(res, err, "Error creating role");
    }
  });

  app.put("/api/app-roles/:id", requireModulePermission("roles", "update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const existing = await pool.request()
        .input("id", req.params.id)
        .query("SELECT * FROM AppRoles WHERE id = @id");
      const role = existing.recordset[0];
      if (!role) return res.status(404).json({ message: "Role not found" });

      const name = String(req.body.name ?? role.name).trim();
      const description = req.body.description !== undefined ? String(req.body.description || "").trim() : role.description;
      const isActive = req.body.isActive !== undefined ? (req.body.isActive ? 1 : 0) : role.isActive;

      if (Boolean(role.isSystem) && name !== role.name) {
        return res.status(400).json({ message: "System role name cannot be changed" });
      }

      await pool.request()
        .input("id", req.params.id)
        .input("name", name)
        .input("description", description || null)
        .input("isActive", isActive)
        .query(`
          UPDATE AppRoles SET name = @name, description = @description, isActive = @isActive
          WHERE id = @id
        `);

      invalidatePermissionCache(role.name);
      if (name !== role.name) invalidatePermissionCache(name);
      res.json({ id: req.params.id, name, description, isSystem: Boolean(role.isSystem), isActive: Boolean(isActive) });
    } catch (err) {
      sendServerError(res, err, "Error updating role");
    }
  });

  app.put("/api/app-roles/:id/permissions", requireModulePermission("roles", "update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const existing = await pool.request()
        .input("id", req.params.id)
        .query("SELECT name FROM AppRoles WHERE id = @id");
      const role = existing.recordset[0];
      if (!role) return res.status(404).json({ message: "Role not found" });
      if (isSuperAdminRole(role.name)) {
        return res.status(403).json({ message: "Super Admin permissions cannot be modified" });
      }

      const permissions = lockFeePageForKuickpay(
        String(role.name || ""),
        (req.body.permissions || req.body || emptyPermissionMap()) as PermissionMap
      );
      await pool.request().input("roleId", req.params.id).query("DELETE FROM AppRolePermissions WHERE roleId = @roleId");
      for (const row of permissionsToRows(req.params.id, permissions)) {
        await pool.request()
          .input("id", row.id)
          .input("roleId", row.roleId)
          .input("moduleKey", row.moduleKey)
          .input("canView", row.canView ? 1 : 0)
          .input("canCreate", row.canCreate ? 1 : 0)
          .input("canUpdate", row.canUpdate ? 1 : 0)
          .input("canDelete", row.canDelete ? 1 : 0)
          .query(`
            INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
            VALUES (@id, @roleId, @moduleKey, @canView, @canCreate, @canUpdate, @canDelete)
          `);
      }
      invalidatePermissionCache(role.name);
      res.json({ ok: true });
    } catch (err) {
      sendServerError(res, err, "Error saving role permissions");
    }
  });

  app.delete("/api/app-roles/:id", requireModulePermission("roles", "delete"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const existing = await pool.request()
        .input("id", req.params.id)
        .query("SELECT name, isSystem FROM AppRoles WHERE id = @id");
      const role = existing.recordset[0];
      if (!role) return res.status(404).json({ message: "Role not found" });
      if (role.isSystem) return res.status(400).json({ message: "System roles cannot be deleted" });

      const users = await pool.request()
        .input("role", role.name)
        .query("SELECT COUNT(*) AS cnt FROM Users WHERE role = @role");
      if (Number(users.recordset[0]?.cnt || 0) > 0) {
        return res.status(400).json({ message: "Role is assigned to users and cannot be deleted" });
      }

      await pool.request().input("id", req.params.id).query("DELETE FROM AppRoles WHERE id = @id");
      invalidatePermissionCache(role.name);
      res.status(204).send();
    } catch (err) {
      sendServerError(res, err, "Error deleting role");
    }
  });

  // Specialized Students Route with Joins and Aliasing
  app.get("/api/students", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const studentPerms = await getRolePermissions(authUser.role);
      if (!hasPermission(studentPerms, "students", "view", authUser.role)) {
        return res.status(403).json({ message: "Forbidden — insufficient permissions" });
      }
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) {
        const { page, limit } = parsePagination(req);
        return res.json({ data: [], page, limit, total: 0 });
      }

      const { page, limit, offset } = parsePagination(req);
      const request = pool.request();
      const whereParts: string[] = [];

      {
        const _cf = bindCampusColumnFilter(request, campusFilter, "s.campus_id", "campusId");
        if (_cf) whereParts.push(_cf);
      }

      const classId = String(req.query.classId || "").trim();
      if (classId) {
        whereParts.push("s.class_id = @classId");
        request.input("classId", classId);
      }

      const status = String(req.query.status || "").trim();
      if (status) {
        whereParts.push("s.status = @status");
        request.input("status", status);
      }

      appendStudentSearch(request, whereParts, req.query.search);

      const whereClause = whereParts.length ? ` WHERE ${whereParts.join(" AND ")}` : "";

      const baseFrom = `
        FROM Students s
        LEFT JOIN Campuses c ON s.campus_id = c.id
        LEFT JOIN Classes cl ON s.class_id = cl.id
        ${whereClause}
      `;

      let total = 0;
      const countResult = await request.query(`SELECT COUNT(*) AS total ${baseFrom}`);
      total = countResult.recordset[0]?.total ?? 0;

      const query = `
        SELECT 
          s.id,
          s.campus_id AS campusId,
          s.class_id AS classId,
          s.admission_no AS rollNumber,
          s.registration_no AS studentCode,
          s.gr_no AS serialNo,
          s.student_name AS firstName,
          '' AS lastName,
          s.father_name AS fatherName,
          s.father_cnic AS cnicBForm,
          s.father_mobile AS contactNumber,
          CONVERT(VARCHAR, s.dob, 23) AS dateOfBirth,
          CONVERT(VARCHAR, s.admission_date, 23) AS admissionDate,
          s.gender,
          s.address,
          s.batch_no AS session,
          s.status,
          c.campus_name AS campusName,
          c.city AS city,
          cl.class_name AS className,
          cl.section_name AS sectionName,
          s.outstanding_fees AS outstandingFees,
          s.profile_image AS profileImage,
          s.course_issue_status AS courseIssueStatus,
          s.course_issued_session AS courseIssuedSession,
          'Physical Campus' AS campusType
        ${baseFrom}
        ORDER BY s.student_name ASC
        OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY
      `;

      const result = await request.query(query);
      return res.json({ data: result.recordset, page, limit, total });
    } catch (err) {
      sendServerError(res, err, "Error fetching students");
    }
  });

  app.get("/api/students/options", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.json([]);

      const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || "30"), 10) || 30));
      const search = String(req.query.search || "").trim();
      const request = pool.request().input("limit", limit);
      const whereParts: string[] = ["s.status = 'Active'"];
      {
        const _cf = bindCampusColumnFilter(request, campusFilter, "s.campus_id", "campusId");
        if (_cf) whereParts.push(_cf);
      }
      appendStudentSearch(request, whereParts, search);

      const result = await request.query(`
        SELECT TOP (@limit)
          s.id,
          s.student_name AS firstName,
          '' AS lastName,
          s.admission_no AS rollNumber,
          s.class_id AS classId,
          s.campus_id AS campusId
        FROM Students s
        WHERE ${whereParts.join(" AND ")}
        ORDER BY s.student_name ASC
      `);
      res.json(result.recordset);
    } catch (err) {
      sendServerError(res, err, "Error fetching student options");
    }
  });

  // Specialized Campuses Route
  app.get("/api/campuses", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser);
      if (denied) return res.json([]);

      const request = pool.request();
      const _cfW = bindCampusColumnFilter(request, campusFilter, "id", "campusId");
      const campusWhere = _cfW ? ` WHERE ${_cfW}` : "";

      const query = `
        SELECT 
          id,
          campus_name AS campusName,
          ISNULL(campus_code, campus_name) AS campusCode,
          city,
          region,
          address,
          phone,
          email,
          isActive,
          ISNULL(sibling_discount_2nd, 10) AS siblingDiscount2nd,
          ISNULL(sibling_discount_3rd, 15) AS siblingDiscount3rd,
          CONVERT(VARCHAR, createdOn, 23) AS createdOn
        FROM Campuses
        ${campusWhere}
        ORDER BY campus_name ASC
      `;
      
      const result = await request.query(query);
      res.json(result.recordset);
    } catch (err) {
      console.error("Error fetching campuses:", err);
      res.status(500).json({ message: "Error fetching campuses", error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/campuses", requireRoles(ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const c = req.body;
      const id = crypto.randomUUID();
      
      await pool.request()
        .input("id", id)
        .input("campus_code", c.campusCode || null)
        .input("campus_name", c.campusName)
        .input("city", c.city || null)
        .input("region", c.region || null)
        .input("address", c.address || null)
        .input("phone", c.phone || null)
        .input("email", c.email || null)
        .input("isActive", c.isActive === false ? 0 : 1)
        .input("sibling_discount_2nd", c.siblingDiscount2nd ?? 10)
        .input("sibling_discount_3rd", c.siblingDiscount3rd ?? 15)
        .query(`
          INSERT INTO Campuses (id, campus_code, campus_name, city, region, address, phone, email, isActive, sibling_discount_2nd, sibling_discount_3rd)
          VALUES (@id, @campus_code, @campus_name, @city, @region, @address, @phone, @email, @isActive, @sibling_discount_2nd, @sibling_discount_3rd)
        `);
      
      res.status(201).json({ ...c, id });
    } catch (err) {
      console.error("Error adding campus:", err);
      res.status(500).json({ message: "Error adding campus", error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put("/api/campuses/:id", requireRoles(ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const { id } = req.params;
      const c = req.body;

      const prevResult = await pool.request().input("id", id).query("SELECT campus_name, isActive FROM Campuses WHERE id = @id");
      const prevCampus = prevResult.recordset[0];
      if (!prevCampus) return res.status(404).json({ message: "Campus not found" });
      if (!prevCampus.isActive && c.isActive !== true) {
        return res.status(403).json({ message: INACTIVE_CAMPUS_ACTION_MESSAGE });
      }
      const prevName = prevCampus.campus_name;
      if (prevName && c.campusName && prevName !== c.campusName) {
        await pool.request()
          .input("id", crypto.randomUUID())
          .input("campus_id", id)
          .input("old_name", prevName)
          .input("new_name", c.campusName)
          .input("changed_by", req.auth?.username || null)
          .query(`
            INSERT INTO CampusNameHistory (id, campus_id, old_name, new_name, changed_by)
            VALUES (@id, @campus_id, @old_name, @new_name, @changed_by)
          `);
      }
      
      await pool.request()
        .input("id", id)
        .input("campus_code", c.campusCode || null)
        .input("campus_name", c.campusName)
        .input("city", c.city || null)
        .input("region", c.region || null)
        .input("address", c.address || null)
        .input("phone", c.phone || null)
        .input("email", c.email || null)
        .input("isActive", c.isActive === false ? 0 : 1)
        .input("sibling_discount_2nd", c.siblingDiscount2nd ?? 10)
        .input("sibling_discount_3rd", c.siblingDiscount3rd ?? 15)
        .query(`
          UPDATE Campuses 
          SET campus_code = @campus_code, campus_name = @campus_name, city = @city, region = @region, 
              address = @address, phone = @phone, email = @email, isActive = @isActive,
              sibling_discount_2nd = @sibling_discount_2nd, sibling_discount_3rd = @sibling_discount_3rd
          WHERE id = @id
        `);
      
      res.json({ ...c, id });
    } catch (err) {
      console.error("Error updating campus:", err);
      res.status(500).json({ message: "Error updating campus", error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete("/api/campuses/:id", requireModulePermission("campuses", "delete"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const { id } = req.params;

      const exists = await pool.request().input("id", id).query("SELECT id FROM Campuses WHERE id = @id");
      if (!exists.recordset[0]) return res.status(404).json({ message: "Campus not found" });

      const deps = await pool.request().input("id", id).query(`
        SELECT
          (SELECT COUNT(*) FROM Classes WHERE campus_id = @id) AS classCount,
          (SELECT COUNT(*) FROM Students WHERE campus_id = @id) AS studentCount,
          (SELECT COUNT(*) FROM Staff WHERE campusId = @id) AS staffCount,
          (SELECT COUNT(*) FROM FeeStructures WHERE campus_id = @id) AS feeStructureCount,
          (SELECT COUNT(*) FROM AdmissionApplications WHERE campus_id = @id) AS admissionCount,
          (SELECT COUNT(*) FROM Exams WHERE campus_id = @id) AS examCount,
          (SELECT COUNT(*) FROM Users WHERE campusId = @id) AS userCount,
          (SELECT COUNT(*) FROM Expenses WHERE campus_id = @id) AS expenseCount
      `);

      const d = deps.recordset[0] || {};
      const blockers: string[] = [];
      if (Number(d.classCount) > 0) blockers.push(`${d.classCount} class(es)`);
      if (Number(d.studentCount) > 0) blockers.push(`${d.studentCount} student(s)`);
      if (Number(d.staffCount) > 0) blockers.push(`${d.staffCount} staff member(s)`);
      if (Number(d.feeStructureCount) > 0) blockers.push(`${d.feeStructureCount} fee structure(s)`);
      if (Number(d.admissionCount) > 0) blockers.push(`${d.admissionCount} admission application(s)`);
      if (Number(d.examCount) > 0) blockers.push(`${d.examCount} exam(s)`);
      if (Number(d.userCount) > 0) blockers.push(`${d.userCount} user(s)`);
      if (Number(d.expenseCount) > 0) blockers.push(`${d.expenseCount} expense(s)`);

      if (blockers.length > 0) {
        return res.status(409).json({
          message: `Cannot delete campus — linked records exist: ${blockers.join(", ")}. Remove or reassign them first, or deactivate the campus.`,
        });
      }

      await pool.request().input("id", id).query(`
        IF OBJECT_ID('CampusNameHistory','U') IS NOT NULL
          DELETE FROM CampusNameHistory WHERE campus_id = @id;
        IF OBJECT_ID('DashboardCampusStats','U') IS NOT NULL
          DELETE FROM DashboardCampusStats WHERE campus_id = @id;
      `);

      await pool.request().input("id", id).query("DELETE FROM Campuses WHERE id = @id");
      res.status(204).send();
    } catch (err) {
      console.error("Error deleting campus:", err);
      res.status(500).json({
        message: err instanceof Error ? err.message : "Error deleting campus",
      });
    }
  });

  // Specialized Classes Route
  app.get("/api/classes", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.json([]);

      const request = pool.request();
      const _cfW = bindCampusColumnFilter(request, campusFilter, "cl.campus_id", "campusId");
      const campusWhere = _cfW ? ` WHERE ${_cfW}` : "";

      const query = `
        SELECT 
          cl.id,
          cl.class_name AS className,
          cl.section_name AS sectionName,
          cl.campus_id AS campusId,
          c.campus_name AS campusName,
          cl.capacity,
          cl.shift,
          (SELECT COUNT(*) FROM Students s WHERE s.class_id = cl.id AND s.status = 'Active') AS enrolledCount
        FROM Classes cl
        LEFT JOIN Campuses c ON cl.campus_id = c.id
        ${campusWhere}
        ORDER BY cl.class_name ASC
      `;
      
      const result = await request.query(query);
      res.json(result.recordset);
    } catch (err) {
      console.error("Error fetching classes:", err);
      res.status(500).json({ message: "Error fetching classes", error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/classes", requireRoles(ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const c = req.body;
      const campusErr = await assertCampusWrite(authUser, c.campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });
      const id = crypto.randomUUID();
      
      await pool.request()
        .input("id", id)
        .input("campus_id", c.campusId)
        .input("class_name", c.className)
        .input("section_name", c.sectionName)
        .input("capacity", c.capacity || 40)
        .input("shift", c.shift || 'Morning')
        .query(`
          INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
          VALUES (@id, @campus_id, @class_name, @section_name, @capacity, @shift)
        `);
      
      res.status(201).json({ ...c, id });
    } catch (err) {
      console.error("Error adding class:", err);
      res.status(500).json({ message: "Error adding class", error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put("/api/classes/:id", requireRoles(ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { id } = req.params;
      const c = req.body;
      const campusErr = await assertCampusWrite(authUser, c.campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });
      
      await pool.request()
        .input("id", id)
        .input("campus_id", c.campusId)
        .input("class_name", c.className)
        .input("section_name", c.sectionName)
        .input("capacity", c.capacity)
        .input("shift", c.shift)
        .query(`
          UPDATE Classes SET 
            campus_id = @campus_id,
            class_name = @class_name,
            section_name = @section_name,
            capacity = @capacity,
            shift = @shift
          WHERE id = @id
        `);
      
      res.json({ ...c, id });
    } catch (err) {
      console.error("Error updating class:", err);
      res.status(500).json({ message: "Error updating class", error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Campus session fee structures (one structure per campus per academic session)
  app.get("/api/fee-structures/campus", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.json([]);
      if (!campusFilter) {
        return res.status(400).json({ message: "campusId is required (cannot be 'all')" });
      }

      const session = String(req.query.session || "").trim();
      const request = pool.request().input("campusId", campusFilter);
      let query = `
        SELECT
          fs.id,
          fs.campus_id AS campusId,
          fs.session AS sessionLabel,
          ISNULL(fs.tuition_fee, 0) AS tuitionFee,
          ISNULL(fs.tuition_fee, 0) AS monthlyFee,
          ISNULL(fs.admission_fee, 0) AS admissionFee,
          ISNULL(fs.security_fee, 0) AS securityFee,
          ISNULL(fs.registration_fee, 0) AS registrationFee,
          ISNULL(fs.exam_fee, 0) AS examFee,
          ISNULL(fs.transport_fee, 0) AS transportFee,
          ISNULL(fs.misc_fee, 0) AS miscFee,
          ISNULL(fs.summer_camp_fee, 0) AS summerCampFee,
          ISNULL(fs.id_card_fee, 0) AS idCardFee,
          ISNULL(fs.trip_fee, 0) AS tripFee,
          fs.last_updated AS lastUpdated
        FROM FeeStructures fs
        WHERE fs.campus_id = @campusId AND fs.class_id IS NULL
      `;
      if (session) {
        query += " AND fs.session = @session";
        request.input("session", session);
      }
      query += " ORDER BY fs.session DESC";
      const result = await request.query(query);
      res.json(result.recordset);
    } catch (err) {
      sendServerError(res, err, "Error fetching campus fee structures");
    }
  });

  app.get("/api/fee-structures/sessions", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.json([]);
      if (!campusFilter) {
        return res.status(400).json({ message: "campusId is required" });
      }

      const result = await pool.request()
        .input("campusId", campusFilter)
        .query(`
          SELECT DISTINCT session AS sessionLabel
          FROM FeeStructures
          WHERE campus_id = @campusId AND class_id IS NULL AND session IS NOT NULL
          ORDER BY session DESC
        `);
      res.json(result.recordset);
    } catch (err) {
      sendServerError(res, err, "Error fetching fee structure sessions");
    }
  });

  app.post("/api/fee-structures/campus", requireRoles(SUPER_ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const campusId = String(req.body.campusId || "").trim();
      if (!campusId) return res.status(400).json({ message: "campusId is required" });

      const campusErr = await assertCampusWrite(authUser, campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const sessionLabel = normalizeSessionLabel(
        req.body.sessionLabel || req.body.session,
        req.body.year ? Number(req.body.year) : undefined
      );
      const tuitionFee = Number(req.body.tuitionFee ?? req.body.monthlyFee ?? 0);
      const admissionFee = Number(req.body.admissionFee ?? 0);
      const securityFee = Number(req.body.securityFee ?? 0);
      const registrationFee = Number(req.body.registrationFee ?? 0);
      const examFee = Number(req.body.examFee ?? 0);
      const transportFee = Number(req.body.transportFee ?? 0);
      const miscFee = Number(req.body.miscFee ?? 0);
      const summerCampFee = Number(req.body.summerCampFee ?? 0);
      const idCardFee = Number(req.body.idCardFee ?? 0);
      const tripFee = Number(req.body.tripFee ?? 0);

      const existing = await pool.request()
        .input("campusId", campusId)
        .input("session", sessionLabel)
        .query(`
          SELECT id FROM FeeStructures
          WHERE campus_id = @campusId AND session = @session AND class_id IS NULL
        `);

      if (existing.recordset[0]) {
        const id = existing.recordset[0].id;
        await pool.request()
          .input("id", id)
          .input("tuition_fee", tuitionFee)
          .input("admission_fee", admissionFee)
          .input("security_fee", securityFee)
          .input("registration_fee", registrationFee)
          .input("exam_fee", examFee)
          .input("transport_fee", transportFee)
          .input("misc_fee", miscFee)
          .input("summer_camp_fee", summerCampFee)
          .input("id_card_fee", idCardFee)
          .input("trip_fee", tripFee)
          .query(`
            UPDATE FeeStructures SET
              tuition_fee = @tuition_fee, admission_fee = @admission_fee, security_fee = @security_fee,
              registration_fee = @registration_fee,
              exam_fee = @exam_fee, transport_fee = @transport_fee, misc_fee = @misc_fee,
              summer_camp_fee = @summer_camp_fee, id_card_fee = @id_card_fee, trip_fee = @trip_fee,
              last_updated = GETDATE()
            WHERE id = @id
          `);
        return res.json({ id, campusId, sessionLabel, message: "Campus fee structure updated" });
      }

      const id = crypto.randomUUID();
      await pool.request()
        .input("id", id)
        .input("campus_id", campusId)
        .input("session", sessionLabel)
        .input("tuition_fee", tuitionFee)
        .input("admission_fee", admissionFee)
        .input("security_fee", securityFee)
        .input("registration_fee", registrationFee)
        .input("exam_fee", examFee)
        .input("transport_fee", transportFee)
        .input("misc_fee", miscFee)
        .input("summer_camp_fee", summerCampFee)
        .input("id_card_fee", idCardFee)
        .input("trip_fee", tripFee)
        .query(`
          INSERT INTO FeeStructures (
            id, campus_id, class_id, session, tuition_fee, admission_fee, security_fee, registration_fee,
            exam_fee, transport_fee, misc_fee, summer_camp_fee, id_card_fee, trip_fee, last_updated
          ) VALUES (
            @id, @campus_id, NULL, @session, @tuition_fee, @admission_fee, @security_fee, @registration_fee,
            @exam_fee, @transport_fee, @misc_fee, @summer_camp_fee, @id_card_fee, @trip_fee, GETDATE()
          )
        `);
      res.status(201).json({ id, campusId, sessionLabel, message: "Campus fee structure created" });
    } catch (err) {
      sendServerError(res, err, "Error saving campus fee structure");
    }
  });

  app.post("/api/fee-structures/apply-to-classes", requireRoles(SUPER_ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const campusId = String(req.body.campusId || "").trim();
      const sessionLabel = normalizeSessionLabel(req.body.sessionLabel || req.body.session, req.body.year);
      if (!campusId) return res.status(400).json({ message: "campusId is required" });

      const campusErr = await assertCampusWrite(authUser, campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const structure = await pool.request()
        .input("campusId", campusId)
        .input("session", sessionLabel)
        .query(`
          SELECT TOP 1 * FROM FeeStructures
          WHERE campus_id = @campusId AND session = @session AND class_id IS NULL
        `);
      const fs = structure.recordset[0];
      if (!fs) return res.status(404).json({ message: "Campus session fee structure not found" });

      const classes = await pool.request()
        .input("campusId", campusId)
        .query("SELECT id FROM Classes WHERE campus_id = @campusId");

      let updatedCount = 0;
      for (const row of classes.recordset) {
        const existing = await pool.request()
          .input("class_id", row.id)
          .query("SELECT id FROM FeeSettings WHERE class_id = @class_id");
        if (existing.recordset[0]) {
          await pool.request()
            .input("id", existing.recordset[0].id)
            .input("monthly_fee", fs.tuition_fee ?? 0)
            .input("admission_fee", fs.admission_fee ?? 0)
            .input("security_fee", fs.security_fee ?? 0)
            .input("registration_fee", fs.registration_fee ?? 0)
            .input("exam_fee", fs.exam_fee ?? 0)
            .input("transport_fee", fs.transport_fee ?? 0)
            .input("misc_fee", fs.misc_fee ?? 0)
            .input("summer_camp_fee", fs.summer_camp_fee ?? 0)
            .input("id_card_fee", fs.id_card_fee ?? 0)
            .input("trip_fee", fs.trip_fee ?? 0)
            .query(`
              UPDATE FeeSettings SET
                monthly_fee = @monthly_fee, admission_fee = @admission_fee, security_fee = @security_fee,
                registration_fee = @registration_fee,
                exam_fee = @exam_fee, transport_fee = @transport_fee, misc_fee = @misc_fee,
                summer_camp_fee = @summer_camp_fee, id_card_fee = @id_card_fee, trip_fee = @trip_fee,
                last_updated = GETDATE()
              WHERE id = @id
            `);
        } else {
          await pool.request()
            .input("id", crypto.randomUUID())
            .input("class_id", row.id)
            .input("monthly_fee", fs.tuition_fee ?? 0)
            .input("admission_fee", fs.admission_fee ?? 0)
            .input("security_fee", fs.security_fee ?? 0)
            .input("registration_fee", fs.registration_fee ?? 0)
            .input("exam_fee", fs.exam_fee ?? 0)
            .input("transport_fee", fs.transport_fee ?? 0)
            .input("misc_fee", fs.misc_fee ?? 0)
            .input("summer_camp_fee", fs.summer_camp_fee ?? 0)
            .input("id_card_fee", fs.id_card_fee ?? 0)
            .input("trip_fee", fs.trip_fee ?? 0)
            .query(`
              INSERT INTO FeeSettings (
                id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee,
                transport_fee, misc_fee, summer_camp_fee, id_card_fee, trip_fee, last_updated
              ) VALUES (
                @id, @class_id, @monthly_fee, @admission_fee, @security_fee, @registration_fee, @exam_fee,
                @transport_fee, @misc_fee, @summer_camp_fee, @id_card_fee, @trip_fee, GETDATE()
              )
            `);
        }
        updatedCount++;
      }
      res.json({ message: "Campus fee structure applied to all classes", sessionLabel, updatedCount });
    } catch (err) {
      sendServerError(res, err, "Error applying campus fee structure to classes");
    }
  });

  // Specialized Fee Settings Routes
  app.get("/api/fee-settings", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      
      const campusId = req.query.campusId;
      if (!campusId || campusId === "all") {
        return res.status(400).json({ message: "campusId is required (cannot be 'all')" });
      }

      const query = `
        SELECT 
          cl.id AS classId,
          cl.class_name AS className,
          cl.section_name AS sectionName,
          fs.id,
          ISNULL(fs.monthly_fee, 0) AS monthlyFee,
          ISNULL(fs.admission_fee, 0) AS admissionFee,
          ISNULL(fs.security_fee, 0) AS securityFee,
          ISNULL(fs.registration_fee, 0) AS registrationFee,
          ISNULL(fs.exam_fee, 0) AS examFee,
          ISNULL(fs.transport_fee, 0) AS transportFee,
          ISNULL(fs.misc_fee, 0) AS miscFee,
          ISNULL(fs.summer_camp_fee, 0) AS summerCampFee,
          ISNULL(fs.id_card_fee, 0) AS idCardFee,
          ISNULL(fs.trip_fee, 0) AS tripFee,
          fs.last_updated AS lastUpdated
        FROM Classes cl
        LEFT JOIN FeeSettings fs ON cl.id = fs.class_id
        WHERE cl.campus_id = @campusId
      `;
      
      const result = await pool.request()
        .input("campusId", campusId)
        .query(query);
      res.json(result.recordset);
    } catch (err) {
      console.error("Error fetching fee settings:", err);
      res.status(500).json({ message: "Error fetching fee settings", error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/fee-settings", requireRoles(SUPER_ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const f = req.body;
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const classResult = await pool.request()
        .input("classId", f.classId)
        .query("SELECT campus_id FROM Classes WHERE id = @classId");
      const classRow = classResult.recordset[0];
      if (!classRow) return res.status(404).json({ message: "Class not found" });
      const campusErr = await assertCampusWrite(authUser, classRow.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });
      
      // Check if fee settings already exist for this class
      const checkQuery = `SELECT id FROM FeeSettings WHERE class_id = @class_id`;
      const checkResult = await pool.request()
        .input("class_id", f.classId)
        .query(checkQuery);
      
      if (checkResult.recordset.length > 0) {
        // Update
        const id = checkResult.recordset[0].id;
        await pool.request()
          .input("id", id)
          .input("monthly_fee", f.monthlyFee)
          .input("admission_fee", f.admissionFee)
          .input("security_fee", f.securityFee)
          .input("registration_fee", f.registrationFee ?? 0)
          .input("exam_fee", f.examFee ?? 0)
          .input("transport_fee", f.transportFee ?? 0)
          .input("misc_fee", f.miscFee ?? 0)
          .input("summer_camp_fee", f.summerCampFee ?? 0)
          .input("id_card_fee", f.idCardFee ?? 0)
          .input("trip_fee", f.tripFee ?? 0)
          .query(`
            UPDATE FeeSettings SET 
              monthly_fee = @monthly_fee,
              admission_fee = @admission_fee,
              security_fee = @security_fee,
              registration_fee = @registration_fee,
              exam_fee = @exam_fee,
              transport_fee = @transport_fee,
              misc_fee = @misc_fee,
              summer_camp_fee = @summer_camp_fee,
              id_card_fee = @id_card_fee,
              trip_fee = @trip_fee,
              last_updated = GETDATE()
            WHERE id = @id
          `);
        res.json({ ...f, id });
      } else {
        // Insert
        const id = crypto.randomUUID();
        await pool.request()
          .input("id", id)
          .input("class_id", f.classId)
          .input("monthly_fee", f.monthlyFee)
          .input("admission_fee", f.admissionFee)
          .input("security_fee", f.securityFee)
          .input("registration_fee", f.registrationFee ?? 0)
          .input("exam_fee", f.examFee ?? 0)
          .input("transport_fee", f.transportFee ?? 0)
          .input("misc_fee", f.miscFee ?? 0)
          .input("summer_camp_fee", f.summerCampFee ?? 0)
          .input("id_card_fee", f.idCardFee ?? 0)
          .input("trip_fee", f.tripFee ?? 0)
          .query(`
            INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee, summer_camp_fee, id_card_fee, trip_fee, last_updated)
            VALUES (@id, @class_id, @monthly_fee, @admission_fee, @security_fee, @registration_fee, @exam_fee, @transport_fee, @misc_fee, @summer_camp_fee, @id_card_fee, @trip_fee, GETDATE())
          `);
        res.status(201).json({ ...f, id });
      }
    } catch (err) {
      console.error("Error saving fee settings:", err);
      res.status(500).json({ message: "Error saving fee settings", error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/fee-settings/apply-class-wide", requireRoles(SUPER_ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const classId = String(req.body.classId || "").trim();
      if (!classId) return res.status(400).json({ message: "classId is required" });

      const sourceClass = await pool.request()
        .input("classId", classId)
        .query("SELECT id, class_name, campus_id FROM Classes WHERE id = @classId");
      const src = sourceClass.recordset[0];
      if (!src) return res.status(404).json({ message: "Source class not found" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const campusErr = await assertCampusWrite(authUser, src.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const sourceSetting = await pool.request()
        .input("classId", classId)
        .query("SELECT * FROM FeeSettings WHERE class_id = @classId");
      const fs = sourceSetting.recordset[0];
      if (!fs) return res.status(400).json({ message: "Source class has no fee settings to apply" });

      const classesResult = await pool.request()
        .input("campusId", src.campus_id)
        .input("className", src.class_name)
        .query("SELECT id FROM Classes WHERE campus_id = @campusId AND class_name = @className");
      const classIds = classesResult.recordset.map((r: { id: string }) => r.id);

      let updatedCount = 0;
      for (const targetClassId of classIds) {
        const existing = await pool.request()
          .input("class_id", targetClassId)
          .query("SELECT id FROM FeeSettings WHERE class_id = @class_id");
        if (existing.recordset[0]) {
          await pool.request()
            .input("id", existing.recordset[0].id)
            .input("monthly_fee", fs.monthly_fee ?? 0)
            .input("admission_fee", fs.admission_fee ?? 0)
            .input("security_fee", fs.security_fee ?? 0)
            .input("registration_fee", fs.registration_fee ?? 0)
            .input("exam_fee", fs.exam_fee ?? 0)
            .input("transport_fee", fs.transport_fee ?? 0)
            .input("misc_fee", fs.misc_fee ?? 0)
            .input("summer_camp_fee", fs.summer_camp_fee ?? 0)
            .input("id_card_fee", fs.id_card_fee ?? 0)
            .input("trip_fee", fs.trip_fee ?? 0)
            .query(`
              UPDATE FeeSettings SET
                monthly_fee = @monthly_fee, admission_fee = @admission_fee, security_fee = @security_fee,
                registration_fee = @registration_fee,
                exam_fee = @exam_fee, transport_fee = @transport_fee, misc_fee = @misc_fee,
                summer_camp_fee = @summer_camp_fee, id_card_fee = @id_card_fee, trip_fee = @trip_fee,
                last_updated = GETDATE()
              WHERE id = @id
            `);
        } else {
          await pool.request()
            .input("id", crypto.randomUUID())
            .input("class_id", targetClassId)
            .input("monthly_fee", fs.monthly_fee ?? 0)
            .input("admission_fee", fs.admission_fee ?? 0)
            .input("security_fee", fs.security_fee ?? 0)
            .input("registration_fee", fs.registration_fee ?? 0)
            .input("exam_fee", fs.exam_fee ?? 0)
            .input("transport_fee", fs.transport_fee ?? 0)
            .input("misc_fee", fs.misc_fee ?? 0)
            .input("summer_camp_fee", fs.summer_camp_fee ?? 0)
            .input("id_card_fee", fs.id_card_fee ?? 0)
            .input("trip_fee", fs.trip_fee ?? 0)
            .query(`
              INSERT INTO FeeSettings (
                id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee,
                transport_fee, misc_fee, summer_camp_fee, id_card_fee, trip_fee, last_updated
              ) VALUES (
                @id, @class_id, @monthly_fee, @admission_fee, @security_fee, @registration_fee, @exam_fee,
                @transport_fee, @misc_fee, @summer_camp_fee, @id_card_fee, @trip_fee, GETDATE()
              )
            `);
        }
        updatedCount++;
      }

      res.json({
        message: "Fee settings applied to all sections of this class",
        className: src.class_name,
        updatedCount,
      });
    } catch (err) {
      sendServerError(res, err, "Error applying class-wide fee settings");
    }
  });

  app.post("/api/fee-settings/sync-from-structures", requireRoles(SUPER_ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.body?.campusId);
      if (denied) return res.status(403).json({ message: "User is not assigned to a campus" });
      if (Array.isArray(campusFilter)) {
        return res.status(400).json({ message: "Select a campus for this action" });
      }
      if (campusFilter) {
        const campusErr = await assertCampusFilterWrite(authUser, campusFilter);
        if (campusErr) return res.status(403).json({ message: campusErr });
      }
      const overwrite = Boolean(req.body?.overwrite);

      const updateResult = await pool.request()
        .input("campusId", campusFilter || null)
        .input("overwrite", overwrite ? 1 : 0)
        .query(`
          UPDATE fs
          SET
            monthly_fee = ISNULL(st.tuition_fee, 0),
            admission_fee = ISNULL(st.admission_fee, 0),
            security_fee = ISNULL(st.security_fee, 0),
            registration_fee = ISNULL(st.registration_fee, 0),
            exam_fee = ISNULL(st.exam_fee, 0),
            transport_fee = ISNULL(st.transport_fee, 0),
            misc_fee = ISNULL(st.misc_fee, 0),
            last_updated = GETDATE()
          FROM FeeSettings fs
          JOIN Classes c ON c.id = fs.class_id
          JOIN Campuses cp ON cp.id = c.campus_id AND cp.isActive = 1
          JOIN FeeStructures st ON st.class_id = c.id
          WHERE (@campusId IS NULL OR c.campus_id = @campusId)
            AND (
              @overwrite = 1
              OR ISNULL(fs.monthly_fee, 0) = 0
            )
        `);

      const insertResult = await pool.request()
        .input("campusId", campusFilter || null)
        .query(`
          INSERT INTO FeeSettings (
            id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee,
            transport_fee, misc_fee, summer_camp_fee, id_card_fee, trip_fee, last_updated
          )
          SELECT
            CONVERT(NVARCHAR(50), NEWID()),
            c.id,
            ISNULL(st.tuition_fee, 0),
            ISNULL(st.admission_fee, 0),
            ISNULL(st.security_fee, 0),
            ISNULL(st.registration_fee, 0),
            ISNULL(st.exam_fee, 0),
            ISNULL(st.transport_fee, 0),
            ISNULL(st.misc_fee, 0),
            0,
            0,
            0,
            GETDATE()
          FROM Classes c
          JOIN Campuses cp ON cp.id = c.campus_id AND cp.isActive = 1
          JOIN FeeStructures st ON st.class_id = c.id
          LEFT JOIN FeeSettings fs ON fs.class_id = c.id
          WHERE fs.id IS NULL
            AND (@campusId IS NULL OR c.campus_id = @campusId)
        `);

      res.json({
        message: "Fee settings synced from fee structures",
        updatedCount: Number(updateResult.rowsAffected?.[0] || 0),
        insertedCount: Number(insertResult.rowsAffected?.[0] || 0),
        overwrite,
      });
    } catch (err) {
      sendServerError(res, err, "Error syncing fee settings from structures");
    }
  });

  const syncAllClassFeeStructures = async (req: Request, res: Response) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.body?.campusId);
      if (denied) return res.status(403).json({ message: "User is not assigned to a campus" });
      if (campusFilter) {
        const campusErr = await assertCampusFilterWrite(authUser, campusFilter);
        if (campusErr) return res.status(403).json({ message: campusErr });
      }

      const request = pool.request().input("campusId", campusFilter || null);
      const summary = await request.query(`
        WITH MissingClasses AS (
          SELECT c.id AS class_id, c.campus_id, c.class_name
          FROM Classes c
          JOIN Campuses cp ON cp.id = c.campus_id AND cp.isActive = 1
          LEFT JOIN FeeStructures fs ON fs.class_id = c.id
          WHERE fs.id IS NULL
            AND (@campusId IS NULL OR c.campus_id = @campusId)
        )
        SELECT
          COUNT(1) AS missingCount,
          SUM(CASE WHEN tmpl.id IS NULL THEN 0 ELSE 1 END) AS templateCount
        FROM MissingClasses mc
        OUTER APPLY (
          SELECT TOP 1 fs.id
          FROM FeeStructures fs
          JOIN Classes c2 ON c2.id = fs.class_id
          WHERE c2.campus_id = mc.campus_id
            AND c2.class_name = mc.class_name
          ORDER BY fs.id
        ) tmpl
      `);

      const missingCount = Number(summary.recordset?.[0]?.missingCount || 0);
      const templateCount = Number(summary.recordset?.[0]?.templateCount || 0);
      if (missingCount === 0) {
        return res.json({
          message: "All classes already have fee structures",
          createdCount: 0,
          templateCopiedCount: 0,
          zeroDefaultCount: 0,
        });
      }

      const insertResult = await pool.request()
        .input("campusId", campusFilter || null)
        .query(`
          WITH MissingClasses AS (
            SELECT c.id AS class_id, c.campus_id, c.class_name
            FROM Classes c
            JOIN Campuses cp ON cp.id = c.campus_id AND cp.isActive = 1
            LEFT JOIN FeeStructures fs ON fs.class_id = c.id
            WHERE fs.id IS NULL
              AND (@campusId IS NULL OR c.campus_id = @campusId)
          )
          INSERT INTO FeeStructures (
            id, campus_id, class_id, tuition_fee, admission_fee, exam_fee, transport_fee, misc_fee
          )
          SELECT
            CONVERT(NVARCHAR(50), NEWID()) AS id,
            mc.campus_id,
            mc.class_id,
            ISNULL(tmpl.tuition_fee, 0),
            ISNULL(tmpl.admission_fee, 0),
            ISNULL(tmpl.exam_fee, 0),
            ISNULL(tmpl.transport_fee, 0),
            ISNULL(tmpl.misc_fee, 0)
          FROM MissingClasses mc
          OUTER APPLY (
            SELECT TOP 1
              fs.tuition_fee,
              fs.admission_fee,
              fs.exam_fee,
              fs.transport_fee,
              fs.misc_fee
            FROM FeeStructures fs
            JOIN Classes c2 ON c2.id = fs.class_id
            WHERE c2.campus_id = mc.campus_id
              AND c2.class_name = mc.class_name
            ORDER BY fs.id
          ) tmpl
        `);

      const createdCount = Number(insertResult.rowsAffected?.[0] || 0);
      res.json({
        message: "Fee structures initialized for missing classes",
        createdCount,
        templateCopiedCount: templateCount,
        zeroDefaultCount: Math.max(0, createdCount - templateCount),
      });
    } catch (err) {
      sendServerError(res, err, "Error syncing fee structures for classes");
    }
  };
  app.post("/api/fee-structures/sync-all-classes", requireRoles(ADMIN_ROLES), syncAllClassFeeStructures);
  app.post("/api/feestructures/sync-all-classes", requireRoles(ADMIN_ROLES), syncAllClassFeeStructures);
  app.post("/api/feeStructures/sync-all-classes", requireRoles(ADMIN_ROLES), syncAllClassFeeStructures);

  app.get("/api/fees/stats", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) {
        return res.json({
          totalCount: 0, totalBilled: 0, totalPaid: 0, monthlyCollected: 0, otherCollected: 0, totalOutstanding: 0, defaulters: 0,
        });
      }

      const request = pool.request();
      const whereClause = buildFeeFilterClauses(req, request, campusFilter);
      const baseFrom = `
        FROM Fees f
        JOIN Students s ON f.student_id = s.id
        ${whereClause}
      `;

      const result = await request.query(`
        SELECT
          COUNT(*) AS totalCount,
          ISNULL(SUM(ISNULL(f.amount, 0) + ISNULL(f.arrears, 0) + ISNULL(f.fine_amount, 0) - ISNULL(f.discount_amount, 0)), 0) AS totalBilled,
          ISNULL(SUM(f.paid_amount), 0) AS totalPaid,
          ISNULL(SUM(CASE WHEN ISNULL(f.fee_type, 'Monthly') = 'Monthly' THEN ISNULL(f.paid_amount, 0) ELSE 0 END), 0) AS monthlyCollected,
          ISNULL(SUM(CASE WHEN ISNULL(f.fee_type, 'Monthly') <> 'Monthly' THEN ISNULL(f.paid_amount, 0) ELSE 0 END), 0) AS otherCollected,
          ISNULL(SUM(CASE WHEN ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END), 0) AS totalOutstanding,
          COUNT(DISTINCT CASE WHEN f.status IN ('Unpaid', 'Partially Paid', 'Overdue', 'Pending') THEN f.student_id END) AS defaulters
        ${baseFrom}
      `);

      const row = result.recordset[0] || {};
      res.json({
        totalCount: row.totalCount ?? 0,
        totalBilled: row.totalBilled ?? 0,
        totalPaid: row.totalPaid ?? 0,
        monthlyCollected: row.monthlyCollected ?? 0,
        otherCollected: row.otherCollected ?? 0,
        totalOutstanding: row.totalOutstanding ?? 0,
        defaulters: row.defaulters ?? 0,
      });
    } catch (err) {
      sendServerError(res, err, "Error fetching fee stats");
    }
  });

  app.get("/api/fees/kuickpay-customer-charge", requireFeeAction("view"), async (_req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const cfg = await loadKuickpayConfig(pool);
      res.json({ kuickpayCustomerCharge: kuickpayCustomerChargePkr(cfg) });
    } catch (err) {
      sendServerError(res, err, "Error fetching Kuickpay customer charge");
    }
  });

  // Specialized Fee Vouchers Route (Updated for QuickPay)
  app.get("/api/fees", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) {
        const { page, limit } = parsePagination(req);
        return res.json({ data: [], page, limit, total: 0 });
      }

      const { page, limit, offset } = parsePagination(req);
      const request = pool.request();
      const whereClause = buildFeeFilterClauses(req, request, campusFilter);

      const baseFrom = `
        FROM Fees f
        JOIN Students s ON f.student_id = s.id
        LEFT JOIN Classes cl ON s.class_id = cl.id
        LEFT JOIN Campuses cp ON s.campus_id = cp.id
        ${whereClause}
      `;

      const countResult = await request.query(`SELECT COUNT(*) AS total ${baseFrom}`);
      const total = countResult.recordset[0]?.total ?? 0;

      const query = `
        SELECT 
          f.id,
          f.student_id AS studentId,
          f.amount,
          f.month,
          f.year,
          f.status,
          f.fee_type AS feeType,
          f.paid_amount AS paidAmount,
          f.discount_amount AS discountAmount,
          f.fine_amount AS fineAmount,
          f.balance_amount AS balanceAmount,
          f.payment_history AS paymentHistory,
          f.tuition_fee AS tuitionFee,
          f.admission_fee AS admissionFee,
          f.exam_fee AS examFee,
          f.transport_fee AS transportFee,
          f.misc_fee AS miscFee,
          f.arrears AS arrears,
          f.security_fee AS securityFee,
          f.registration_fee AS registrationFee,
          f.kuickpay_consumer_number AS kuickpayConsumerNumber,
          f.summer_camp_fee AS summerCampFee,
          f.id_card_fee AS idCardFee,
          f.trip_fee AS tripFee,
          f.months_label AS monthsLabel,
          COALESCE(f.campus_name_snapshot, cp.campus_name) AS campusName,
          f.transaction_ref AS transactionRef,
          f.payment_method AS paymentMethod,
          CONVERT(VARCHAR, f.payment_date, 23) AS paymentDate,
          CONVERT(VARCHAR, f.due_date, 23) AS dueDate,
          CONVERT(VARCHAR, f.validity_date, 23) AS validityDate,
          CONVERT(VARCHAR, f.created_at, 23) AS createdAt,
          s.student_name AS studentName,
          s.father_name AS fatherName,
          s.admission_no AS rollNumber,
          s.campus_id AS campusId,
          s.outstanding_fees AS outstandingFees,
          cl.class_name AS className
        ${baseFrom}
        ORDER BY f.created_at DESC
        OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY
      `;

      const result = await request.query(query);
      const cfg = await loadKuickpayConfig(pool);
      return res.json({
        data: result.recordset,
        page,
        limit,
        total,
        kuickpayCustomerCharge: kuickpayCustomerChargePkr(cfg),
      });
    } catch (err) {
      console.error("Error fetching fees:", err);
      res.status(500).json({ message: "Error fetching fees", error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/feevouchers", async (req, res) => {
    // Alias for /api/fees
    res.redirect(307, "/api/fees");
  });

  const handleFeeUpdate = async (req: Request, res: Response) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const { id } = req.params;
      const f = req.body;

      const currentResult = await pool.request()
        .input("id", id)
        .query("SELECT * FROM Fees WHERE id = @id");

      if (currentResult.recordset.length === 0) {
        return res.status(404).json({ message: "Fee record not found" });
      }

      const currentFee = currentResult.recordset[0];
      const studentId = currentFee.student_id;
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const studentCampusResult = await pool.request()
        .input("studentId", studentId)
        .query("SELECT campus_id FROM Students WHERE id = @studentId");
      const studentCampus = studentCampusResult.recordset[0];
      if (!studentCampus) return res.status(404).json({ message: "Student not found" });
      const campusErr = await assertCampusWrite(authUser, studentCampus.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const newPayment = parseFloat(f.receivedAmount || 0);
      const newDiscount = parseFloat(f.discountAmount || 0);
      const newFine = parseFloat(f.fineAmount || 0);

      const totalPaidSoFar = (currentFee.paid_amount || 0) + newPayment;
      const totalDiscount = (currentFee.discount_amount || 0) + newDiscount;
      const totalFine = (currentFee.fine_amount || 0) + newFine;

      const baseAmount = parseFloat(currentFee.amount || 0) + parseFloat(currentFee.arrears || 0);
      const netPayable = baseAmount + totalFine - totalDiscount;
      const balanceAmount = netPayable - totalPaidSoFar;

      let status = "Unpaid";
      if (balanceAmount <= 0) {
        status = "Paid";
      } else if (totalPaidSoFar > 0) {
        status = "Partially Paid";
      }

      let history: unknown[] = [];
      try {
        history = JSON.parse(currentFee.payment_history || "[]");
      } catch {
        history = [];
      }

      if (newPayment > 0 || newDiscount > 0 || newFine > 0) {
        history.push({
          date: new Date().toISOString(),
          amount: newPayment,
          discount: newDiscount,
          fine: newFine,
          method: f.paymentMethod || "Cash",
          ref: f.transactionRef || "Internal",
        });
      }

      await pool.request()
        .input("id", id)
        .input("status", status)
        .input("transaction_ref", f.transactionRef || currentFee.transaction_ref)
        .input("payment_method", f.paymentMethod || currentFee.payment_method)
        .input("payment_date", new Date())
        .input("paid_amount", totalPaidSoFar)
        .input("discount_amount", totalDiscount)
        .input("fine_amount", totalFine)
        .input("balance_amount", balanceAmount < 0 ? 0 : balanceAmount)
        .input("payment_history", JSON.stringify(history))
        .query(`
          UPDATE Fees SET 
            status = @status,
            transaction_ref = @transaction_ref,
            payment_method = @payment_method,
            payment_date = @payment_date,
            paid_amount = @paid_amount,
            discount_amount = @discount_amount,
            fine_amount = @fine_amount,
            balance_amount = @balance_amount,
            payment_history = @payment_history
          WHERE id = @id
        `);

      if (newPayment > 0 || newDiscount > 0 || newFine > 0) {
        await insertFeeAuditLog({
          feeId: id,
          studentId,
          campusId: studentCampus.campus_id,
          actionType: "payment",
          amount: newPayment,
          previousAmount: Number(currentFee.amount || 0),
          newAmount: Number(currentFee.amount || 0),
          previousPaid: Number(currentFee.paid_amount || 0),
          newPaid: totalPaidSoFar,
          previousBalance: Number(currentFee.balance_amount || 0),
          newBalance: balanceAmount < 0 ? 0 : balanceAmount,
          previousStatus: currentFee.status,
          newStatus: status,
          reason: f.transactionRef || f.paymentMethod || "Payment recorded",
          performedBy: authUser.username || req.auth?.username || "unknown",
          notes: `Discount ${newDiscount}; fine ${newFine}; method ${f.paymentMethod || "Cash"}`,
        });
      }

      if (newPayment > 0) {
        await recomputeStudentOutstanding(studentId);
      }

      res.json({ ...f, id, status, balanceAmount: balanceAmount < 0 ? 0 : balanceAmount });
    } catch (err) {
      console.error("Error updating fee:", err);
      res.status(500).json({ message: "Error updating fee", error: err instanceof Error ? err.message : String(err) });
    }
  };

  app.put("/api/fees/:id", requireFeeAction("update"), handleFeeUpdate);
  app.put("/api/feevouchers/:id", requireFeeAction("update"), handleFeeUpdate);
  // Dedicated payment route (avoids generic CRUD role gates on older deploys / proxies)
  app.post("/api/fees/:id/record-payment", requireFeeAction("update"), handleFeeUpdate);

  const feeStatusFromBalance = (paidAmount: number, balanceAmount: number) => {
    if (balanceAmount <= 0) return "Paid";
    if (paidAmount > 0) return "Partially Paid";
    return "Unpaid";
  };

  app.post("/api/fees/:id/reverse-payment", requireFeeAction("update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const { id } = req.params;
      const historyIndex = Number(req.body?.historyIndex);
      const reason = String(req.body?.reason || "").trim();
      const asIncomeReversal = Boolean(req.body?.asIncomeReversal);
      if (!Number.isInteger(historyIndex) || historyIndex < 0) {
        return res.status(400).json({ message: "historyIndex is required" });
      }
      if (!reason) return res.status(400).json({ message: "reason is required" });

      const currentResult = await pool.request().input("id", id).query("SELECT * FROM Fees WHERE id = @id");
      const currentFee = currentResult.recordset[0];
      if (!currentFee) return res.status(404).json({ message: "Fee record not found" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const studentCampusResult = await pool.request()
        .input("studentId", currentFee.student_id)
        .query("SELECT campus_id FROM Students WHERE id = @studentId");
      const studentCampus = studentCampusResult.recordset[0];
      if (!studentCampus) return res.status(404).json({ message: "Student not found" });
      const campusErr = await assertCampusWrite(authUser, studentCampus.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      let history: Array<Record<string, unknown>> = [];
      try {
        history = JSON.parse(currentFee.payment_history || "[]");
        if (!Array.isArray(history)) history = [];
      } catch {
        history = [];
      }
      if (historyIndex >= history.length) {
        return res.status(400).json({ message: "Invalid payment history index" });
      }

      const entry = history[historyIndex];
      if (entry?.reversed) {
        return res.status(409).json({ message: "Payment already reversed" });
      }
      const entryType = String(entry?.type || "payment");
      if (entryType === "adjustment" || entryType === "reversal") {
        return res.status(400).json({ message: "Only collection payments can be reversed here" });
      }

      const reverseAmount = Number(entry?.amount || 0);
      const reverseDiscount = Number(entry?.discount || 0);
      const reverseFine = Number(entry?.fine || 0);
      if (reverseAmount <= 0 && reverseDiscount <= 0 && reverseFine <= 0) {
        return res.status(400).json({ message: "Nothing to reverse on this history entry" });
      }

      const paidAmount = Math.max(0, Number(currentFee.paid_amount || 0) - reverseAmount);
      const discountAmount = Math.max(0, Number(currentFee.discount_amount || 0) - reverseDiscount);
      const fineAmount = Math.max(0, Number(currentFee.fine_amount || 0) - reverseFine);
      const baseAmount = Number(currentFee.amount || 0) + Number(currentFee.arrears || 0);
      const netPayable = baseAmount + fineAmount - discountAmount;
      const balanceAmount = Math.max(0, netPayable - paidAmount);
      const status = feeStatusFromBalance(paidAmount, balanceAmount);
      const reversedOn = new Date().toISOString();
      const actor = authUser.username || req.auth?.username || "unknown";

      history[historyIndex] = {
        ...entry,
        reversed: true,
        reversedOn,
        reversedBy: actor,
        reverseReason: reason,
        reverseKind: asIncomeReversal ? "income" : "collection",
      };
      history.push({
        type: "reversal",
        date: reversedOn,
        amount: -reverseAmount,
        discount: -reverseDiscount,
        fine: -reverseFine,
        method: asIncomeReversal ? "Income Reversal" : "Collection Reversal",
        ref: `REV-${historyIndex + 1}`,
        reason,
        reversedBy: actor,
        reversedOn,
        sourceIndex: historyIndex,
      });

      await pool.request()
        .input("id", id)
        .input("status", status)
        .input("paid_amount", paidAmount)
        .input("discount_amount", discountAmount)
        .input("fine_amount", fineAmount)
        .input("balance_amount", balanceAmount)
        .input("payment_history", JSON.stringify(history))
        .query(`
          UPDATE Fees SET
            status = @status,
            paid_amount = @paid_amount,
            discount_amount = @discount_amount,
            fine_amount = @fine_amount,
            balance_amount = @balance_amount,
            payment_history = @payment_history
          WHERE id = @id
        `);

      await insertFeeAuditLog({
        feeId: id,
        studentId: currentFee.student_id,
        campusId: studentCampus.campus_id,
        actionType: asIncomeReversal ? "income_reversal" : "collection_reversal",
        amount: reverseAmount,
        previousAmount: Number(currentFee.amount || 0),
        newAmount: Number(currentFee.amount || 0),
        previousPaid: Number(currentFee.paid_amount || 0),
        newPaid: paidAmount,
        previousBalance: Number(currentFee.balance_amount || 0),
        newBalance: balanceAmount,
        previousStatus: currentFee.status,
        newStatus: status,
        reason,
        performedBy: actor,
        notes: `Reversed history index ${historyIndex}; discount ${reverseDiscount}; fine ${reverseFine}`,
      });

      await recomputeStudentOutstanding(currentFee.student_id);
      res.json({
        message: asIncomeReversal ? "Income reversed" : "Collection reversed",
        id,
        status,
        paidAmount,
        balanceAmount,
        history,
      });
    } catch (err) {
      sendServerError(res, err, "Error reversing payment");
    }
  });

  /** Full voucher reverse / void (#53) — unpaid → Cancelled; paid/partial → unpaid with audit */
  app.post("/api/fees/:id/reverse-voucher", requireFeeAction("update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const { id } = req.params;
      const reason = String(req.body?.reason || "").trim();
      if (!reason) return res.status(400).json({ message: "reason is required" });

      const currentResult = await pool.request().input("id", id).query("SELECT * FROM Fees WHERE id = @id");
      const currentFee = currentResult.recordset[0];
      if (!currentFee) return res.status(404).json({ message: "Fee record not found" });
      if (String(currentFee.status) === "Cancelled") {
        return res.status(409).json({ message: "Voucher already cancelled" });
      }

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const studentCampusResult = await pool.request()
        .input("studentId", currentFee.student_id)
        .query("SELECT campus_id FROM Students WHERE id = @studentId");
      const studentCampus = studentCampusResult.recordset[0];
      if (!studentCampus) return res.status(404).json({ message: "Student not found" });
      const campusErr = await assertCampusWrite(authUser, studentCampus.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const actor = authUser.username || req.auth?.username || "unknown";
      const prevPaid = Number(currentFee.paid_amount || 0);
      const prevBalance = Number(currentFee.balance_amount || 0);
      const prevStatus = String(currentFee.status || "");
      const baseAmount = Number(currentFee.amount || 0) + Number(currentFee.arrears || 0);
      const discountAmount = Number(currentFee.discount_amount || 0);
      const fineAmount = Number(currentFee.fine_amount || 0);
      const netPayable = Math.max(0, baseAmount + fineAmount - discountAmount);

      let history: Array<Record<string, unknown>> = [];
      try {
        history = JSON.parse(currentFee.payment_history || "[]");
        if (!Array.isArray(history)) history = [];
      } catch {
        history = [];
      }

      const reversedOn = new Date().toISOString();
      history = history.map((entry) =>
        entry && !entry.reversed && String(entry.type || "payment") !== "reversal"
          ? { ...entry, reversed: true, reversedOn, reversedBy: actor, reverseReason: reason, reverseKind: "voucher" }
          : entry
      );
      history.push({
        type: "reversal",
        date: reversedOn,
        amount: -prevPaid,
        method: "Voucher Reverse",
        ref: "VOUCHER-REV",
        reason,
        reversedBy: actor,
      });

      const newStatus = prevPaid > 0 || prevStatus === "Paid" || prevStatus === "Partially Paid"
        ? "Unpaid"
        : "Cancelled";
      const newPaid = 0;
      const newBalance = newStatus === "Cancelled" ? 0 : netPayable;

      await pool.request()
        .input("id", id)
        .input("status", newStatus)
        .input("paid_amount", newPaid)
        .input("balance_amount", newBalance)
        .input("payment_history", JSON.stringify(history))
        .query(`
          UPDATE Fees SET
            status = @status,
            paid_amount = @paid_amount,
            balance_amount = @balance_amount,
            payment_method = NULL,
            payment_date = NULL,
            transaction_ref = CASE WHEN @status = 'Cancelled' THEN transaction_ref ELSE NULL END,
            payment_history = @payment_history
          WHERE id = @id
        `);

      await insertFeeAuditLog({
        feeId: id,
        studentId: currentFee.student_id,
        campusId: studentCampus.campus_id,
        actionType: "collection_reversal",
        amount: prevPaid,
        previousPaid: prevPaid,
        newPaid,
        previousBalance: prevBalance,
        newBalance,
        previousStatus: prevStatus,
        newStatus,
        reason,
        performedBy: actor,
        notes: "Full voucher reverse",
      });

      await recomputeStudentOutstanding(currentFee.student_id);
      res.json({
        message: newStatus === "Cancelled" ? "Voucher cancelled" : "Voucher reversed to unpaid",
        id,
        status: newStatus,
        paidAmount: newPaid,
        balanceAmount: newBalance,
      });
    } catch (err) {
      sendServerError(res, err, "Error reversing voucher");
    }
  });

  app.post("/api/fees/:id/adjust", requireFeeAction("update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const { id } = req.params;
      const amount = Math.abs(Number(req.body?.amount || 0));
      const adjustmentType = String(req.body?.adjustmentType || req.body?.type || "").toLowerCase();
      const reason = String(req.body?.reason || "").trim();
      const adjustDate = String(req.body?.date || new Date().toISOString().slice(0, 10));

      if (!(amount > 0)) return res.status(400).json({ message: "amount must be greater than zero" });
      if (adjustmentType !== "increase" && adjustmentType !== "decrease") {
        return res.status(400).json({ message: "adjustmentType must be increase or decrease" });
      }
      if (!reason) return res.status(400).json({ message: "reason is required" });

      const currentResult = await pool.request().input("id", id).query("SELECT * FROM Fees WHERE id = @id");
      const currentFee = currentResult.recordset[0];
      if (!currentFee) return res.status(404).json({ message: "Fee record not found" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const studentCampusResult = await pool.request()
        .input("studentId", currentFee.student_id)
        .query("SELECT campus_id FROM Students WHERE id = @studentId");
      const studentCampus = studentCampusResult.recordset[0];
      if (!studentCampus) return res.status(404).json({ message: "Student not found" });
      const campusErr = await assertCampusWrite(authUser, studentCampus.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const delta = adjustmentType === "increase" ? amount : -amount;
      const nextAmount = Math.max(0, Number(currentFee.amount || 0) + delta);
      const paidAmount = Number(currentFee.paid_amount || 0);
      const discountAmount = Number(currentFee.discount_amount || 0);
      const fineAmount = Number(currentFee.fine_amount || 0);
      const arrears = Number(currentFee.arrears || 0);
      const netPayable = nextAmount + arrears + fineAmount - discountAmount;
      const balanceAmount = Math.max(0, netPayable - paidAmount);
      const status = feeStatusFromBalance(paidAmount, balanceAmount);
      const actor = authUser.username || req.auth?.username || "unknown";
      const adjustedOn = new Date().toISOString();

      let history: Array<Record<string, unknown>> = [];
      try {
        history = JSON.parse(currentFee.payment_history || "[]");
        if (!Array.isArray(history)) history = [];
      } catch {
        history = [];
      }
      history.push({
        type: "adjustment",
        date: adjustedOn,
        amount: delta,
        adjustmentType,
        reason,
        adjustedBy: actor,
        adjustedOn,
        adjustDate,
        method: "Fee Adjustment",
        ref: `ADJ-${adjustmentType}`,
      });

      await pool.request()
        .input("id", id)
        .input("amount", nextAmount)
        .input("status", status)
        .input("balance_amount", balanceAmount)
        .input("payment_history", JSON.stringify(history))
        .query(`
          UPDATE Fees SET
            amount = @amount,
            status = @status,
            balance_amount = @balance_amount,
            payment_history = @payment_history
          WHERE id = @id
        `);

      const prevAmount = Number(currentFee.amount || 0);
      const prevBalance = Number(currentFee.balance_amount || 0);
      await insertFeeAuditLog({
        feeId: id,
        studentId: currentFee.student_id,
        campusId: studentCampus.campus_id,
        actionType: adjustmentType === "increase" ? "adjustment_increase" : "adjustment_decrease",
        amount,
        previousAmount: prevAmount,
        newAmount: nextAmount,
        previousPaid: paidAmount,
        newPaid: paidAmount,
        previousBalance: prevBalance,
        newBalance: balanceAmount,
        previousStatus: currentFee.status,
        newStatus: status,
        reason,
        performedBy: actor,
        notes: `Adjustment date ${adjustDate}; delta ${delta}`,
      });

      await recomputeStudentOutstanding(currentFee.student_id);
      res.json({
        message: `Fee ${adjustmentType}d by Rs. ${amount.toLocaleString()}`,
        id,
        previousAmount: prevAmount,
        amount: nextAmount,
        previousBalance: prevBalance,
        balanceAmount,
        status,
        adjustmentType,
        delta,
        history,
      });
    } catch (err) {
      sendServerError(res, err, "Error adjusting fee");
    }
  });

  app.get("/api/fees/audit-summary", requireFeeAction("view"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.status(403).json({ message: "User is not assigned to a campus" });

      const request = pool.request();
      const campusClause = campusMatchOrAll(request, campusFilter, "campus_id", "campusId");
      const summary = await request.query(`
        SELECT
          ISNULL(SUM(CASE WHEN action_type IN ('collection_reversal', 'income_reversal') THEN amount ELSE 0 END), 0) AS totalReversed,
          ISNULL(SUM(CASE WHEN action_type = 'collection_reversal' THEN amount ELSE 0 END), 0) AS collectionReversed,
          ISNULL(SUM(CASE WHEN action_type = 'income_reversal' THEN amount ELSE 0 END), 0) AS incomeReversed,
          ISNULL(SUM(CASE WHEN action_type = 'adjustment_increase' THEN amount ELSE 0 END), 0) AS totalIncrease,
          ISNULL(SUM(CASE WHEN action_type = 'adjustment_decrease' THEN amount ELSE 0 END), 0) AS totalDecrease,
          ISNULL(SUM(CASE WHEN action_type = 'payment' THEN amount ELSE 0 END), 0) AS totalPaymentsLogged,
          COUNT(*) AS totalEvents,
          COUNT(DISTINCT student_id) AS affectedStudents
        FROM FeeAuditLog
        WHERE ${campusClause}
      `);

      res.json(summary.recordset[0] || {
        totalReversed: 0,
        collectionReversed: 0,
        incomeReversed: 0,
        totalIncrease: 0,
        totalDecrease: 0,
        totalPaymentsLogged: 0,
        totalEvents: 0,
        affectedStudents: 0,
      });
    } catch (err) {
      sendServerError(res, err, "Error fetching fee audit summary");
    }
  });

  app.get("/api/fees/audit-log", requireFeeAction("view"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.status(403).json({ message: "User is not assigned to a campus" });

      const tab = String(req.query.tab || "all").toLowerCase();
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const feeId = String(req.query.feeId || "").trim();
      const studentId = String(req.query.studentId || "").trim();

      let actionFilter = "";
      if (tab === "reversals") {
        actionFilter = "AND a.action_type IN ('collection_reversal', 'income_reversal')";
      } else if (tab === "adjustments") {
        actionFilter = "AND a.action_type IN ('adjustment_increase', 'adjustment_decrease')";
      } else if (tab === "voucher-changes") {
        actionFilter = "AND a.action_type IN ('payment', 'income_reversal', 'collection_reversal', 'adjustment_increase', 'adjustment_decrease')";
      } else if (tab === "payments") {
        actionFilter = "AND a.action_type = 'payment'";
      }

      const request = pool.request()
        .input("campusId", campusFilter || null)
        .input("feeId", feeId || null)
        .input("studentId", studentId || null)
        .input("limit", limit);

      const result = await request.query(`
        SELECT TOP (@limit)
          a.id,
          a.fee_id AS feeId,
          a.student_id AS studentId,
          a.campus_id AS campusId,
          a.action_type AS actionType,
          a.amount,
          a.previous_amount AS previousAmount,
          a.new_amount AS newAmount,
          a.previous_paid AS previousPaid,
          a.new_paid AS newPaid,
          a.previous_balance AS previousBalance,
          a.new_balance AS newBalance,
          a.previous_status AS previousStatus,
          a.new_status AS newStatus,
          a.reason,
          a.performed_by AS performedBy,
          a.notes,
          CONVERT(VARCHAR, a.performed_on, 120) AS performedOn,
          s.student_name AS studentName,
          s.admission_no AS rollNumber,
          s.father_name AS fatherName,
          cp.campus_name AS campusName,
          f.fee_type AS feeType,
          f.month AS feeMonth,
          f.year AS feeYear,
          f.status AS voucherStatus
        FROM FeeAuditLog a
        JOIN Students s ON s.id = a.student_id
        LEFT JOIN Campuses cp ON cp.id = ISNULL(a.campus_id, s.campus_id)
        LEFT JOIN Fees f ON f.id = a.fee_id
        WHERE (@campusId IS NULL OR a.campus_id = @campusId OR s.campus_id = @campusId)
          AND (@feeId IS NULL OR a.fee_id = @feeId)
          AND (@studentId IS NULL OR a.student_id = @studentId)
          ${actionFilter}
        ORDER BY a.performed_on DESC
      `);

      res.json(result.recordset);
    } catch (err) {
      sendServerError(res, err, "Error fetching fee audit log");
    }
  });

  app.get("/api/fees/recent-collections", requireFeeAction("view"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.status(403).json({ message: "User is not assigned to a campus" });

      const year = Number(req.query.year) || new Date().getFullYear();
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
      const request = pool.request()
        .input("year", year)
        .input("campusId", campusFilter || null)
        .input("limit", limit);

      const result = await request.query(`
        SELECT TOP (@limit)
          f.id,
          f.student_id AS studentId,
          s.student_name AS studentName,
          s.admission_no AS rollNumber,
          f.amount,
          f.paid_amount AS paidAmount,
          f.balance_amount AS balanceAmount,
          f.status,
          f.fee_type AS feeType,
          f.payment_history AS paymentHistory,
          f.payment_method AS paymentMethod,
          CONVERT(VARCHAR, f.payment_date, 23) AS paymentDate,
          COALESCE(f.campus_name_snapshot, cp.campus_name) AS campusName
        FROM Fees f
        JOIN Students s ON s.id = f.student_id
        LEFT JOIN Campuses cp ON cp.id = s.campus_id
        WHERE f.year = @year
          AND ISNULL(f.paid_amount, 0) > 0
          AND (@campusId IS NULL OR s.campus_id = @campusId)
        ORDER BY ISNULL(f.payment_date, f.created_at) DESC
      `);

      const rows = result.recordset.map((row: Record<string, unknown>) => {
        let history: Array<Record<string, unknown>> = [];
        try {
          history = JSON.parse(String(row.paymentHistory || "[]"));
          if (!Array.isArray(history)) history = [];
        } catch {
          history = [];
        }
        const collections = history
          .map((h, index) => ({ ...(h as Record<string, unknown>), historyIndex: index }))
          .filter((h: Record<string, unknown>) =>
            Number(h.amount || 0) > 0 &&
            !h.reversed &&
            String(h.type || "payment") !== "adjustment" &&
            String(h.type || "") !== "reversal"
          );
        return { ...row, collections };
      }).filter((row: { collections: unknown[] }) => row.collections.length > 0);

      res.json(rows);
    } catch (err) {
      sendServerError(res, err, "Error fetching recent collections");
    }
  });

  app.patch("/api/fees/:id/voucher", requireFeeAction("update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const { id } = req.params;
      const body = req.body || {};

      const currentResult = await pool.request()
        .input("id", id)
        .query("SELECT * FROM Fees WHERE id = @id");
      if (!currentResult.recordset[0]) return res.status(404).json({ message: "Fee record not found" });
      const currentFee = currentResult.recordset[0];

      if (currentFee.status === "Paid" || (currentFee.paid_amount || 0) > 0) {
        return res.status(409).json({ message: "Only unpaid vouchers with no payments can be edited" });
      }

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const studentCampusResult = await pool.request()
        .input("studentId", currentFee.student_id)
        .query("SELECT campus_id FROM Students WHERE id = @studentId");
      const studentCampus = studentCampusResult.recordset[0];
      if (!studentCampus) return res.status(404).json({ message: "Student not found" });
      const campusErr = await assertCampusWrite(authUser, studentCampus.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const tuitionFee = Number(body.tuitionFee ?? currentFee.tuition_fee ?? 0);
      const admissionFee = Number(body.admissionFee ?? currentFee.admission_fee ?? 0);
      const securityFee = Number(body.securityFee ?? currentFee.security_fee ?? 0);
      const registrationFee = Number(body.registrationFee ?? currentFee.registration_fee ?? 0);
      const examFee = Number(body.examFee ?? currentFee.exam_fee ?? 0);
      const transportFee = Number(body.transportFee ?? currentFee.transport_fee ?? 0);
      const miscFee = Number(body.miscFee ?? currentFee.misc_fee ?? 0);
      const arrears = Number(body.arrears ?? currentFee.arrears ?? 0);
      const dueDate = body.dueDate ?? currentFee.due_date;
      const validityDate = body.validityDate ?? currentFee.validity_date;
      const amount = tuitionFee + admissionFee + securityFee + registrationFee + examFee + transportFee + miscFee;
      const balanceAmount = amount + arrears;

      await pool.request()
        .input("id", id)
        .input("amount", amount)
        .input("tuition_fee", tuitionFee)
        .input("admission_fee", admissionFee)
        .input("security_fee", securityFee)
        .input("registration_fee", registrationFee)
        .input("exam_fee", examFee)
        .input("transport_fee", transportFee)
        .input("misc_fee", miscFee)
        .input("arrears", arrears)
        .input("balance_amount", balanceAmount)
        .input("due_date", dueDate || null)
        .input("validity_date", validityDate || null)
        .query(`
          UPDATE Fees SET
            amount = @amount,
            tuition_fee = @tuition_fee,
            admission_fee = @admission_fee,
            security_fee = @security_fee,
            registration_fee = @registration_fee,
            exam_fee = @exam_fee,
            transport_fee = @transport_fee,
            misc_fee = @misc_fee,
            arrears = @arrears,
            balance_amount = @balance_amount,
            due_date = @due_date,
            validity_date = @validity_date
          WHERE id = @id
        `);

      await recomputeStudentOutstanding(currentFee.student_id);
      res.json({ message: "Voucher updated", id, amount, balanceAmount });
    } catch (err) {
      console.error("Error editing voucher:", err);
      res.status(500).json({ message: "Error editing voucher", error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/fees/:id/regenerate", requireFeeAction("update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const { id } = req.params;

      const currentResult = await pool.request()
        .input("id", id)
        .query(`
          SELECT f.*, s.admission_date, s.campus_id, s.class_id, cp.campus_name,
            s.standard_tuition_fee, s.standard_fee_discount
          FROM Fees f
          JOIN Students s ON s.id = f.student_id
          LEFT JOIN Campuses cp ON cp.id = s.campus_id
          WHERE f.id = @id
        `);
      if (!currentResult.recordset[0]) return res.status(404).json({ message: "Fee record not found" });
      const fee = currentResult.recordset[0];

      if (fee.status === "Paid" || (fee.paid_amount || 0) > 0) {
        return res.status(409).json({ message: "Only unpaid vouchers with no payments can be regenerated" });
      }

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const campusErr = await assertCampusWrite(authUser, fee.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const month = fee.month;
      const year = fee.year;
      const sessionLabel = deriveAcademicSession(year, month);

      const structureResult = await pool.request()
        .input("campusId", fee.campus_id)
        .input("session", sessionLabel)
        .query(`
          SELECT TOP 1
            ISNULL(st.tuition_fee, 0) AS monthly_fee,
            ISNULL(st.admission_fee, 0) AS admission_fee,
            ISNULL(st.security_fee, 0) AS security_fee,
            ISNULL(st.exam_fee, 0) AS exam_fee,
            ISNULL(st.transport_fee, 0) AS transport_fee,
            ISNULL(st.misc_fee, 0) AS misc_fee
          FROM FeeStructures st
          WHERE st.campus_id = @campusId AND st.session = @session AND st.class_id IS NULL
        `);
      const structure = structureResult.recordset[0];
      if (!structure) {
        return res.status(400).json({ message: `No fee structure for session ${sessionLabel}. Configure Fee Settings first.` });
      }

      const examChargedResult = await pool.request()
        .input("studentId", fee.student_id)
        .input("feeId", id)
        .query(`
          SELECT TOP 1 1 AS charged FROM Fees
          WHERE student_id = @studentId AND id <> @feeId AND ISNULL(exam_fee, 0) > 0
        `);
      const examAlreadyCharged = examChargedResult.recordset.length > 0;

      const hasStandard = fee.standard_tuition_fee != null && Number(fee.standard_tuition_fee) > 0;
      let tuitionFee = hasStandard ? Number(fee.standard_tuition_fee) : (structure.monthly_fee || 0);
      const studentDiscount = hasStandard ? Number(fee.standard_fee_discount || 0) : 0;
      let admissionFee = 0;
      let securityFee = 0;
      let examFee = 0;
      let transportFee = structure.transport_fee || 0;
      let miscFee = structure.misc_fee || 0;
      let feeType = fee.fee_type || "Monthly";

      if (fee.admission_date) {
        if (admissionCountsInPeriod(fee.admission_date, month, year)) {
          admissionFee = structure.admission_fee || 0;
          securityFee = structure.security_fee || 0;
          feeType = "Admission";
        }
      }

      if (!examAlreadyCharged && feeType === "Admission") {
        examFee = structure.exam_fee || 0;
      }

      const arrears = fee.arrears || 0;
      const amount = tuitionFee + admissionFee + securityFee + examFee + transportFee + miscFee;
      const balanceAmount = Math.max(0, amount + arrears - studentDiscount);
      const dueDate = fee.due_date || new Date(year, month - 1, 10).toISOString().split("T")[0];
      const validityDate = fee.validity_date || new Date(year, month, 0).toISOString().split("T")[0];

      await pool.request()
        .input("id", id)
        .input("amount", amount)
        .input("fee_type", feeType)
        .input("tuition_fee", tuitionFee)
        .input("admission_fee", admissionFee)
        .input("security_fee", securityFee)
        .input("exam_fee", examFee)
        .input("transport_fee", transportFee)
        .input("misc_fee", miscFee)
        .input("balance_amount", balanceAmount)
        .input("discount_amount", studentDiscount)
        .input("due_date", dueDate)
        .input("validity_date", validityDate)
        .query(`
          UPDATE Fees SET
            amount = @amount,
            fee_type = @fee_type,
            tuition_fee = @tuition_fee,
            admission_fee = @admission_fee,
            security_fee = @security_fee,
            exam_fee = @exam_fee,
            transport_fee = @transport_fee,
            misc_fee = @misc_fee,
            balance_amount = @balance_amount,
            due_date = @due_date,
            validity_date = @validity_date,
            paid_amount = 0,
            discount_amount = @discount_amount,
            fine_amount = 0,
            status = 'Unpaid'
          WHERE id = @id
        `);

      await recomputeStudentOutstanding(fee.student_id);
      res.json({ message: "Voucher regenerated from current fee structure", id, amount, balanceAmount, feeType });
    } catch (err) {
      console.error("Error regenerating voucher:", err);
      res.status(500).json({ message: "Error regenerating voucher", error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Kuickpay BPS — merchant hosts Inquiry + Payment (called by Kuickpay)
  const handleKuickpayBillInquiry = async (req: Request, res: Response) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json(inquiryError("05", "Database unavailable"));

      const cfg = await loadKuickpayConfig(pool);
      if (!isKuickpayEnabled(cfg)) {
        return res.status(400).json(inquiryError("05", "Kuickpay is not enabled"));
      }
      const expected = resolveBpsCredentials(cfg);
      const provided = authFromHeaders(req as unknown as { headers: Record<string, unknown> });
      if (!credentialsMatch(provided, expected)) {
        if (!expected.password) {
          return res.status(401).json(inquiryError("04", "BPS password not configured in Kuickpay Setup"));
        }
        return res.status(401).json(inquiryError("04", "Invalid credentials"));
      }

      const body = req.body || {};
      const consumerNumber = String(
        body.consumerNumber || body.consumer_number || body.ConsumerNumber || ""
      ).replace(/\D/g, "");
      if (!consumerNumber) {
        return res.status(400).json(inquiryError("04", "consumerNumber is required"));
      }
      if (consumerNumber.length !== 18) {
        return res.json(inquiryError("01", "Consumer number must be 18 digits"));
      }

      const fee = await findFeeByConsumerNumber(pool, consumerNumber);
      if (!fee) {
        const course = await findCourseVoucherByConsumerNumber(pool, consumerNumber);
        if (!course) return res.json(inquiryError("01", "Consumer number not found"));
        return res.json(buildInquirySuccess(courseVoucherBill(course), consumerNumber, kuickpayCustomerChargePkr(cfg)));
      }

      res.json(buildInquirySuccess(fee, consumerNumber, kuickpayCustomerChargePkr(cfg)));
    } catch (err) {
      console.error("Kuickpay BillInquiry error:", err);
      res.status(500).json(inquiryError("05", "Processing failed"));
    }
  };

  const handleKuickpayBillPayment = async (req: Request, res: Response) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json(paymentError("05", "Database unavailable"));

      const cfg = await loadKuickpayConfig(pool);
      if (!isKuickpayEnabled(cfg)) {
        return res.status(400).json(paymentError("05", "Kuickpay is not enabled"));
      }
      const expected = resolveBpsCredentials(cfg);
      const provided = authFromHeaders(req as unknown as { headers: Record<string, unknown> });
      if (!credentialsMatch(provided, expected)) {
        if (!expected.password) {
          return res.status(401).json(paymentError("04", "BPS password not configured in Kuickpay Setup"));
        }
        return res.status(401).json(paymentError("04", "Invalid credentials"));
      }

      const body = req.body || {};
      const consumerNumber = String(
        body.consumer_number || body.consumerNumber || body.ConsumerNumber || ""
      ).replace(/\D/g, "");
      const tranAuthId = String(body.tran_auth_id || body.tranAuthId || "").replace(/\D/g, "").slice(0, 6);
      const tranDate = String(body.tran_date || body.tranDate || "").replace(/\D/g, "").slice(0, 8);
      const tranTime = String(body.tran_time || body.tranTime || "").replace(/\D/g, "").slice(0, 6);
      const bankMnemonic = String(body.bank_mnemonic || body.bankMnemonic || "").slice(0, 8);
      const reserved = String(body.Reserved || body.reserved || "");
      const amount = parseKuickpayAmount(body.transaction_amount ?? body.transactionAmount ?? body.amount);

      if (!consumerNumber || !tranAuthId || !tranDate) {
        return res.status(400).json(paymentError("04", "Missing required payment fields"));
      }
      if (consumerNumber.length !== 18) {
        return res.json(paymentError("01", "Voucher number does not exist"));
      }
      if (tranAuthId.length !== 6) {
        return res.status(400).json(paymentError("04", "tran_auth_id must be 6 digits"));
      }

      const fee = await findFeeByConsumerNumber(pool, consumerNumber);
      if (!fee) {
        const course = await findCourseVoucherByConsumerNumber(pool, consumerNumber);
        if (!course) return res.json(paymentError("01", "Voucher number does not exist"));
        const courseResult = await applyCourseKuickpayPayment(pool, {
          voucher: course,
          consumerNumber,
          amount,
          tranAuthId,
          tranDate,
          tranTime,
          bankMnemonic,
          reserved,
        });
        return res.json(courseResult);
      }

      const result = await applyKuickpayPayment(pool, {
        fee,
        consumerNumber,
        amount,
        tranAuthId,
        tranDate,
        tranTime,
        bankMnemonic,
        reserved,
        recomputeStudentOutstanding,
      });

      if (result.response_Code === "00") {
        try {
          await insertFeeAuditLog({
            feeId: String(fee.id),
            studentId: String(fee.student_id),
            campusId: (fee.campusId as string) || null,
            actionType: "payment",
            amount,
            previousPaid: Number(fee.paid_amount || 0),
            newPaid: Number(fee.paid_amount || 0) + Number(result.schoolAmount ?? amount),
            previousBalance: Number(fee.balance_amount || 0),
            newBalance: result.balanceAmount ?? 0,
            previousStatus: String(fee.status || ""),
            newStatus: result.status || "",
            reason: `Kuickpay BPS ${tranAuthId}`,
            performedBy: "kuickpay-bps",
            notes: `bank=${bankMnemonic}; date=${tranDate}; kuickpayCharge=${Number(result.kuickpayCharge || 0)}; schoolAmount=${Number(result.schoolAmount ?? amount)}`,
          });
        } catch {
          // optional
        }
      }

      res.json(result);
    } catch (err) {
      console.error("Kuickpay BillPayment error:", err);
      res.status(500).json(paymentError("05", "Processing failed"));
    }
  };

  app.post("/api/v1/BillInquiry", handleKuickpayBillInquiry);
  app.post("/api/v1/BillPayment", handleKuickpayBillPayment);
  app.post("/api/v1/payment", handleKuickpayBillPayment);

  registerChatRoutes(app, {
    getPool: () => pool,
    connectToDb,
    requireChat: (action) => requireModulePermission("chat", action),
    sendServerError,
  });

  try {
    if (pool) await ensureChatSchema(pool);
  } catch (chatSchemaErr) {
    console.error("Error ensuring chat schema:", chatSchemaErr);
  }

  registerBookstoreRoutes(app, {
    getPool: () => pool,
    connectToDb,
    loadAuthUser,
    requireBookstore: (action) => requireModulePermission("bookstore", action),
    sendServerError,
    isSuperAdminRole,
    canApplyBookstoreDiscount: async (req) => {
      if (!req.auth) return false;
      if (isSuperAdminRole(req.auth.role)) return true;
      const perms = await getRolePermissions(req.auth.role);
      return hasPermission(perms, "bookstore", "update", req.auth.role);
    },
  });

  app.post("/api/fees/assign-kuickpay-ids", requireFeeAction("update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const limit = Math.min(2000, Math.max(1, Number(req.body?.limit) || 500));
      const result = await backfillKuickpayConsumerNumbers(pool, limit);
      const updated = result.assigned + result.replaced;
      res.json({
        message: updated
          ? `Updated ${updated} unpaid voucher(s) to prefix ${result.prefix}`
          : `Unpaid vouchers already use prefix ${result.prefix}`,
        assigned: result.assigned,
        replaced: result.replaced,
        failed: result.failed,
        scanned: result.scanned,
        prefix: result.prefix,
        paidKept: result.paidKept,
      });
    } catch (err) {
      console.error("Error assigning Kuickpay IDs:", err);
      sendServerError(res, err, "Error assigning Kuickpay IDs");
    }
  });

  // Kuickpay / QuickPay Callback Route (legacy webhook — payment + reverse)
  app.post("/api/payments/quickpay-callback", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const body = req.body || {};
      const transaction_id = body.transaction_id || body.tran_auth_id || body.tranAuthId;
      const fee_id = body.fee_id || body.feeId;
      const amount = body.amount ?? body.transaction_amount ?? body.transactionAmount;
      const signature = body.signature;
      const action = String(body.action || body.status || body.event || "paid").toLowerCase();
      const isReverse =
        action === "reverse" ||
        action === "reversed" ||
        action === "refund" ||
        action === "void" ||
        body.reversed === true ||
        body.reversed === "true" ||
        body.reversed === 1;

      if (!fee_id || !transaction_id) {
        return res.status(400).json({ message: "Missing fee_id or transaction_id" });
      }

      const configResult = await pool.request().query(
        "SELECT TOP 1 api_key, isEnabled FROM QuickPayConfig WHERE isEnabled = 1"
      );
      const quickPayConfig = configResult.recordset[0] as { api_key?: string; isEnabled?: boolean } | undefined;
      const apiKey = quickPayConfig?.api_key;

      if (quickPayConfig?.isEnabled) {
        if (!apiKey || !signature) {
          return res.status(401).json({ message: "Signature required for Kuickpay callback" });
        }
        const payload = `${transaction_id}:${fee_id}:${amount ?? ""}`;
        const expected = crypto.createHmac("sha256", apiKey).update(payload).digest("hex");
        if (signature !== expected) {
          return res.status(401).json({ message: "Invalid signature" });
        }
      } else if (apiKey && signature) {
        const payload = `${transaction_id}:${fee_id}:${amount ?? ""}`;
        const expected = crypto.createHmac("sha256", apiKey).update(payload).digest("hex");
        if (signature !== expected) {
          return res.status(401).json({ message: "Invalid signature" });
        }
      }

      const feeResult = await pool.request()
        .input("id", fee_id)
        .query("SELECT * FROM Fees WHERE id = @id");
      const fee = feeResult.recordset[0];
      if (!fee) {
        try {
          const coursePay = await markCourseVoucherPaidById(
            pool,
            String(fee_id),
            Number(amount) || 0,
            String(transaction_id)
          );
          if (coursePay.applied) {
            return res.json({
              message: "Course voucher payment recorded",
              paymentStatus: coursePay.paymentStatus,
            });
          }
        } catch (courseErr) {
          console.error("Course voucher KuickPay callback failed:", courseErr);
        }
        return res.status(404).json({ message: "Fee record not found" });
      }
      const campusCheck = await pool.request()
        .input("studentId", fee.student_id)
        .query(`
          SELECT c.isActive
          FROM Students s
          JOIN Campuses c ON c.id = s.campus_id
          WHERE s.id = @studentId
        `);
      if (!campusCheck.recordset[0]?.isActive) {
        return res.status(403).json({ message: INACTIVE_CAMPUS_ACTION_MESSAGE });
      }

      // #54 Reverse callback — undo Kuickpay collection for this voucher/ref
      if (isReverse) {
        const baseAmount = parseFloat(fee.amount || 0) + parseFloat(fee.arrears || 0);
        const discountAmount = parseFloat(fee.discount_amount || 0);
        const fineAmount = parseFloat(fee.fine_amount || 0);
        const netPayable = Math.max(0, baseAmount + fineAmount - discountAmount);
        const prevPaid = parseFloat(fee.paid_amount || 0);
        let history: Array<Record<string, unknown>> = [];
        try {
          history = JSON.parse(fee.payment_history || "[]");
          if (!Array.isArray(history)) history = [];
        } catch {
          history = [];
        }
        const already = history.some(
          (h) => h?.type === "reversal" && String(h.ref || "") === `KP-REV-${transaction_id}`
        );
        if (already) {
          return res.json({ message: "Already reversed", duplicate: true, status: fee.status });
        }
        const reversedOn = new Date().toISOString();
        history.push({
          type: "reversal",
          date: reversedOn,
          amount: -prevPaid,
          method: "Kuickpay Reverse",
          ref: `KP-REV-${transaction_id}`,
          reason: "Kuickpay reverse callback",
        });
        await pool.request()
          .input("id", fee_id)
          .input("balance_amount", netPayable)
          .input("payment_history", JSON.stringify(history))
          .query(`
            UPDATE Fees SET
              status = 'Unpaid',
              paid_amount = 0,
              balance_amount = @balance_amount,
              payment_method = NULL,
              payment_date = NULL,
              transaction_ref = NULL,
              payment_history = @payment_history
            WHERE id = @id
          `);
        await recomputeStudentOutstanding(fee.student_id);
        try {
          await pool.request()
            .input("id", crypto.randomUUID())
            .input("student_id", fee.student_id)
            .input("voucher_id", fee_id)
            .input("amount", prevPaid)
            .input("status", "Reversed")
            .input("transaction_ref", String(transaction_id))
            .input("payment_method", "Kuickpay")
            .query(`
              INSERT INTO Transactions (id, student_id, voucher_id, amount, status, transaction_ref, payment_method, transaction_date)
              VALUES (@id, @student_id, @voucher_id, @amount, @status, @transaction_ref, @payment_method, GETDATE())
            `);
        } catch {
          // optional
        }
        return res.json({ message: "Payment reversed successfully", status: "Unpaid", balanceAmount: netPayable });
      }

      const dupResult = await pool.request()
        .input("ref", String(transaction_id))
        .query("SELECT TOP 1 id FROM Fees WHERE transaction_ref = @ref");
      if (dupResult.recordset.length > 0) {
        return res.json({ message: "Already processed", duplicate: true });
      }

      const paymentAmount =
        parseFloat(amount) ||
        parseFloat(fee.balance_amount) ||
        parseFloat(fee.amount) ||
        0;
      const baseAmount = parseFloat(fee.amount || 0) + parseFloat(fee.arrears || 0);
      const discountAmount = parseFloat(fee.discount_amount || 0);
      const fineAmount = parseFloat(fee.fine_amount || 0);
      const netPayable = Math.max(0, baseAmount + fineAmount - discountAmount);
      const totalPaid = (parseFloat(fee.paid_amount) || 0) + paymentAmount;
      const balanceAmount = Math.max(0, netPayable - totalPaid);
      const status =
        balanceAmount <= 0 ? "Paid" : totalPaid > 0 ? "Partially Paid" : fee.status;

      await pool.request()
        .input("id", fee_id)
        .input("status", status)
        .input("transaction_ref", transaction_id)
        .input("paid_amount", totalPaid)
        .input("balance_amount", balanceAmount)
        .query(`
          UPDATE Fees SET 
            status = @status,
            transaction_ref = @transaction_ref,
            payment_method = 'Kuickpay',
            payment_date = GETDATE(),
            paid_amount = @paid_amount,
            balance_amount = @balance_amount
          WHERE id = @id
        `);

      if (paymentAmount > 0) {
        await recomputeStudentOutstanding(fee.student_id);
      }

      try {
        await pool.request()
          .input("id", crypto.randomUUID())
          .input("student_id", fee.student_id)
          .input("voucher_id", fee_id)
          .input("amount", paymentAmount)
          .input("status", "Success")
          .input("transaction_ref", transaction_id)
          .input("payment_method", "Kuickpay")
          .query(`
            INSERT INTO Transactions (id, student_id, voucher_id, amount, status, transaction_ref, payment_method, transaction_date)
            VALUES (@id, @student_id, @voucher_id, @amount, @status, @transaction_ref, @payment_method, GETDATE())
          `);
      } catch (txErr) {
        console.warn("Kuickpay transaction log skipped:", txErr);
      }

      res.json({ message: "Payment status updated successfully", status, balanceAmount });
    } catch (err) {
      console.error("Kuickpay callback error:", err);
      res.status(500).json({ message: "Error processing callback", error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Generate Monthly Fees Route — enqueues async background job
  app.post("/api/generate-monthly-fees", requireFeeAction("create"), requireFeeFeature("fees-bulk"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const scope = resolveCampusScope(authUser);
      if (scope === undefined) {
        return res.status(403).json({ message: "User is not assigned to a campus" });
      }

      const { campusId, month: reqMonth, months: reqMonths, year: reqYear, session: reqSession, includeAdmissions, includeArrears, dueDate: reqDueDate, validityDate: reqValidityDate } = req.body;
      const effective = resolveEffectiveCampusId(scope, campusId);
      if (effective.error) return res.status(403).json({ message: effective.error });
      const effectiveCampusId = effective.campusId;
      if (effectiveCampusId) {
        const campusErr = await assertCampusWrite(authUser, String(effectiveCampusId));
        if (campusErr) return res.status(403).json({ message: campusErr });
      }

      const year = reqYear || new Date().getFullYear();
      const monthsToGenerate: number[] = Array.isArray(reqMonths) && reqMonths.length > 0
        ? reqMonths.map((m: unknown) => Number(m)).filter((m) => m >= 1 && m <= 12)
        : [reqMonth || (new Date().getMonth() + 1)];
      const firstMonth = [...monthsToGenerate].sort((a, b) => a - b)[0];
      const sessionLabel = normalizeSessionLabel(reqSession, year, firstMonth);

      const jobId = crypto.randomUUID();
      await pool.request()
        .input("id", jobId)
        .input("campus_id", effectiveCampusId || null)
        .input("session", sessionLabel)
        .input("year", year)
        .input("months_csv", monthsToGenerate.join(","))
        .input("include_admissions", includeAdmissions !== false ? 1 : 0)
        .input("include_arrears", includeArrears !== false ? 1 : 0)
        .input("due_date", reqDueDate || null)
        .input("validity_date", reqValidityDate || null)
        .input("run_by", authUser.username)
        .query(`
          INSERT INTO FeeGenerationJobs (
            id, campus_id, session, year, months_csv, include_admissions, include_arrears, due_date, validity_date, status, run_by
          ) VALUES (
            @id, @campus_id, @session, @year, @months_csv, @include_admissions, @include_arrears, @due_date, @validity_date, 'pending', @run_by
          )
        `);

      res.status(202).json({
        message: `Fee generation queued for session ${sessionLabel}, ${monthsToGenerate.length} month(s). Poll job status for progress.`,
        jobId,
        session: sessionLabel,
        months: monthsToGenerate,
        async: true,
      });
    } catch (err) {
      console.error("Error queuing fee generation:", err);
      res.status(500).json({ message: "Error queuing fee generation", error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/fee-generation-jobs/:id", requireFeeAction("view"), requireFeeFeature("fees-bulk"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const result = await pool.request()
        .input("id", req.params.id)
        .query(`
          SELECT
            id, campus_id AS campusId, session AS sessionLabel, year, months_csv AS monthsCsv,
            include_admissions AS includeAdmissions, include_arrears AS includeArrears,
            status, processed_count AS processedCount, total_count AS totalCount,
            skipped_missing_fee_settings AS skippedMissingFeeSettings,
            new_admissions_count AS newAdmissionsCount,
            arrears_count AS arrearsCount,
            corrected_count AS correctedCount,
            error_message AS errorMessage, run_by AS runBy,
            CONVERT(VARCHAR, started_at, 120) AS startedAt,
            CONVERT(VARCHAR, finished_at, 120) AS finishedAt,
            CONVERT(VARCHAR, created_at, 120) AS createdAt
          FROM FeeGenerationJobs WHERE id = @id
        `);
      const job = result.recordset[0];
      if (!job) return res.status(404).json({ message: "Job not found" });

      const scope = resolveCampusScope(authUser);
      if (scope && job.campusId && !scope.includes(String(job.campusId))) {
        return res.status(403).json({ message: "Forbidden" });
      }
      res.json(job);
    } catch (err) {
      sendServerError(res, err, "Error fetching fee generation job");
    }
  });

  app.post("/api/fees/export", requireFeeAction("view"), requireFeeFeature("fees-download"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.body?.campusId);
      if (denied) return res.status(403).json({ message: "User is not assigned to a campus" });
      if (campusFilter) {
        const campusErr = await assertCampusFilterWrite(authUser, campusFilter);
        if (campusErr) return res.status(403).json({ message: campusErr });
      }

      if (Array.isArray(campusFilter)) {
        return res.status(400).json({ message: "Select a campus for fee export" });
      }

      const month = parseInt(String(req.body?.month || ""), 10);
      const year = parseInt(String(req.body?.year || ""), 10);
      if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 2100) {
        return res.status(400).json({ message: "Select the month and year for the voucher export" });
      }

      const exportStatuses = parseAllowedList(req.body?.statuses, FEE_STATUS_OPTIONS);
      const exportFeeTypes = parseAllowedList(req.body?.feeTypes, FEE_TYPE_OPTIONS);
      const singleStatus = exportStatuses.length === 1
        ? exportStatuses[0]
        : (exportStatuses.length ? "custom" : String(req.body?.status || "all"));

      const jobId = crypto.randomUUID();
      await pool.request()
        .input("id", jobId)
        .input("campus_id", campusFilter || null)
        .input("year", year)
        .input("month", month)
        .input("status_filter", singleStatus)
        .input("statuses_csv", exportStatuses.join(","))
        .input("fee_types_csv", exportFeeTypes.join(","))
        .input("search", req.body?.search || null)
        .input("requested_by", authUser.username)
        .query(`
          INSERT INTO FeeExportJobs (id, campus_id, year, month, status_filter, statuses_csv, fee_types_csv, search, requested_by, status)
          VALUES (@id, @campus_id, @year, @month, @status_filter, @statuses_csv, @fee_types_csv, @search, @requested_by, 'pending')
        `);

      res.status(202).json({ message: "Export queued", jobId, async: true });
    } catch (err) {
      sendServerError(res, err, "Error queuing fee export");
    }
  });

  app.get("/api/fees/export/:id", requireFeeAction("view"), requireFeeFeature("fees-download"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const result = await pool.request()
        .input("id", req.params.id)
        .query(`
          SELECT
            id, campus_id AS campusId, year, month, status_filter AS statusFilter,
            status, processed_count AS processedCount, total_count AS totalCount,
            file_path AS filePath, error_message AS errorMessage,
            CONVERT(VARCHAR, started_at, 120) AS startedAt,
            CONVERT(VARCHAR, finished_at, 120) AS finishedAt
          FROM FeeExportJobs WHERE id = @id
        `);
      const job = result.recordset[0];
      if (!job) return res.status(404).json({ message: "Export job not found" });
      res.json(job);
    } catch (err) {
      sendServerError(res, err, "Error fetching export job");
    }
  });

  app.get("/api/fees/export/:id/download", requireFeeAction("view"), requireFeeFeature("fees-download"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const result = await pool.request()
        .input("id", req.params.id)
        .query(`SELECT status, file_path FROM FeeExportJobs WHERE id = @id`);
      const job = result.recordset[0];
      if (!job || job.status !== "completed" || !job.file_path) {
        return res.status(404).json({ message: "Export file not ready" });
      }
      const filePath = path.join(process.cwd(), "wwwroot", job.file_path.replace(/^\//, ""));
      if (!fs.existsSync(filePath)) return res.status(404).json({ message: "Export file missing" });
      res.download(filePath);
    } catch (err) {
      sendServerError(res, err, "Error downloading export");
    }
  });

  app.post("/api/dashboard-stats/refresh", requireRoles(SUPER_ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const campusId = req.body?.campusId && req.body.campusId !== "all" ? String(req.body.campusId) : null;
      const count = await refreshDashboardCampusStats(pool, campusId);
      res.json({ message: "Dashboard stats refreshed", campusCount: count });
    } catch (err) {
      sendServerError(res, err, "Error refreshing dashboard stats");
    }
  });

  app.post("/api/fees/archive", requireRoles(SUPER_ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const beforeYear = parseInt(String(req.body?.beforeYear || new Date().getFullYear() - 3), 10);
      const archived = await archiveOldFees(pool, beforeYear);
      res.json({ message: `Archived paid fees before ${beforeYear}`, archivedCount: archived });
    } catch (err) {
      sendServerError(res, err, "Error archiving fees");
    }
  });

  app.get("/api/fee-generation-runs", requireFeeAction("view"), requireFeeFeature("fees-runs"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.json([]);

      const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || "50"), 10) || 50));
      const request = pool.request().input("limit", limit);
      const whereParts: string[] = [];
      {
        const _cf = bindCampusColumnFilter(request, campusFilter, "r.campus_id", "campusId");
        if (_cf) whereParts.push(_cf);
      }

      const query = `
        SELECT TOP (@limit)
          r.id,
          CONVERT(VARCHAR, r.run_on, 120) AS runOn,
          r.run_by AS runBy,
          r.campus_id AS campusId,
          cp.campus_name AS campusName,
          r.year,
          r.months_csv AS monthsCsv,
          r.processed_count AS processedCount,
          r.skipped_missing_fee_settings AS skippedMissingFeeSettings,
          r.new_admissions_count AS newAdmissionsCount,
          r.arrears_count AS arrearsCount,
          r.notes
        FROM FeeGenerationRuns r
        LEFT JOIN Campuses cp ON cp.id = r.campus_id
        ${whereParts.length ? `WHERE ${whereParts.join(" AND ")}` : ""}
        ORDER BY r.run_on DESC
      `;
      const result = await request.query(query);
      const rows = result.recordset.map((row: Record<string, unknown>) => {
        let notes = null;
        if (typeof row.notes === "string" && row.notes.trim()) {
          try {
            notes = JSON.parse(row.notes);
          } catch {
            notes = null;
          }
        }
        return { ...row, notes };
      });
      res.json(rows);
    } catch (err) {
      sendServerError(res, err, "Error fetching fee generation runs");
    }
  });

  app.post("/api/fees/single-voucher", requireFeeAction("create"), requireFeeFeature("fees-single"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const { studentId, month: reqMonth, year: reqYear, dueDate: reqDueDate, validityDate: reqValidityDate, session: reqSession } = req.body;
      if (!studentId) return res.status(400).json({ message: "studentId is required" });

      const month = Number(reqMonth) || new Date().getMonth() + 1;
      const year = Number(reqYear) || new Date().getFullYear();
      if (month < 1 || month > 12) return res.status(400).json({ message: "Invalid month" });

      const studentResult = await pool.request().input("id", studentId).query(`
        SELECT s.id, s.campus_id, s.class_id, s.admission_date, s.status, cp.campus_name,
          s.standard_tuition_fee, s.standard_fee_discount
        FROM Students s
        LEFT JOIN Campuses cp ON s.campus_id = cp.id
        WHERE s.id = @id
      `);
      const student = studentResult.recordset[0];
      if (!student) return res.status(404).json({ message: "Student not found" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const campusErr = await assertCampusWrite(authUser, student.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const existing = await pool.request()
        .input("studentId", studentId)
        .input("month", month)
        .input("year", year)
        .query(`
          SELECT TOP 1 id FROM Fees
          WHERE student_id = @studentId AND month = @month AND year = @year
            AND fee_type IN ('Monthly', 'Admission')
        `);
      if (existing.recordset[0]) {
        return res.status(409).json({ message: "A monthly/admission voucher already exists for this student and period", feeId: existing.recordset[0].id });
      }

      const sessionLabel = normalizeSessionLabel(reqSession, year, month);
      const structureResult = await pool.request()
        .input("campusId", student.campus_id)
        .input("session", sessionLabel)
        .query(`
          SELECT TOP 1
            ISNULL(st.tuition_fee, 0) AS monthly_fee,
            ISNULL(st.admission_fee, 0) AS admission_fee,
            ISNULL(st.security_fee, 0) AS security_fee,
            ISNULL(st.exam_fee, 0) AS exam_fee,
            ISNULL(st.transport_fee, 0) AS transport_fee,
            ISNULL(st.misc_fee, 0) AS misc_fee
          FROM FeeStructures st
          WHERE st.campus_id = @campusId AND st.session = @session AND st.class_id IS NULL
        `);
      const structure = structureResult.recordset[0];
      if (!structure) {
        return res.status(400).json({ message: `No fee structure for session ${sessionLabel}. Configure Fee Settings first.` });
      }

      const examChargedResult = await pool.request()
        .input("studentId", studentId)
        .query(`SELECT TOP 1 1 AS charged FROM Fees WHERE student_id = @studentId AND ISNULL(exam_fee, 0) > 0`);
      const examAlreadyCharged = examChargedResult.recordset.length > 0;

      const hasStandard = student.standard_tuition_fee != null && Number(student.standard_tuition_fee) > 0;
      let tuitionFee = hasStandard ? Number(student.standard_tuition_fee) : (structure.monthly_fee || 0);
      const studentDiscount = hasStandard ? Number(student.standard_fee_discount || 0) : 0;
      let admissionFee = 0;
      let securityFee = 0;
      let examFee = 0;
      let transportFee = structure.transport_fee || 0;
      let miscFee = structure.misc_fee || 0;
      let feeType = "Monthly";

      if (student.admission_date) {
        if (admissionCountsInPeriod(student.admission_date, month, year)) {
          admissionFee = structure.admission_fee || 0;
          securityFee = structure.security_fee || 0;
          feeType = "Admission";
        }
      }
      if (!examAlreadyCharged && feeType === "Admission") {
        examFee = structure.exam_fee || 0;
      }

      const amount = tuitionFee + admissionFee + securityFee + examFee + transportFee + miscFee;
      const balanceAmount = Math.max(0, amount - studentDiscount);
      const dueDate = reqDueDate || new Date(year, month - 1, 10).toISOString().split("T")[0];
      const validityDate = reqValidityDate || new Date(year, month, 0).toISOString().split("T")[0];
      const id = crypto.randomUUID();

      await pool.request()
        .input("id", id)
        .input("student_id", studentId)
        .input("amount", amount)
        .input("month", month)
        .input("year", year)
        .input("due_date", dueDate)
        .input("validity_date", validityDate)
        .input("fee_type", feeType)
        .input("tuition_fee", tuitionFee)
        .input("admission_fee", admissionFee)
        .input("security_fee", securityFee)
        .input("exam_fee", examFee)
        .input("transport_fee", transportFee)
        .input("misc_fee", miscFee)
        .input("discount_amount", studentDiscount)
        .input("balance_amount", balanceAmount)
        .input("campus_name_snapshot", student.campus_name || null)
        .input("months_label", `${feeType} — ${month}/${year}`)
        .query(`
          INSERT INTO Fees (
            id, student_id, amount, month, year, status, due_date, validity_date, fee_type,
            tuition_fee, admission_fee, security_fee, exam_fee, transport_fee, misc_fee,
            discount_amount, balance_amount, paid_amount, campus_name_snapshot, months_label
          ) VALUES (
            @id, @student_id, @amount, @month, @year, 'Unpaid', @due_date, @validity_date, @fee_type,
            @tuition_fee, @admission_fee, @security_fee, @exam_fee, @transport_fee, @misc_fee,
            @discount_amount, @balance_amount, 0, @campus_name_snapshot, @months_label
          )
        `);

      await recomputeStudentOutstanding(studentId);
      const kuickpayConsumerNumber = await ensureKuickpayConsumerNumber(pool, id);
      res.status(201).json({ id, amount, feeType, month, year, kuickpayConsumerNumber, message: "Single voucher created" });
    } catch (err) {
      sendServerError(res, err, "Error creating single voucher");
    }
  });

  app.get("/api/fees/pending-summary/:studentId", requireFeeAction("view"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const { studentId } = req.params;
      const studentResult = await pool.request().input("id", studentId).query(`
        SELECT s.id, s.campus_id AS campusId, s.student_name AS firstName, s.admission_no AS rollNumber,
               ISNULL(s.outstanding_fees, 0) AS outstandingFees
        FROM Students s WHERE s.id = @id
      `);
      const student = studentResult.recordset[0];
      if (!student) return res.status(404).json({ message: "Student not found" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const scope = resolveCampusScope(authUser);
      if (scope && student.campusId && !scope.includes(String(student.campusId))) {
        return res.status(403).json({ message: "Forbidden" });
      }

      const pending = await pool.request().input("studentId", studentId).query(`
        SELECT
          id, month, year, fee_type AS feeType, status,
          ISNULL(amount, 0) AS amount,
          ISNULL(tuition_fee, 0) AS tuitionFee,
          ISNULL(balance_amount, 0) AS balanceAmount,
          ISNULL(paid_amount, 0) AS paidAmount,
          months_label AS monthsLabel
        FROM Fees
        WHERE student_id = @studentId
          AND status IN ('Unpaid', 'Partially Paid')
          AND ISNULL(balance_amount, 0) > 0
        ORDER BY year ASC, month ASC, created_at ASC
      `);

      const months = pending.recordset.map((r: {
        id: string; month: number; year: number; feeType: string; status: string;
        amount: number; tuitionFee: number; balanceAmount: number; paidAmount: number; monthsLabel?: string;
      }) => ({
        id: r.id,
        key: `${r.year}-${String(r.month).padStart(2, "0")}-${r.id}`,
        month: r.month,
        year: r.year,
        feeType: r.feeType,
        status: r.status,
        amount: Number(r.amount || 0),
        tuitionFee: Number(r.tuitionFee || 0),
        balanceAmount: Number(r.balanceAmount || 0),
        paidAmount: Number(r.paidAmount || 0),
        label: `${new Date(r.year, (r.month || 1) - 1, 1).toLocaleString("default", { month: "short" })} ${r.year} · ${r.feeType} · Rs. ${Number(r.balanceAmount || 0).toLocaleString()}`,
      }));

      const totalArrears = months.reduce((s: number, m: { balanceAmount: number }) => s + m.balanceAmount, 0);
      res.json({ student, months, totalArrears });
    } catch (err) {
      sendServerError(res, err, "Error fetching pending fee summary");
    }
  });

  app.post("/api/fees/custom-voucher", requireFeeAction("create"), requireFeeFeature("fees-custom"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const {
        studentId,
        month: reqMonth,
        year: reqYear,
        dueDate: reqDueDate,
        validityDate: reqValidityDate,
        tuitionFee = 0,
        admissionFee = 0,
        securityFee = 0,
        registrationFee = 0,
        examFee = 0,
        transportFee = 0,
        miscFee = 0,
        arrears = 0,
        discountAmount = 0,
        fineAmount = 0,
        paidAmount: reqPaidAmount = 0,
        pendingMonthKeys,
        description,
        feeType: reqFeeType,
      } = req.body;
      if (!studentId) return res.status(400).json({ message: "studentId is required" });

      const month = Number(reqMonth) || new Date().getMonth() + 1;
      const year = Number(reqYear) || new Date().getFullYear();
      const t = Number(tuitionFee) || 0;
      const a = Number(admissionFee) || 0;
      const sec = Number(securityFee) || 0;
      const reg = Number(registrationFee) || 0;
      const ex = Number(examFee) || 0;
      const tr = Number(transportFee) || 0;
      const mi = Number(miscFee) || 0;
      const ar = Number(arrears) || 0;
      const disc = Number(discountAmount) || 0;
      const fine = Number(fineAmount) || 0;
      const paid = Math.max(0, Number(reqPaidAmount) || 0);
      const amount = t + a + sec + reg + ex + tr + mi;
      const gross = amount + ar + fine - disc;
      if (gross <= 0) {
        return res.status(400).json({ message: "Custom voucher total must be greater than zero" });
      }

      const studentResult = await pool.request().input("id", studentId).query(`
        SELECT s.id, s.campus_id, cp.campus_name FROM Students s
        LEFT JOIN Campuses cp ON s.campus_id = cp.id WHERE s.id = @id
      `);
      const student = studentResult.recordset[0];
      if (!student) return res.status(404).json({ message: "Student not found" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const campusErr = await assertCampusWrite(authUser, student.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const appliedPaid = Math.min(paid, gross);
      const balanceAmount = Math.max(0, gross - appliedPaid);
      const status = balanceAmount <= 0 ? "Paid" : appliedPaid > 0 ? "Partially Paid" : "Unpaid";
      const dueDate = reqDueDate || new Date(year, month - 1, 10).toISOString().split("T")[0];
      const validityDate = reqValidityDate || new Date(year, month, 0).toISOString().split("T")[0];
      const feeType = reqFeeType === "Arrears" || reqFeeType === "Fine" || reqFeeType === "Admission" ? reqFeeType : "Monthly";
      const monthsLabel = Array.isArray(pendingMonthKeys) && pendingMonthKeys.length
        ? `Pending months: ${pendingMonthKeys.join(", ")}`
        : (description || `Custom — ${month}/${year}`);
      const id = crypto.randomUUID();

      await pool.request()
        .input("id", id)
        .input("student_id", studentId)
        .input("amount", amount > 0 ? amount : gross)
        .input("month", month)
        .input("year", year)
        .input("due_date", dueDate)
        .input("validity_date", validityDate)
        .input("fee_type", feeType)
        .input("tuition_fee", t)
        .input("admission_fee", a)
        .input("security_fee", sec)
        .input("registration_fee", reg)
        .input("exam_fee", ex)
        .input("transport_fee", tr)
        .input("misc_fee", mi)
        .input("arrears", ar)
        .input("discount_amount", disc)
        .input("fine_amount", fine)
        .input("balance_amount", balanceAmount)
        .input("paid_amount", appliedPaid)
        .input("status", status)
        .input("campus_name_snapshot", student.campus_name || null)
        .input("months_label", monthsLabel)
        .query(`
          INSERT INTO Fees (
            id, student_id, amount, month, year, status, due_date, validity_date, fee_type,
            tuition_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee,
            arrears, discount_amount, fine_amount, balance_amount, paid_amount, campus_name_snapshot, months_label
          ) VALUES (
            @id, @student_id, @amount, @month, @year, @status, @due_date, @validity_date, @fee_type,
            @tuition_fee, @admission_fee, @security_fee, @registration_fee, @exam_fee, @transport_fee, @misc_fee,
            @arrears, @discount_amount, @fine_amount, @balance_amount, @paid_amount, @campus_name_snapshot, @months_label
          )
        `);

      await recomputeStudentOutstanding(studentId);
      const kuickpayConsumerNumber = await ensureKuickpayConsumerNumber(pool, id);
      res.status(201).json({
        id, amount: amount > 0 ? amount : gross, balanceAmount, paidAmount: appliedPaid, status, feeType,
        kuickpayConsumerNumber,
        message: "Custom voucher created",
      });
    } catch (err) {
      sendServerError(res, err, "Error creating custom voucher");
    }
  });

  app.get("/api/fees/student-ledger/:studentId", requireFeeAction("view"), requireFeeFeature("fees-ledger"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const { studentId } = req.params;
      const studentResult = await pool.request().input("id", studentId).query(`
        SELECT s.id, s.student_name AS firstName, s.admission_no AS rollNumber, s.father_name AS fatherName,
               s.campus_id AS campusId, cp.campus_name AS campusName, s.outstanding_fees AS outstandingFees, s.status
        FROM Students s
        LEFT JOIN Campuses cp ON s.campus_id = cp.id
        WHERE s.id = @id
      `);
      const student = studentResult.recordset[0];
      if (!student) return res.status(404).json({ message: "Student not found" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const scope = resolveCampusScope(authUser);
      if (scope && student.campusId && !scope.includes(String(student.campusId))) {
        return res.status(403).json({ message: "Forbidden" });
      }

      const vouchers = await pool.request().input("studentId", studentId).query(`
        SELECT
          id, amount, month, year, status, fee_type AS feeType,
          ISNULL(tuition_fee, 0) AS tuitionFee, ISNULL(admission_fee, 0) AS admissionFee,
          ISNULL(exam_fee, 0) AS examFee, ISNULL(arrears, 0) AS arrears,
          ISNULL(discount_amount, 0) AS discountAmount, ISNULL(fine_amount, 0) AS fineAmount,
          ISNULL(paid_amount, 0) AS paidAmount, ISNULL(balance_amount, 0) AS balanceAmount,
          CONVERT(VARCHAR, due_date, 23) AS dueDate,
          CONVERT(VARCHAR, validity_date, 23) AS validityDate,
          CONVERT(VARCHAR, created_at, 120) AS createdAt,
          months_label AS monthsLabel, payment_method AS paymentMethod
        FROM Fees WHERE student_id = @studentId
        ORDER BY year DESC, month DESC, created_at DESC
      `);

      const transactions = await pool.request().input("studentId", studentId).query(`
        SELECT
          id, amount, status, payment_method AS paymentMethod,
          transaction_ref AS transactionRef,
          CONVERT(VARCHAR, transaction_date, 120) AS transactionDate,
          voucher_id AS feeId
        FROM Transactions WHERE student_id = @studentId
        ORDER BY transaction_date DESC
      `);

      res.json({
        student,
        vouchers: vouchers.recordset,
        transactions: transactions.recordset,
        summary: {
          voucherCount: vouchers.recordset.length,
          totalPaid: vouchers.recordset.reduce((s: number, v: { paidAmount?: number }) => s + Number(v.paidAmount || 0), 0),
          totalOutstanding: vouchers.recordset.reduce((s: number, v: { balanceAmount?: number }) => s + Number(v.balanceAmount || 0), 0),
        },
      });
    } catch (err) {
      sendServerError(res, err, "Error fetching student fee ledger");
    }
  });

  app.post("/api/fees/extra-charge", requireFeeAction("create"), requireFeeFeature("fees-extra"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const { studentId, feeType, amount, month, year, description } = req.body;
      const allowed = ["Security Deposit", "Summer Camp", "ID Card", "Educational Trip"];
      if (!studentId || !feeType || !allowed.includes(feeType)) {
        return res.status(400).json({ message: "studentId and valid feeType are required" });
      }
      const chargeAmount = Number(amount);
      if (!chargeAmount || chargeAmount <= 0) {
        return res.status(400).json({ message: "amount must be greater than zero" });
      }

      const studentResult = await pool.request().input("id", studentId).query(`
        SELECT s.id, s.campus_id, cp.campus_name FROM Students s
        LEFT JOIN Campuses cp ON s.campus_id = cp.id WHERE s.id = @id
      `);
      const student = studentResult.recordset[0];
      if (!student) return res.status(404).json({ message: "Student not found" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const campusErr = await assertCampusWrite(authUser, student.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const m = month || new Date().getMonth() + 1;
      const y = year || new Date().getFullYear();
      const dueDate = new Date(y, m - 1, 10).toISOString().split("T")[0];
      const id = crypto.randomUUID();
      const securityFee = feeType === "Security Deposit" ? chargeAmount : 0;
      const summerCampFee = feeType === "Summer Camp" ? chargeAmount : 0;
      const idCardFee = feeType === "ID Card" ? chargeAmount : 0;
      const tripFee = feeType === "Educational Trip" ? chargeAmount : 0;

      await pool.request()
        .input("id", id)
        .input("student_id", studentId)
        .input("amount", chargeAmount)
        .input("month", m)
        .input("year", y)
        .input("due_date", dueDate)
        .input("fee_type", feeType)
        .input("security_fee", securityFee)
        .input("summer_camp_fee", summerCampFee)
        .input("id_card_fee", idCardFee)
        .input("trip_fee", tripFee)
        .input("balance_amount", chargeAmount)
        .input("campus_name_snapshot", student.campus_name || null)
        .input("months_label", description || `${feeType} — ${m}/${y}`)
        .query(`
          INSERT INTO Fees (
            id, student_id, amount, month, year, status, due_date, fee_type,
            security_fee, summer_camp_fee, id_card_fee, trip_fee,
            balance_amount, paid_amount, campus_name_snapshot, months_label
          ) VALUES (
            @id, @student_id, @amount, @month, @year, 'Unpaid', @due_date, @fee_type,
            @security_fee, @summer_camp_fee, @id_card_fee, @trip_fee,
            @balance_amount, 0, @campus_name_snapshot, @months_label
          )
        `);

      await recomputeStudentOutstanding(studentId);

      const kuickpayConsumerNumber = await ensureKuickpayConsumerNumber(pool, id);
      res.status(201).json({ id, feeType, amount: chargeAmount, kuickpayConsumerNumber, message: `${feeType} charge created` });
    } catch (err) {
      sendServerError(res, err, "Error creating extra charge");
    }
  });

  app.post("/api/fees/advance-year-payment", requireFeeAction("update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const { studentId, year: reqYear, paymentMethod, transactionRef, receivedAmount } = req.body;
      if (!studentId) return res.status(400).json({ message: "studentId is required" });
      const year = reqYear || new Date().getFullYear();
      const payAmount = Number(receivedAmount) || 0;
      if (payAmount <= 0) return res.status(400).json({ message: "receivedAmount must be greater than zero" });

      const studentCampusResult = await pool.request()
        .input("studentId", studentId)
        .query("SELECT campus_id FROM Students WHERE id = @studentId");
      const studentCampus = studentCampusResult.recordset[0];
      if (!studentCampus) return res.status(404).json({ message: "Student not found" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const campusErr = await assertCampusWrite(authUser, studentCampus.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const vouchersResult = await pool.request()
        .input("studentId", studentId)
        .input("year", year)
        .query(`
          SELECT * FROM Fees
          WHERE student_id = @studentId AND year = @year
            AND status IN ('Unpaid', 'Partially Paid')
            AND fee_type IN ('Monthly', 'Admission')
          ORDER BY month ASC
        `);
      const vouchers = vouchersResult.recordset;
      if (vouchers.length === 0) {
        return res.status(400).json({ message: "No unpaid monthly vouchers found for this year" });
      }

      let remaining = payAmount;
      let paidCount = 0;
      const transaction = new sql.Transaction(pool);
      await transaction.begin();
      try {
        for (const v of vouchers) {
          if (remaining <= 0) break;
          const balance = Number(v.balance_amount) || (Number(v.amount) + Number(v.arrears || 0) - Number(v.paid_amount || 0));
          if (balance <= 0) continue;
          const payThis = Math.min(remaining, balance);
          const newPaid = Number(v.paid_amount || 0) + payThis;
          const newBalance = balance - payThis;
          const status = newBalance <= 0 ? "Paid" : "Partially Paid";
          let history: unknown[] = [];
          try { history = JSON.parse(v.payment_history || "[]"); } catch { history = []; }
          history.push({
            date: new Date().toISOString(),
            amount: payThis,
            method: paymentMethod || "Cash",
            ref: transactionRef || "Advance-Year",
            note: "Full-year advance payment",
          });
          await new sql.Request(transaction)
            .input("id", v.id)
            .input("paid_amount", newPaid)
            .input("balance_amount", Math.max(0, newBalance))
            .input("status", status)
            .input("payment_method", paymentMethod || "Cash")
            .input("transaction_ref", transactionRef || null)
            .input("payment_date", new Date())
            .input("payment_history", JSON.stringify(history))
            .query(`
              UPDATE Fees SET paid_amount = @paid_amount, balance_amount = @balance_amount, status = @status,
                payment_method = @payment_method, transaction_ref = @transaction_ref,
                payment_date = @payment_date, payment_history = @payment_history
              WHERE id = @id
            `);
          remaining -= payThis;
          paidCount++;
        }
        await transaction.commit();
      } catch (txErr) {
        await transaction.rollback();
        throw txErr;
      }

      await recomputeStudentOutstanding(studentId);

      res.json({
        message: "Advance payment applied",
        vouchersUpdated: paidCount,
        amountApplied: payAmount - remaining,
        remainingUnallocated: remaining,
      });
    } catch (err) {
      sendServerError(res, err, "Error processing advance payment");
    }
  });

  app.get("/api/exam-attendance", requireRoles(new Set(["Super Admin", "Admin", "Teacher"])), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const examId = String(req.query.examId || "").trim();
      if (!examId) return res.status(400).json({ message: "examId is required" });
      const result = await pool.request().input("examId", examId).query(`
        SELECT id, exam_id AS examId, person_type AS personType, person_id AS personId,
               status, recorded_by AS recordedBy, CONVERT(VARCHAR, recorded_on, 120) AS recordedOn
        FROM ExamAttendance WHERE exam_id = @examId
      `);
      res.json(result.recordset);
    } catch (err) {
      sendServerError(res, err, "Error fetching exam attendance");
    }
  });

  app.post("/api/exam-attendance", requireRoles(new Set(["Super Admin", "Admin", "Teacher"])), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const { examId, records } = req.body as {
        examId: string;
        records: Array<{ personType: string; personId: string; status: string }>;
      };
      if (!examId || !Array.isArray(records)) {
        return res.status(400).json({ message: "examId and records array are required" });
      }

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const examCheck = await pool.request()
        .input("examId", examId)
        .query("SELECT campus_id FROM Exams WHERE id = @examId");
      const examRow = examCheck.recordset[0];
      if (!examRow) return res.status(404).json({ message: "Exam not found" });
      const campusErr = await assertCampusWrite(authUser, examRow.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const transaction = new sql.Transaction(pool);
      await transaction.begin();
      try {
        await new sql.Request(transaction).input("examId", examId).query("DELETE FROM ExamAttendance WHERE exam_id = @examId");
        for (const row of records) {
          await new sql.Request(transaction)
            .input("id", crypto.randomUUID())
            .input("examId", examId)
            .input("personType", row.personType)
            .input("personId", row.personId)
            .input("status", row.status)
            .input("recordedBy", req.auth?.username || null)
            .query(`
              INSERT INTO ExamAttendance (id, exam_id, person_type, person_id, status, recorded_by)
              VALUES (@id, @examId, @personType, @personId, @status, @recordedBy)
            `);
        }
        await transaction.commit();
      } catch (txErr) {
        await transaction.rollback();
        throw txErr;
      }
      res.json({ message: "Exam attendance saved", count: records.length });
    } catch (err) {
      sendServerError(res, err, "Error saving exam attendance");
    }
  });

  app.post("/api/students", requireModulePermission("students", "create"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const s = req.body;
      const campusErr = await assertCampusWrite(authUser, s.campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const dupCheck = await pool.request()
        .input("admission_no", s.rollNumber)
        .query("SELECT id FROM Students WHERE admission_no = @admission_no");
      if (dupCheck.recordset.length > 0) {
        return res.status(409).json({ message: "Roll number / admission number already exists" });
      }

      if ((s.status || "Active") === "Active" && s.classId) {
        const cap = await assertClassCapacity(s.classId);
        if (!cap.ok) return res.status(400).json({ message: cap.message });
      }

      const id = crypto.randomUUID();
      
      await pool.request()
        .input("id", id)
        .input("campus_id", s.campusId)
        .input("class_id", s.classId)
        .input("admission_no", s.rollNumber)
        .input("registration_no", s.studentCode)
        .input("gr_no", s.serialNo)
        .input("student_name", s.firstName)
        .input("father_name", s.fatherName)
        .input("father_cnic", s.cnicBForm)
        .input("father_mobile", s.contactNumber)
        .input("dob", s.dateOfBirth)
        .input("admission_date", s.admissionDate)
        .input("gender", s.gender)
        .input("address", s.address)
        .input("city", s.city)
        .input("batch_no", s.session)
        .input("status", s.status || 'Active')
        .input("outstanding_fees", s.outstandingFees || 0)
        .input("profile_image", s.profileImage || null)
        .query(`
          INSERT INTO Students (
            id, campus_id, class_id, admission_no, registration_no, gr_no, 
            student_name, father_name, father_cnic, father_mobile, dob, 
            admission_date, gender, address, city, batch_no, status, outstanding_fees, profile_image
          ) VALUES (
            @id, @campus_id, @class_id, @admission_no, @registration_no, @gr_no, 
            @student_name, @father_name, @father_cnic, @father_mobile, @dob, 
            @admission_date, @gender, @address, @city, @batch_no, @status, @outstanding_fees, @profile_image
          )
        `);

      try {
        await refreshDashboardCampusStats(pool, s.campusId || null);
      } catch (refreshErr) {
        console.warn("Dashboard stats refresh after student create failed:", refreshErr);
      }

      res.status(201).json({ ...s, id });
    } catch (err) {
      sendServerError(res, err, "Error adding student");
    }
  });

  app.put("/api/students/:id", requireModulePermission("students", "update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { id } = req.params;
      const s = req.body;
      const campusErr = await assertCampusWrite(authUser, s.campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });

      if (s.status === "Active" && s.classId) {
        const cap = await assertClassCapacity(s.classId, id);
        if (!cap.ok) return res.status(400).json({ message: cap.message });
      }
      
      await pool.request()
        .input("id", id)
        .input("campus_id", s.campusId)
        .input("class_id", s.classId)
        .input("admission_no", s.rollNumber)
        .input("registration_no", s.studentCode)
        .input("gr_no", s.serialNo)
        .input("student_name", s.firstName)
        .input("father_name", s.fatherName)
        .input("father_cnic", s.cnicBForm)
        .input("father_mobile", s.contactNumber)
        .input("dob", s.dateOfBirth)
        .input("admission_date", s.admissionDate)
        .input("gender", s.gender)
        .input("address", s.address)
        .input("city", s.city)
        .input("batch_no", s.session)
        .input("status", s.status)
        .input("outstanding_fees", s.outstandingFees)
        .input("profile_image", s.profileImage || null)
        .query(`
          UPDATE Students SET 
            campus_id = @campus_id,
            class_id = @class_id,
            admission_no = @admission_no,
            registration_no = @registration_no,
            gr_no = @gr_no,
            student_name = @student_name,
            father_name = @father_name,
            father_cnic = @father_cnic,
            father_mobile = @father_mobile,
            dob = @dob,
            admission_date = @admission_date,
            gender = @gender,
            address = @address,
            city = @city,
            batch_no = @batch_no,
            status = @status,
            outstanding_fees = @outstanding_fees,
            profile_image = @profile_image
          WHERE id = @id
        `);

      try {
        await refreshDashboardCampusStats(pool, s.campusId || null);
      } catch (refreshErr) {
        console.warn("Dashboard stats refresh after student update failed:", refreshErr);
      }

      res.json({ ...s, id });
    } catch (err) {
      console.error("Error updating student:", err);
      res.status(500).json({ message: "Error updating student", error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post(
    "/api/students/:id/photo",
    requireRoles(ADMIN_ROLES),
    (req, res, next) => {
      uploadStudentPhoto.single("photo")(req, res, (err) => {
        if (err) return res.status(400).json({ message: err instanceof Error ? err.message : "Upload failed" });
        next();
      });
    },
    async (req, res) => {
      try {
        if (!pool || !pool.connected) await connectToDb();
        if (!pool) return res.status(503).json({ message: "Database connection not available" });
        const authUser = await loadAuthUser(req);
        if (!authUser) return res.status(401).json({ message: "Unauthorized" });
        const { id } = req.params;
        if (!req.file) return res.status(400).json({ message: "No photo file uploaded" });

        const existing = await pool.request().input("id", id).query("SELECT campus_id FROM Students WHERE id = @id");
        const student = existing.recordset[0];
        if (!student) return res.status(404).json({ message: "Student not found" });
        const campusErr = await assertCampusWrite(authUser, student.campus_id);
        if (campusErr) return res.status(403).json({ message: campusErr });

        const photoUrl = `/uploads/students/${req.file.filename}`;
        await pool.request()
          .input("id", id)
          .input("profile_image", photoUrl)
          .query("UPDATE Students SET profile_image = @profile_image WHERE id = @id");

        res.json({ profileImage: photoUrl });
      } catch (err) {
        sendServerError(res, err, "Error uploading student photo");
      }
    }
  );

  // Legacy ERP student import (Enrolled Report Excel — campuses, classes, sections, arrears)
  app.post("/api/import-students", requireRoles(ADMIN_ROLES), upload.single("file"), async (req: Request, res: Response) => {
    if (!req.file) {
      return res.status(400).json({ message: "No file uploaded. Please select a valid .xlsx file." });
    }
    if (!/\.xlsx$/i.test(req.file.originalname)) {
      return res.status(400).json({ message: "Only .xlsx Excel workbooks are supported." });
    }

    if (!pool || !pool.connected) {
      try {
        await connectToDb();
        if (!pool || !pool.connected) throw new Error("Database connection not available");
      } catch (dbErr) {
        return res.status(500).json({ message: dbErr instanceof Error ? dbErr.message : "Database connection failed" });
      }
    }

    try {
      const sheets = await readXlsxFile(req.file.buffer);
      const sheet = sheets.find((item) => /enrolled/i.test(item.sheet)) || sheets[0];
      if (!sheet) {
        return res.status(400).json({ message: "The Excel file has no worksheets." });
      }
      const rows = excelRowsToJson(sheet.data);

      if (rows.length === 0) {
        return res.status(400).json({ message: "The Excel file has no data rows." });
      }

      const campusCache = new Map<string, string>();
      const classCache = new Map<string, string>();
      const admissionCache = new Map<string, string>();

      const existingCampuses = await pool.request().query(
        "SELECT id, campus_name, city, campus_code FROM Campuses"
      );
      for (const c of existingCampuses.recordset) {
        const codeKey = c.campus_code ? `code:${c.campus_code}` : "";
        const nameKey = `name:${c.campus_name}|${c.city || ""}`;
        if (codeKey) campusCache.set(codeKey, c.id);
        campusCache.set(nameKey, c.id);
      }

      const existingClasses = await pool.request().query(
        "SELECT id, campus_id, class_name, section_name FROM Classes"
      );
      for (const cl of existingClasses.recordset) {
        classCache.set(
          `${cl.campus_id}|${cl.class_name}|${cl.section_name || ""}`,
          cl.id
        );
      }

      const existingStudents = await pool.request().query(
        "SELECT id, admission_no FROM Students"
      );
      for (const s of existingStudents.recordset) {
        admissionCache.set(String(s.admission_no), s.id);
      }

      let importedCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      let errorCount = 0;
      let newCampusesCount = 0;
      let newClassesCount = 0;
      let arrearsVouchersCount = 0;
      const errorDetails: string[] = [];
      const BATCH_SIZE = 250;
      const arrearsCache = new Set<string>();
      const existingArrears = await pool.request().query(
        "SELECT student_id FROM Fees WHERE fee_type = 'Arrears' AND month = 0 AND year = 0"
      );
      for (const r of existingArrears.recordset) {
        arrearsCache.add(String(r.student_id));
      }

      const resolveCampusId = async (tx: tediousSql.Transaction, row: Record<string, unknown>): Promise<string> => {
        const campusName = String(getVal(row, "Campus Name", "campus_name", "CampusName") || "Unknown").trim();
        const region = String(getVal(row, "Campus Region", "region", "CampusRegion") || "").trim();
        const cityName = String(getVal(row, "Campus City", "city", "CampusCity", "Campus_City") || "").trim();
        const address = String(getVal(row, "Campus Address", "address", "Campus Address") || "").trim();
        const legacyCode = legacyCampusCode(getVal(row, "campus_id", "Campus Id", "CampusId"));
        const cacheKey = legacyCode ? `code:${legacyCode}` : `name:${campusName}|${cityName}`;

        if (campusCache.has(cacheKey)) return campusCache.get(cacheKey)!;

        let found: { id: string } | undefined;
        if (legacyCode) {
          const byCode = await new sql.Request(tx)
            .input("code", legacyCode)
            .query("SELECT id FROM Campuses WHERE campus_code = @code");
          found = byCode.recordset[0];
        }
        if (!found) {
          const byName = await new sql.Request(tx)
            .input("name", campusName)
            .input("city", cityName || null)
            .query("SELECT id FROM Campuses WHERE campus_name = @name AND (city = @city OR @city IS NULL OR city IS NULL)");
          found = byName.recordset[0];
        }

        if (found) {
          campusCache.set(cacheKey, found.id);
          return found.id;
        }

        const campusId = crypto.randomUUID();
        await new sql.Request(tx)
          .input("id", campusId)
          .input("campus_code", legacyCode || campusName.slice(0, 20).replace(/\s+/g, "-").toUpperCase())
          .input("campus_name", campusName)
          .input("city", cityName || null)
          .input("region", region || null)
          .input("address", address || null)
          .query(`
            INSERT INTO Campuses (id, campus_code, campus_name, city, region, address, isActive)
            VALUES (@id, @campus_code, @campus_name, @city, @region, @address, 1)
          `);
        campusCache.set(cacheKey, campusId);
        if (legacyCode) campusCache.set(`code:${legacyCode}`, campusId);
        campusCache.set(`name:${campusName}|${cityName}`, campusId);
        newCampusesCount++;
        return campusId;
      };

      const resolveClassId = async (
        tx: tediousSql.Transaction,
        campusId: string,
        className: string,
        sectionName: string
      ): Promise<string> => {
        const cacheKey = `${campusId}|${className}|${sectionName}`;
        if (classCache.has(cacheKey)) return classCache.get(cacheKey)!;

        const existing = await new sql.Request(tx)
          .input("campusId", campusId)
          .input("className", className)
          .input("sectionName", sectionName)
          .query(`
            SELECT id FROM Classes
            WHERE campus_id = @campusId AND class_name = @className
              AND ISNULL(section_name, '') = @sectionName
          `);
        if (existing.recordset[0]) {
          classCache.set(cacheKey, existing.recordset[0].id);
          return existing.recordset[0].id;
        }

        const classId = crypto.randomUUID();
        await new sql.Request(tx)
          .input("id", classId)
          .input("campus_id", campusId)
          .input("class_name", className)
          .input("section_name", sectionName)
          .input("capacity", 60)
          .query(`
            INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
            VALUES (@id, @campus_id, @class_name, @section_name, @capacity, 'Morning')
          `);
        classCache.set(cacheKey, classId);
        newClassesCount++;
        return classId;
      };

      for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
        const batch = rows.slice(offset, offset + BATCH_SIZE);
        const transaction = new sql.Transaction(pool);
        await transaction.begin();
        try {
          for (const row of batch) {
            try {
              const studentName = String(getVal(row, "Student Name", "student_name", "StudentName")).trim();
              if (!studentName) {
                skippedCount++;
                continue;
              }

              const campusName = String(getVal(row, "Campus Name", "campus_name", "CampusName") || "Unknown").trim();
              const className = String(getVal(row, "Class", "class_name", "ClassName") || "Unknown").trim();
              const sectionName = String(getVal(row, "Section", "section_name", "SectionName") || "").trim();
              const cityName = String(getVal(row, "Campus City", "city", "CampusCity") || "").trim();

              const campusId = await resolveCampusId(transaction, row);
              const classId = await resolveClassId(transaction, campusId, className, sectionName);

              const admissionNo = String(
                getVal(row, "Admission_No", "admission_no", "Admission No", "AdmissionNo") || ""
              ).trim();
              if (!admissionNo) {
                skippedCount++;
                continue;
              }

              const dob = parseExcelDate(getVal(row, "Date_of_Birth", "dob", "DOB", "Date of Birth"));
              const admissionDate = parseExcelDate(
                getVal(row, "Date_of_Admission", "admission_date", "AdmissionDate", "Date of Admission", "Joining_date", "Joining Date")
              );
              const outstandingFees = parseFloat(
                String(
                  getVal(row, "Outstanding Fees", "outstanding_fees", "OutstandingFees", "Arrears", "arrears", "Balance") || "0"
                )
              ) || 0;
              const status = normalizeImportStudentStatus(getVal(row, "Campus_status", "status", "Campus Status"));

              const studentFields = {
                registration_no: String(getVal(row, "Registration No", "registration_no", "RegistrationNo") || ""),
                gr_no: String(getVal(row, "GR No", "gr_no", "GRNo") || ""),
                father_name: String(getVal(row, "Father_Name", "father_name", "FatherName", "Father Name") || ""),
                father_cnic: String(getVal(row, "Father_CNIC", "father_cnic", "FatherCNIC", "Father CNIC") || ""),
                father_mobile: String(getVal(row, "Father Mobile No", "father_mobile", "Father Mobile") || ""),
                gender: String(getVal(row, "Gender", "gender") || "Male"),
                address: String(getVal(row, "Home Address", "address", "HomeAddress") || ""),
                batch_no: String(getVal(row, "Batch_No", "batch_no", "Batch No", "BatchNo") || new Date().getFullYear()),
              };

              let studentId = admissionCache.get(admissionNo);
              if (studentId) {
                await new sql.Request(transaction)
                  .input("id", studentId)
                  .input("campus_id", campusId)
                  .input("class_id", classId)
                  .input("student_name", studentName)
                  .input("father_name", studentFields.father_name)
                  .input("father_cnic", studentFields.father_cnic)
                  .input("father_mobile", studentFields.father_mobile)
                  .input("dob", dob)
                  .input("admission_date", admissionDate)
                  .input("gender", studentFields.gender)
                  .input("address", studentFields.address)
                  .input("city", cityName)
                  .input("batch_no", studentFields.batch_no)
                  .input("status", status)
                  .input("outstanding_fees", outstandingFees)
                  .input("registration_no", studentFields.registration_no)
                  .input("gr_no", studentFields.gr_no)
                  .query(`
                    UPDATE Students SET campus_id=@campus_id, class_id=@class_id, student_name=@student_name,
                      father_name=@father_name, father_cnic=@father_cnic, father_mobile=@father_mobile,
                      dob=@dob, admission_date=@admission_date, gender=@gender, address=@address, city=@city,
                      batch_no=@batch_no, status=@status, outstanding_fees=@outstanding_fees,
                      registration_no=@registration_no, gr_no=@gr_no
                    WHERE id=@id
                  `);
                updatedCount++;
              } else {
                studentId = crypto.randomUUID();
                await new sql.Request(transaction)
                  .input("id", studentId)
                  .input("admission_no", admissionNo)
                  .input("registration_no", studentFields.registration_no)
                  .input("gr_no", studentFields.gr_no)
                  .input("student_name", studentName)
                  .input("father_name", studentFields.father_name)
                  .input("father_cnic", studentFields.father_cnic)
                  .input("father_mobile", studentFields.father_mobile)
                  .input("dob", dob)
                  .input("admission_date", admissionDate)
                  .input("gender", studentFields.gender)
                  .input("address", studentFields.address)
                  .input("city", cityName)
                  .input("campus_id", campusId)
                  .input("class_id", classId)
                  .input("batch_no", studentFields.batch_no)
                  .input("status", status)
                  .input("outstanding_fees", outstandingFees)
                  .query(`
                    INSERT INTO Students (
                      id, admission_no, registration_no, gr_no, student_name, father_name,
                      father_cnic, father_mobile, dob, admission_date, gender, address, city,
                      campus_id, class_id, batch_no, status, outstanding_fees
                    ) VALUES (
                      @id, @admission_no, @registration_no, @gr_no, @student_name, @father_name,
                      @father_cnic, @father_mobile, @dob, @admission_date, @gender, @address, @city,
                      @campus_id, @class_id, @batch_no, @status, @outstanding_fees
                    )
                  `);
                admissionCache.set(admissionNo, studentId);
                importedCount++;
              }

              if (outstandingFees > 0 && !arrearsCache.has(studentId)) {
                  await new sql.Request(transaction)
                    .input("id", crypto.randomUUID())
                    .input("student_id", studentId)
                    .input("amount", outstandingFees)
                    .input("arrears", outstandingFees)
                    .input("balance_amount", outstandingFees)
                    .input("campus_name_snapshot", campusName)
                    .input("months_label", "Legacy arrears import")
                    .query(`
                      INSERT INTO Fees (
                        id, student_id, amount, month, year, status, fee_type, arrears,
                        balance_amount, paid_amount, due_date, campus_name_snapshot, months_label
                      ) VALUES (
                        @id, @student_id, @amount, 0, 0, 'Unpaid', 'Arrears', @arrears,
                        @balance_amount, 0, GETDATE(), @campus_name_snapshot, @months_label
                      )
                    `);
                  arrearsCache.add(studentId);
                  arrearsVouchersCount++;
              }
            } catch (rowErr) {
              errorCount++;
              const msg = rowErr instanceof Error ? rowErr.message : String(rowErr);
              if (errorDetails.length < 8) errorDetails.push(msg);
            }
          }
          await transaction.commit();
          console.log(`Import batch ${Math.floor(offset / BATCH_SIZE) + 1}/${Math.ceil(rows.length / BATCH_SIZE)} committed`);
        } catch (batchErr) {
          await transaction.rollback();
          errorCount += batch.length;
          const msg = batchErr instanceof Error ? batchErr.message : String(batchErr);
          if (errorDetails.length < 8) errorDetails.push(`Batch failed: ${msg}`);
        }
      }

      console.log(`Import finished: ${importedCount} new, ${updatedCount} updated, ${errorCount} failed`);

      res.json({
        message: "Import finished",
        totalRows: rows.length,
        imported: importedCount,
        updated: updatedCount,
        skipped: skippedCount,
        failed: errorCount,
        newCampuses: newCampusesCount,
        newClasses: newClassesCount,
        arrearsVouchers: arrearsVouchersCount,
        errorDetails,
      });
    } catch (err) {
      console.error("Excel import failed:", err);
      sendServerError(res, err, "Excel import failed");
    }
  });

  // Legacy ERP fee master import (rptFeeMaster — monthly vouchers + outstanding)
  app.post("/api/import-fees", requireFeeAction("create"), requireFeeFeature("fees-import"), upload.single("file"), async (req: Request, res: Response) => {
    if (!req.file) {
      return res.status(400).json({ message: "No file uploaded. Please select a valid .xlsx file." });
    }
    if (!/\.xlsx$/i.test(req.file.originalname)) {
      return res.status(400).json({ message: "Only .xlsx Excel workbooks are supported." });
    }

    if (!pool || !pool.connected) {
      try {
        await connectToDb();
        if (!pool || !pool.connected) throw new Error("Database connection not available");
      } catch (dbErr) {
        return res.status(500).json({ message: dbErr instanceof Error ? dbErr.message : "Database connection failed" });
      }
    }

    try {
      const rows = await readFeeMasterExcelRows(req.file.buffer);
      if (rows.length === 0) {
        return res.status(400).json({ message: "The Excel file has no data rows." });
      }

      const admissionCache = new Map<string, string>();
      const existingStudents = await pool.request().query(
        "SELECT id, admission_no FROM Students"
      );
      for (const s of existingStudents.recordset) {
        admissionCache.set(String(s.admission_no).trim(), s.id);
      }

      const slipCache = new Map<string, string>();
      const existingSlips = await pool.request().query(`
        SELECT id, transaction_ref FROM Fees
        WHERE transaction_ref LIKE 'LEGACY-SLIP:%'
      `);
      for (const f of existingSlips.recordset) {
        slipCache.set(String(f.transaction_ref), f.id);
      }

      const closingArrearsCache = new Map<string, string>();
      const existingClosing = await pool.request().query(`
        SELECT id, student_id FROM Fees
        WHERE fee_type = 'Arrears' AND month = 0 AND year = 0
        ORDER BY created_at ASC
      `);
      for (const f of existingClosing.recordset) {
        const sid = String(f.student_id);
        if (!closingArrearsCache.has(sid)) closingArrearsCache.set(sid, f.id);
      }

      let importedCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      let missingStudents = 0;
      let errorCount = 0;
      let closingArrearsCount = 0;
      const errorDetails: string[] = [];
      const touchedStudents = new Set<string>();
      const closingByStudent = new Map<string, number>();
      const BATCH_SIZE = 200;

      for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
        const batch = rows.slice(offset, offset + BATCH_SIZE);
        const transaction = new sql.Transaction(pool);
        await transaction.begin();
        try {
          for (const row of batch) {
            try {
              const admissionNo = String(
                getVal(row, "Admission_No", "admission_no", "Admission No", "AdmissionNo") || ""
              ).trim();
              if (!admissionNo) {
                skippedCount++;
                continue;
              }

              const studentId = admissionCache.get(admissionNo);
              if (!studentId) {
                missingStudents++;
                if (errorDetails.length < 12) {
                  errorDetails.push(`Student not found for Admission_No ${admissionNo}`);
                }
                continue;
              }

              const monthInfo = parseFeeMonthTitle(
                getVal(row, "MonthTitle", "Month Title", "month_title", "Month", "Billing Month")
              );
              if (!monthInfo) {
                skippedCount++;
                if (errorDetails.length < 12) {
                  errorDetails.push(`Invalid MonthTitle for Admission_No ${admissionNo}`);
                }
                continue;
              }

              const slipId = String(getVal(row, "slip_id", "Slip_Id", "Slip Id", "SlipId", "voucher_no") || "").trim();
              const slipRef = slipId ? `LEGACY-SLIP:${slipId}` : "";

              const tuitionFee = parseExcelMoney(getVal(row, "Monthly_Fees", "Monthly Fees", "monthly_fees"));
              const admissionFee = parseExcelMoney(getVal(row, "Admission_Fees", "Admission Fees", "admission_fees"));
              const discountAmount = parseExcelMoney(getVal(row, "Discount", "discount"));
              const adjustment = parseExcelMoney(getVal(row, "Adjustment", "adjustment"));
              const advanceFee = parseExcelMoney(getVal(row, "advance_fee", "Advance Fee", "Advance"));
              const netAmount = parseExcelMoney(getVal(row, "NetAmount", "Net Amount", "net_amount"));
              const arrears = parseExcelMoney(getVal(row, "Arrears", "arrears"));
              const amountToBePaid = parseExcelMoney(
                getVal(row, "Amount_to_be_Paid", "Amount to be Paid", "amount_to_be_paid")
              );
              const collection = parseExcelMoney(getVal(row, "Collection", "collection", "Paid", "Paid Amount"));
              const defaulter = parseExcelMoney(getVal(row, "Defaulter", "defaulter"));
              const closingOutstanding = parseExcelMoney(
                getVal(row, "Closing Outstandig", "Closing Outstanding", "closing_outstanding", "ClosingOutstanding")
              );
              const campusName = String(
                getVal(row, "campusTitle", "Campus Title", "Campus Name", "campus_name") || ""
              ).trim();
              const dueDate =
                isoToSqlDate(parseExcelDate(getVal(row, "Voucher Issue Date", "voucher_issue_date", "Issue Date", "Due Date"))) ||
                new Date(monthInfo.year, monthInfo.month - 1, 10, 12, 0, 0, 0);

              const netCharge =
                netAmount > 0
                  ? netAmount
                  : Math.max(0, tuitionFee + admissionFee - discountAmount + adjustment);
              const profile = resolveImportedMonthlyFee(
                tuitionFee,
                discountAmount,
                netAmount > 0 ? netAmount : Math.max(0, tuitionFee - discountAmount + adjustment),
              );
              const billedTuition = profile?.tuition ?? tuitionFee;
              const billedDiscount = profile?.discount ?? discountAmount;
              const amount = billedTuition + admissionFee;
              const expectedDue = amountToBePaid > 0 ? amountToBePaid : netCharge + arrears;
              const paidAmount = Math.max(0, collection);
              const balanceAmount =
                defaulter > 0 || String(getVal(row, "Defaulter", "defaulter") || "").trim() !== ""
                  ? Math.max(0, defaulter)
                  : Math.max(0, expectedDue - paidAmount);
              const status = feeStatusFromPaidBalance(paidAmount, balanceAmount);
              const feeType = admissionFee > 0 ? "Admission" : "Monthly";
              const monthsLabel = monthInfo.label || `${feeType} — ${monthInfo.month}/${monthInfo.year}`;
              const paymentDate = paidAmount > 0 ? dueDate : null;
              const paymentMethod = paidAmount > 0 ? "Legacy Import" : null;

              let feeId = slipRef ? slipCache.get(slipRef) : undefined;
              if (!feeId && !slipRef) {
                const existingMonth = await new sql.Request(transaction)
                  .input("studentId", studentId)
                  .input("month", monthInfo.month)
                  .input("year", monthInfo.year)
                  .query(`
                    SELECT TOP 1 id FROM Fees
                    WHERE student_id = @studentId AND month = @month AND year = @year
                      AND fee_type IN ('Monthly', 'Admission')
                    ORDER BY created_at DESC
                  `);
                feeId = existingMonth.recordset[0]?.id;
              }

              if (feeId) {
                await new sql.Request(transaction)
                  .input("id", feeId)
                  .input("amount", amount)
                  .input("month", monthInfo.month)
                  .input("year", monthInfo.year)
                  .input("status", status)
                  .input("fee_type", feeType)
                  .input("tuition_fee", billedTuition)
                  .input("admission_fee", admissionFee)
                  .input("discount_amount", billedDiscount)
                  .input("misc_fee", adjustment)
                  .input("arrears", arrears)
                  .input("paid_amount", paidAmount)
                  .input("balance_amount", balanceAmount)
                  .input("due_date", sql.Date, dueDate)
                  .input("campus_name_snapshot", campusName || null)
                  .input("months_label", monthsLabel)
                  .input("transaction_ref", slipRef || null)
                  .input("payment_method", paymentMethod)
                  .input("payment_date", sql.DateTime, paymentDate)
                  .query(`
                    UPDATE Fees SET
                      amount = @amount, month = @month, year = @year, status = @status, fee_type = @fee_type,
                      tuition_fee = @tuition_fee, admission_fee = @admission_fee,
                      discount_amount = @discount_amount, misc_fee = @misc_fee, arrears = @arrears,
                      paid_amount = @paid_amount, balance_amount = @balance_amount, due_date = @due_date,
                      campus_name_snapshot = @campus_name_snapshot, months_label = @months_label,
                      transaction_ref = COALESCE(@transaction_ref, transaction_ref),
                      payment_method = @payment_method, payment_date = @payment_date
                    WHERE id = @id
                  `);
                updatedCount++;
              } else {
                feeId = crypto.randomUUID();
                await new sql.Request(transaction)
                  .input("id", feeId)
                  .input("student_id", studentId)
                  .input("amount", amount)
                  .input("month", monthInfo.month)
                  .input("year", monthInfo.year)
                  .input("status", status)
                  .input("fee_type", feeType)
                  .input("tuition_fee", billedTuition)
                  .input("admission_fee", admissionFee)
                  .input("discount_amount", billedDiscount)
                  .input("misc_fee", adjustment)
                  .input("arrears", arrears)
                  .input("paid_amount", paidAmount)
                  .input("balance_amount", balanceAmount)
                  .input("due_date", sql.Date, dueDate)
                  .input("campus_name_snapshot", campusName || null)
                  .input("months_label", monthsLabel)
                  .input("transaction_ref", slipRef || null)
                  .input("payment_method", paymentMethod)
                  .input("payment_date", sql.DateTime, paymentDate)
                  .query(`
                    INSERT INTO Fees (
                      id, student_id, amount, month, year, status, fee_type,
                      tuition_fee, admission_fee, discount_amount, misc_fee, arrears,
                      paid_amount, balance_amount, due_date, campus_name_snapshot, months_label,
                      transaction_ref, payment_method, payment_date
                    ) VALUES (
                      @id, @student_id, @amount, @month, @year, @status, @fee_type,
                      @tuition_fee, @admission_fee, @discount_amount, @misc_fee, @arrears,
                      @paid_amount, @balance_amount, @due_date, @campus_name_snapshot, @months_label,
                      @transaction_ref, @payment_method, @payment_date
                    )
                  `);
                if (slipRef) slipCache.set(slipRef, feeId);
                importedCount++;
              }

              // Advance fee reduces outstanding gap when present on the slip
              const closing = Math.max(0, closingOutstanding - advanceFee);
              closingByStudent.set(studentId, closing);
              touchedStudents.add(studentId);
              if (profile) {
                await new sql.Request(transaction)
                  .input("id", studentId)
                  .input("tuition", profile.tuition)
                  .input("discount", profile.discount)
                  .query(`
                    UPDATE Students
                    SET standard_tuition_fee = @tuition, standard_fee_discount = @discount
                    WHERE id = @id
                  `);
              }

              const gap = Math.max(0, closing - balanceAmount);
              let closingId = closingArrearsCache.get(studentId);
              if (gap > 0) {
                if (closingId) {
                  await new sql.Request(transaction)
                    .input("id", closingId)
                    .input("amount", gap)
                    .input("arrears", gap)
                    .input("balance_amount", gap)
                    .input("campus_name_snapshot", campusName || null)
                    .query(`
                      UPDATE Fees SET
                        amount = @amount, arrears = @arrears, balance_amount = @balance_amount,
                        paid_amount = 0, status = 'Unpaid',
                        campus_name_snapshot = COALESCE(@campus_name_snapshot, campus_name_snapshot),
                        months_label = N'Legacy closing outstanding'
                      WHERE id = @id
                    `);
                } else {
                  closingId = crypto.randomUUID();
                  await new sql.Request(transaction)
                    .input("id", closingId)
                    .input("student_id", studentId)
                    .input("amount", gap)
                    .input("arrears", gap)
                    .input("balance_amount", gap)
                    .input("campus_name_snapshot", campusName || null)
                    .query(`
                      INSERT INTO Fees (
                        id, student_id, amount, month, year, status, fee_type, arrears,
                        balance_amount, paid_amount, due_date, campus_name_snapshot, months_label
                      ) VALUES (
                        @id, @student_id, @amount, 0, 0, 'Unpaid', 'Arrears', @arrears,
                        @balance_amount, 0, GETDATE(), @campus_name_snapshot, N'Legacy closing outstanding'
                      )
                    `);
                  closingArrearsCache.set(studentId, closingId);
                  closingArrearsCount++;
                }
                // Zero duplicate legacy arrears rows so outstanding is not double-counted
                await new sql.Request(transaction)
                  .input("studentId", studentId)
                  .input("keepId", closingId)
                  .query(`
                    UPDATE Fees SET amount = 0, arrears = 0, balance_amount = 0, paid_amount = 0, status = 'Paid'
                    WHERE student_id = @studentId AND fee_type = 'Arrears' AND month = 0 AND year = 0
                      AND id <> @keepId
                  `);
              } else if (closingId) {
                await new sql.Request(transaction)
                  .input("studentId", studentId)
                  .query(`
                    UPDATE Fees SET amount = 0, arrears = 0, balance_amount = 0, paid_amount = 0, status = 'Paid',
                      months_label = N'Legacy closing outstanding'
                    WHERE student_id = @studentId AND fee_type = 'Arrears' AND month = 0 AND year = 0
                  `);
              }
            } catch (rowErr) {
              errorCount++;
              const msg = rowErr instanceof Error ? rowErr.message : String(rowErr);
              if (errorDetails.length < 12) errorDetails.push(msg);
            }
          }
          await transaction.commit();
          console.log(
            `Fee import batch ${Math.floor(offset / BATCH_SIZE) + 1}/${Math.ceil(rows.length / BATCH_SIZE)} committed`
          );
        } catch (batchErr) {
          await transaction.rollback();
          errorCount += batch.length;
          const msg = batchErr instanceof Error ? batchErr.message : String(batchErr);
          if (errorDetails.length < 12) errorDetails.push(`Batch failed: ${msg}`);
        }
      }

      for (const studentId of touchedStudents) {
        try {
          const closing = closingByStudent.get(studentId);
          if (closing !== undefined) {
            await pool.request()
              .input("id", studentId)
              .input("outstanding", closing)
              .query(`UPDATE Students SET outstanding_fees = @outstanding WHERE id = @id`);
          } else {
            await recomputeStudentOutstanding(studentId);
          }
        } catch (outErr) {
          errorCount++;
          const msg = outErr instanceof Error ? outErr.message : String(outErr);
          if (errorDetails.length < 12) errorDetails.push(`Outstanding update failed: ${msg}`);
        }
      }

      let ratesCorrected = 0;
      try {
        ratesCorrected = await applyStandardFeesToUnpaidVouchers(pool);
      } catch (rateErr) {
        console.error("Applying student fee rates after import failed:", rateErr);
      }

      console.log(
        `Fee import finished: ${importedCount} new, ${updatedCount} updated, ${missingStudents} missing students, ${errorCount} failed, ${ratesCorrected} vouchers corrected`
      );

      res.json({
        message: "Fee import finished",
        totalRows: rows.length,
        imported: importedCount,
        updated: updatedCount,
        skipped: skippedCount,
        missingStudents,
        failed: errorCount,
        closingArrears: closingArrearsCount,
        studentsUpdated: touchedStudents.size,
        errorDetails,
      });
    } catch (err) {
      console.error("Fee Excel import failed:", err);
      sendServerError(res, err, "Fee Excel import failed");
    }
  });

  // User management (permission-gated; never expose password hashes)
  app.get("/api/users", requireModulePermission("users", "view"), async (_req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const result = await pool.request().query(`
        SELECT u.*,
          CASE WHEN s.id IS NOT NULL THEN s.admission_no ELSE NULL END AS linkedStudentRoll
        FROM Users u
        LEFT JOIN Students s ON s.admission_no = u.username AND s.status = 'Active'
        WHERE u.role <> 'Student'
      `);
      const usersRaw = result.recordset;
      const campusMap = await loadCampusIdsByUserIds(usersRaw.map((r) => String(r.id)));
      const users = usersRaw
        .map((row) => {
          const mapped = mapUserFromRow(row as Record<string, unknown>, campusMap.get(String(row.id)));
          const linkedStudentRoll = row.linkedStudentRoll as string | null;
          return linkedStudentRoll ? { ...mapped, linkedStudentRoll } : mapped;
        })
        .sort((a, b) => String(b.createdOn || "").localeCompare(String(a.createdOn || "")));
      res.json(users);
    } catch (err) {
      sendServerError(res, err, "Error fetching users");
    }
  });

  app.put("/api/users/:id", requireModulePermission("users", "update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const { id } = req.params;
      const { fullName, email, role, campusId, isActive, password, username } = req.body;
      const campusIdsInput = Array.isArray(req.body.campusIds) || req.body.campusId !== undefined
        ? normalizeCampusIdsInput(req.body || {})
        : undefined;

      if (req.auth?.id === id && isActive === false) {
        return res.status(400).json({ message: "Cannot deactivate your own account" });
      }

      const existingUser = await pool.request()
        .input("id", id)
        .query("SELECT fullName, username, role FROM Users WHERE id = @id");
      const existing = existingUser.recordset[0];
      if (!existing) return res.status(404).json({ message: "User not found" });

      const request = pool.request().input("id", id);
      const updates: string[] = [];
      if (fullName !== undefined) {
        request.input("fullName", fullName);
        updates.push("fullName = @fullName");
      }
      if (email !== undefined) {
        request.input("email", email || null);
        updates.push("email = @email");
      }
      if (role !== undefined) {
        if (role === "Super Admin" && req.auth?.role !== "Super Admin") {
          return res.status(403).json({ message: "Forbidden" });
        }
        request.input("role", role);
        updates.push("role = @role");
        if (role !== "Student" && username === undefined && isStudentRollUsername(String(existing.username))) {
          const newUsername = await pickUniqueLoginUsername(
            pool,
            suggestLoginUsername(fullName ?? existing.fullName),
            id,
          );
          request.input("username", newUsername);
          updates.push("username = @username");
        }
      }
      if (username !== undefined) {
        const nextUsername = String(username).trim();
        if (!nextUsername) return res.status(400).json({ message: "Username cannot be empty" });
        const targetRole = role ?? (await pool.request().input("id", id).query("SELECT role FROM Users WHERE id = @id")).recordset[0]?.role;
        if (targetRole && targetRole !== "Student" && isStudentRollUsername(nextUsername)) {
          return res.status(400).json({
            message: "Staff login username cannot use student roll format (STU-YYYY-####). Use a name-based username.",
          });
        }
        const dup = await pool.request()
          .input("username", nextUsername)
          .input("id", id)
          .query("SELECT id FROM Users WHERE username = @username AND id <> @id");
        if (dup.recordset[0]) return res.status(409).json({ message: "Username already in use" });
        request.input("username", nextUsername);
        updates.push("username = @username");
      }
      if (campusIdsInput !== undefined || campusId !== undefined) {
        const ids = campusIdsInput !== undefined
          ? campusIdsInput
          : (campusId ? [String(campusId)] : []);
        const primary = ids[0] || null;
        request.input("campusId", primary);
        updates.push("campusId = @campusId");
      }
      if (isActive !== undefined) {
        request.input("isActive", isActive ? 1 : 0);
        updates.push("isActive = @isActive");
      }
      if (password) {
        const hashed = await bcrypt.hash(String(password), 10);
        request.input("passwordHash", hashed);
        updates.push("passwordHash = @passwordHash");
      }
      if (updates.length === 0 && campusIdsInput === undefined) {
        return res.status(400).json({ message: "No fields to update" });
      }
      if (updates.length > 0) {
        await request.query(`UPDATE Users SET ${updates.join(", ")} WHERE id = @id`);
      }
      if (campusIdsInput !== undefined) {
        const finalRole = role ?? existing.role;
        if (finalRole === "Super Admin") {
          await replaceUserCampuses(id, []);
        } else {
          await replaceUserCampuses(id, campusIdsInput);
        }
      }
      const updated = await pool.request()
        .input("id", id)
        .query(`SELECT * FROM Users WHERE id = @id`);
      const campusIds = await loadUserCampusIds(id);
      res.json(mapUserFromRow(updated.recordset[0] as Record<string, unknown>, campusIds));
    } catch (err) {
      sendServerError(res, err, "Error updating user");
    }
  });

  // Staff (campus-scoped reads; admin writes)
  app.get("/api/staff", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.json([]);

      const request = pool.request();
      const _cfW = bindCampusColumnFilter(request, campusFilter, "st.campusId", "campusId");
      const campusWhere = _cfW ? ` WHERE ${_cfW}` : "";

      const result = await request.query(`
        SELECT st.id, st.fullName, st.cnic, st.qualification, st.salary,
               CONVERT(VARCHAR, st.joiningDate, 23) AS joiningDate,
               st.campusId, c.campus_name AS campusName, st.role, st.email,
               st.isActive, st.profileImage
        FROM Staff st
        LEFT JOIN Campuses c ON st.campusId = c.id
        ${campusWhere}
        ORDER BY st.fullName ASC
      `);
      res.json(result.recordset);
    } catch (err) {
      sendServerError(res, err, "Error fetching staff");
    }
  });

  app.post("/api/staff", requireRoles(ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const s = req.body;
      const campusErr = await assertCampusWrite(authUser, s.campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });
      const id = crypto.randomUUID();
      await pool.request()
        .input("id", id)
        .input("fullName", s.fullName)
        .input("cnic", s.cnic)
        .input("qualification", s.qualification || null)
        .input("salary", s.salary || 0)
        .input("joiningDate", s.joiningDate || null)
        .input("campusId", s.campusId)
        .input("role", s.role)
        .input("email", s.email || null)
        .input("isActive", s.isActive === false ? 0 : 1)
        .input("profileImage", s.profileImage || null)
        .query(`
          INSERT INTO Staff (id, fullName, cnic, qualification, salary, joiningDate, campusId, role, email, isActive, profileImage)
          VALUES (@id, @fullName, @cnic, @qualification, @salary, @joiningDate, @campusId, @role, @email, @isActive, @profileImage)
        `);
      res.status(201).json({ ...s, id, isActive: s.isActive !== false });
    } catch (err) {
      sendServerError(res, err, "Error adding staff member");
    }
  });

  app.put("/api/staff/:id", requireRoles(ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { id } = req.params;
      const s = req.body;
      const campusErr = await assertCampusWrite(authUser, s.campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });
      await pool.request()
        .input("id", id)
        .input("fullName", s.fullName)
        .input("cnic", s.cnic)
        .input("qualification", s.qualification || null)
        .input("salary", s.salary || 0)
        .input("joiningDate", s.joiningDate || null)
        .input("campusId", s.campusId)
        .input("role", s.role)
        .input("email", s.email || null)
        .input("isActive", s.isActive === false ? 0 : 1)
        .input("profileImage", s.profileImage || null)
        .query(`
          UPDATE Staff SET
            fullName = @fullName, cnic = @cnic, qualification = @qualification,
            salary = @salary, joiningDate = @joiningDate, campusId = @campusId,
            role = @role, email = @email, isActive = @isActive, profileImage = @profileImage
          WHERE id = @id
        `);
      res.json({ ...s, id });
    } catch (err) {
      sendServerError(res, err, "Error updating staff member");
    }
  });

  // Exams & results
  app.get("/api/exams", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.json([]);

      const request = pool.request();
      const _cfW = bindCampusColumnFilter(request, campusFilter, "e.campus_id", "campusId");
      const campusWhere = _cfW ? ` WHERE ${_cfW}` : "";

      const result = await request.query(`
        SELECT e.id, e.title, e.exam_type AS examType, e.class_id AS classId,
               cl.class_name AS className, e.campus_id AS campusId,
               c.campus_name AS campusName, e.region AS region,
               CONVERT(VARCHAR, e.exam_date, 23) AS examDate,
               e.total_marks AS totalMarks, CONVERT(VARCHAR, e.created_on, 23) AS createdOn,
               ISNULL(e.status, 'Draft') AS status, e.academic_session AS academicSession,
               e.weight_percent AS weightPercent
        FROM Exams e
        LEFT JOIN Classes cl ON e.class_id = cl.id
        LEFT JOIN Campuses c ON e.campus_id = c.id
        ${campusWhere}
        ORDER BY e.exam_date DESC, e.created_on DESC
      `);
      res.json(result.recordset);
    } catch (err) {
      sendServerError(res, err, "Error fetching exams");
    }
  });

  app.post("/api/exams/region", requireRoles(ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const e = req.body;
      const region = String(e.region || "").trim();
      const className = String(e.className || "").trim();
      if (!e.title?.trim() || !region || !className) {
        return res.status(400).json({ message: "Title, region, and class name are required" });
      }

      const campusResult = await pool.request()
        .input("region", region)
        .query(`
          SELECT id, campus_name AS campusName, region
          FROM Campuses
          WHERE LTRIM(RTRIM(LOWER(ISNULL(region, '')))) = LTRIM(RTRIM(LOWER(@region)))
            AND ISNULL(isActive, 1) = 1
        `);
      const regionCampuses = campusResult.recordset as Array<{ id: string; campusName: string; region?: string }>;
      if (regionCampuses.length === 0) {
        return res.status(400).json({ message: `No active campuses found for region "${region}". Set campus Region first.` });
      }

      const created: Array<{ id: string; campusId: string; classId: string }> = [];
      const skipped: string[] = [];

      for (const campus of regionCampuses) {
        const campusErr = await assertCampusWrite(authUser, campus.id);
        if (campusErr) {
          skipped.push(`${campus.campusName}: ${campusErr}`);
          continue;
        }
        const classResult = await pool.request()
          .input("campusId", campus.id)
          .input("className", className)
          .query(`
            SELECT TOP 1 id FROM Classes
            WHERE campus_id = @campusId AND LTRIM(RTRIM(LOWER(class_name))) = LTRIM(RTRIM(LOWER(@className)))
            ORDER BY section_name
          `);
        const classId = classResult.recordset[0]?.id as string | undefined;
        if (!classId) {
          skipped.push(`${campus.campusName}: no class "${className}"`);
          continue;
        }
        const subjects = normalizeExamSubjects(e.subjects);
        const subjectsTotal = subjects.reduce((sum, s) => sum + s.totalMarks, 0);
        const totalMarks = subjectsTotal > 0 ? subjectsTotal : (e.totalMarks || 100);
        const id = crypto.randomUUID();
        await pool.request()
          .input("id", id)
          .input("title", e.title)
          .input("exam_type", e.examType || "Monthly")
          .input("class_id", classId)
          .input("campus_id", campus.id)
          .input("region", region)
          .input("exam_date", e.examDate || null)
          .input("total_marks", totalMarks)
          .input("academic_session", e.academicSession || null)
          .input("weight_percent", e.weightPercent ?? null)
          .query(`
            INSERT INTO Exams (
              id, title, exam_type, class_id, campus_id, region, exam_date, total_marks,
              status, academic_session, weight_percent
            )
            VALUES (
              @id, @title, @exam_type, @class_id, @campus_id, @region, @exam_date, @total_marks,
              'Draft', @academic_session, @weight_percent
            )
          `);
        if (subjects.length) await insertExamSubjects(id, subjects);
        created.push({ id, campusId: campus.id, classId });
      }

      if (created.length === 0) {
        return res.status(400).json({
          message: `No exams created. ${skipped.join("; ") || "No matching classes in region."}`,
        });
      }
      res.status(201).json({
        message: `Created ${created.length} exam schedule(s) for region ${region}`,
        createdCount: created.length,
        created,
        skipped,
      });
    } catch (err) {
      sendServerError(res, err, "Error creating region exams");
    }
  });

  app.post("/api/exams", requireRoles(ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const e = req.body;
      const campusErr = await assertCampusWrite(authUser, e.campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });
      const subjects = normalizeExamSubjects(e.subjects);
      const subjectsTotal = subjects.reduce((sum, s) => sum + s.totalMarks, 0);
      const totalMarks = subjectsTotal > 0 ? subjectsTotal : (e.totalMarks || 100);
      const id = crypto.randomUUID();
      await pool.request()
        .input("id", id)
        .input("title", e.title)
        .input("exam_type", e.examType || "Monthly")
        .input("class_id", e.classId)
        .input("campus_id", e.campusId)
        .input("region", e.region || null)
        .input("exam_date", e.examDate || null)
        .input("total_marks", totalMarks)
        .input("academic_session", e.academicSession || null)
        .input("weight_percent", e.weightPercent ?? null)
        .query(`
          INSERT INTO Exams (
            id, title, exam_type, class_id, campus_id, region, exam_date, total_marks,
            status, academic_session, weight_percent
          )
          VALUES (
            @id, @title, @exam_type, @class_id, @campus_id, @region, @exam_date, @total_marks,
            'Draft', @academic_session, @weight_percent
          )
        `);
      if (subjects.length) await insertExamSubjects(id, subjects);
      res.status(201).json({ ...e, id, totalMarks, subjects });
    } catch (err) {
      sendServerError(res, err, "Error creating exam");
    }
  });

  app.get("/api/exams/:id/subjects", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { id } = req.params;
      const examCheck = await pool.request().input("id", id).query("SELECT campus_id FROM Exams WHERE id = @id");
      if (!examCheck.recordset[0]) return res.status(404).json({ message: "Exam not found" });
      const campusErr = await assertCampusWrite(authUser, examCheck.recordset[0].campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });
      const subjects = await fetchExamSubjects(id);
      res.json(subjects);
    } catch (err) {
      sendServerError(res, err, "Error fetching exam subjects");
    }
  });

  app.put("/api/exams/:id/subjects", requireRoles(ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { id } = req.params;
      const examCheck = await pool.request().input("id", id).query("SELECT campus_id, ISNULL(status, 'Draft') AS status FROM Exams WHERE id = @id");
      if (!examCheck.recordset[0]) return res.status(404).json({ message: "Exam not found" });
      if (examCheck.recordset[0].status !== "Draft") {
        return res.status(409).json({ message: "Reopen the exam before changing subjects" });
      }
      const campusErr = await assertCampusWrite(authUser, examCheck.recordset[0].campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const subjects = normalizeExamSubjects(req.body?.subjects);
      if (subjects.length === 0) {
        return res.status(400).json({ message: "At least one subject with total marks is required" });
      }

      await pool.request().input("examId", id).query("DELETE FROM ExamSubjectMarks WHERE exam_id = @examId");
      await pool.request().input("examId", id).query("DELETE FROM ExamSubjects WHERE exam_id = @examId");
      const totalMarks = await insertExamSubjects(id, subjects);
      await pool.request()
        .input("id", id)
        .input("total_marks", totalMarks)
        .query("UPDATE Exams SET total_marks = @total_marks WHERE id = @id");

      res.json({ message: "Subjects updated", totalMarks, subjects: await fetchExamSubjects(id) });
    } catch (err) {
      sendServerError(res, err, "Error updating exam subjects");
    }
  });

  app.put("/api/exams/:id", requireRoles(ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { id } = req.params;
      const e = req.body;
      const existing = await pool.request().input("id", id).query("SELECT ISNULL(status, 'Draft') AS status FROM Exams WHERE id = @id");
      if (!existing.recordset[0]) return res.status(404).json({ message: "Exam not found" });
      if (existing.recordset[0].status !== "Draft") {
        return res.status(409).json({ message: "Reopen the exam before editing it" });
      }
      const campusErr = await assertCampusWrite(authUser, e.campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });
      await pool.request()
        .input("id", id)
        .input("title", e.title)
        .input("exam_type", e.examType || "Monthly")
        .input("class_id", e.classId)
        .input("campus_id", e.campusId)
        .input("exam_date", e.examDate || null)
        .input("total_marks", e.totalMarks || 100)
        .input("academic_session", e.academicSession || null)
        .input("weight_percent", e.weightPercent ?? null)
        .query(`
          UPDATE Exams SET title = @title, exam_type = @exam_type, class_id = @class_id,
            campus_id = @campus_id, exam_date = @exam_date, total_marks = @total_marks,
            academic_session = @academic_session, weight_percent = @weight_percent
          WHERE id = @id
        `);
      res.json({ ...e, id });
    } catch (err) {
      sendServerError(res, err, "Error updating exam");
    }
  });

  app.delete("/api/exams/:id", requireRoles(SUPER_ADMIN_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const { id } = req.params;
      await pool.request().input("id", id).query("DELETE FROM ExamSubjectMarks WHERE exam_id = @id");
      await pool.request().input("id", id).query("DELETE FROM ExamSubjects WHERE exam_id = @id");
      await pool.request().input("id", id).query("DELETE FROM ExamResults WHERE exam_id = @id");
      await pool.request().input("id", id).query("DELETE FROM ExamAttendance WHERE exam_id = @id");
      await pool.request().input("id", id).query("DELETE FROM Exams WHERE id = @id");
      res.status(204).send();
    } catch (err) {
      sendServerError(res, err, "Error deleting exam");
    }
  });

  app.get("/api/exam-results", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const examId = req.query.examId;
      if (!examId) return res.status(400).json({ message: "examId is required" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });

      const examCheck = await pool.request()
        .input("examId", examId)
        .query("SELECT campus_id, total_marks FROM Exams WHERE id = @examId");
      const examRow = examCheck.recordset[0];
      if (!examRow) return res.status(404).json({ message: "Exam not found" });
      const campusErr = await assertCampusWrite(authUser, examRow.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const subjects = await fetchExamSubjects(String(examId));
      const result = await pool.request()
        .input("examId", examId)
        .query(`
          SELECT r.id, r.exam_id AS examId, r.student_id AS studentId,
                 s.student_name AS studentName, s.admission_no AS rollNumber,
                 r.obtained_marks AS obtainedMarks, r.grade, r.remarks,
                 r.result_status AS resultStatus, r.held_reason AS heldReason,
                 CONVERT(VARCHAR, r.recorded_on, 23) AS recordedOn
          FROM ExamResults r
          JOIN Students s ON r.student_id = s.id
          WHERE r.exam_id = @examId
          ORDER BY s.student_name ASC
        `);

      const subjectMarksResult = subjects.length
        ? await pool.request().input("examId", examId).query(`
            SELECT student_id AS studentId, subject_id AS subjectId, obtained_marks AS obtainedMarks, grade
            FROM ExamSubjectMarks WHERE exam_id = @examId
          `)
        : { recordset: [] as Array<{ studentId: string; subjectId: string; obtainedMarks: number; grade?: string }> };

      const marksByStudent: Record<string, Record<string, number>> = {};
      for (const row of subjectMarksResult.recordset) {
        if (!marksByStudent[row.studentId]) marksByStudent[row.studentId] = {};
        marksByStudent[row.studentId][row.subjectId] = Number(row.obtainedMarks || 0);
      }

      const totalMarks = Number(examRow.total_marks) || subjects.reduce((s: number, x: { totalMarks: number }) => s + Number(x.totalMarks || 0), 0);
      const rows = result.recordset.map((r: {
        id: string; examId: string; studentId: string; studentName?: string; rollNumber?: string;
        obtainedMarks: number; grade?: string; remarks?: string; recordedOn?: string;
      }) => {
        const obtained = Number(r.obtainedMarks || 0);
        const percentage = totalMarks > 0 ? Math.round((obtained / totalMarks) * 1000) / 10 : 0;
        return {
          ...r,
          percentage,
          subjectMarks: marksByStudent[r.studentId] || {},
        };
      });

      // Array response keeps existing clients working; subjects available via /api/exams/:id/subjects
      res.json(rows);
    } catch (err) {
      sendServerError(res, err, "Error fetching exam results");
    }
  });

  app.post("/api/exam-results", requireRoles(new Set(["Super Admin", "Admin", "Teacher", "Principal"])), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { examId, results } = req.body as {
        examId: string;
        results: Array<{
          studentId: string;
          obtainedMarks?: number;
          grade?: string;
          remarks?: string;
          subjectMarks?: Array<{ subjectId: string; obtainedMarks: number }>;
        }>;
      };
      if (!examId || !Array.isArray(results)) {
        return res.status(400).json({ message: "examId and results array are required" });
      }

      const examCheck = await pool.request()
        .input("examId", examId)
        .query("SELECT campus_id, total_marks, ISNULL(status, 'Draft') AS status FROM Exams WHERE id = @examId");
      const examRow = examCheck.recordset[0];
      if (!examRow) return res.status(404).json({ message: "Exam not found" });
      if (examRow.status !== "Draft") {
        return res.status(409).json({ message: "This exam is locked. Reopen it before changing marks." });
      }
      const campusErr = await assertCampusWrite(authUser, examRow.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const subjects = await fetchExamSubjects(examId) as Array<{ id: string; totalMarks: number; passingMarks: number }>;
      const subjectMap = new Map(subjects.map((s) => [s.id, s]));
      const totalMarks = subjects.length
        ? subjects.reduce((s, x) => s + Number(x.totalMarks || 0), 0)
        : Number(examRow.total_marks) || 0;
      const absentRows = await pool.request().input("examId", examId).query(`
        SELECT person_id AS personId FROM ExamAttendance
        WHERE exam_id = @examId AND person_type = 'Student' AND status = 'Absent'
      `);
      const absent = new Set((absentRows.recordset as Array<{ personId: string }>).map((row) => row.personId));

      const transaction = new sql.Transaction(pool);
      await transaction.begin();
      try {
        for (const row of results) {
          const isAbsent = absent.has(row.studentId);
          let obtainedMarks = isAbsent ? 0 : Number(row.obtainedMarks || 0);
          const subjectScores: Array<{ obtained: number; passing: number }> = [];
          if (isAbsent) {
            await new sql.Request(transaction)
              .input("examId", examId)
              .input("studentId", row.studentId)
              .query("DELETE FROM ExamSubjectMarks WHERE exam_id = @examId AND student_id = @studentId");
          } else if (Array.isArray(row.subjectMarks) && row.subjectMarks.length > 0) {
            obtainedMarks = 0;
            for (const sm of row.subjectMarks) {
              const subject = subjectMap.get(sm.subjectId);
              if (!subject) continue;
              const subTotal = Number(subject.totalMarks) || 0;
              const marks = Math.max(0, Math.min(subTotal, Number(sm.obtainedMarks) || 0));
              const passing = Number(subject.passingMarks) || 0;
              obtainedMarks += marks;
              subjectScores.push({ obtained: marks, passing });
              const subGrade = marks < passing ? "F" : (gradeFromMarks(marks, subTotal) || null);
              const existingSub = await new sql.Request(transaction)
                .input("examId", examId)
                .input("subjectId", sm.subjectId)
                .input("studentId", row.studentId)
                .query(`
                  SELECT id FROM ExamSubjectMarks
                  WHERE exam_id = @examId AND subject_id = @subjectId AND student_id = @studentId
                `);
              if (existingSub.recordset.length > 0) {
                await new sql.Request(transaction)
                  .input("id", existingSub.recordset[0].id)
                  .input("obtainedMarks", marks)
                  .input("grade", subGrade)
                  .query(`
                    UPDATE ExamSubjectMarks
                    SET obtained_marks = @obtainedMarks, grade = @grade, recorded_on = GETDATE()
                    WHERE id = @id
                  `);
              } else {
                await new sql.Request(transaction)
                  .input("id", crypto.randomUUID())
                  .input("examId", examId)
                  .input("subjectId", sm.subjectId)
                  .input("studentId", row.studentId)
                  .input("obtainedMarks", marks)
                  .input("grade", subGrade)
                  .query(`
                    INSERT INTO ExamSubjectMarks (id, exam_id, subject_id, student_id, obtained_marks, grade)
                    VALUES (@id, @examId, @subjectId, @studentId, @obtainedMarks, @grade)
                  `);
              }
            }
          }

          const outcome = evaluateExamOutcome({
            absent: isAbsent,
            withheld: false,
            obtained: obtainedMarks,
            total: totalMarks,
            subjects: subjectScores,
          });
          const grade = outcome.grade;
          const existing = await new sql.Request(transaction)
            .input("examId", examId)
            .input("studentId", row.studentId)
            .query("SELECT id FROM ExamResults WHERE exam_id = @examId AND student_id = @studentId");
          if (existing.recordset.length > 0) {
            await new sql.Request(transaction)
              .input("id", existing.recordset[0].id)
              .input("obtainedMarks", obtainedMarks)
              .input("grade", grade)
              .input("remarks", row.remarks || null)
              .input("resultStatus", outcome.resultStatus)
              .query(`
                UPDATE ExamResults
                SET obtained_marks = @obtainedMarks, grade = @grade, remarks = @remarks,
                    result_status = @resultStatus, held_reason = NULL, recorded_on = GETDATE()
                WHERE id = @id
              `);
          } else {
            await new sql.Request(transaction)
              .input("id", crypto.randomUUID())
              .input("examId", examId)
              .input("studentId", row.studentId)
              .input("obtainedMarks", obtainedMarks)
              .input("grade", grade)
              .input("remarks", row.remarks || null)
              .input("resultStatus", outcome.resultStatus)
              .query(`
                INSERT INTO ExamResults (
                  id, exam_id, student_id, obtained_marks, grade, remarks, result_status, held_reason
                )
                VALUES (@id, @examId, @studentId, @obtainedMarks, @grade, @remarks, @resultStatus, NULL)
              `);
          }
        }
        if (subjects.length && totalMarks > 0) {
          await new sql.Request(transaction)
            .input("examId", examId)
            .input("total_marks", totalMarks)
            .query("UPDATE Exams SET total_marks = @total_marks WHERE id = @examId");
        }
        await transaction.commit();
      } catch (txErr) {
        await transaction.rollback();
        throw txErr;
      }
      res.json({ message: "Results saved", count: results.length, totalMarks });
    } catch (err) {
      sendServerError(res, err, "Error saving exam results");
    }
  });

  const EXAM_CONTROL_ROLES = new Set(["Super Admin", "Admin", "Principal"]);

  app.post("/api/exams/:id/status", requireRoles(EXAM_CONTROL_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { id } = req.params;
      const action = String(req.body?.action || "");
      const exam = await loadExamMeta(id);
      if (!exam) return res.status(404).json({ message: "Exam not found" });
      const campusErr = await assertCampusWrite(authUser, exam.campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });

      if (action === "reopen" && !ADMIN_ROLES.has(authUser.role)) {
        return res.status(403).json({ message: "Only an admin can reopen a locked exam" });
      }
      if (!["lock", "publish", "reopen"].includes(action)) {
        return res.status(400).json({ message: "action must be lock, publish, or reopen" });
      }
      if (action === "lock" && exam.status !== "Draft") {
        return res.status(409).json({ message: "Only a draft exam can be locked" });
      }
      if (action === "publish" && exam.status === "Published") {
        return res.status(409).json({ message: "Exam is already published" });
      }

      const nextStatus = action === "lock" ? "Locked" : action === "publish" ? "Published" : "Draft";
      await pool.request().input("id", id).input("status", nextStatus).query("UPDATE Exams SET status = @status WHERE id = @id");

      if (action !== "lock") {
        const report = await buildExamReport(id);
        for (const student of report?.students || []) {
          await pool.request()
            .input("examId", id)
            .input("studentId", student.studentId)
            .input("grade", student.grade || null)
            .input("resultStatus", student.resultStatus)
            .input("heldReason", student.heldReason)
            .query(`
              UPDATE ExamResults
              SET grade = @grade, result_status = @resultStatus, held_reason = @heldReason
              WHERE exam_id = @examId AND student_id = @studentId
            `);
        }
      }

      res.json({ message: `Exam ${nextStatus.toLowerCase()}`, status: nextStatus });
    } catch (err) {
      sendServerError(res, err, "Error updating exam status");
    }
  });

  app.get("/api/exams/:id/report", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const exam = await loadExamMeta(req.params.id);
      if (!exam) return res.status(404).json({ message: "Exam not found" });
      const campusErr = await assertCampusWrite(authUser, exam.campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });
      const report = await buildExamReport(req.params.id);
      res.json(report);
    } catch (err) {
      sendServerError(res, err, "Error building exam report");
    }
  });

  app.get("/api/exam-merit", requireRoles(EXAM_CONTROL_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const title = String(req.query.title || "").trim();
      const className = String(req.query.className || "").trim();
      const region = String(req.query.region || "").trim();
      if (!title || !className) return res.status(400).json({ message: "title and className are required" });

      const result = await pool.request()
        .input("title", title)
        .input("className", className)
        .input("region", region || null)
        .query(`
          SELECT c.campus_name AS campusName, s.student_name AS studentName, s.admission_no AS rollNumber,
                 r.obtained_marks AS obtainedMarks, e.total_marks AS totalMarks,
                 r.grade, ISNULL(r.result_status, '') AS resultStatus
          FROM Exams e
          JOIN Classes cl ON e.class_id = cl.id
          JOIN Campuses c ON e.campus_id = c.id
          JOIN ExamResults r ON r.exam_id = e.id
          JOIN Students s ON s.id = r.student_id
          WHERE e.title = @title
            AND LTRIM(RTRIM(LOWER(cl.class_name))) = LTRIM(RTRIM(LOWER(@className)))
            AND (@region IS NULL OR e.region = @region)
        `);

      const rows = (result.recordset as Array<{
        campusName: string; studentName: string; rollNumber: string;
        obtainedMarks: number; totalMarks: number; grade?: string; resultStatus: string;
      }>).map((row) => {
        const total = Number(row.totalMarks) || 0;
        const obtained = Number(row.obtainedMarks) || 0;
        return {
          ...row,
          obtainedMarks: obtained,
          totalMarks: total,
          percentage: total > 0 ? Math.round((obtained / total) * 1000) / 10 : 0,
        };
      });
      const ranks = rankByPercentage(rows.map((row, index) => ({
        studentId: String(index),
        percentage: row.percentage,
        resultStatus: row.resultStatus,
      })));
      const ranked = rows
        .map((row, index) => ({ ...row, rank: ranks.get(String(index)) ?? null }))
        .sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999) || a.campusName.localeCompare(b.campusName));
      res.json({ title, className, region: region || null, rows: ranked });
    } catch (err) {
      sendServerError(res, err, "Error building region merit list");
    }
  });

  app.get("/api/exam-cumulative", requireRoles(EXAM_CONTROL_ROLES), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const classId = String(req.query.classId || "").trim();
      const session = String(req.query.session || "").trim();
      if (!classId) return res.status(400).json({ message: "classId is required" });
      const classRow = await pool.request().input("classId", classId).query("SELECT campus_id AS campusId FROM Classes WHERE id = @classId");
      if (!classRow.recordset[0]) return res.status(404).json({ message: "Class not found" });
      const campusErr = await assertCampusWrite(authUser, classRow.recordset[0].campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const result = await pool.request()
        .input("classId", classId)
        .input("session", session || null)
        .query(`
          SELECT e.id AS examId, e.title, e.exam_type AS examType,
                 ISNULL(e.weight_percent, 100) AS weightPercent, e.total_marks AS totalMarks,
                 r.student_id AS studentId, s.student_name AS studentName, s.admission_no AS rollNumber,
                 r.obtained_marks AS obtainedMarks, ISNULL(r.result_status, '') AS resultStatus
          FROM Exams e
          JOIN ExamResults r ON r.exam_id = e.id
          JOIN Students s ON s.id = r.student_id
          WHERE e.class_id = @classId
            AND (@session IS NULL OR e.academic_session = @session)
        `);

      const exams = new Map<string, { id: string; title: string; examType: string; weightPercent: number }>();
      const byStudent = new Map<string, { studentId: string; studentName: string; rollNumber: string; weighted: number; weight: number }>();
      for (const row of result.recordset as Array<{
        examId: string; title: string; examType: string; weightPercent: number; totalMarks: number;
        studentId: string; studentName: string; rollNumber: string; obtainedMarks: number;
      }>) {
        exams.set(row.examId, {
          id: row.examId,
          title: row.title,
          examType: row.examType,
          weightPercent: Number(row.weightPercent) || 0,
        });
        const total = Number(row.totalMarks) || 0;
        const pct = total > 0 ? (Number(row.obtainedMarks) || 0) / total * 100 : 0;
        const weight = Number(row.weightPercent) || 0;
        const current = byStudent.get(row.studentId) || {
          studentId: row.studentId,
          studentName: row.studentName,
          rollNumber: row.rollNumber,
          weighted: 0,
          weight: 0,
        };
        current.weighted += pct * weight;
        current.weight += weight;
        byStudent.set(row.studentId, current);
      }
      const students = [...byStudent.values()].map((row) => {
        const weightedPercentage = row.weight > 0 ? Math.round((row.weighted / row.weight) * 10) / 10 : 0;
        return {
          studentId: row.studentId,
          studentName: row.studentName,
          rollNumber: row.rollNumber,
          weightedPercentage,
          grade: gradeFromMarks(weightedPercentage, 100),
        };
      }).sort((a, b) => b.weightedPercentage - a.weightedPercentage);

      res.json({ classId, session: session || null, exams: [...exams.values()], students });
    } catch (err) {
      sendServerError(res, err, "Error building cumulative result");
    }
  });

  // Student portal — linked by username = admission_no
  app.get("/api/student-portal/me", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      if (!req.auth) return res.status(401).json({ message: "Unauthorized" });
      if (req.auth.role !== "Student") {
        return res.status(403).json({ message: "Student portal is for Student accounts only" });
      }

      const studentResult = await pool.request()
        .input("username", req.auth.username)
        .query(`
          SELECT s.id, s.campus_id AS campusId, s.class_id AS classId,
                 s.admission_no AS rollNumber, s.registration_no AS studentCode,
                 s.gr_no AS serialNo, s.student_name AS firstName,
                 s.father_name AS fatherName, s.father_mobile AS contactNumber,
                 s.dob AS dateOfBirth, s.admission_date AS admissionDate,
                 s.gender, s.address, s.city, s.batch_no AS session, s.status,
                 s.outstanding_fees AS outstandingFees,
                 c.campus_name AS campusName, cl.class_name AS className
          FROM Students s
          LEFT JOIN Campuses c ON s.campus_id = c.id
          LEFT JOIN Classes cl ON s.class_id = cl.id
          WHERE s.admission_no = @username AND s.status = 'Active'
        `);
      const student = studentResult.recordset[0];
      if (!student) return res.status(404).json({ message: "No student record linked to this account" });

      const feesResult = await pool.request()
        .input("studentId", student.id)
        .query(`
          SELECT f.id, f.student_id AS studentId, f.amount, f.month, f.year, f.status,
                 f.paid_amount AS paidAmount, f.balance_amount AS balanceAmount,
                 f.arrears, f.due_date AS dueDate
          FROM Fees f WHERE f.student_id = @studentId ORDER BY f.year DESC, f.month DESC
        `);

      const attendanceResult = await pool.request()
        .input("studentId", student.id)
        .query(`
          SELECT status, COUNT(*) AS cnt FROM Attendance
          WHERE student_id = @studentId GROUP BY status
        `);
      const summary = { present: 0, absent: 0, late: 0, total: 0 };
      attendanceResult.recordset.forEach((r: { status: string; cnt: number }) => {
        const key = r.status?.toLowerCase();
        if (key === "present") summary.present = r.cnt;
        else if (key === "absent") summary.absent = r.cnt;
        else if (key === "late") summary.late = r.cnt;
        summary.total += r.cnt;
      });

      const publishedExamResult = await pool.request()
        .input("studentId", student.id)
        .query(`
          SELECT e.id AS examId, e.title, e.exam_type AS examType,
                 CONVERT(VARCHAR, e.exam_date, 23) AS examDate, e.total_marks AS totalMarks,
                 r.obtained_marks AS obtainedMarks, r.grade,
                 ISNULL(r.result_status, 'Pass') AS resultStatus, r.held_reason AS heldReason
          FROM ExamResults r
          JOIN Exams e ON e.id = r.exam_id
          WHERE r.student_id = @studentId AND ISNULL(e.status, 'Draft') = 'Published'
          ORDER BY e.exam_date DESC, e.created_on DESC
        `);
      const publishedResults = (publishedExamResult.recordset as Array<{
        examId: string; title: string; examType: string; examDate?: string; totalMarks: number;
        obtainedMarks: number; grade?: string; resultStatus: string; heldReason?: string | null;
      }>).map((row) => (
        row.resultStatus === "Withheld"
          ? { ...row, obtainedMarks: null, grade: null, totalMarks: null }
          : row
      ));

      res.json({
        student,
        fees: feesResult.recordset,
        attendanceSummary: summary,
        publishedResults,
      });
    } catch (err) {
      sendServerError(res, err, "Error loading student portal");
    }
  });

  // Admissions workflow
  app.get("/api/admissions", requireModulePermission("admissions", "view"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.json([]);

      const request = pool.request();
      const _cfW = bindCampusColumnFilter(request, campusFilter, "a.campus_id", "campusId");
      const campusWhere = _cfW ? ` WHERE ${_cfW}` : "";

      const result = await request.query(`
        SELECT a.id, a.campus_id AS campusId, c.campus_name AS campusName,
               a.class_id AS classId, cl.class_name AS className,
               a.tracking_no AS trackingNo,
               a.applicant_name AS applicantName, a.father_name AS fatherName,
               a.father_cnic AS fatherCnic, a.student_bform AS studentBform,
               CONVERT(VARCHAR, a.date_of_birth, 23) AS dateOfBirth,
               a.gender, a.contact_number AS contactNumber, a.address,
               a.previous_school AS previousSchool,
               CONVERT(VARCHAR, a.applied_on, 120) AS appliedOn,
               a.status, a.test_marks AS testMarks, a.remarks,
               a.reviewed_by AS reviewedBy, CONVERT(VARCHAR, a.reviewed_on, 120) AS reviewedOn,
               a.student_id AS studentId,
               a.linked_student_id AS linkedStudentId,
               a.review_match_type AS reviewMatchType,
               a.review_snapshot AS reviewSnapshot,
               ISNULL(a.waive_admission_fee, 0) AS waiveAdmissionFee,
               ISNULL(a.fee_discount_amount, 0) AS feeDiscountAmount,
               ISNULL(a.fee_discount_percent, 0) AS feeDiscountPercent,
               ISNULL(a.sibling_discount_percent, 0) AS siblingDiscountPercent,
               a.included_fee_heads AS includedFeeHeads,
               a.rejection_reason AS rejectionReason,
               a.referral_source AS referralSource,
               CONVERT(VARCHAR, a.interview_at, 120) AS interviewAt,
               ISNULL(a.interview_sms_sent, 0) AS interviewSmsSent,
               CONVERT(VARCHAR, a.interview_sms_sent_on, 120) AS interviewSmsSentOn,
               c.address AS campusAddress,
               c.phone AS campusPhone,
               (
                 SELECT TOP 1 f.status
                 FROM Fees f
                 WHERE f.student_id = a.student_id
                   AND (f.fee_type = 'Admission' OR ISNULL(f.months_label, '') LIKE 'Admission%')
                 ORDER BY f.created_at DESC
               ) AS admissionVoucherStatus,
               (
                 SELECT TOP 1 f.id
                 FROM Fees f
                 WHERE f.student_id = a.student_id
                   AND (f.fee_type = 'Admission' OR ISNULL(f.months_label, '') LIKE 'Admission%')
                 ORDER BY f.created_at DESC
               ) AS admissionVoucherId
        FROM AdmissionApplications a
        LEFT JOIN Campuses c ON a.campus_id = c.id
        LEFT JOIN Classes cl ON a.class_id = cl.id
        ${campusWhere}
        ORDER BY a.applied_on DESC
      `);
      res.json(result.recordset);
    } catch (err) {
      sendServerError(res, err, "Error fetching admissions");
    }
  });

  app.post("/api/admissions", requireModulePermission("admissions", "create"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const a = req.body;
      const campusErr = await assertCampusWrite(authUser, a.campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });
      const fatherCnic = normalizeCnic(a.fatherCnic);
      if (fatherCnic.length !== 13) return res.status(400).json({ message: "Father CNIC (13 digits) is required" });
      const id = crypto.randomUUID();
      const trackingNo = await generateAdmissionTrackingNo(pool);
      await pool.request()
        .input("id", id)
        .input("tracking_no", trackingNo)
        .input("campus_id", a.campusId)
        .input("class_id", a.classId || null)
        .input("applicant_name", a.applicantName)
        .input("father_name", a.fatherName || null)
        .input("father_cnic", fatherCnic)
        .input("student_bform", a.studentBform || null)
        .input("date_of_birth", a.dateOfBirth || null)
        .input("gender", a.gender || null)
        .input("contact_number", a.contactNumber || null)
        .input("address", a.address || null)
        .input("previous_school", a.previousSchool || null)
        .input("test_marks", a.testMarks ?? null)
        .input("remarks", a.remarks || null)
        .input("referral_source", a.referralSource || null)
        .query(`
          INSERT INTO AdmissionApplications (
            id, tracking_no, campus_id, class_id, applicant_name, father_name, father_cnic, student_bform,
            date_of_birth, gender, contact_number, address, previous_school, test_marks, remarks, referral_source, status
          ) VALUES (
            @id, @tracking_no, @campus_id, @class_id, @applicant_name, @father_name, @father_cnic, @student_bform,
            @date_of_birth, @gender, @contact_number, @address, @previous_school, @test_marks, @remarks, @referral_source, 'Pending'
          )
        `);
      res.status(201).json({ ...a, id, trackingNo, status: "Pending" });
    } catch (err) {
      sendServerError(res, err, "Error creating admission application");
    }
  });

  app.put("/api/admissions/:id", requireModulePermission("admissions", "update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { id } = req.params;
      const a = req.body;

      const existing = await pool.request().input("id", id).query(`
        SELECT a.campus_id, a.status, a.interview_at, a.contact_number, a.applicant_name,
               a.test_marks, a.tracking_no, a.rejection_reason,
               c.campus_name, c.address AS campus_address, c.phone AS campus_phone
        FROM AdmissionApplications a
        LEFT JOIN Campuses c ON c.id = a.campus_id
        WHERE a.id = @id
      `);
      const row = existing.recordset[0];
      if (!row) return res.status(404).json({ message: "Application not found" });
      const campusErr = await assertCampusWrite(authUser, row.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const nextStatus = a.status || row.status;
      const interviewAt = a.interviewAt || row.interview_at || null;
      const testMarks = a.testMarks != null ? Number(a.testMarks) : (row.test_marks != null ? Number(row.test_marks) : null);

      if (nextStatus === "Approved" && !interviewAt) {
        return res.status(400).json({ message: "Interview date/time is required when approving an application" });
      }
      if (nextStatus === "Approved" && (testMarks == null || Number.isNaN(testMarks) || testMarks < ADMISSION_TEST_PASS_MARKS)) {
        return res.status(400).json({
          message: `Test marks must be at least ${ADMISSION_TEST_PASS_MARKS} to approve (current: ${testMarks ?? "not set"})`,
        });
      }

      const interviewChanged = Boolean(
        interviewAt && String(row.interview_at || "") !== String(interviewAt)
      );
      const shouldSendInterviewSms = Boolean(
        interviewAt &&
        row.contact_number &&
        interviewChanged &&
        nextStatus !== "Rejected" &&
        nextStatus !== "Enrolled"
      );
      const shouldSendRejectSms = Boolean(
        nextStatus === "Rejected" &&
        row.status !== "Rejected" &&
        row.contact_number
      );

      await pool.request()
        .input("id", id)
        .input("class_id", a.classId || null)
        .input("father_cnic", a.fatherCnic != null ? normalizeCnic(String(a.fatherCnic)) || null : null)
        .input("student_bform", a.studentBform != null ? String(a.studentBform).trim() || null : null)
        .input("status", nextStatus)
        .input("test_marks", a.testMarks ?? null)
        .input("remarks", a.remarks || null)
        .input("rejection_reason", a.rejectionReason || a.rejection_reason || null)
        .input("interview_at", interviewAt)
        .input("reviewed_by", req.auth?.username || null)
        .query(`
          UPDATE AdmissionApplications SET
            class_id = COALESCE(@class_id, class_id),
            father_cnic = COALESCE(@father_cnic, father_cnic),
            student_bform = COALESCE(@student_bform, student_bform),
            status = @status,
            test_marks = COALESCE(@test_marks, test_marks),
            remarks = @remarks,
            rejection_reason = COALESCE(@rejection_reason, rejection_reason),
            interview_at = COALESCE(@interview_at, interview_at),
            reviewed_by = @reviewed_by,
            reviewed_on = GETDATE()
          WHERE id = @id
        `);

      let smsSent = false;
      let smsError: string | null = null;
      if (shouldSendInterviewSms) {
        try {
          const smsResult = await sendInterviewScheduleSms({
            phoneNumber: String(row.contact_number),
            applicantName: String(row.applicant_name || a.applicantName || "Applicant"),
            campusName: String(row.campus_name || "Campus"),
            campusAddress: row.campus_address || null,
            campusPhone: row.campus_phone || null,
            interviewAt: String(interviewAt),
            applicationId: id,
            trackingNo: row.tracking_no || undefined,
          });
          smsSent = smsResult.sent;
          if (smsResult.sent) {
            await pool.request().input("id", id).query(`
              UPDATE AdmissionApplications
              SET interview_sms_sent = 1, interview_sms_sent_on = GETDATE()
              WHERE id = @id
            `);
          } else {
            smsError = smsResult.reason || "SMS was not sent";
          }
        } catch (smsErr) {
          smsError = smsErr instanceof Error ? smsErr.message : String(smsErr);
          console.warn("Interview SMS failed:", smsErr);
        }
      } else if (shouldSendRejectSms) {
        try {
          const smsResult = await sendAdmissionSms({
            phoneNumber: String(row.contact_number),
            template: "admission_rejected",
            applicationId: id,
            trackingNo: row.tracking_no || undefined,
            applicantName: String(row.applicant_name || "Applicant"),
            campusName: String(row.campus_name || "Campus"),
            campusPhone: row.campus_phone || null,
            rejectionReason: String(a.rejectionReason || a.rejection_reason || row.rejection_reason || ""),
          });
          smsSent = smsResult.sent;
          if (!smsResult.sent) smsError = smsResult.reason || "SMS was not sent";
        } catch (smsErr) {
          smsError = smsErr instanceof Error ? smsErr.message : String(smsErr);
          console.warn("Rejection SMS failed:", smsErr);
        }
      }

      res.json({ ...a, id, interviewAt, testMarks, interviewSmsSent: smsSent, interviewSmsError: smsError });
    } catch (err) {
      sendServerError(res, err, "Error updating admission");
    }
  });

  app.get("/api/admissions/policy", async (_req, res) => {
    res.json({
      rejectionReasons: ["Incomplete documents", "Eligibility not met", "Failed entrance test", "Capacity full", "Duplicate application", "Already enrolled", "Other"],
      siblingDiscountDefaults: { secondChildPercent: 10, thirdChildPercent: 15 },
      testPassMarks: ADMISSION_TEST_PASS_MARKS,
      documentTypes: ADMISSION_DOC_TYPES,
    });
  });

  app.get("/api/admissions/report", requireModulePermission("admissions", "view"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.json({ summary: {}, rows: [] });

      const request = pool.request();
      const _cfW = bindCampusColumnFilter(request, campusFilter, "a.campus_id", "campusId");
      const campusWhere = _cfW ? ` WHERE ${_cfW}` : "";

      const summaryResult = await request.query(`
        SELECT
          COUNT(*) AS totalApplications,
          SUM(CASE WHEN a.status = 'Enrolled' THEN 1 ELSE 0 END) AS enrolled,
          SUM(CASE WHEN a.review_match_type = 'new' THEN 1 ELSE 0 END) AS matchNew,
          SUM(CASE WHEN a.review_match_type = 'sibling' THEN 1 ELSE 0 END) AS matchSibling,
          SUM(CASE WHEN a.review_match_type = 're_enrollment' THEN 1 ELSE 0 END) AS matchReEnrollment,
          SUM(CASE WHEN ISNULL(a.waive_admission_fee, 0) = 1 THEN 1 ELSE 0 END) AS waivedAdmissionFee,
          SUM(ISNULL(a.fee_discount_amount, 0)) AS totalDiscountAmount,
          SUM(ISNULL(a.sibling_discount_percent, 0)) AS totalSiblingDiscountPercent
        FROM AdmissionApplications a
        ${campusWhere}
      `);

      const rowsRequest = pool.request();
      const rowsCampus = bindCampusColumnFilter(rowsRequest, campusFilter, "a.campus_id", "campusId");
      const rowsWhere = rowsCampus ? ` WHERE ${rowsCampus}` : "";
      const rowsResult = await rowsRequest.query(`
          SELECT a.tracking_no AS trackingNo, a.applicant_name AS applicantName,
                 c.campus_name AS campusName, cl.class_name AS className,
                 a.status, a.review_match_type AS reviewMatchType,
                 a.test_marks AS testMarks,
                 ISNULL(a.waive_admission_fee, 0) AS waiveAdmissionFee,
                 ISNULL(a.fee_discount_amount, 0) AS feeDiscountAmount,
                 ISNULL(a.fee_discount_percent, 0) AS feeDiscountPercent,
                 ISNULL(a.sibling_discount_percent, 0) AS siblingDiscountPercent,
                 a.included_fee_heads AS includedFeeHeads,
                 a.rejection_reason AS rejectionReason,
                 a.referral_source AS referralSource,
                 CONVERT(VARCHAR, a.applied_on, 120) AS appliedOn,
                 CONVERT(VARCHAR, a.reviewed_on, 120) AS reviewedOn
          FROM AdmissionApplications a
          LEFT JOIN Campuses c ON c.id = a.campus_id
          LEFT JOIN Classes cl ON cl.id = a.class_id
          ${rowsWhere}
          ORDER BY a.applied_on DESC
        `);

      res.json({
        summary: summaryResult.recordset[0] || {},
        rows: rowsResult.recordset,
        testPassMarks: ADMISSION_TEST_PASS_MARKS,
      });
    } catch (err) {
      sendServerError(res, err, "Error generating admission report");
    }
  });

  app.post("/api/admissions/:id/review-check", requireModulePermission("admissions", "update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { id } = req.params;

      const appResult = await pool.request().input("id", id).query(`
        SELECT id, campus_id, class_id, applicant_name, father_cnic, date_of_birth, status
        FROM AdmissionApplications WHERE id = @id
      `);
      const app = appResult.recordset[0];
      if (!app) return res.status(404).json({ message: "Application not found" });
      const campusErr = await assertCampusWrite(authUser, app.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const bodyCnic = req.body?.fatherCnic != null ? normalizeCnic(String(req.body.fatherCnic)) : "";
      const storedCnic = normalizeCnic(app.father_cnic);
      const fatherCnic = bodyCnic.length === 13 ? bodyCnic : storedCnic;

      if (fatherCnic.length !== 13) {
        return res.status(400).json({
          message: storedCnic
            ? "Father CNIC on record is invalid — please enter a valid 13-digit CNIC"
            : "Father CNIC is missing on this application — please enter a valid 13-digit CNIC",
        });
      }

      if (fatherCnic !== storedCnic) {
        await pool.request()
          .input("id", id)
          .input("father_cnic", fatherCnic)
          .query("UPDATE AdmissionApplications SET father_cnic = @father_cnic WHERE id = @id");
      }

      const result = await runAdmissionCnicReview(pool, {
        fatherCnic,
        applicantName: String(app.applicant_name),
        dateOfBirth: app.date_of_birth ? String(app.date_of_birth).slice(0, 10) : null,
        excludeApplicationId: id,
        classId: req.body?.classId || app.class_id || null,
        campusId: app.campus_id,
        waiveAdmissionFee: Boolean(req.body?.waiveAdmissionFee),
        discountAmount: Number(req.body?.feeDiscountAmount) || 0,
        discountPercent: Number(req.body?.feeDiscountPercent) || 0,
        siblingDiscountPercent: req.body?.siblingDiscountPercent != null
          ? Number(req.body.siblingDiscountPercent)
          : undefined,
        includedHeads: parseIncludedFeeHeads(req.body?.includedHeads),
      });
      res.json({ ...result, fatherCnic });
    } catch (err) {
      console.error("Error checking admission CNIC:", err);
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("CNIC")) return res.status(400).json({ message: msg });
      res.status(500).json({ message: `CNIC check failed: ${msg}` });
    }
  });

  app.post("/api/admissions/:id/review", requireModulePermission("admissions", "update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { id } = req.params;
      const body = req.body || {};

      const appResult = await pool.request().input("id", id).query(`
        SELECT id, campus_id, class_id, applicant_name, father_cnic, date_of_birth, status,
               contact_number, tracking_no, interview_at, test_marks
        FROM AdmissionApplications WHERE id = @id
      `);
      const app = appResult.recordset[0];
      if (!app) return res.status(404).json({ message: "Application not found" });
      if (app.status !== "Pending" && app.status !== "Under Review") {
        return res.status(400).json({ message: "Only Pending or Under Review applications can be finalized" });
      }
      const campusErr = await assertCampusWrite(authUser, app.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const finalizeToApproved = app.status === "Under Review";
      if (finalizeToApproved) {
        if (!app.interview_at) {
          return res.status(400).json({ message: "Schedule the interview invite before final approval" });
        }
        const marks = app.test_marks != null ? Number(app.test_marks) : null;
        if (marks == null || Number.isNaN(marks) || marks < ADMISSION_TEST_PASS_MARKS) {
          return res.status(400).json({
            message: `Enter test marks (min ${ADMISSION_TEST_PASS_MARKS}) before final approval`,
          });
        }
      }

      const bodyCnic = body.fatherCnic != null ? normalizeCnic(String(body.fatherCnic)) : "";
      const storedCnic = normalizeCnic(app.father_cnic);
      const fatherCnic = bodyCnic.length === 13 ? bodyCnic : storedCnic;
      if (fatherCnic.length !== 13) {
        return res.status(400).json({ message: "Father CNIC (13 digits) is required" });
      }

      const reviewResult: AdmissionReviewResult = body.reviewResult || await runAdmissionCnicReview(pool, {
        fatherCnic,
        applicantName: String(app.applicant_name),
        dateOfBirth: app.date_of_birth ? String(app.date_of_birth).slice(0, 10) : null,
        excludeApplicationId: id,
      });

      if (reviewResult.matchType === "duplicate_active") {
        return res.status(409).json({
          message: reviewResult.message,
          reviewResult,
        });
      }

      const linkedStudentId = body.linkedStudentId ?? reviewResult.suggestedLinkedStudentId ?? null;
      const waiveAdmissionFee = Boolean(body.waiveAdmissionFee);
      const feeDiscountAmount = Number(body.feeDiscountAmount) || 0;
      const feeDiscountPercent = Number(body.feeDiscountPercent) || 0;
      const siblingDiscountPercent = Number(
        body.siblingDiscountPercent ?? reviewResult.suggestedSiblingDiscountPercent ?? 0,
      );
      const includedHeads = parseIncludedFeeHeads(body.includedHeads) || {};
      if (waiveAdmissionFee) includedHeads.admission = false;
      const reviewSnapshot = JSON.stringify({
        reviewedAt: new Date().toISOString(),
        reviewedBy: authUser.username,
        ...reviewResult,
      });
      const nextStatus = finalizeToApproved ? "Approved" : "Under Review";

      await pool.request()
        .input("id", id)
        .input("father_cnic", fatherCnic)
        .input("status", nextStatus)
        .input("linked_student_id", linkedStudentId)
        .input("review_match_type", reviewResult.matchType)
        .input("review_snapshot", reviewSnapshot)
        .input("waive_admission_fee", waiveAdmissionFee ? 1 : 0)
        .input("fee_discount_amount", feeDiscountAmount)
        .input("fee_discount_percent", feeDiscountPercent)
        .input("sibling_discount_percent", siblingDiscountPercent)
        .input("included_fee_heads", JSON.stringify(includedHeads))
        .input("reviewed_by", authUser.username)
        .query(`
          UPDATE AdmissionApplications SET
            father_cnic = @father_cnic,
            status = @status,
            linked_student_id = @linked_student_id,
            review_match_type = @review_match_type,
            review_snapshot = @review_snapshot,
            waive_admission_fee = @waive_admission_fee,
            fee_discount_amount = @fee_discount_amount,
            fee_discount_percent = @fee_discount_percent,
            sibling_discount_percent = @sibling_discount_percent,
            included_fee_heads = @included_fee_heads,
            reviewed_by = @reviewed_by,
            reviewed_on = GETDATE()
          WHERE id = @id
        `);

      let reviewSmsSent = false;
      let reviewSmsError: string | null = null;
      if (!finalizeToApproved && app.contact_number) {
        try {
          const campusRow = await pool.request()
            .input("campus_id", app.campus_id)
            .query("SELECT campus_name, phone FROM Campuses WHERE id = @campus_id");
          const campus = campusRow.recordset[0];
          const smsResult = await sendAdmissionSms({
            phoneNumber: String(app.contact_number),
            template: "admission_under_review",
            applicationId: id,
            trackingNo: app.tracking_no || undefined,
            applicantName: String(app.applicant_name),
            campusName: campus?.campus_name || "Campus",
            campusPhone: campus?.phone || null,
          });
          reviewSmsSent = smsResult.sent;
          if (!smsResult.sent) reviewSmsError = smsResult.reason || null;
        } catch (smsErr) {
          reviewSmsError = smsErr instanceof Error ? smsErr.message : String(smsErr);
          console.warn("Under review SMS failed:", smsErr);
        }
      }

      res.json({
        id,
        status: nextStatus,
        reviewMatchType: reviewResult.matchType,
        linkedStudentId,
        waiveAdmissionFee,
        feeDiscountAmount,
        feeDiscountPercent,
        siblingDiscountPercent,
        message: reviewResult.message,
        reviewSmsSent,
        reviewSmsError,
      });
    } catch (err) {
      sendServerError(res, err, "Error completing admission review");
    }
  });

  app.get("/api/admissions/:id/documents", requireModulePermission("admissions", "view"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { id } = req.params;
      const appRow = await pool.request().input("id", id).query("SELECT campus_id FROM AdmissionApplications WHERE id = @id");
      const app = appRow.recordset[0];
      if (!app) return res.status(404).json({ message: "Application not found" });
      const campusErr = await assertCampusWrite(authUser, app.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      const docs = await pool.request().input("application_id", id).query(`
        SELECT id, application_id AS applicationId, doc_type AS docType, file_name AS fileName,
               file_url AS fileUrl, uploaded_by AS uploadedBy,
               CONVERT(VARCHAR, uploaded_on, 120) AS uploadedOn
        FROM AdmissionDocuments WHERE application_id = @application_id
        ORDER BY uploaded_on DESC
      `);
      res.json(docs.recordset);
    } catch (err) {
      sendServerError(res, err, "Error fetching admission documents");
    }
  });

  app.post("/api/admissions/:id/documents", requireModulePermission("admissions", "update"), (req, res) => {
    uploadAdmissionDoc.single("file")(req, res, async (err) => {
      try {
        if (err) return res.status(400).json({ message: err instanceof Error ? err.message : String(err) });
        if (!pool || !pool.connected) await connectToDb();
        if (!pool) return res.status(503).json({ message: "Database connection not available" });
        const authUser = await loadAuthUser(req);
        if (!authUser) return res.status(401).json({ message: "Unauthorized" });
        const { id } = req.params;
        if (!req.file) return res.status(400).json({ message: "No file uploaded" });

        const appRow = await pool.request().input("id", id).query("SELECT campus_id FROM AdmissionApplications WHERE id = @id");
        const app = appRow.recordset[0];
        if (!app) return res.status(404).json({ message: "Application not found" });
        const campusErr = await assertCampusWrite(authUser, app.campus_id);
        if (campusErr) return res.status(403).json({ message: campusErr });

        const docTypeRaw = String(req.body?.docType || "other").toLowerCase();
        const docType: AdmissionDocType = ADMISSION_DOC_TYPES.includes(docTypeRaw as AdmissionDocType)
          ? (docTypeRaw as AdmissionDocType)
          : "other";
        const docId = crypto.randomUUID();
        const fileUrl = `/uploads/admissions/${req.file.filename}`;

        await pool.request()
          .input("id", docId)
          .input("application_id", id)
          .input("doc_type", docType)
          .input("file_name", req.file.originalname)
          .input("file_url", fileUrl)
          .input("uploaded_by", req.auth?.username || null)
          .query(`
            INSERT INTO AdmissionDocuments (id, application_id, doc_type, file_name, file_url, uploaded_by)
            VALUES (@id, @application_id, @doc_type, @file_name, @file_url, @uploaded_by)
          `);

        res.status(201).json({
          id: docId,
          applicationId: id,
          docType,
          fileName: req.file.originalname,
          fileUrl,
          uploadedBy: req.auth?.username || null,
        });
      } catch (uploadErr) {
        sendServerError(res, uploadErr, "Error uploading admission document");
      }
    });
  });

  app.delete("/api/admissions/:id/documents/:docId", requireModulePermission("admissions", "update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { id, docId } = req.params;

      const docRow = await pool.request()
        .input("docId", docId)
        .input("application_id", id)
        .query(`
          SELECT d.file_url, a.campus_id
          FROM AdmissionDocuments d
          JOIN AdmissionApplications a ON a.id = d.application_id
          WHERE d.id = @docId AND d.application_id = @application_id
        `);
      const doc = docRow.recordset[0];
      if (!doc) return res.status(404).json({ message: "Document not found" });
      const campusErr = await assertCampusWrite(authUser, doc.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      await pool.request().input("docId", docId).query("DELETE FROM AdmissionDocuments WHERE id = @docId");
      if (doc.file_url) {
        const diskPath = path.join(process.cwd(), "wwwroot", String(doc.file_url).replace(/^\//, ""));
        if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
      }
      res.json({ message: "Document deleted" });
    } catch (err) {
      sendServerError(res, err, "Error deleting admission document");
    }
  });

  app.post("/api/admissions/:id/enroll", requireModulePermission("admissions", "update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { id } = req.params;

      const appResult = await pool.request().input("id", id).query(`
        SELECT a.*, cl.class_name FROM AdmissionApplications a
        LEFT JOIN Classes cl ON a.class_id = cl.id WHERE a.id = @id
      `);
      const app = appResult.recordset[0];
      if (!app) return res.status(404).json({ message: "Application not found" });
      if (app.status === "Enrolled") return res.status(400).json({ message: "Already enrolled" });
      if (app.status !== "Approved") {
        return res.status(400).json({ message: "Application must be approved before enrollment" });
      }
      if (!app.class_id) return res.status(400).json({ message: "Assign a class before enrolling" });
      if (!app.review_match_type) {
        return res.status(400).json({ message: "Complete CNIC review before enrolling" });
      }
      if (app.review_match_type === "duplicate_active") {
        return res.status(409).json({ message: "Cannot enroll — an active student with matching details already exists" });
      }

      const campusErr = await assertCampusWrite(authUser, app.campus_id);
      if (campusErr) return res.status(403).json({ message: campusErr });

      // #32: admission voucher must exist and be fully Paid before enroll
      if (!app.student_id) {
        return res.status(400).json({
          message: "Generate and pay the admission voucher before enrolling the student",
        });
      }
      const voucherCheck = await pool.request()
        .input("studentId", app.student_id)
        .query(`
          SELECT TOP 1 id, status, ISNULL(balance_amount, 0) AS balanceAmount, ISNULL(paid_amount, 0) AS paidAmount
          FROM Fees
          WHERE student_id = @studentId
            AND (fee_type = 'Admission' OR ISNULL(months_label, '') LIKE 'Admission%')
          ORDER BY created_at DESC
        `);
      const admVoucher = voucherCheck.recordset[0];
      if (!admVoucher) {
        return res.status(400).json({ message: "Generate the admission voucher and collect payment before enrollment" });
      }
      if (String(admVoucher.status) !== "Paid" || Number(admVoucher.balanceAmount) > 0) {
        return res.status(400).json({
          message: `Admission voucher must be fully paid before enrollment (current status: ${admVoucher.status})`,
        });
      }

      const cap = await assertClassCapacity(app.class_id, app.student_id);
      if (!cap.ok) return res.status(400).json({ message: cap.message });

      const studentRow = await pool.request()
        .input("id", app.student_id)
        .query(`SELECT id, admission_no AS rollNumber FROM Students WHERE id = @id`);
      if (!studentRow.recordset[0]) {
        return res.status(400).json({ message: "Linked student record not found — regenerate admission voucher" });
      }

      await pool.request()
        .input("id", id)
        .input("student_id", app.student_id)
        .input("reviewed_by", req.auth?.username || null)
        .query(`
          UPDATE AdmissionApplications SET status = 'Enrolled', student_id = @student_id,
            reviewed_by = @reviewed_by, reviewed_on = GETDATE() WHERE id = @id
        `);

      // Activate student + portal login only after paid enrollment (#32)
      await pool.request()
        .input("studentId", app.student_id)
        .query(`UPDATE Students SET status = 'Active' WHERE id = @studentId`);
      try {
        await pool.request()
          .input("username", studentRow.recordset[0].rollNumber)
          .query(`UPDATE Users SET isActive = 1 WHERE username = @username AND role = 'Student'`);
      } catch {
        // optional
      }

      try {
        await refreshDashboardCampusStats(pool, app.campus_id || null);
      } catch (refreshErr) {
        console.warn("Dashboard stats refresh after enrollment failed:", refreshErr);
      }

      res.json({
        message: "Student enrolled successfully",
        studentId: app.student_id,
        rollNumber: studentRow.recordset[0].rollNumber,
        reactivated: false,
        feeVoucherId: admVoucher.id,
        totalDue: 0,
        carryArrears: 0,
      });
    } catch (err) {
      sendServerError(res, err, "Error enrolling student");
    }
  });

  /** Load admission fee voucher for Approved or Enrolled applications (#31/#32). */
  async function loadAdmissionVoucherPayload(applicationId: string, options?: { repair?: boolean }) {
    const appResult = await pool!.request().input("id", applicationId).query(`
      SELECT a.id, a.status, a.student_id AS studentId, a.class_id AS classId,
             a.applicant_name AS applicantName, a.father_name AS fatherName,
             a.waive_admission_fee AS waiveAdmissionFee,
             a.fee_discount_amount AS feeDiscountAmount,
             a.fee_discount_percent AS feeDiscountPercent,
             a.sibling_discount_percent AS siblingDiscountPercent,
             a.included_fee_heads AS includedFeeHeads,
             a.review_match_type AS reviewMatchType,
             a.linked_student_id AS linkedStudentId,
             a.campus_id AS campusId,
             a.father_cnic AS fatherCnic,
             a.contact_number AS contactNumber,
             a.student_bform AS studentBform,
             a.date_of_birth AS dateOfBirth,
             a.gender AS gender,
             a.address AS address,
             c.campus_name AS campusName,
             cl.class_name AS className,
             s.admission_no AS rollNumber,
             CONVERT(VARCHAR(10), s.admission_date, 23) AS admissionDate
      FROM AdmissionApplications a
      LEFT JOIN Campuses c ON c.id = a.campus_id
      LEFT JOIN Classes cl ON cl.id = a.class_id
      LEFT JOIN Students s ON s.id = a.student_id
      WHERE a.id = @id
    `);
    const application = appResult.recordset[0];
    if (!application) return { error: { status: 404, message: "Application not found" } as const };
    if (application.status !== "Enrolled" && application.status !== "Approved") {
      return { error: { status: 400, message: "Approve the application before generating an admission voucher" } as const };
    }
    if (!application.classId) {
      return { error: { status: 400, message: "Assign a class before generating an admission voucher" } as const };
    }

    const selectAdmissionVoucher = async (studentId: string) => {
      const existing = await pool!.request()
        .input("studentId", studentId)
        .query(`
          SELECT TOP 1
            f.id, f.student_id AS studentId, f.amount, f.month, f.year, f.status,
            CONVERT(VARCHAR(10), f.due_date, 23) AS dueDate,
            CONVERT(VARCHAR(10), f.validity_date, 23) AS validityDate,
            f.kuickpay_consumer_number AS kuickpayConsumerNumber,
            f.fee_type AS feeType, f.months_label AS monthsLabel,
            ISNULL(f.tuition_fee, 0) AS tuitionFee,
            ISNULL(f.admission_fee, 0) AS admissionFee,
            ISNULL(f.security_fee, 0) AS securityFee,
            ISNULL(f.registration_fee, 0) AS registrationFee,
            ISNULL(f.exam_fee, 0) AS examFee,
            ISNULL(f.transport_fee, 0) AS transportFee,
            ISNULL(f.misc_fee, 0) AS miscFee,
            ISNULL(f.id_card_fee, 0) AS idCardFee,
            ISNULL(f.summer_camp_fee, 0) AS summerCampFee,
            ISNULL(f.trip_fee, 0) AS tripFee,
            ISNULL(f.arrears, 0) AS arrears,
            ISNULL(f.discount_amount, 0) AS discountAmount,
            ISNULL(f.paid_amount, 0) AS paidAmount,
            ISNULL(f.balance_amount, 0) AS balanceAmount,
            f.campus_name_snapshot AS campusName,
            CONVERT(VARCHAR, f.created_at, 120) AS createdAt
          FROM Fees f
          WHERE f.student_id = @studentId
            AND (
              f.fee_type = 'Admission'
              OR ISNULL(f.months_label, '') LIKE 'Admission%'
            )
          ORDER BY f.created_at DESC
        `);
      return existing.recordset[0] || null;
    };

    let voucher = null;
    if (application.studentId) {
      voucher = await selectAdmissionVoucher(application.studentId);
      if (voucher && options?.repair !== false) {
        const changed = await repairAdmissionVoucherSchedule(pool!, voucher, application.admissionDate);
        if (changed) voucher = await selectAdmissionVoucher(application.studentId);
      }
    }

    return { application, voucher };
  }

  /** Create/reactivate student for an Approved application without marking Enrolled (#32). */
  async function ensureAdmissionStudentRecord(app: Record<string, unknown>) {
    const fatherCnic = normalizeCnic(String(app.father_cnic || app.fatherCnic || ""));
    const admissionDate = formatCalendarDate(new Date());
    let studentId: string;
    let rollNumber: string;
    let reactivated = false;
    let carryArrears = 0;

    if (app.student_id || app.studentId) {
      studentId = String(app.student_id || app.studentId);
      const existing = await pool!.request().input("id", studentId).query(`
        SELECT id, admission_no AS rollNumber FROM Students WHERE id = @id
      `);
      if (existing.recordset[0]) {
        return {
          studentId,
          rollNumber: String(existing.recordset[0].rollNumber || ""),
          reactivated: false,
          carryArrears: 0,
        };
      }
    }

    if ((app.review_match_type || app.reviewMatchType) === "re_enrollment" && (app.linked_student_id || app.linkedStudentId)) {
      const linkedId = String(app.linked_student_id || app.linkedStudentId);
      const linkedResult = await pool!.request()
        .input("id", linkedId)
        .query(`SELECT id, admission_no, status, outstanding_fees FROM Students WHERE id = @id`);
      const linked = linkedResult.recordset[0];
      if (!linked) throw new Error("Linked student record not found");
      if (linked.status === "Active") throw new Error("Linked student is already active");

      studentId = String(linked.id);
      rollNumber = String(linked.admission_no);
      carryArrears = Number(linked.outstanding_fees) || 0;
      reactivated = true;

      await pool!.request()
        .input("id", studentId)
        .input("campus_id", app.campus_id || app.campusId)
        .input("class_id", app.class_id || app.classId)
        .input("student_name", app.applicant_name || app.applicantName)
        .input("father_name", app.father_name || app.fatherName)
        .input("father_cnic", fatherCnic || null)
        .input("father_mobile", app.contact_number || app.contactNumber)
        .input("registration_no", app.student_bform || app.studentBform || null)
        .input("dob", app.date_of_birth || app.dateOfBirth)
        .input("admission_date", admissionDate)
        .input("gender", app.gender)
        .input("address", app.address)
        .query(`
          UPDATE Students SET
            campus_id = @campus_id, class_id = @class_id, student_name = @student_name,
            father_name = @father_name, father_cnic = @father_cnic, father_mobile = @father_mobile,
            registration_no = COALESCE(@registration_no, registration_no),
            dob = @dob, admission_date = @admission_date, gender = @gender, address = @address,
            status = 'Pending'
          WHERE id = @id
        `);
    } else {
      const year = new Date().getFullYear();
      const countResult = await pool!.request()
        .input("pattern", `STU-${year}-%`)
        .query("SELECT COUNT(*) AS cnt FROM Students WHERE admission_no LIKE @pattern");
      const seq = (countResult.recordset[0]?.cnt ?? 0) + 1;
      rollNumber = `STU-${year}-${String(seq).padStart(4, "0")}`;
      studentId = crypto.randomUUID();

      await pool!.request()
        .input("id", studentId)
        .input("campus_id", app.campus_id || app.campusId)
        .input("class_id", app.class_id || app.classId)
        .input("admission_no", rollNumber)
        .input("student_name", app.applicant_name || app.applicantName)
        .input("father_name", app.father_name || app.fatherName)
        .input("father_cnic", fatherCnic || null)
        .input("father_mobile", app.contact_number || app.contactNumber)
        .input("registration_no", app.student_bform || app.studentBform || null)
        .input("dob", app.date_of_birth || app.dateOfBirth)
        .input("admission_date", admissionDate)
        .input("gender", app.gender)
        .input("address", app.address)
        .input("status", "Pending")
        .query(`
          INSERT INTO Students (id, campus_id, class_id, admission_no, registration_no, student_name, father_name,
            father_cnic, father_mobile, dob, admission_date, gender, address, status, outstanding_fees)
          VALUES (@id, @campus_id, @class_id, @admission_no, @registration_no, @student_name, @father_name,
            @father_cnic, @father_mobile, @dob, @admission_date, @gender, @address, @status, 0)
        `);

      try {
        const hashed = await bcrypt.hash(rollNumber, 10);
        await pool!.request()
          .input("id", crypto.randomUUID())
          .input("fullName", app.applicant_name || app.applicantName)
          .input("username", rollNumber)
          .input("passwordHash", hashed)
          .input("role", "Student")
          .input("campusId", app.campus_id || app.campusId)
          .query(`
            INSERT INTO Users (id, fullName, username, email, passwordHash, role, campusId, isActive, createdOn)
            VALUES (@id, @fullName, @username, NULL, @passwordHash, @role, @campusId, 0, GETDATE())
          `);
      } catch {
        // optional login
      }
    }

    await pool!.request()
      .input("id", app.id)
      .input("student_id", studentId)
      .query(`UPDATE AdmissionApplications SET student_id = @student_id WHERE id = @id`);

    return { studentId, rollNumber, reactivated, carryArrears };
  }

  app.get("/api/admissions/:id/admission-voucher", requireModulePermission("admissions", "view"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });

      const loaded = await loadAdmissionVoucherPayload(req.params.id);
      if ("error" in loaded && loaded.error) {
        return res.status(loaded.error.status).json({ message: loaded.error.message });
      }
      const campusErr = await assertCampusWrite(authUser, loaded.application.campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });

      res.json({
        application: {
          id: loaded.application.id,
          applicantName: loaded.application.applicantName,
          fatherName: loaded.application.fatherName,
          campusName: loaded.application.campusName,
          className: loaded.application.className,
          rollNumber: loaded.application.rollNumber,
          studentId: loaded.application.studentId,
          status: loaded.application.status,
        },
        voucher: loaded.voucher,
      });
    } catch (err) {
      sendServerError(res, err, "Error loading admission voucher");
    }
  });

  app.post("/api/admissions/:id/admission-voucher", requireModulePermission("admissions", "update"), async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });

      const requestedDue = typeof req.body?.dueDate === "string" ? req.body.dueDate.slice(0, 10) : "";
      const requestedValidity = typeof req.body?.validityDate === "string" ? req.body.validityDate.slice(0, 10) : "";
      const savingDates = Boolean(requestedDue && requestedValidity);

      let loaded = await loadAdmissionVoucherPayload(req.params.id, { repair: !savingDates });
      if ("error" in loaded && loaded.error) {
        return res.status(loaded.error.status).json({ message: loaded.error.message });
      }
      const campusErr = await assertCampusWrite(authUser, loaded.application.campusId);
      if (campusErr) return res.status(403).json({ message: campusErr });

      if (loaded.application.reviewMatchType === "duplicate_active") {
        return res.status(409).json({ message: "Cannot generate voucher — an active student with matching details already exists" });
      }
      if (!loaded.application.reviewMatchType) {
        return res.status(400).json({ message: "Complete CNIC review before generating an admission voucher" });
      }

      let studentId = loaded.application.studentId as string | null;
      let rollNumber = loaded.application.rollNumber as string | null;
      let carryArrears = 0;
      if (!studentId) {
        const cap = await assertClassCapacity(loaded.application.classId);
        if (!cap.ok) return res.status(400).json({ message: cap.message });
        const ensured = await ensureAdmissionStudentRecord(loaded.application);
        studentId = ensured.studentId;
        rollNumber = ensured.rollNumber;
        carryArrears = ensured.carryArrears;
        loaded = await loadAdmissionVoucherPayload(req.params.id);
        if ("error" in loaded && loaded.error) {
          return res.status(loaded.error.status).json({ message: loaded.error.message });
        }
      }

      let voucher = loaded.voucher;
      let created = false;
      if (!voucher) {
        const createdVoucher = await createEnrollmentFeeVoucher(pool, studentId!, loaded.application.classId, {
          waiveAdmissionFee: Boolean(loaded.application.waiveAdmissionFee),
          discountAmount: Number(loaded.application.feeDiscountAmount) || 0,
          discountPercent: Number(loaded.application.feeDiscountPercent) || 0,
          siblingDiscountPercent: Number(loaded.application.siblingDiscountPercent) || 0,
          carryArrears: loaded.application.reviewMatchType === "re_enrollment" ? carryArrears : 0,
          includedHeads: parseIncludedFeeHeads(loaded.application.includedFeeHeads),
          dueDate: typeof req.body?.dueDate === "string" ? req.body.dueDate : undefined,
          validityDate: typeof req.body?.validityDate === "string" ? req.body.validityDate : undefined,
        });
        if (!createdVoucher.feeId) {
          return res.status(400).json({
            message: createdVoucher.reason
              || "No admission charges configured for this class/campus. Add a fee structure in Fee Settings, then try again.",
          });
        }
        await recomputeStudentOutstanding(studentId!);
        try {
          await refreshDashboardCampusStats(pool, loaded.application.campusId || null);
        } catch {
          // non-fatal
        }
        const refreshed = await loadAdmissionVoucherPayload(req.params.id);
        voucher = refreshed.voucher;
        created = true;
      }

      if (
        voucher
        && requestedDue
        && requestedValidity
        && voucher.status !== "Paid"
        && Number(voucher.paidAmount || 0) <= 0
        && (requestedDue !== String(voucher.dueDate || "").slice(0, 10) || requestedValidity !== String(voucher.validityDate || "").slice(0, 10))
      ) {
        const updated = await pool.request()
          .input("id", voucher.id)
          .input("due_date", requestedDue)
          .input("validity_date", requestedValidity)
          .query(`
            UPDATE Fees
            SET due_date = @due_date, validity_date = @validity_date
            OUTPUT CONVERT(VARCHAR(10), inserted.due_date, 23) AS dueDate,
                   CONVERT(VARCHAR(10), inserted.validity_date, 23) AS validityDate
            WHERE id = @id AND status <> 'Paid' AND ISNULL(paid_amount, 0) = 0
          `);
        const savedDates = updated.recordset[0];
        if (!savedDates) {
          return res.status(409).json({ message: "Paid vouchers cannot change due date or expiry date" });
        }
        const refreshed = await loadAdmissionVoucherPayload(req.params.id, { repair: false });
        if (!("error" in refreshed && refreshed.error) && refreshed.voucher) {
          voucher = {
            ...refreshed.voucher,
            dueDate: savedDates.dueDate,
            validityDate: savedDates.validityDate,
          };
        }
      }

      res.json({
        message: created ? "Admission voucher generated" : "Admission voucher already exists",
        created,
        application: {
          id: loaded.application.id,
          applicantName: loaded.application.applicantName,
          fatherName: loaded.application.fatherName,
          campusName: loaded.application.campusName,
          className: loaded.application.className,
          rollNumber: rollNumber || loaded.application.rollNumber,
          studentId: studentId || loaded.application.studentId,
          status: loaded.application.status,
        },
        voucher,
      });
    } catch (err) {
      sendServerError(res, err, "Error generating admission voucher");
    }
  });

  function moneyValue(value: unknown): number {
    const n = Number(value ?? 0);
    return Number.isFinite(n) ? n : 0;
  }

  // Read-only fee desk reports. These do not write vouchers, payments, or outstanding balances.
  app.get("/api/reports/defaulters", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      const now = new Date();
      const year = parseInt(String(req.query.year || now.getFullYear()), 10);
      const month = parseInt(String(req.query.month || (now.getMonth() + 1)), 10);
      if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
        return res.status(400).json({ message: "year and month are invalid" });
      }
      if (denied) return res.json({ month, year, rows: [] });

      const request = pool.request().input("year", year).input("month", month);
      const campusSql = campusMatchOrAll(request, campusFilter, "s.campus_id", "campusId");
      const result = await request.query(`
        SELECT
          s.id AS studentId,
          s.admission_no AS admissionNo,
          s.student_name AS studentName,
          s.father_name AS fatherName,
          s.father_mobile AS fatherMobile,
          c.campus_name AS campusName,
          cl.class_name AS className,
          cl.section_name AS sectionName,
          s.status AS status,
          ISNULL(SUM(CASE WHEN f.year = @year AND f.month = @month AND ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END), 0) AS thisMonthBalance,
          ISNULL(SUM(CASE WHEN NOT (f.year = @year AND f.month = @month) AND ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END), 0) AS olderBalance,
          ISNULL(SUM(CASE WHEN ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END), 0) AS totalBalance
        FROM Fees f
        INNER JOIN Students s ON s.id = f.student_id
        LEFT JOIN Campuses c ON c.id = s.campus_id
        LEFT JOIN Classes cl ON cl.id = s.class_id
        WHERE ISNULL(f.status, '') <> 'Cancelled'
          AND ${campusSql}
        GROUP BY s.id, s.admission_no, s.student_name, s.father_name, s.father_mobile, c.campus_name, cl.class_name, cl.section_name, s.status
        HAVING ISNULL(SUM(CASE WHEN ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END), 0) > 0
        ORDER BY totalBalance DESC, s.student_name
      `);

      res.json({
        month,
        year,
        rows: result.recordset.map((row: Record<string, unknown>) => ({
          ...row,
          thisMonthBalance: moneyValue(row.thisMonthBalance),
          olderBalance: moneyValue(row.olderBalance),
          totalBalance: moneyValue(row.totalBalance),
        })),
      });
    } catch (err) {
      sendServerError(res, err, "Error loading defaulter report");
    }
  });

  app.get("/api/reports/class-collection", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      const year = parseInt(String(req.query.year || new Date().getFullYear()), 10);
      if (!Number.isInteger(year) || year < 2000 || year > 2100) {
        return res.status(400).json({ message: "year is invalid" });
      }
      if (denied) return res.json({ year, rows: [] });

      const request = pool.request().input("year", year);
      const campusSql = campusMatchOrAll(request, campusFilter, "s.campus_id", "campusId");
      const result = await request.query(`
        SELECT
          cl.id AS classId,
          ISNULL(cl.class_name, 'Unassigned') AS className,
          cl.section_name AS sectionName,
          c.campus_name AS campusName,
          ISNULL(SUM(f.amount + ISNULL(f.arrears, 0)), 0) AS billed,
          ISNULL(SUM(ISNULL(f.paid_amount, 0)), 0) AS collected,
          ISNULL(SUM(CASE WHEN ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END), 0) AS balance,
          COUNT(DISTINCT f.student_id) AS students
        FROM Fees f
        INNER JOIN Students s ON s.id = f.student_id
        LEFT JOIN Classes cl ON cl.id = s.class_id
        LEFT JOIN Campuses c ON c.id = s.campus_id
        WHERE f.year = @year
          AND ISNULL(f.status, '') <> 'Cancelled'
          AND ${campusSql}
        GROUP BY cl.id, cl.class_name, cl.section_name, c.campus_name
        ORDER BY c.campus_name, cl.class_name, cl.section_name
      `);

      res.json({
        year,
        rows: result.recordset.map((row: Record<string, unknown>) => ({
          ...row,
          billed: moneyValue(row.billed),
          collected: moneyValue(row.collected),
          balance: moneyValue(row.balance),
          students: moneyValue(row.students),
        })),
      });
    } catch (err) {
      sendServerError(res, err, "Error loading class collection report");
    }
  });

  app.get("/api/reports/daily-collection", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      const date = String(req.query.date || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ message: "date is required (YYYY-MM-DD)" });
      }
      const empty = {
        date,
        collected: 0,
        studentPaid: 0,
        kuickpayCharges: 0,
        reversed: 0,
        net: 0,
        lines: [] as unknown[],
      };
      if (denied) return res.json(empty);

      const exists = await pool.request().query("SELECT OBJECT_ID('FeeAuditLog', 'U') AS id");
      if (!exists.recordset[0]?.id) return res.json(empty);

      const cfg = await loadKuickpayConfig(pool);
      const configuredCharge = kuickpayCustomerChargePkr(cfg);

      const request = pool.request().input("reportDate", date);
      const campusSql = campusMatchOrAll(request, campusFilter, "ISNULL(a.campus_id, s.campus_id)", "campusId");
      const result = await request.query(`
        SELECT
          a.id,
          CONVERT(VARCHAR(19), a.performed_on, 120) AS performedOn,
          a.amount,
          a.action_type AS actionType,
          a.performed_by AS performedBy,
          a.notes,
          a.reason,
          s.student_name AS studentName,
          s.admission_no AS admissionNo,
          cp.campus_name AS campusName
        FROM FeeAuditLog a
        INNER JOIN Students s ON s.id = a.student_id
        LEFT JOIN Campuses cp ON cp.id = ISNULL(a.campus_id, s.campus_id)
        WHERE a.action_type IN ('payment', 'collection_reversal', 'income_reversal')
          AND CONVERT(date, a.performed_on) = CONVERT(date, @reportDate)
          AND ${campusSql}
        ORDER BY a.performed_on, s.student_name
      `);

      const lines = result.recordset.map((row: Record<string, unknown>) => {
        const actionType = String(row.actionType || "");
        const gross = moneyValue(row.amount);
        const split = actionType === "payment"
          ? splitKuickpayCollection(gross, row.performedBy == null ? null : String(row.performedBy), row.notes == null ? null : String(row.notes), configuredCharge)
          : { gross, kuickpayCharge: 0, schoolAmount: gross };
        return {
          id: String(row.id || ""),
          performedOn: String(row.performedOn || ""),
          amount: split.gross,
          schoolAmount: split.schoolAmount,
          kuickpayCharge: split.kuickpayCharge,
          actionType,
          performedBy: row.performedBy == null ? null : String(row.performedBy),
          notes: row.notes == null ? null : String(row.notes),
          reason: row.reason == null ? null : String(row.reason),
          studentName: String(row.studentName || ""),
          admissionNo: String(row.admissionNo || ""),
          campusName: row.campusName == null ? null : String(row.campusName),
        };
      });
      let studentPaid = 0;
      let kuickpayCharges = 0;
      let collected = 0;
      let reversed = 0;
      for (const row of lines) {
        if (row.actionType === "payment") {
          studentPaid += row.amount;
          kuickpayCharges += row.kuickpayCharge;
          collected += row.schoolAmount;
        } else if (row.actionType === "collection_reversal" || row.actionType === "income_reversal") {
          reversed += row.amount;
        }
      }

      res.json({
        date,
        collected,
        studentPaid,
        kuickpayCharges,
        reversed,
        net: collected - reversed,
        lines,
      });
    } catch (err) {
      sendServerError(res, err, "Error loading daily collection");
    }
  });

  // Network / campus report summary (uses materialized stats + bounded fee aggregates)
  app.get("/api/reports/account-roll", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.json([]);

      const status = String(req.query.status || "Active").trim();
      const request = pool.request();
      const campusSql = campusMatchOrAll(request, campusFilter, "s.campus_id", "campusId");
      if (status && status !== "all") request.input("status", status);

      const result = await request.query(`
        SELECT
          s.admission_no AS admissionNo,
          s.student_name AS studentName,
          s.father_name AS fatherName,
          c.campus_name AS campusName,
          cl.class_name AS className,
          cl.section_name AS sectionName,
          s.status,
          ISNULL(s.outstanding_fees, 0) AS outstandingFees
        FROM Students s
        LEFT JOIN Campuses c ON c.id = s.campus_id
        LEFT JOIN Classes cl ON cl.id = s.class_id
        WHERE ${campusSql}
          ${status && status !== "all" ? "AND s.status = @status" : ""}
        ORDER BY c.campus_name, cl.class_name, s.student_name
      `);
      res.json(result.recordset);
    } catch (err) {
      sendServerError(res, err, "Error loading account roll");
    }
  });

  app.get("/api/reports/summary", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) {
        return res.json({
          totalExpected: 0, totalCollected: 0, totalPending: 0, totalExpenses: 0,
          defaulters: 0, netProfit: 0, monthlyData: [], campusBreakdown: [],
        });
      }

      const year = parseInt(String(req.query.year || new Date().getFullYear()), 10);
      const request = pool.request().input("year", year);
      const feeCampus = campusMatchOrAll(request, campusFilter, "s.campus_id", "campusId");

      const feeAgg = await request.query(`
        SELECT
          ISNULL(SUM(f.amount + ISNULL(f.arrears, 0)), 0) AS totalExpected,
          ISNULL(SUM(f.paid_amount), 0) AS totalCollected,
          ISNULL(SUM(CASE WHEN ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END), 0) AS totalPending,
          COUNT(DISTINCT CASE WHEN f.status IN ('Unpaid','Partially Paid') THEN f.student_id END) AS defaulters
        FROM Fees f
        JOIN Students s ON f.student_id = s.id
        WHERE f.year = @year AND ${feeCampus}
      `);

      const expenseCampus = campusMatchOrAll(request, campusFilter, "e.campus_id", "expCampus");
      const expenseAgg = await request.query(`
        SELECT ISNULL(SUM(e.amount), 0) AS totalExpenses
        FROM Expenses e
        WHERE YEAR(e.date) = @year AND ${expenseCampus}
      `);

      const monthlyCampus = campusMatchOrAll(request, campusFilter, "s.campus_id", "monCampus");
      const monthly = await request.query(`
        SELECT f.month,
          ISNULL(SUM(f.paid_amount), 0) AS collected,
          ISNULL(SUM(CASE WHEN ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END), 0) AS pending
        FROM Fees f
        JOIN Students s ON f.student_id = s.id
        WHERE f.year = @year AND f.month > 0
          AND ${monthlyCampus}
        GROUP BY f.month
        ORDER BY f.month
      `);

      let campusBreakdown: unknown[] = [];
      if (!campusFilter) {
        const campusRows = await pool.request().query(`
          SELECT d.campus_id AS campusId, c.campus_name AS campusName,
            d.total_collected AS collected, d.total_outstanding AS pending, d.defaulters
          FROM DashboardCampusStats d
          JOIN Campuses c ON c.id = d.campus_id
          ORDER BY d.total_collected DESC
        `);
        campusBreakdown = campusRows.recordset;
      }

      const monthNames = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const fees = feeAgg.recordset[0] || {};
      const expenses = Number(expenseAgg.recordset[0]?.totalExpenses || 0);
      const collected = Number(fees.totalCollected || 0);

      res.json({
        totalExpected: Number(fees.totalExpected || 0),
        totalCollected: collected,
        totalPending: Number(fees.totalPending || 0),
        totalExpenses: expenses,
        defaulters: Number(fees.defaulters || 0),
        netProfit: collected - expenses,
        monthlyData: monthly.recordset.map((r: { month: number; collected: number; pending: number }) => ({
          month: monthNames[r.month] || `M${r.month}`,
          Collected: r.collected,
          Pending: r.pending,
        })),
        campusBreakdown,
      });
    } catch (err) {
      sendServerError(res, err, "Error fetching report summary");
    }
  });

  // Read-only finance desk. Does not write vouchers, payments, expenses, or balances.
  app.get("/api/finance-desk", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      if (!isSuperAdminRole(authUser.role)) {
        const perms = await getRolePermissions(authUser.role);
        if (!hasPermission(perms, "finance-desk", "view", authUser.role)) {
          return res.status(403).json({ message: "Forbidden — insufficient permissions" });
        }
      }

      const year = parseInt(String(req.query.year || new Date().getFullYear()), 10);
      if (!Number.isInteger(year) || year < 2000 || year > 2100) {
        return res.status(400).json({ message: "year is invalid" });
      }
      const monthRaw = String(req.query.month || "").trim();
      const month = monthRaw && monthRaw !== "all" ? parseInt(monthRaw, 10) : 0;
      if (monthRaw && monthRaw !== "all" && (!Number.isInteger(month) || month < 1 || month > 12)) {
        return res.status(400).json({ message: "month is invalid" });
      }

      const emptyReport = {
        year,
        month: month || null,
        cashSource: "none" as const,
        summary: {
          billed: 0, collected: 0, outstanding: 0, cashIn: 0, reversals: 0, netCashIn: 0,
          gatewayCharges: 0, expenses: 0, netAfterExpenses: 0, collectionRate: 0,
          vouchers: 0, students: 0, defaulters: 0, discount: 0, fine: 0,
        },
        untimed: { billed: 0, collected: 0, outstanding: 0, vouchers: 0 },
        campuses: [],
        heads: [],
        feeTypes: [],
        methods: [],
        classes: [],
        expenses: [],
        aging: [],
      };

      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) return res.json(emptyReport);

      const demandSql = "ISNULL(f.amount, 0) + ISNULL(f.arrears, 0) + ISNULL(f.fine_amount, 0) - ISNULL(f.discount_amount, 0)";
      const monthSql = month ? " AND f.month = @month" : "";

      const feeRequest = pool.request().input("year", year);
      const feeCampus = campusMatchOrAll(feeRequest, campusFilter, "s.campus_id", "feeCampus");
      const feeRows = await feeRequest.query(`
        SELECT
          ISNULL(s.campus_id, '') AS campusId,
          ISNULL(c.campus_name, 'Unassigned') AS campusName,
          f.month AS month,
          ISNULL(SUM(${demandSql}), 0) AS billed,
          ISNULL(SUM(ISNULL(f.paid_amount, 0)), 0) AS collected,
          ISNULL(SUM(CASE WHEN ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END), 0) AS outstanding,
          COUNT(*) AS vouchers,
          COUNT(DISTINCT f.student_id) AS students,
          ISNULL(SUM(ISNULL(f.discount_amount, 0)), 0) AS discount,
          ISNULL(SUM(ISNULL(f.fine_amount, 0)), 0) AS fine
        FROM Fees f
        INNER JOIN Students s ON s.id = f.student_id
        LEFT JOIN Campuses c ON c.id = s.campus_id
        WHERE f.year = @year
          AND ISNULL(f.status, '') <> 'Cancelled'
          AND ${feeCampus}
        GROUP BY s.campus_id, c.campus_name, f.month
      `);

      const campusRequest = pool.request();
      const campusListSql = campusMatchOrAll(campusRequest, campusFilter, "id", "listCampus");
      const campusRows = await campusRequest.query(`
        SELECT id AS campusId, campus_name AS campusName
        FROM Campuses
        WHERE ${campusListSql}
      `);

      const defaulterRequest = pool.request().input("year", year);
      const defaulterCampus = campusMatchOrAll(defaulterRequest, campusFilter, "s.campus_id", "defCampus");
      const defaulterRows = await defaulterRequest.query(`
        SELECT ISNULL(s.campus_id, '') AS campusId, COUNT(DISTINCT f.student_id) AS defaulters
        FROM Fees f
        INNER JOIN Students s ON s.id = f.student_id
        WHERE f.year = @year
          AND ISNULL(f.status, '') <> 'Cancelled'
          AND ISNULL(f.balance_amount, 0) > 0
          AND ${defaulterCampus}
        GROUP BY s.campus_id
      `);

      const periodDefaulterRequest = pool.request().input("year", year);
      if (month) periodDefaulterRequest.input("month", month);
      const periodDefaulterCampus = campusMatchOrAll(periodDefaulterRequest, campusFilter, "s.campus_id", "perDefCampus");
      const periodDefaulters = await periodDefaulterRequest.query(`
        SELECT
          COUNT(DISTINCT f.student_id) AS students,
          COUNT(DISTINCT CASE WHEN ISNULL(f.balance_amount, 0) > 0 THEN f.student_id END) AS defaulters
        FROM Fees f
        INNER JOIN Students s ON s.id = f.student_id
        WHERE f.year = @year
          ${monthSql}
          AND ISNULL(f.status, '') <> 'Cancelled'
          AND ${periodDefaulterCampus}
      `);

      const headRequest = pool.request().input("year", year);
      if (month) headRequest.input("month", month);
      const headCampus = campusMatchOrAll(headRequest, campusFilter, "s.campus_id", "headCampus");
      const headRow = await headRequest.query(`
        SELECT
          ISNULL(SUM(ISNULL(f.tuition_fee, 0)), 0) AS tuition,
          ISNULL(SUM(ISNULL(f.admission_fee, 0)), 0) AS admission,
          ISNULL(SUM(ISNULL(f.security_fee, 0)), 0) AS security,
          ISNULL(SUM(ISNULL(f.registration_fee, 0)), 0) AS registration,
          ISNULL(SUM(ISNULL(f.exam_fee, 0)), 0) AS exam,
          ISNULL(SUM(ISNULL(f.transport_fee, 0)), 0) AS transport,
          ISNULL(SUM(ISNULL(f.misc_fee, 0)), 0) AS misc,
          ISNULL(SUM(ISNULL(f.summer_camp_fee, 0)), 0) AS summerCamp,
          ISNULL(SUM(ISNULL(f.id_card_fee, 0)), 0) AS idCard,
          ISNULL(SUM(ISNULL(f.trip_fee, 0)), 0) AS trip,
          ISNULL(SUM(ISNULL(f.arrears, 0)), 0) AS arrears
        FROM Fees f
        INNER JOIN Students s ON s.id = f.student_id
        WHERE f.year = @year
          ${monthSql}
          AND ISNULL(f.status, '') <> 'Cancelled'
          AND ${headCampus}
      `);

      const typeRequest = pool.request().input("year", year);
      if (month) typeRequest.input("month", month);
      const typeCampus = campusMatchOrAll(typeRequest, campusFilter, "s.campus_id", "typeCampus");
      const typeRows = await typeRequest.query(`
        SELECT
          ISNULL(NULLIF(LTRIM(RTRIM(f.fee_type)), ''), 'Monthly') AS feeType,
          ISNULL(SUM(${demandSql}), 0) AS billed,
          ISNULL(SUM(ISNULL(f.paid_amount, 0)), 0) AS collected,
          ISNULL(SUM(CASE WHEN ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END), 0) AS outstanding,
          COUNT(*) AS vouchers
        FROM Fees f
        INNER JOIN Students s ON s.id = f.student_id
        WHERE f.year = @year
          ${monthSql}
          AND ISNULL(f.status, '') <> 'Cancelled'
          AND ${typeCampus}
        GROUP BY ISNULL(NULLIF(LTRIM(RTRIM(f.fee_type)), ''), 'Monthly')
        ORDER BY billed DESC
      `);

      const classRequest = pool.request().input("year", year);
      if (month) classRequest.input("month", month);
      const classCampus = campusMatchOrAll(classRequest, campusFilter, "s.campus_id", "classCampus");
      const classRows = await classRequest.query(`
        SELECT
          ISNULL(c.campus_name, 'Unassigned') AS campusName,
          ISNULL(cl.class_name, 'Unassigned') AS className,
          cl.section_name AS sectionName,
          COUNT(DISTINCT f.student_id) AS students,
          ISNULL(SUM(${demandSql}), 0) AS billed,
          ISNULL(SUM(ISNULL(f.paid_amount, 0)), 0) AS collected,
          ISNULL(SUM(CASE WHEN ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END), 0) AS outstanding
        FROM Fees f
        INNER JOIN Students s ON s.id = f.student_id
        LEFT JOIN Campuses c ON c.id = s.campus_id
        LEFT JOIN Classes cl ON cl.id = s.class_id
        WHERE f.year = @year
          ${monthSql}
          AND ISNULL(f.status, '') <> 'Cancelled'
          AND ${classCampus}
        GROUP BY c.campus_name, cl.class_name, cl.section_name
        ORDER BY c.campus_name, cl.class_name, cl.section_name
      `);

      const methodRequest = pool.request().input("year", year);
      if (month) methodRequest.input("month", month);
      const methodCampus = campusMatchOrAll(methodRequest, campusFilter, "s.campus_id", "methodCampus");
      const methodRows = await methodRequest.query(`
        SELECT
          ISNULL(NULLIF(LTRIM(RTRIM(f.payment_method)), ''), 'Not recorded') AS method,
          ISNULL(SUM(ISNULL(f.paid_amount, 0)), 0) AS amount,
          COUNT(*) AS vouchers
        FROM Fees f
        INNER JOIN Students s ON s.id = f.student_id
        WHERE f.year = @year
          ${monthSql}
          AND ISNULL(f.status, '') <> 'Cancelled'
          AND ISNULL(f.paid_amount, 0) > 0
          AND ${methodCampus}
        GROUP BY ISNULL(NULLIF(LTRIM(RTRIM(f.payment_method)), ''), 'Not recorded')
        ORDER BY amount DESC
      `);

      const expenseMonthRequest = pool.request().input("year", year);
      const expenseMonthCampus = campusMatchOrAll(expenseMonthRequest, campusFilter, "e.campus_id", "expMonthCampus");
      const expenseMonthRows = await expenseMonthRequest.query(`
        SELECT
          ISNULL(e.campus_id, '') AS campusId,
          ISNULL(c.campus_name, 'Unassigned') AS campusName,
          MONTH(e.date) AS month,
          ISNULL(SUM(e.amount), 0) AS amount
        FROM Expenses e
        LEFT JOIN Campuses c ON c.id = e.campus_id
        WHERE YEAR(e.date) = @year
          AND ${expenseMonthCampus}
        GROUP BY e.campus_id, c.campus_name, MONTH(e.date)
      `);

      const expenseCatRequest = pool.request().input("year", year);
      if (month) expenseCatRequest.input("month", month);
      const expenseCatCampus = campusMatchOrAll(expenseCatRequest, campusFilter, "e.campus_id", "expCatCampus");
      const expenseCatRows = await expenseCatRequest.query(`
        SELECT
          ISNULL(c.campus_name, 'Unassigned') AS campusName,
          ISNULL(NULLIF(LTRIM(RTRIM(e.category)), ''), 'Other') AS category,
          ISNULL(SUM(e.amount), 0) AS amount
        FROM Expenses e
        LEFT JOIN Campuses c ON c.id = e.campus_id
        WHERE YEAR(e.date) = @year
          ${month ? "AND MONTH(e.date) = @month" : ""}
          AND ${expenseCatCampus}
        GROUP BY c.campus_name, ISNULL(NULLIF(LTRIM(RTRIM(e.category)), ''), 'Other')
        ORDER BY amount DESC
      `);

      type CashBucket = { cashIn: number; reversals: number; charges: number };
      const cashMap = new Map<string, CashBucket>();
      let cashSource: "audit" | "none" = "none";
      const auditExists = await pool.request().query("SELECT OBJECT_ID('FeeAuditLog', 'U') AS id");
      if (auditExists.recordset[0]?.id) {
        cashSource = "audit";
        const cfg = await loadKuickpayConfig(pool);
        const configuredCharge = kuickpayCustomerChargePkr(cfg);
        const cashRequest = pool.request().input("year", year);
        const cashCampus = campusMatchOrAll(cashRequest, campusFilter, "ISNULL(a.campus_id, s.campus_id)", "cashCampus");
        const cashRows = await cashRequest.query(`
          SELECT
            ISNULL(ISNULL(a.campus_id, s.campus_id), '') AS campusId,
            MONTH(a.performed_on) AS month,
            a.action_type AS actionType,
            a.performed_by AS performedBy,
            a.amount,
            CASE
              WHEN a.notes LIKE '%kuickpayCharge=%' THEN SUBSTRING(a.notes, CHARINDEX('kuickpayCharge=', a.notes), 40)
              ELSE NULL
            END AS notes
          FROM FeeAuditLog a
          INNER JOIN Students s ON s.id = a.student_id
          WHERE YEAR(a.performed_on) = @year
            AND a.action_type IN ('payment', 'collection_reversal', 'income_reversal')
            AND ${cashCampus}
        `);
        for (const row of cashRows.recordset as Array<Record<string, unknown>>) {
          const campusId = String(row.campusId || "");
          const mon = Number(row.month);
          const key = `${campusId}|${mon}`;
          const bucket = cashMap.get(key) ?? { cashIn: 0, reversals: 0, charges: 0 };
          const gross = moneyValue(row.amount);
          const action = String(row.actionType || "");
          if (action === "payment") {
            const split = splitKuickpayCollection(
              gross,
              row.performedBy == null ? null : String(row.performedBy),
              row.notes == null ? null : String(row.notes),
              configuredCharge
            );
            bucket.cashIn += split.schoolAmount;
            bucket.charges += split.kuickpayCharge;
          } else {
            bucket.reversals += gross;
          }
          cashMap.set(key, bucket);
        }
      }

      type Cell = {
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
        charges: number;
      };
      const blank = (mon: number): Cell => ({
        month: mon, billed: 0, collected: 0, outstanding: 0, vouchers: 0, students: 0,
        cashIn: 0, reversals: 0, expenses: 0, discount: 0, fine: 0, charges: 0,
      });

      const byCampus = new Map<string, { campusId: string; campusName: string; months: Cell[] }>();
      const ensureCampus = (campusId: string, campusName: string) => {
        const key = campusId || "";
        let row = byCampus.get(key);
        if (!row) {
          row = { campusId: key, campusName: campusName || "Unassigned", months: Array.from({ length: 12 }, (_, i) => blank(i + 1)) };
          byCampus.set(key, row);
        } else if (row.campusName === "Unassigned" && campusName) {
          row.campusName = campusName;
        }
        return row;
      };

      for (const row of campusRows.recordset as Array<Record<string, unknown>>) {
        ensureCampus(String(row.campusId || ""), String(row.campusName || "Unassigned"));
      }

      const untimed = { billed: 0, collected: 0, outstanding: 0, vouchers: 0, discount: 0, fine: 0 };
      for (const row of feeRows.recordset as Array<Record<string, unknown>>) {
        const campus = ensureCampus(String(row.campusId || ""), String(row.campusName || "Unassigned"));
        const mon = Number(row.month);
        const billed = moneyValue(row.billed);
        const collected = moneyValue(row.collected);
        const outstanding = moneyValue(row.outstanding);
        const vouchers = moneyValue(row.vouchers);
        if (mon >= 1 && mon <= 12) {
          const cell = campus.months[mon - 1];
          cell.billed += billed;
          cell.collected += collected;
          cell.outstanding += outstanding;
          cell.vouchers += vouchers;
          cell.students += moneyValue(row.students);
          cell.discount += moneyValue(row.discount);
          cell.fine += moneyValue(row.fine);
        } else {
          untimed.billed += billed;
          untimed.collected += collected;
          untimed.outstanding += outstanding;
          untimed.vouchers += vouchers;
          untimed.discount += moneyValue(row.discount);
          untimed.fine += moneyValue(row.fine);
        }
      }

      for (const row of expenseMonthRows.recordset as Array<Record<string, unknown>>) {
        const mon = Number(row.month);
        if (mon < 1 || mon > 12) continue;
        const campus = ensureCampus(String(row.campusId || ""), String(row.campusName || "Unassigned"));
        campus.months[mon - 1].expenses += moneyValue(row.amount);
      }

      for (const [key, bucket] of cashMap) {
        const splitAt = key.lastIndexOf("|");
        const campusId = key.slice(0, splitAt);
        const mon = Number(key.slice(splitAt + 1));
        if (mon < 1 || mon > 12) continue;
        const campus = ensureCampus(campusId, campusId ? "Unassigned" : "Unassigned");
        campus.months[mon - 1].cashIn += bucket.cashIn;
        campus.months[mon - 1].reversals += bucket.reversals;
        campus.months[mon - 1].charges += bucket.charges;
      }

      const defaulterMap = new Map<string, number>();
      for (const row of defaulterRows.recordset as Array<Record<string, unknown>>) {
        defaulterMap.set(String(row.campusId || ""), moneyValue(row.defaulters));
      }

      const rate = (collected: number, billed: number) => (billed > 0 ? Math.round((collected / billed) * 1000) / 10 : 0);
      const inPeriod = (cell: { month: number }) => !month || cell.month === month;

      const campuses = [...byCampus.values()]
        .map((campus) => {
          const yearCells = campus.months;
          const billed = yearCells.reduce((sum, cell) => sum + cell.billed, 0);
          const collected = yearCells.reduce((sum, cell) => sum + cell.collected, 0);
          const outstanding = yearCells.reduce((sum, cell) => sum + cell.outstanding, 0);
          const cashIn = yearCells.reduce((sum, cell) => sum + cell.cashIn, 0);
          const reversals = yearCells.reduce((sum, cell) => sum + cell.reversals, 0);
          const expenses = yearCells.reduce((sum, cell) => sum + cell.expenses, 0);
          const netCash = cashIn - reversals - expenses;
          return {
            campusId: campus.campusId,
            campusName: campus.campusName,
            months: yearCells.map((cell) => ({
              month: cell.month,
              billed: cell.billed,
              collected: cell.collected,
              outstanding: cell.outstanding,
              vouchers: cell.vouchers,
              students: cell.students,
              cashIn: cell.cashIn,
              reversals: cell.reversals,
              expenses: cell.expenses,
              discount: cell.discount,
              fine: cell.fine,
            })),
            billed,
            collected,
            outstanding,
            cashIn,
            reversals,
            expenses,
            netCash,
            collectionRate: rate(collected, billed),
            defaulters: defaulterMap.get(campus.campusId) || 0,
          };
        })
        .filter((campus) => campus.campusName !== "Unassigned" || campus.billed || campus.collected || campus.cashIn || campus.expenses)
        .sort((a, b) => a.campusName.localeCompare(b.campusName));

      const periodCells = campuses.flatMap((campus) => campus.months.filter((cell) => inPeriod(cell)));
      const sumCells = (pick: (cell: (typeof periodCells)[number]) => number) => periodCells.reduce((sum, cell) => sum + pick(cell), 0);
      const billed = sumCells((cell) => cell.billed) + (month ? 0 : untimed.billed);
      const collected = sumCells((cell) => cell.collected) + (month ? 0 : untimed.collected);
      const outstanding = sumCells((cell) => cell.outstanding) + (month ? 0 : untimed.outstanding);
      const cashIn = sumCells((cell) => cell.cashIn);
      const reversals = sumCells((cell) => cell.reversals);
      const expensesTotal = sumCells((cell) => cell.expenses);
      const netCashIn = cashIn - reversals;
      const gatewayCharges = campuses.reduce((sum, campus) => {
        const source = byCampus.get(campus.campusId);
        if (!source) return sum;
        return sum + source.months.filter((cell) => inPeriod(cell)).reduce((inner, cell) => inner + cell.charges, 0);
      }, 0);

      const headLabels: Array<[string, string]> = [
        ["tuition", "Tuition"],
        ["admission", "Admission"],
        ["security", "Security"],
        ["registration", "Registration"],
        ["exam", "Exam"],
        ["transport", "Transport"],
        ["misc", "Misc"],
        ["summerCamp", "Summer camp"],
        ["idCard", "ID card"],
        ["trip", "Trip"],
        ["arrears", "Arrears"],
      ];
      const headSource = (headRow.recordset[0] || {}) as Record<string, unknown>;
      const heads = headLabels
        .map(([key, head]) => ({ head, amount: moneyValue(headSource[key]) }))
        .filter((row) => row.amount > 0);

      const agingMap = new Map<string, {
        campusId: string; campusName: string; current: number; days1to30: number;
        days31to60: number; days61to90: number; days90plus: number; total: number;
      }>();
      try {
        const agingRequest = pool.request();
        const agingCampus = campusMatchOrAll(agingRequest, campusFilter, "s.campus_id", "ageCampus");
        const agingRows = await agingRequest.query(`
          SELECT
            ISNULL(s.campus_id, '') AS campusId,
            ISNULL(c.campus_name, 'Unassigned') AS campusName,
            CASE
              WHEN f.due_date IS NULL OR CONVERT(date, f.due_date) >= CONVERT(date, GETDATE()) THEN 0
              WHEN DATEDIFF(day, f.due_date, GETDATE()) <= 30 THEN 1
              WHEN DATEDIFF(day, f.due_date, GETDATE()) <= 60 THEN 2
              WHEN DATEDIFF(day, f.due_date, GETDATE()) <= 90 THEN 3
              ELSE 4
            END AS bucket,
            ISNULL(SUM(CASE WHEN ISNULL(f.balance_amount, 0) > 0 THEN f.balance_amount ELSE 0 END), 0) AS amount
          FROM Fees f
          INNER JOIN Students s ON s.id = f.student_id
          LEFT JOIN Campuses c ON c.id = s.campus_id
          WHERE ISNULL(f.status, '') <> 'Cancelled'
            AND ISNULL(f.balance_amount, 0) > 0
            AND ${agingCampus}
          GROUP BY
            ISNULL(s.campus_id, ''),
            ISNULL(c.campus_name, 'Unassigned'),
            CASE
              WHEN f.due_date IS NULL OR CONVERT(date, f.due_date) >= CONVERT(date, GETDATE()) THEN 0
              WHEN DATEDIFF(day, f.due_date, GETDATE()) <= 30 THEN 1
              WHEN DATEDIFF(day, f.due_date, GETDATE()) <= 60 THEN 2
              WHEN DATEDIFF(day, f.due_date, GETDATE()) <= 90 THEN 3
              ELSE 4
            END
        `);
        for (const row of agingRows.recordset as Array<Record<string, unknown>>) {
          const campusId = String(row.campusId || "");
          const current = agingMap.get(campusId) ?? {
            campusId,
            campusName: String(row.campusName || "Unassigned"),
            current: 0, days1to30: 0, days31to60: 0, days61to90: 0, days90plus: 0, total: 0,
          };
          const amount = moneyValue(row.amount);
          const bucket = Number(row.bucket);
          if (bucket === 0) current.current += amount;
          else if (bucket === 1) current.days1to30 += amount;
          else if (bucket === 2) current.days31to60 += amount;
          else if (bucket === 3) current.days61to90 += amount;
          else current.days90plus += amount;
          current.total += amount;
          agingMap.set(campusId, current);
        }
      } catch (agingErr) {
        console.warn("Finance aging skipped:", agingErr);
      }
      const aging = [...agingMap.values()]
        .filter((row) => row.total > 0)
        .sort((a, b) => b.days90plus - a.days90plus || b.total - a.total);

      res.json({
        year,
        month: month || null,
        cashSource,
        summary: {
          billed,
          collected,
          outstanding,
          cashIn,
          reversals,
          netCashIn,
          gatewayCharges,
          expenses: expensesTotal,
          netAfterExpenses: netCashIn - expensesTotal,
          collectionRate: rate(collected, billed),
          vouchers: sumCells((cell) => cell.vouchers) + (month ? 0 : untimed.vouchers),
          students: moneyValue(periodDefaulters.recordset[0]?.students),
          defaulters: moneyValue(periodDefaulters.recordset[0]?.defaulters),
          discount: sumCells((cell) => cell.discount) + (month ? 0 : untimed.discount),
          fine: sumCells((cell) => cell.fine) + (month ? 0 : untimed.fine),
        },
        untimed,
        campuses,
        heads,
        feeTypes: (typeRows.recordset as Array<Record<string, unknown>>).map((row) => ({
          feeType: String(row.feeType || "Monthly"),
          billed: moneyValue(row.billed),
          collected: moneyValue(row.collected),
          outstanding: moneyValue(row.outstanding),
          vouchers: moneyValue(row.vouchers),
        })),
        methods: (methodRows.recordset as Array<Record<string, unknown>>).map((row) => ({
          method: String(row.method || "Not recorded"),
          amount: moneyValue(row.amount),
          vouchers: moneyValue(row.vouchers),
        })),
        aging,
        classes: (classRows.recordset as Array<Record<string, unknown>>).map((row) => ({
          campusName: String(row.campusName || "Unassigned"),
          className: String(row.className || "Unassigned"),
          sectionName: row.sectionName == null ? null : String(row.sectionName),
          students: moneyValue(row.students),
          billed: moneyValue(row.billed),
          collected: moneyValue(row.collected),
          outstanding: moneyValue(row.outstanding),
        })),
        expenses: (expenseCatRows.recordset as Array<Record<string, unknown>>).map((row) => ({
          campusName: String(row.campusName || "Unassigned"),
          category: String(row.category || "Other"),
          amount: moneyValue(row.amount),
        })),
      });
    } catch (err) {
      sendServerError(res, err, "Error loading finance desk");
    }
  });

  // Dashboard Stats Route (single source of truth for KPIs)
  app.get("/api/dashboard-stats", async (req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
      if (denied) {
        return res.json({
          activeStudents: 0, totalCollected: 0, totalOutstanding: 0, campusCount: 0,
          classCount: 0, defaulters: 0, pendingAdmissions: 0, examsScheduled: 0,
          onlineCollections: 0, totalExpenses: 0, monthlyFees: [], recentPayments: [],
        });
      }

      try {
        const refreshId = typeof campusFilter === "string" ? campusFilter : null;
        await refreshDashboardCampusStats(pool, refreshId);
      } catch (refreshErr) {
        console.warn("Dashboard stats refresh on read failed:", refreshErr);
      }

      const liveActiveReq = pool.request();
      const liveActiveClause = bindCampusColumnFilter(liveActiveReq, campusFilter, "campus_id", "campusId");
      const liveActiveResult = await liveActiveReq.query(
        `SELECT COUNT(*) AS n FROM Students WHERE status = 'Active'${liveActiveClause ? ` AND ${liveActiveClause}` : ""}`
      );
      const liveActiveStudents = Number(liveActiveResult.recordset[0]?.n || 0);

      let statsData: Record<string, unknown>;
      if (!campusFilter) {
        const matResult = await pool.request().query(`
          SELECT
            ISNULL(SUM(active_students), 0) AS activeStudents,
            ISNULL(SUM(total_collected), 0) AS totalCollected,
            ISNULL(SUM(total_outstanding), 0) AS totalOutstanding,
            (SELECT COUNT(*) FROM Campuses WHERE isActive = 1) AS campusCount,
            (SELECT COUNT(*) FROM Classes) AS classCount,
            ISNULL(SUM(defaulters), 0) AS defaulters,
            ISNULL(SUM(pending_admissions), 0) AS pendingAdmissions,
            ISNULL(SUM(exams_scheduled), 0) AS examsScheduled,
            ISNULL(SUM(online_collections), 0) AS onlineCollections,
            ISNULL(SUM(total_expenses), 0) AS totalExpenses
          FROM DashboardCampusStats
        `);
        statsData = matResult.recordset[0] || {};
        const matCount = await pool.request().query(`SELECT COUNT(*) AS n FROM DashboardCampusStats`);
        if ((matCount.recordset[0]?.n ?? 0) === 0) {
          await refreshDashboardCampusStats(pool);
          const retry = await pool.request().query(`
            SELECT
              ISNULL(SUM(active_students), 0) AS activeStudents,
              ISNULL(SUM(total_collected), 0) AS totalCollected,
              ISNULL(SUM(total_outstanding), 0) AS totalOutstanding,
              (SELECT COUNT(*) FROM Campuses WHERE isActive = 1) AS campusCount,
              (SELECT COUNT(*) FROM Classes) AS classCount,
              ISNULL(SUM(defaulters), 0) AS defaulters,
              ISNULL(SUM(pending_admissions), 0) AS pendingAdmissions,
              ISNULL(SUM(exams_scheduled), 0) AS examsScheduled,
              ISNULL(SUM(online_collections), 0) AS onlineCollections,
              ISNULL(SUM(total_expenses), 0) AS totalExpenses
            FROM DashboardCampusStats
          `);
          statsData = retry.recordset[0] || statsData;
        }
      } else if (typeof campusFilter === "string") {
        const matCampus = await pool.request()
          .input("campusId", campusFilter)
          .query(`
            SELECT TOP 1
              active_students AS activeStudents,
              total_collected AS totalCollected,
              total_outstanding AS totalOutstanding,
              1 AS campusCount,
              (SELECT COUNT(*) FROM Classes WHERE campus_id = @campusId) AS classCount,
              defaulters,
              pending_admissions AS pendingAdmissions,
              exams_scheduled AS examsScheduled,
              online_collections AS onlineCollections,
              total_expenses AS totalExpenses
            FROM DashboardCampusStats WHERE campus_id = @campusId
          `);
        if (matCampus.recordset[0]) {
          statsData = matCampus.recordset[0];
        } else {
          const statsReq = pool.request().input("campusId", campusFilter);
          const stats = await statsReq.query(`
            SELECT 
              (SELECT COUNT(*) FROM Students WHERE status = 'Active' AND campus_id = @campusId) as activeStudents,
              (SELECT ISNULL(SUM(f.paid_amount), 0) FROM Fees f JOIN Students s ON f.student_id = s.id WHERE s.campus_id = @campusId) as totalCollected,
              (SELECT ISNULL(SUM(f.balance_amount), 0) FROM Fees f JOIN Students s ON f.student_id = s.id WHERE s.campus_id = @campusId) as totalOutstanding,
              1 as campusCount,
              (SELECT COUNT(*) FROM Classes WHERE campus_id = @campusId) as classCount,
              (SELECT COUNT(DISTINCT f.student_id) FROM Fees f JOIN Students s ON f.student_id = s.id WHERE f.status IN ('Unpaid','Partially Paid') AND s.campus_id = @campusId) as defaulters,
              (SELECT COUNT(*) FROM AdmissionApplications WHERE status IN ('Pending','Under Review','Approved') AND campus_id = @campusId) as pendingAdmissions,
              (SELECT COUNT(*) FROM Exams e WHERE MONTH(e.exam_date) = MONTH(GETDATE()) AND YEAR(e.exam_date) = YEAR(GETDATE()) AND e.campus_id = @campusId) as examsScheduled,
              (SELECT ISNULL(SUM(t.amount), 0) FROM Transactions t JOIN Students s ON t.student_id = s.id WHERE t.status = 'Success' AND s.campus_id = @campusId) as onlineCollections,
              (SELECT ISNULL(SUM(e.amount), 0) FROM Expenses e WHERE e.campus_id = @campusId) as totalExpenses
          `);
          statsData = stats.recordset[0] || {};
        }
      } else {
        // Multi-campus: aggregate materialised rows for allowed campuses
        const multiReq = pool.request();
        const multiClause = bindCampusColumnFilter(multiReq, campusFilter, "campus_id", "dc");
        const matMulti = await multiReq.query(`
          SELECT
            ISNULL(SUM(active_students), 0) AS activeStudents,
            ISNULL(SUM(total_collected), 0) AS totalCollected,
            ISNULL(SUM(total_outstanding), 0) AS totalOutstanding,
            COUNT(*) AS campusCount,
            ISNULL(SUM(defaulters), 0) AS defaulters,
            ISNULL(SUM(pending_admissions), 0) AS pendingAdmissions,
            ISNULL(SUM(exams_scheduled), 0) AS examsScheduled,
            ISNULL(SUM(online_collections), 0) AS onlineCollections,
            ISNULL(SUM(total_expenses), 0) AS totalExpenses
          FROM DashboardCampusStats
          WHERE ${multiClause || "1=1"}
        `);
        statsData = matMulti.recordset[0] || {};
        const classReq = pool.request();
        const classClause = bindCampusColumnFilter(classReq, campusFilter, "campus_id", "cl");
        const classCount = await classReq.query(
          `SELECT COUNT(*) AS n FROM Classes WHERE ${classClause || "1=1"}`
        );
        statsData.classCount = Number(classCount.recordset[0]?.n || 0);
      }

      const monthlyReq = pool.request();
      const monthlyCampus = campusMatchOrAll(monthlyReq, campusFilter, "s.campus_id", "mCampus");
      const monthly = await monthlyReq.query(`
        SELECT f.month, f.year,
          ISNULL(SUM(f.paid_amount), 0) AS collected,
          ISNULL(SUM(CASE WHEN f.balance_amount > 0 THEN f.balance_amount ELSE 0 END), 0) AS pending
        FROM Fees f
        JOIN Students s ON f.student_id = s.id
        WHERE f.month > 0 AND f.year = YEAR(GETDATE())
          AND ${monthlyCampus}
        GROUP BY f.month, f.year
        ORDER BY f.month
      `);

      const recentReq = pool.request();
      const recentCampus = campusMatchOrAll(recentReq, campusFilter, "s.campus_id", "rCampus");
      const recent = await recentReq.query(`
        SELECT TOP 5 t.id, t.amount, s.student_name AS studentName,
               CONVERT(VARCHAR, t.transaction_date, 120) AS transactionDate
        FROM Transactions t
        JOIN Students s ON t.student_id = s.id
        WHERE t.status = 'Success' AND ${recentCampus}
        ORDER BY t.transaction_date DESC
      `);

      const monthNames = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      res.json({
        ...statsData,
        activeStudents: liveActiveStudents,
        monthlyFees: monthly.recordset.map((r: { month: number; collected: number; pending: number }) => ({
          month: r.month,
          monthName: monthNames[r.month] || `M${r.month}`,
          collected: r.collected,
          pending: r.pending,
        })),
        recentPayments: recent.recordset,
      });
    } catch (err) {
      sendServerError(res, err, "Error fetching dashboard stats");
    }
  });

  // QuickPay config — never expose api_key in responses
  app.get("/api/quickpay-config", requireFeeAction("view"), async (_req, res) => {
    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      const result = await pool.request().query(quickPayConfigSelectSql(false));
      res.json(result.recordset.map((row) => redactQuickPayConfig(row)));
    } catch (err) {
      sendServerError(res, err, "Error fetching QuickPay config");
    }
  });

  // Generic Data Routes (Mapped to SQL Tables)
  app.get("/api/:collection", async (req, res) => {
    const collection = req.params.collection.toLowerCase();
    const tableName = TABLE_MAP[collection];
    if (!tableName) return res.status(404).json({ message: "Collection not supported in SQL yet" });

    if (COLLECTION_TO_MODULE[collection]) {
      if (!(await assertCollectionPermission(req, res, collection, "view"))) return;
    } else {
      const readRoles = collection === "quickpay-config" ? QUICKPAY_ROLES : null;
      if (readRoles && (!req.auth || !readRoles.has(req.auth.role))) {
        return res.status(403).json({ message: "Forbidden — insufficient role" });
      }
    }

    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });

      const campusScopedCollections = new Set(["expenses", "attendance"]);
      let result: tediousSql.IResult<Record<string, unknown>>;
      if (campusScopedCollections.has(collection)) {
        const authUser = await loadAuthUser(req);
        if (!authUser) return res.status(401).json({ message: "Unauthorized" });
        const { filter: campusFilter, denied } = resolveCampusFilter(authUser, req.query.campusId);
        if (denied) return res.json([]);

        const request = pool.request();
        if (collection === "expenses") {
          const cf = bindCampusColumnFilter(request, campusFilter, "campus_id", "campusId");
          result = await request.query(
            cf ? `SELECT * FROM Expenses WHERE ${cf}` : `SELECT * FROM Expenses`
          );
        } else {
          const cf = bindCampusColumnFilter(request, campusFilter, "s.campus_id", "campusId");
          result = await request.query(
            cf
              ? `SELECT a.* FROM Attendance a INNER JOIN Students s ON a.student_id = s.id WHERE ${cf}`
              : `SELECT * FROM Attendance`
          );
        }
      } else if (collection === "quickpay-config") {
        result = await pool.request().query(quickPayConfigSelectSql(false));
      } else {
        result = await pool.request().query(`SELECT * FROM ${tableName}`);
      }
      
      const mappedData = result.recordset.map((row) => {
        if (collection === "quickpay-config") {
          return redactQuickPayConfig(row);
        }
        const newRow: Record<string, unknown> = {};
        Object.keys(row).forEach((key) => {
          newRow[mapToResponseKey(key)] = row[key];
        });
        return newRow;
      });
      
      res.json(mappedData);
    } catch (err) {
      sendServerError(res, err, `Error fetching from ${tableName}`);
    }
  });

  app.post("/api/:collection", async (req, res) => {
    const collection = req.params.collection.toLowerCase();
    const tableName = TABLE_MAP[collection];
    if (!tableName) return res.status(404).json({ message: "Collection not supported in SQL yet" });

    if (COLLECTION_TO_MODULE[collection]) {
      if (!(await assertCollectionPermission(req, res, collection, "create"))) return;
    } else {
      const writeRoles = GENERIC_WRITE_ROLES[collection] || ADMIN_ROLES;
      if (!req.auth || !roleInSet(req.auth.role, writeRoles)) {
        return res.status(403).json({ message: "Forbidden — insufficient role" });
      }
    }

    const rawBody = { ...req.body };
    if (collection === "quickpay-config") {
      delete rawBody.apiKeySet;
      delete rawBody.bpsPasswordSet;
    }

    if (collection === "expenses" && req.body.campusId) {
      const authUser = await loadAuthUser(req);
      if (!authUser) return res.status(401).json({ message: "Unauthorized" });
      const campusErr = await assertCampusWrite(authUser, String(req.body.campusId));
      if (campusErr) return res.status(403).json({ message: campusErr });
    }

    const whitelist = TABLE_INSERT_WHITELIST[tableName];
    const id = rawBody.id || crypto.randomUUID();
    const raw = { ...rawBody, id };
    const keys = Object.keys(raw).filter((k) => !whitelist || whitelist.has(k));
    if (keys.length === 0) {
      return res.status(400).json({ message: "No allowed fields to insert" });
    }
    const data: Record<string, unknown> = {};
    keys.forEach((k) => {
      data[k] = raw[k];
    });
    const dbColumns = keys.map((k) => mapToDbColumn(k)).join(", ");
    const paramValues = keys.map((key) => `@${key}`).join(", ");

    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      if (collection === "attendance" && req.body.studentId) {
        const authUser = await loadAuthUser(req);
        if (!authUser) return res.status(401).json({ message: "Unauthorized" });
        const studentResult = await pool.request()
          .input("studentId", req.body.studentId)
          .query("SELECT campus_id FROM Students WHERE id = @studentId");
        const student = studentResult.recordset[0];
        if (!student) return res.status(404).json({ message: "Student not found" });
        const campusErr = await assertCampusWrite(authUser, student.campus_id);
        if (campusErr) return res.status(403).json({ message: campusErr });
      }
      const request = pool.request();
      keys.forEach((key) => {
        request.input(key, data[key]);
      });

      await request.query(`INSERT INTO ${tableName} (${dbColumns}) VALUES (${paramValues})`);
      const response =
        collection === "quickpay-config" ? redactQuickPayConfig(data as Record<string, unknown>) : data;
      res.status(201).json(response);
    } catch (err) {
      sendServerError(res, err, `Error adding to ${tableName}`);
    }
  });

  app.put("/api/:collection/:id", async (req, res) => {
    const { collection, id } = req.params;
    const col = collection.toLowerCase();
    const tableName = TABLE_MAP[col];
    if (!tableName) return res.status(404).json({ message: "Collection not supported in SQL yet" });

    if (COLLECTION_TO_MODULE[col]) {
      if (!(await assertCollectionPermission(req, res, col, "update"))) return;
    } else {
      const writeRoles = GENERIC_WRITE_ROLES[col] || ADMIN_ROLES;
      if (!req.auth || !roleInSet(req.auth.role, writeRoles)) {
        return res.status(403).json({ message: "Forbidden — insufficient role" });
      }
    }

    const body = { ...req.body };
    if (col === "quickpay-config") {
      delete body.apiKeySet;
      delete body.bpsPasswordSet;
      const apiKey = String(body.apiKey ?? "");
      if (!apiKey.trim() || apiKey.includes("•")) delete body.apiKey;
      const bpsPassword = String(body.bpsPassword ?? "");
      if (!bpsPassword.trim() || bpsPassword.includes("•")) delete body.bpsPassword;
    }

    const keys = Object.keys(body).filter(k => k !== 'id');
    if (keys.length === 0) {
      return res.status(400).json({ message: "No fields to update" });
    }
    const updates = keys.map(key => `${mapToDbColumn(key)} = @${key}`).join(", ");

    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      if (col === "expenses" && body.campusId) {
        const authUser = await loadAuthUser(req);
        if (!authUser) return res.status(401).json({ message: "Unauthorized" });
        const campusErr = await assertCampusWrite(authUser, String(body.campusId));
        if (campusErr) return res.status(403).json({ message: campusErr });
      }
      if (col === "attendance" && body.studentId) {
        const authUser = await loadAuthUser(req);
        if (!authUser) return res.status(401).json({ message: "Unauthorized" });
        const studentResult = await pool.request()
          .input("studentId", body.studentId)
          .query("SELECT campus_id FROM Students WHERE id = @studentId");
        const student = studentResult.recordset[0];
        if (!student) return res.status(404).json({ message: "Student not found" });
        const campusErr = await assertCampusWrite(authUser, student.campus_id);
        if (campusErr) return res.status(403).json({ message: campusErr });
      }
      const request = pool.request();
      request.input("id", id);
      keys.forEach(key => {
        request.input(key, body[key]);
      });

      await request.query(`UPDATE ${tableName} SET ${updates} WHERE id = @id`);
      const response =
        col === "quickpay-config"
          ? redactQuickPayConfig({ id, ...body } as Record<string, unknown>)
          : { id, ...body };
      res.json(response);
    } catch (err) {
      sendServerError(res, err, `Error updating ${tableName}`);
    }
  });

  app.delete("/api/:collection/:id", async (req, res) => {
    const { collection, id } = req.params;
    const col = collection.toLowerCase();
    const tableName = TABLE_MAP[col];
    if (!tableName) return res.status(404).json({ message: "Collection not supported in SQL yet" });

    if (!(await assertCollectionPermission(req, res, col, "delete"))) return;
    if (!COLLECTION_TO_MODULE[col] && (!req.auth || !ADMIN_ROLES.has(req.auth.role))) {
      return res.status(403).json({ message: "Forbidden — insufficient role" });
    }

    try {
      if (!pool || !pool.connected) await connectToDb();
      if (!pool) return res.status(503).json({ message: "Database connection not available" });
      await pool.request().input("id", id).query(`DELETE FROM ${tableName} WHERE id = @id`);
      res.status(204).send();
    } catch (err) {
      sendServerError(res, err, `Error deleting from ${tableName}`);
    }
  });

  // Auth Routes
  app.post("/api/auth/login", async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!(await ensurePool())) {
        return res.status(503).json({ message: "Database connection not available. Please try again later." });
      }

      const { username } = req.body;
      const password = req.body.password ?? req.body.passwordHash;

      if (!username || !password) {
        return res.status(400).json({ message: "Username and password are required" });
      }

      const result = await pool.request()
        .input("username", username)
        .query("SELECT * FROM Users WHERE username = @username");
      
      const user = result.recordset[0];
      
      if (!user) {
        return res.status(401).json({ message: "Invalid username or password" });
      }

      const storedHash = user.passwordHash ?? user.password_hash;
      if (!storedHash) {
        return res.status(500).json({ message: "User account is misconfigured (missing password hash)" });
      }

      const isPasswordValid = await bcrypt.compare(password, storedHash);
      
      if (!isPasswordValid) {
        return res.status(401).json({ message: "Invalid username or password" });
      }

      if (!isUserActive(user)) {
        return res.status(403).json({ message: "Account is disabled" });
      }

      const campusIds = await loadUserCampusIds(String(user.id));

      const token = jwt.sign(
        {
          id: user.id,
          username: user.username,
          role: user.role,
          campusId: user.campusId || campusIds[0] || undefined,
          campusIds: campusIds.length ? campusIds : undefined,
        },
        JWT_SECRET,
        { expiresIn: '24h' }
      );

      const permissions = await getRolePermissions(user.role);
      const mapped = mapUserFromRow(user, campusIds);

      res.json({
        token,
        user: {
          ...mapped,
          campusId: mapped.campusId || undefined,
          campusIds: mapped.campusIds,
          permissions,
        }
      });
    } catch (error) {
      next(error);
    }
  });

  // Register a user account (used by student onboarding and admin user creation).
  // Auth is enforced by requireAuthForProtectedApi. Non-student accounts require an admin.
  app.post("/api/auth/register", async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!(await ensurePool())) {
        return res.status(503).json({ message: "Database connection not available. Please try again later." });
      }

      const { fullName, username, email, role, isActive } = req.body;
      const campusIds = normalizeCampusIdsInput(req.body || {});
      const campusId = campusIds[0] || req.body.campusId || null;
      if (!fullName || !username || !role) {
        return res.status(400).json({ message: "fullName, username and role are required" });
      }

      const targetRole = String(role);
      if (targetRole !== "Student" && isStudentRollUsername(String(username))) {
        return res.status(400).json({
          message: "Staff accounts must use a name-based login username, not a student roll number (STU-YYYY-####).",
        });
      }
      if (targetRole === "Super Admin" && req.auth?.role !== "Super Admin") {
        return res.status(403).json({ message: "Forbidden — only Super Admin can create Super Admin accounts" });
      }
      if (req.body.viaUserManagement && targetRole !== "Student") {
        if (!req.auth || !SUPER_ADMIN_ROLES.has(req.auth.role)) {
          return res.status(403).json({ message: "Forbidden — Super Admin required" });
        }
      } else if (targetRole !== "Student" && (!req.auth || !ADMIN_ROLES.has(req.auth.role))) {
        return res.status(403).json({ message: "Forbidden — admin role required to create this account" });
      }

      if (campusIds.length) {
        const authUser = await loadAuthUser(req);
        if (!authUser) return res.status(401).json({ message: "Unauthorized" });
        for (const cid of campusIds) {
          const campusErr = await assertCampusWrite(authUser, cid);
          if (campusErr) return res.status(403).json({ message: campusErr });
        }
      }

      // Default password is the username (e.g. the student roll number) unless one is provided.
      const password = req.body.password || req.body.passwordHash || username;

      const existing = await pool.request()
        .input("username", username)
        .query("SELECT id FROM Users WHERE username = @username");
      if (existing.recordset.length > 0) {
        return res.status(409).json({ message: "Username already exists" });
      }

      const hashed = await bcrypt.hash(String(password), 10);
      const id = crypto.randomUUID();
      const primaryCampus =
        targetRole === "Super Admin" ? null : (campusId || null);

      await pool.request()
        .input("id", id)
        .input("fullName", fullName)
        .input("username", username)
        .input("email", email || null)
        .input("passwordHash", hashed)
        .input("role", targetRole)
        .input("campusId", primaryCampus)
        .input("isActive", isActive === false ? 0 : 1)
        .query(`
          INSERT INTO Users (id, fullName, username, email, passwordHash, role, campusId, isActive, createdOn)
          VALUES (@id, @fullName, @username, @email, @passwordHash, @role, @campusId, @isActive, GETDATE())
        `);

      if (targetRole !== "Super Admin" && campusIds.length) {
        await replaceUserCampuses(id, campusIds);
      }

      res.status(201).json({
        id,
        fullName,
        username,
        email: email || null,
        role: targetRole,
        campusId: primaryCampus,
        campusIds: targetRole === "Super Admin" ? [] : campusIds,
        isActive: isActive !== false,
      });
    } catch (error) {
      next(error);
    }
  });

  // Global Error Handler
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    console.error(err.stack || err);
    const status = err.status || err.statusCode || 500;
    res.status(status).json({
      message: status < 500 ? (err.message || "Request failed") : "Internal server error",
      ...(process.env.NODE_ENV === "development" && {
        error: err instanceof Error ? err.message : String(err),
      }),
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  if (pool) startScalingWorkers(pool);

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      console.error(
        `Port ${PORT} is already in use. Stop the other process (pm2 stop/delete fiss-erp, or: sudo fuser -k ${PORT}/tcp) then restart.`
      );
      process.exit(1);
    }
    console.error("HTTP server error:", err);
    process.exit(1);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

