import * as XLSX from 'xlsx';
import type { FeeMasterSourceRow } from '../types';
import { stateForCampusRegion } from './campusRegions';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const HEADERS = [
  'Student Status', 'CampusState', 'CampusCity', 'Region', 'Region Head', 'Campus Title', 'Contact No',
  'Challan Number', 'Admission No', 'MonthTitle', 'Gender', 'Grno', 'StudentName', 'FatherName',
  'stdClass', 'stdSection', 'Fee Structure', 'Admission Fee', 'ID Card', 'Examination Fee', 'Discount',
  'Adjustment', 'Advance Fee Adjustment', 'NetAmount', 'Arrears', 'Amount to be Paid', 'Collection',
  'Defaulter', 'Excess Collection',
];

export interface FeeMasterMonthRow {
  month: number;
  year: number;
  studentStatus: string;
  campusState: string;
  campusCity: string;
  region: string;
  campusName: string;
  contactNo: string;
  challanNo: string;
  admissionNo: string;
  gender: string;
  grNo: string;
  studentName: string;
  fatherName: string;
  className: string;
  sectionName: string;
  feeStructure: number;
  admissionFee: number;
  idCardFee: number;
  examFee: number;
  discount: number;
  adjustment: number;
  advance: number;
  arrears: number;
  collection: number;
}

function roundMoney(value: number) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function challanNo(feeId: string) {
  return String(feeId || '').substring(0, 8).toUpperCase();
}

function studentStatusLabel(status: string) {
  if (String(status || '').trim().toLowerCase() === 'active') return 'Present';
  return String(status || '').trim();
}

function isIdCard(row: FeeMasterSourceRow) {
  return String(row.feeType || '') === 'ID Card';
}

function idCardAmount(row: FeeMasterSourceRow) {
  if (!isIdCard(row)) return 0;
  return roundMoney(row.idCardFee > 0 ? row.idCardFee : row.amount);
}

function feeStructureOf(row: FeeMasterSourceRow) {
  if (isIdCard(row)) return 0;
  const tuition = row.tuitionFee + row.securityFee + row.registrationFee + row.transportFee + row.summerCampFee + row.tripFee;
  const components = tuition + row.admissionFee + row.examFee + row.miscFee;
  if (components === 0 && row.amount > 0) return roundMoney(row.amount);
  return roundMoney(tuition);
}

function monthKey(year: number, month: number) {
  return year * 12 + month;
}

/** One row per student per month. Advance is the previous calendar month's excess. */
export function buildFeeMasterRows(source: FeeMasterSourceRow[], fromKey: number, toKey: number): FeeMasterMonthRow[] {
  type Bucket = FeeMasterMonthRow & { studentId: string; createdAt: string; hasFeeVoucher: boolean };
  const buckets = new Map<string, Bucket>();

  for (const row of source) {
    const key = `${row.studentId}|${row.year}|${row.month}`;
    const idCard = isIdCard(row);
    const structure = feeStructureOf(row);
    const card = idCardAmount(row);
    const adjustment = idCard ? 0 : roundMoney(row.miscFee + row.fineAmount);
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        studentId: row.studentId,
        createdAt: idCard ? '' : (row.createdAt || ''),
        hasFeeVoucher: !idCard,
        month: row.month,
        year: row.year,
        studentStatus: studentStatusLabel(row.studentStatus),
        campusState: stateForCampusRegion(row.region),
        campusCity: row.campusCity || '',
        region: row.region || '',
        campusName: row.campusName || '',
        contactNo: row.contactNo || '',
        challanNo: idCard ? '' : challanNo(row.id),
        admissionNo: row.admissionNo || '',
        gender: row.gender || '',
        grNo: row.grNo || '',
        studentName: row.studentName || '',
        fatherName: row.fatherName || '',
        className: row.className || '',
        sectionName: row.sectionName || '',
        feeStructure: structure,
        admissionFee: idCard ? 0 : roundMoney(row.admissionFee),
        idCardFee: card,
        examFee: idCard ? 0 : roundMoney(row.examFee),
        discount: idCard ? 0 : roundMoney(row.discountAmount),
        adjustment,
        advance: 0,
        arrears: idCard ? 0 : roundMoney(row.arrears),
        collection: roundMoney(row.paidAmount),
      });
      continue;
    }
    existing.feeStructure = roundMoney(existing.feeStructure + structure);
    existing.admissionFee = roundMoney(existing.admissionFee + (idCard ? 0 : row.admissionFee));
    existing.idCardFee = roundMoney(existing.idCardFee + card);
    existing.examFee = roundMoney(existing.examFee + (idCard ? 0 : row.examFee));
    existing.discount = roundMoney(existing.discount + (idCard ? 0 : row.discountAmount));
    existing.adjustment = roundMoney(existing.adjustment + adjustment);
    existing.arrears = roundMoney(existing.arrears + (idCard ? 0 : row.arrears));
    existing.collection = roundMoney(existing.collection + row.paidAmount);
    if (!idCard && (!existing.hasFeeVoucher || (row.createdAt || '') < existing.createdAt)) {
      existing.createdAt = row.createdAt || '';
      existing.challanNo = challanNo(row.id);
      existing.hasFeeVoucher = true;
    }
  }

  const byStudent = new Map<string, Bucket[]>();
  for (const bucket of buckets.values()) {
    const list = byStudent.get(bucket.studentId) || [];
    list.push(bucket);
    byStudent.set(bucket.studentId, list);
  }

  const inRange: FeeMasterMonthRow[] = [];
  for (const list of byStudent.values()) {
    list.sort((a, b) => monthKey(a.year, a.month) - monthKey(b.year, b.month));
    let previousKey = 0;
    let previousExcess = 0;
    for (const row of list) {
      const key = monthKey(row.year, row.month);
      const advance = previousKey === key - 1 ? previousExcess : 0;
      row.advance = roundMoney(advance);
      const net = roundMoney(
        row.feeStructure + row.admissionFee + row.idCardFee + row.examFee - row.discount + row.adjustment - row.advance,
      );
      const due = roundMoney(net + row.arrears);
      previousKey = key;
      previousExcess = roundMoney(Math.max(0, row.collection - due));
      const period = row.year * 100 + row.month;
      if (period >= fromKey && period <= toKey) inRange.push(row);
    }
  }

  inRange.sort((a, b) => {
    const monthDiff = monthKey(a.year, a.month) - monthKey(b.year, b.month);
    if (monthDiff !== 0) return monthDiff;
    const fields: Array<keyof FeeMasterMonthRow> = ['campusName', 'className', 'sectionName', 'studentName', 'admissionNo'];
    for (const field of fields) {
      const diff = String(a[field]).localeCompare(String(b[field]), undefined, { sensitivity: 'base' });
      if (diff !== 0) return diff;
    }
    return 0;
  });
  return inRange;
}

export function buildFeeMasterWorkbook(rows: FeeMasterMonthRow[]): XLSX.WorkBook {
  const sheetRows: Array<Array<string | number | null>> = [];
  const formulaRows: number[] = [];
  let lastMonth = '';

  for (const row of rows) {
    const monthId = `${row.year}-${row.month}`;
    if (monthId !== lastMonth) {
      if (sheetRows.length > 0) sheetRows.push([]);
      sheetRows.push([`Month of ${MONTHS[row.month - 1]} ${row.year}`]);
      sheetRows.push([]);
      sheetRows.push(HEADERS);
      lastMonth = monthId;
    }
    sheetRows.push([
      row.studentStatus,
      row.campusState,
      row.campusCity,
      row.region,
      '',
      row.campusName,
      row.contactNo,
      row.challanNo,
      row.admissionNo,
      `${MONTHS_SHORT[row.month - 1]}-${row.year}`,
      row.gender,
      row.grNo,
      row.studentName,
      row.fatherName,
      row.className,
      row.sectionName,
      row.feeStructure,
      row.admissionFee,
      row.idCardFee,
      row.examFee,
      row.discount,
      row.adjustment,
      row.advance,
      null,
      row.arrears,
      null,
      row.collection,
      null,
      null,
    ]);
    formulaRows.push(sheetRows.length);
  }

  const sheet = XLSX.utils.aoa_to_sheet(sheetRows);
  for (const excelRow of formulaRows) {
    sheet[`X${excelRow}`] = { t: 'n', f: `Q${excelRow}+R${excelRow}+S${excelRow}+T${excelRow}-U${excelRow}+V${excelRow}-W${excelRow}` };
    sheet[`Z${excelRow}`] = { t: 'n', f: `X${excelRow}+Y${excelRow}` };
    sheet[`AB${excelRow}`] = { t: 'n', f: `IF(AA${excelRow}<=Z${excelRow},Z${excelRow}-AA${excelRow},0)` };
    sheet[`AC${excelRow}`] = { t: 'n', f: `IF(AA${excelRow}>Z${excelRow},AA${excelRow}-Z${excelRow},0)` };
  }
  sheet['!cols'] = HEADERS.map((header) => ({ wch: Math.max(header.length + 2, 14) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Fee Master');
  return book;
}

export function downloadFeeMasterWorkbook(rows: FeeMasterMonthRow[], filename: string) {
  const book = buildFeeMasterWorkbook(rows);
  XLSX.writeFile(book, filename);
}
