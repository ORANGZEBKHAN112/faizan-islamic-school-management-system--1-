import * as XLSX from 'xlsx';
import type { DiscountReportRow } from '../types';

const HEADERS = [
  'Student Status',
  'Admission Number2',
  'campusTitle',
  'Student Name',
  'Class',
  'fromdate',
  'todate',
  'Discount Type',
  'Discount Amount',
  'Discount Status',
  'Remarks',
  'Modify_Date',
  'Ajeer Code',
];

function studentStatusLabel(status: string) {
  if (String(status || '').trim().toLowerCase() === 'active') return 'Present';
  return String(status || '').trim();
}

export function downloadDiscountReport(rows: DiscountReportRow[], filename: string) {
  const sheetRows: Array<Array<string | number>> = [
    HEADERS,
    ...rows.map((row) => [
      studentStatusLabel(row.studentStatus),
      row.admissionNo || '',
      row.campusName || '',
      row.studentName || '',
      row.className || '',
      '',
      '',
      'Old Fee Structure',
      Number(row.discountAmount || 0),
      'Active',
      '',
      '',
      0,
    ]),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(sheetRows);
  sheet['!cols'] = HEADERS.map((header) => ({ wch: Math.max(header.length + 2, 16) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'DiscountType.rpt');
  XLSX.writeFile(book, filename);
}
