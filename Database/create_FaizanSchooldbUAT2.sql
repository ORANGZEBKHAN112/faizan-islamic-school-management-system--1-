-- Faizan Islamic School ERP — empty UAT database
-- Database name: FaizanSchooldbUAT2
--
-- Run in SSMS (or sqlcmd) while connected to the SQL Server instance.
-- This creates an EMPTY database (schema only, no student/fee data).
-- Book selling includes the latest shuffle fields:
--   BookStockTransfers.reason, BookStockTransfers.locked_from_extra
--   BookStockTransferItems.class_id, qty_damaged, qty_missing, comment
--   CourseClassBalances.extra_qty
--
-- After this script:
--   1) Point the app at this database (SQL_DATABASE=FaizanSchooldbUAT2)
--   2) Start the app once so the default admin user and course master list are seeded
-- Safe to run only on a server where FaizanSchooldbUAT2 does not already exist.

IF NOT EXISTS (SELECT name FROM sys.databases WHERE name = N'FaizanSchooldbUAT2')
    CREATE DATABASE FaizanSchooldbUAT2;
GO

USE FaizanSchooldbUAT2;
GO

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- Faizan Islamic School Management System
-- SQL Server schema (canonical source of truth for the active Express app).
-- Create the database first, then run this script against it.
-- The server also applies idempotent schema patches on startup (see connectToDb in server.ts).

-- 1. Campuses
CREATE TABLE Campuses (
    id NVARCHAR(50) PRIMARY KEY,
    campus_code NVARCHAR(50),
    campus_name NVARCHAR(255) NOT NULL,
    city NVARCHAR(100),
    region NVARCHAR(100),
    address NVARCHAR(MAX),
    phone NVARCHAR(50),
    email NVARCHAR(255),
    isActive BIT DEFAULT 1,
    sibling_discount_2nd DECIMAL(5, 2) DEFAULT 10,
    sibling_discount_3rd DECIMAL(5, 2) DEFAULT 15,
    createdOn DATETIME DEFAULT GETDATE()
);

-- 2. Classes
CREATE TABLE Classes (
    id NVARCHAR(50) PRIMARY KEY,
    campus_id NVARCHAR(50) NOT NULL,
    class_name NVARCHAR(255) NOT NULL,
    section_name NVARCHAR(50),
    capacity INT DEFAULT 40,
    shift NVARCHAR(50) DEFAULT 'Morning',
    CONSTRAINT FK_Classes_Campuses FOREIGN KEY (campus_id) REFERENCES Campuses(id)
);

-- 3. Students
CREATE TABLE Students (
    id NVARCHAR(50) PRIMARY KEY,
    campus_id NVARCHAR(50) NOT NULL,
    class_id NVARCHAR(50) NOT NULL,
    admission_no NVARCHAR(50) NOT NULL,
    registration_no NVARCHAR(50),
    gr_no NVARCHAR(50),
    student_name NVARCHAR(255) NOT NULL,
    father_name NVARCHAR(255),
    father_cnic NVARCHAR(50),
    father_mobile NVARCHAR(50),
    dob DATE,
    admission_date DATE,
    gender NVARCHAR(20),
    address NVARCHAR(MAX),
    city NVARCHAR(100),
    batch_no NVARCHAR(50),
    status NVARCHAR(20) DEFAULT 'Active',
    outstanding_fees DECIMAL(18, 2) DEFAULT 0,
    standard_tuition_fee DECIMAL(18, 2) NULL,
    standard_fee_discount DECIMAL(18, 2) NULL,
    profile_image NVARCHAR(MAX),
    course_issue_status NVARCHAR(20) NULL,
    course_issued_session NVARCHAR(30) NULL,
    CONSTRAINT FK_Students_Campuses FOREIGN KEY (campus_id) REFERENCES Campuses(id),
    CONSTRAINT FK_Students_Classes FOREIGN KEY (class_id) REFERENCES Classes(id)
);

CREATE UNIQUE INDEX UX_Students_admission_no ON Students(admission_no);
CREATE INDEX IX_Students_father_cnic ON Students(father_cnic);

-- 4. Users
CREATE TABLE Users (
    id NVARCHAR(50) PRIMARY KEY,
    fullName NVARCHAR(255) NOT NULL,
    username NVARCHAR(255) NOT NULL UNIQUE,
    email NVARCHAR(255),
    passwordHash NVARCHAR(MAX) NOT NULL,
    role NVARCHAR(50) NOT NULL,
    campusId NVARCHAR(50),
    isActive BIT DEFAULT 1,
    createdOn DATETIME DEFAULT GETDATE(),
    uid NVARCHAR(255)
);

-- 4b. UserCampuses (multi-campus assignment; Users.campusId remains primary)
CREATE TABLE UserCampuses (
    userId NVARCHAR(50) NOT NULL,
    campusId NVARCHAR(50) NOT NULL,
    CONSTRAINT PK_UserCampuses PRIMARY KEY (userId, campusId),
    CONSTRAINT FK_UserCampuses_Users FOREIGN KEY (userId) REFERENCES Users(id) ON DELETE CASCADE,
    CONSTRAINT FK_UserCampuses_Campuses FOREIGN KEY (campusId) REFERENCES Campuses(id)
);
CREATE INDEX IX_UserCampuses_campusId ON UserCampuses(campusId);

-- 5. Staff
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
    profileImage NVARCHAR(MAX),
    CONSTRAINT FK_Staff_Campuses FOREIGN KEY (campusId) REFERENCES Campuses(id)
);

-- 6. Inventory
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

-- 7. FeeSettings (per-class fee configuration)
CREATE TABLE FeeSettings (
    id NVARCHAR(50) PRIMARY KEY,
    class_id NVARCHAR(50) NOT NULL,
    monthly_fee DECIMAL(18, 2) DEFAULT 0,
    admission_fee DECIMAL(18, 2) DEFAULT 0,
    security_fee DECIMAL(18, 2) DEFAULT 0,
    registration_fee DECIMAL(18, 2) DEFAULT 0,
    exam_fee DECIMAL(18, 2) DEFAULT 0,
    transport_fee DECIMAL(18, 2) DEFAULT 0,
    misc_fee DECIMAL(18, 2) DEFAULT 0,
    summer_camp_fee DECIMAL(18, 2) DEFAULT 0,
    id_card_fee DECIMAL(18, 2) DEFAULT 0,
    trip_fee DECIMAL(18, 2) DEFAULT 0,
    last_updated DATETIME DEFAULT GETDATE(),
    CONSTRAINT FK_FeeSettings_Classes FOREIGN KEY (class_id) REFERENCES Classes(id)
);

-- 8. FeeStructures (one fee template per campus per academic session)
CREATE TABLE FeeStructures (
    id NVARCHAR(50) PRIMARY KEY,
    campus_id NVARCHAR(50) NOT NULL,
    class_id NVARCHAR(50) NULL,
    session NVARCHAR(20) NULL,
    tuition_fee DECIMAL(18, 2) DEFAULT 0,
    admission_fee DECIMAL(18, 2) DEFAULT 0,
    security_fee DECIMAL(18, 2) DEFAULT 0,
    registration_fee DECIMAL(18, 2) DEFAULT 0,
    exam_fee DECIMAL(18, 2) DEFAULT 0,
    transport_fee DECIMAL(18, 2) DEFAULT 0,
    misc_fee DECIMAL(18, 2) DEFAULT 0,
    summer_camp_fee DECIMAL(18, 2) DEFAULT 0,
    id_card_fee DECIMAL(18, 2) DEFAULT 0,
    trip_fee DECIMAL(18, 2) DEFAULT 0,
    last_updated DATETIME DEFAULT GETDATE(),
    CONSTRAINT FK_FeeStructures_Campuses FOREIGN KEY (campus_id) REFERENCES Campuses(id)
);
CREATE UNIQUE INDEX UX_FeeStructures_campus_session ON FeeStructures(campus_id, session) WHERE class_id IS NULL;
CREATE UNIQUE INDEX UX_FeeStructures_class_id ON FeeStructures(class_id) WHERE class_id IS NOT NULL;

-- 9. Fees (voucher + payment tracking)
CREATE TABLE Fees (
    id NVARCHAR(50) PRIMARY KEY,
    student_id NVARCHAR(50) NOT NULL,
    amount DECIMAL(18, 2) NOT NULL,
    month INT NOT NULL,            -- 0 for arrears
    year INT NOT NULL,             -- 0 for arrears
    status NVARCHAR(20) DEFAULT 'Unpaid', -- Unpaid, Pending, Partially Paid, Paid, Overdue
    fee_type NVARCHAR(20) DEFAULT 'Monthly', -- Monthly, Admission, Arrears, Fine
    transaction_ref NVARCHAR(255),
    payment_method NVARCHAR(50),
    payment_date DATETIME,
    due_date DATE,
    validity_date DATE,
    created_at DATETIME DEFAULT GETDATE(),
    tuition_fee DECIMAL(18, 2) DEFAULT 0,
    admission_fee DECIMAL(18, 2) DEFAULT 0,
    exam_fee DECIMAL(18, 2) DEFAULT 0,
    transport_fee DECIMAL(18, 2) DEFAULT 0,
    misc_fee DECIMAL(18, 2) DEFAULT 0,
    arrears DECIMAL(18, 2) DEFAULT 0,
    paid_amount DECIMAL(18, 2) DEFAULT 0,
    discount_amount DECIMAL(18, 2) DEFAULT 0,
    fine_amount DECIMAL(18, 2) DEFAULT 0,
    balance_amount DECIMAL(18, 2) DEFAULT 0,
    payment_history NVARCHAR(MAX),
    campus_name_snapshot NVARCHAR(200),
    months_label NVARCHAR(100),
    security_fee DECIMAL(18, 2) DEFAULT 0,
    registration_fee DECIMAL(18, 2) DEFAULT 0,
    summer_camp_fee DECIMAL(18, 2) DEFAULT 0,
    id_card_fee DECIMAL(18, 2) DEFAULT 0,
    trip_fee DECIMAL(18, 2) DEFAULT 0,
    kuickpay_consumer_number NVARCHAR(18) NULL,
    CONSTRAINT FK_Fees_Students FOREIGN KEY (student_id) REFERENCES Students(id)
);
CREATE UNIQUE INDEX UX_Fees_kuickpay_consumer_number ON Fees(kuickpay_consumer_number) WHERE kuickpay_consumer_number IS NOT NULL;

-- 9b. FeeAuditLog (adjustments, reversals, payment updates)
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

-- 9c. KuickpayPaymentLog (BPS payment posts)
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
    payment_source NVARCHAR(20) NOT NULL CONSTRAINT DF_Kuickpay_source DEFAULT 'fee',
    created_at DATETIME DEFAULT GETDATE()
);
CREATE INDEX IX_KuickpayPaymentLog_consumer_auth ON KuickpayPaymentLog(consumer_number, tran_auth_id, tran_date);

-- 10. Transactions (payment gateway log)
CREATE TABLE Transactions (
    id NVARCHAR(50) PRIMARY KEY,
    student_id NVARCHAR(50) NOT NULL,
    voucher_id NVARCHAR(50),
    amount DECIMAL(18, 2) NOT NULL,
    status NVARCHAR(20) DEFAULT 'Pending', -- Pending, Success, Failed
    transaction_ref NVARCHAR(255),
    payment_method NVARCHAR(50),
    transaction_date DATETIME DEFAULT GETDATE(),
    response_log NVARCHAR(MAX)
);

-- 11. QuickPayConfig (Kuickpay BPS credentials + consumer number allocator)
CREATE TABLE QuickPayConfig (
    id NVARCHAR(50) PRIMARY KEY,
    merchant_id NVARCHAR(255) NOT NULL,
    api_key NVARCHAR(MAX) NOT NULL,
    callback_url NVARCHAR(MAX),
    mode NVARCHAR(20) DEFAULT 'Sandbox',
    isEnabled BIT DEFAULT 0,
    bps_username NVARCHAR(50) NULL,
    bps_password NVARCHAR(100) NULL,
    consumer_prefix NVARCHAR(5) NULL,
    next_consumer_seq BIGINT DEFAULT 1,
    kuickpay_customer_charge DECIMAL(18, 2) DEFAULT 0,
    last_updated DATETIME DEFAULT GETDATE()
);

-- 12. Attendance
CREATE TABLE Attendance (
    id NVARCHAR(50) PRIMARY KEY,
    student_id NVARCHAR(50) NOT NULL,
    class_id NVARCHAR(50) NOT NULL,
    date DATE NOT NULL,
    status NVARCHAR(20) NOT NULL, -- Present, Absent, Leave, Late
    remarks NVARCHAR(MAX),
    recorded_by NVARCHAR(50),
    created_at DATETIME DEFAULT GETDATE(),
    CONSTRAINT FK_Attendance_Students FOREIGN KEY (student_id) REFERENCES Students(id),
    CONSTRAINT FK_Attendance_Classes FOREIGN KEY (class_id) REFERENCES Classes(id)
);

-- 13. Expenses
CREATE TABLE Expenses (
    id NVARCHAR(50) PRIMARY KEY,
    title NVARCHAR(255) NOT NULL,
    category NVARCHAR(50) NOT NULL, -- Salaries, Utility Bills, Maintenance, Rent, Miscellaneous
    amount DECIMAL(18, 2) NOT NULL,
    date DATE NOT NULL,
    recorded_by NVARCHAR(50),
    description NVARCHAR(MAX),
    campus_id NVARCHAR(50),
    created_at DATETIME DEFAULT GETDATE()
);

-- 14. AdmissionApplications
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
    referral_source NVARCHAR(50),
    tracking_no NVARCHAR(30),
    student_bform NVARCHAR(50),
    CONSTRAINT FK_Admission_Campuses FOREIGN KEY (campus_id) REFERENCES Campuses(id)
);

CREATE UNIQUE INDEX UX_AdmissionApplications_tracking_no ON AdmissionApplications(tracking_no) WHERE tracking_no IS NOT NULL;
CREATE INDEX IX_AdmissionApplications_father_cnic ON AdmissionApplications(father_cnic);

-- 14b. AdmissionDocuments
CREATE TABLE AdmissionDocuments (
    id NVARCHAR(50) PRIMARY KEY,
    application_id NVARCHAR(50) NOT NULL,
    doc_type NVARCHAR(50) NOT NULL,
    file_name NVARCHAR(255),
    file_url NVARCHAR(500) NOT NULL,
    uploaded_by NVARCHAR(255),
    uploaded_on DATETIME DEFAULT GETDATE()
);
CREATE INDEX IX_AdmissionDocuments_application ON AdmissionDocuments(application_id);

-- 15. Exams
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
    created_on DATETIME DEFAULT GETDATE(),
    CONSTRAINT FK_Exams_Classes FOREIGN KEY (class_id) REFERENCES Classes(id),
    CONSTRAINT FK_Exams_Campuses FOREIGN KEY (campus_id) REFERENCES Campuses(id)
);

-- 15. ExamResults
CREATE TABLE ExamResults (
    id NVARCHAR(50) PRIMARY KEY,
    exam_id NVARCHAR(50) NOT NULL,
    student_id NVARCHAR(50) NOT NULL,
    obtained_marks DECIMAL(18, 2) DEFAULT 0,
    grade NVARCHAR(10),
    remarks NVARCHAR(255),
    result_status NVARCHAR(20) NULL,
    held_reason NVARCHAR(120) NULL,
    recorded_on DATETIME DEFAULT GETDATE(),
    CONSTRAINT FK_ExamResults_Exams FOREIGN KEY (exam_id) REFERENCES Exams(id),
    CONSTRAINT FK_ExamResults_Students FOREIGN KEY (student_id) REFERENCES Students(id),
    CONSTRAINT UX_ExamResults_exam_student UNIQUE (exam_id, student_id)
);

-- 15b. ExamSubjects (subjects + total/passing marks per exam)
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

-- 15c. ExamSubjectMarks (subject-wise student marks)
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

-- 16. CampusNameHistory (preserve old campus names in reports after rename)
CREATE TABLE CampusNameHistory (
    id NVARCHAR(50) PRIMARY KEY,
    campus_id NVARCHAR(50) NOT NULL,
    old_name NVARCHAR(200) NOT NULL,
    new_name NVARCHAR(200) NOT NULL,
    changed_on DATETIME DEFAULT GETDATE(),
    changed_by NVARCHAR(100)
);

-- 17. ExamAttendance (exam-day presence for students and staff)
CREATE TABLE ExamAttendance (
    id NVARCHAR(50) PRIMARY KEY,
    exam_id NVARCHAR(50) NOT NULL,
    person_type NVARCHAR(20) NOT NULL,
    person_id NVARCHAR(50) NOT NULL,
    status NVARCHAR(20) NOT NULL,
    recorded_by NVARCHAR(100),
    recorded_on DATETIME DEFAULT GETDATE()
);

-- 18. FeeGenerationRuns (audit log for monthly generation jobs)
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

-- 19. Async scaling tables
CREATE TABLE FeeGenerationJobs (
    id NVARCHAR(50) PRIMARY KEY,
    campus_id NVARCHAR(50),
    session NVARCHAR(20) NULL,
    year INT NOT NULL,
    months_csv NVARCHAR(100) NOT NULL,
    due_date DATE NULL,
    validity_date DATE NULL,
    include_admissions BIT DEFAULT 1,
    include_arrears BIT DEFAULT 1,
    status NVARCHAR(20) DEFAULT 'pending',
    processed_count INT DEFAULT 0,
    total_count INT DEFAULT 0,
    skipped_missing_fee_settings INT DEFAULT 0,
    new_admissions_count INT DEFAULT 0,
    arrears_count INT DEFAULT 0,
    corrected_count INT DEFAULT 0,
    error_message NVARCHAR(MAX),
    run_by NVARCHAR(255),
    started_at DATETIME,
    finished_at DATETIME,
    created_at DATETIME DEFAULT GETDATE()
);

CREATE TABLE FeeExportJobs (
    id NVARCHAR(50) PRIMARY KEY,
    campus_id NVARCHAR(50),
    year INT,
    month INT,
    status_filter NVARCHAR(30),
    statuses_csv NVARCHAR(200),
    fee_types_csv NVARCHAR(400),
    search NVARCHAR(200),
    format NVARCHAR(20) DEFAULT 'csv_zip',
    status NVARCHAR(20) DEFAULT 'pending',
    processed_count INT DEFAULT 0,
    total_count INT DEFAULT 0,
    file_path NVARCHAR(500),
    error_message NVARCHAR(MAX),
    requested_by NVARCHAR(255),
    started_at DATETIME,
    finished_at DATETIME,
    created_at DATETIME DEFAULT GETDATE()
);

CREATE TABLE DashboardCampusStats (
    campus_id NVARCHAR(50) NOT NULL PRIMARY KEY,
    active_students INT DEFAULT 0,
    total_collected DECIMAL(18, 2) DEFAULT 0,
    total_outstanding DECIMAL(18, 2) DEFAULT 0,
    defaulters INT DEFAULT 0,
    pending_admissions INT DEFAULT 0,
    exams_scheduled INT DEFAULT 0,
    online_collections DECIMAL(18, 2) DEFAULT 0,
    total_expenses DECIMAL(18, 2) DEFAULT 0,
    refreshed_at DATETIME DEFAULT GETDATE()
);

-- Role-based access control
CREATE TABLE AppRoles (
    id NVARCHAR(50) PRIMARY KEY,
    name NVARCHAR(100) NOT NULL,
    description NVARCHAR(500) NULL,
    isSystem BIT NOT NULL DEFAULT 0,
    isActive BIT NOT NULL DEFAULT 1,
    createdOn DATETIME NOT NULL DEFAULT GETDATE()
);
CREATE UNIQUE INDEX UX_AppRoles_name ON AppRoles(name);

CREATE TABLE AppRolePermissions (
    id NVARCHAR(50) PRIMARY KEY,
    roleId NVARCHAR(50) NOT NULL,
    moduleKey NVARCHAR(50) NOT NULL,
    canView BIT NOT NULL DEFAULT 0,
    canCreate BIT NOT NULL DEFAULT 0,
    canUpdate BIT NOT NULL DEFAULT 0,
    canDelete BIT NOT NULL DEFAULT 0,
    CONSTRAINT FK_AppRolePermissions_Role FOREIGN KEY (roleId) REFERENCES AppRoles(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX UX_AppRolePermissions_role_module ON AppRolePermissions(roleId, moduleKey);

-- Fee module stability indexes/constraints
CREATE INDEX IX_Fees_student_year_month_status ON Fees(student_id, year, month, status);
CREATE INDEX IX_Fees_year_month_status_campus ON Fees(year, month, status) INCLUDE (student_id, balance_amount, paid_amount);
CREATE INDEX IX_Fees_student_id_created ON Fees(student_id, created_at DESC);
CREATE INDEX IX_Students_campus_class_status ON Students(campus_id, class_id, status);
CREATE UNIQUE INDEX UX_Fees_monthly_admission_student_month_year
ON Fees(student_id, month, year, fee_type)
WHERE fee_type IN ('Monthly', 'Admission');
-- Same tran_auth_id allowed on different Kuickpay consumer numbers
CREATE UNIQUE INDEX UX_Fees_kuickpay_consumer_transaction_ref
ON Fees(kuickpay_consumer_number, transaction_ref)
WHERE kuickpay_consumer_number IS NOT NULL
  AND transaction_ref IS NOT NULL AND transaction_ref <> '';

-- Note: default admin (username 'admin', password 'admin123') is also seeded on server startup.
-- For a full role seed set, run Database/02_seed_users_roles.sql after schema.

-- Bookstore module (DDL applied at runtime via server/bookstore/schema.ts — see BookCatalog, BookstoreStores, BookInventoryLedger, etc.)

-- Fees archive (same columns as Fees, plus archived_at)
IF OBJECT_ID('FeesArchive', 'U') IS NULL
BEGIN
    SELECT TOP 0 * INTO FeesArchive FROM Fees;
    ALTER TABLE FeesArchive ADD archived_at DATETIME NULL CONSTRAINT DF_FeesArchive_archived DEFAULT GETDATE();
END
GO

-- =============================================================================
-- Book selling (catalog, prices, stock, sales, returns, course flow, shuffle)
-- Includes the latest shuffle columns: locked_from_extra, class extra stock,
-- and good / damaged / missing quantities on transfer lines.
-- =============================================================================

CREATE TABLE BookCatalog (
    id NVARCHAR(50) PRIMARY KEY,
    title NVARCHAR(300) NOT NULL,
    isbn NVARCHAR(32) NULL,
    barcode NVARCHAR(64) NULL,
    publisher NVARCHAR(200) NULL,
    edition NVARCHAR(80) NULL,
    subject NVARCHAR(120) NULL,
    description NVARCHAR(MAX) NULL,
    unit_of_measure NVARCHAR(30) NOT NULL DEFAULT N'Unit',
    image_url NVARCHAR(500) NULL,
    is_active BIT NOT NULL DEFAULT 1,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE UNIQUE INDEX UX_BookCatalog_isbn ON BookCatalog(isbn) WHERE isbn IS NOT NULL;
CREATE UNIQUE INDEX UX_BookCatalog_barcode ON BookCatalog(barcode) WHERE barcode IS NOT NULL;

CREATE TABLE BookPrices (
    id NVARCHAR(50) PRIMARY KEY,
    book_id NVARCHAR(50) NOT NULL,
    academic_session NVARCHAR(30) NOT NULL,
    purchase_cost DECIMAL(18, 2) NOT NULL DEFAULT 0,
    selling_price DECIMAL(18, 2) NOT NULL DEFAULT 0,
    effective_from DATE NOT NULL DEFAULT CAST(GETUTCDATE() AS DATE),
    created_by NVARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_BookPrices_book FOREIGN KEY (book_id) REFERENCES BookCatalog(id)
);
CREATE UNIQUE INDEX UX_BookPrices_book_session ON BookPrices(book_id, academic_session);

CREATE TABLE BookSuppliers (
    id NVARCHAR(50) PRIMARY KEY,
    name NVARCHAR(200) NOT NULL,
    contact_person NVARCHAR(120) NULL,
    phone NVARCHAR(40) NULL,
    email NVARCHAR(120) NULL,
    address NVARCHAR(500) NULL,
    is_active BIT NOT NULL DEFAULT 1,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE BookstoreStores (
    id NVARCHAR(50) PRIMARY KEY,
    store_type NVARCHAR(20) NOT NULL,
    campus_id NVARCHAR(50) NULL,
    name NVARCHAR(200) NOT NULL,
    is_active BIT NOT NULL DEFAULT 1,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_BookstoreStores_type CHECK (store_type IN ('central', 'campus'))
);
CREATE UNIQUE INDEX UX_BookstoreStores_campus ON BookstoreStores(campus_id) WHERE campus_id IS NOT NULL;

CREATE TABLE BookInventoryBalances (
    id NVARCHAR(50) PRIMARY KEY,
    store_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    on_hand DECIMAL(18, 3) NOT NULL DEFAULT 0,
    reserved DECIMAL(18, 3) NOT NULL DEFAULT 0,
    in_transit DECIMAL(18, 3) NOT NULL DEFAULT 0,
    damaged DECIMAL(18, 3) NOT NULL DEFAULT 0,
    avg_cost DECIMAL(18, 4) NOT NULL DEFAULT 0,
    updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_BookInvBal_store FOREIGN KEY (store_id) REFERENCES BookstoreStores(id),
    CONSTRAINT FK_BookInvBal_book FOREIGN KEY (book_id) REFERENCES BookCatalog(id)
);
CREATE UNIQUE INDEX UX_BookInvBal_store_book ON BookInventoryBalances(store_id, book_id);

CREATE TABLE BookInventoryLedger (
    id NVARCHAR(50) PRIMARY KEY,
    store_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    campus_id NVARCHAR(50) NULL,
    txn_type NVARCHAR(40) NOT NULL,
    qty_delta DECIMAL(18, 3) NOT NULL,
    unit_cost DECIMAL(18, 4) NOT NULL DEFAULT 0,
    doc_type NVARCHAR(40) NOT NULL,
    doc_id NVARCHAR(50) NOT NULL,
    reason NVARCHAR(500) NULL,
    performed_by NVARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_BookInventoryLedger_store_book ON BookInventoryLedger(store_id, book_id, created_at DESC);

CREATE TABLE BookPacks (
    id NVARCHAR(50) PRIMARY KEY,
    campus_id NVARCHAR(50) NOT NULL,
    class_id NVARCHAR(50) NOT NULL,
    academic_session NVARCHAR(30) NOT NULL,
    name NVARCHAR(200) NOT NULL,
    description NVARCHAR(500) NULL,
    pack_discount DECIMAL(18, 2) NOT NULL DEFAULT 0,
    is_active BIT NOT NULL DEFAULT 1,
    copied_from_id NVARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE BookPackItems (
    id NVARCHAR(50) PRIMARY KEY,
    pack_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    quantity INT NOT NULL DEFAULT 1,
    sort_order INT NOT NULL CONSTRAINT DF_BookPackItems_sort DEFAULT 0,
    CONSTRAINT FK_BookPackItems_pack FOREIGN KEY (pack_id) REFERENCES BookPacks(id) ON DELETE CASCADE,
    CONSTRAINT FK_BookPackItems_book FOREIGN KEY (book_id) REFERENCES BookCatalog(id)
);

CREATE TABLE BookPurchaseOrders (
    id NVARCHAR(50) PRIMARY KEY,
    supplier_id NVARCHAR(50) NOT NULL,
    status NVARCHAR(20) NOT NULL DEFAULT 'draft',
    order_date DATE NULL,
    notes NVARCHAR(500) NULL,
    created_by NVARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_BookPO_supplier FOREIGN KEY (supplier_id) REFERENCES BookSuppliers(id)
);

CREATE TABLE BookPurchaseOrderItems (
    id NVARCHAR(50) PRIMARY KEY,
    po_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    qty_ordered DECIMAL(18, 3) NOT NULL,
    qty_received DECIMAL(18, 3) NOT NULL DEFAULT 0,
    unit_cost DECIMAL(18, 4) NOT NULL DEFAULT 0,
    CONSTRAINT FK_BookPOItems_po FOREIGN KEY (po_id) REFERENCES BookPurchaseOrders(id) ON DELETE CASCADE
);

CREATE TABLE BookGoodsReceipts (
    id NVARCHAR(50) PRIMARY KEY,
    po_id NVARCHAR(50) NULL,
    supplier_id NVARCHAR(50) NULL,
    store_id NVARCHAR(50) NOT NULL,
    invoice_ref NVARCHAR(100) NULL,
    receipt_date DATE NOT NULL,
    status NVARCHAR(20) NOT NULL DEFAULT 'draft',
    notes NVARCHAR(500) NULL,
    posted_at DATETIME2 NULL,
    posted_by NVARCHAR(50) NULL,
    idempotency_key NVARCHAR(80) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_BookGRN_store FOREIGN KEY (store_id) REFERENCES BookstoreStores(id)
);
CREATE UNIQUE INDEX UX_BookGRN_idempotency ON BookGoodsReceipts(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE BookGoodsReceiptItems (
    id NVARCHAR(50) PRIMARY KEY,
    grn_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    qty_received DECIMAL(18, 3) NOT NULL,
    qty_damaged DECIMAL(18, 3) NOT NULL DEFAULT 0,
    unit_cost DECIMAL(18, 4) NOT NULL DEFAULT 0,
    CONSTRAINT FK_BookGRNItems_grn FOREIGN KEY (grn_id) REFERENCES BookGoodsReceipts(id) ON DELETE CASCADE
);

CREATE TABLE BookStockTransfers (
    id NVARCHAR(50) PRIMARY KEY,
    from_store_id NVARCHAR(50) NOT NULL,
    to_store_id NVARCHAR(50) NOT NULL,
    academic_session NVARCHAR(30) NULL,
    status NVARCHAR(30) NOT NULL DEFAULT 'draft',
    notes NVARCHAR(500) NULL,
    reason NVARCHAR(500) NULL,
    locked_from_extra BIT NOT NULL CONSTRAINT DF_Transfer_extra DEFAULT 0,
    created_by NVARCHAR(50) NULL,
    submitted_at DATETIME2 NULL,
    approved_at DATETIME2 NULL,
    approved_by NVARCHAR(50) NULL,
    dispatched_at DATETIME2 NULL,
    dispatched_by NVARCHAR(50) NULL,
    received_at DATETIME2 NULL,
    received_by NVARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_BookXfer_from FOREIGN KEY (from_store_id) REFERENCES BookstoreStores(id),
    CONSTRAINT FK_BookXfer_to FOREIGN KEY (to_store_id) REFERENCES BookstoreStores(id)
);

CREATE TABLE BookStockTransferItems (
    id NVARCHAR(50) PRIMARY KEY,
    transfer_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    class_id NVARCHAR(50) NULL,
    qty_requested DECIMAL(18, 3) NOT NULL,
    qty_dispatched DECIMAL(18, 3) NOT NULL DEFAULT 0,
    qty_received DECIMAL(18, 3) NOT NULL DEFAULT 0,
    qty_damaged DECIMAL(18, 3) NULL,
    qty_missing DECIMAL(18, 3) NULL,
    comment NVARCHAR(500) NULL,
    CONSTRAINT FK_BookXferItems_xfer FOREIGN KEY (transfer_id) REFERENCES BookStockTransfers(id) ON DELETE CASCADE
);

CREATE TABLE BookSales (
    id NVARCHAR(50) PRIMARY KEY,
    invoice_no NVARCHAR(40) NOT NULL,
    student_id NVARCHAR(50) NOT NULL,
    campus_id NVARCHAR(50) NOT NULL,
    store_id NVARCHAR(50) NOT NULL,
    academic_session NVARCHAR(30) NULL,
    status NVARCHAR(20) NOT NULL DEFAULT 'posted',
    subtotal DECIMAL(18, 2) NOT NULL DEFAULT 0,
    discount DECIMAL(18, 2) NOT NULL DEFAULT 0,
    total DECIMAL(18, 2) NOT NULL DEFAULT 0,
    paid_amount DECIMAL(18, 2) NOT NULL DEFAULT 0,
    payment_status NVARCHAR(20) NOT NULL DEFAULT 'unpaid',
    idempotency_key NVARCHAR(80) NULL,
    reservation_id NVARCHAR(50) NULL,
    cancel_reason NVARCHAR(500) NULL,
    cancelled_at DATETIME2 NULL,
    cancelled_by NVARCHAR(50) NULL,
    created_by NVARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_BookSales_store FOREIGN KEY (store_id) REFERENCES BookstoreStores(id)
);
CREATE UNIQUE INDEX UX_BookSales_invoice ON BookSales(invoice_no);
CREATE UNIQUE INDEX UX_BookSales_idempotency ON BookSales(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE BookSaleItems (
    id NVARCHAR(50) PRIMARY KEY,
    sale_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    pack_id NVARCHAR(50) NULL,
    academic_session NVARCHAR(30) NULL,
    quantity DECIMAL(18, 3) NOT NULL,
    unit_price DECIMAL(18, 2) NOT NULL,
    unit_cost DECIMAL(18, 4) NOT NULL DEFAULT 0,
    line_total DECIMAL(18, 2) NOT NULL,
    CONSTRAINT FK_BookSaleItems_sale FOREIGN KEY (sale_id) REFERENCES BookSales(id) ON DELETE CASCADE
);

CREATE TABLE BookSalePayments (
    id NVARCHAR(50) PRIMARY KEY,
    sale_id NVARCHAR(50) NOT NULL,
    amount DECIMAL(18, 2) NOT NULL,
    payment_method NVARCHAR(40) NOT NULL,
    transaction_ref NVARCHAR(100) NULL,
    paid_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    recorded_by NVARCHAR(50) NULL,
    CONSTRAINT FK_BookSalePayments_sale FOREIGN KEY (sale_id) REFERENCES BookSales(id) ON DELETE CASCADE
);

CREATE TABLE BookReturns (
    id NVARCHAR(50) PRIMARY KEY,
    sale_id NVARCHAR(50) NOT NULL,
    return_no NVARCHAR(40) NULL,
    store_id NVARCHAR(50) NULL,
    campus_id NVARCHAR(50) NULL,
    status NVARCHAR(20) NOT NULL DEFAULT 'posted',
    reason NVARCHAR(500) NULL,
    refund_amount DECIMAL(18, 2) NOT NULL DEFAULT 0,
    restock_approved BIT NOT NULL DEFAULT 0,
    idempotency_key NVARCHAR(80) NULL,
    submitted_at DATETIME2 NULL,
    approved_by NVARCHAR(50) NULL,
    approved_at DATETIME2 NULL,
    posted_at DATETIME2 NULL,
    posted_by NVARCHAR(50) NULL,
    created_by NVARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_BookReturns_sale FOREIGN KEY (sale_id) REFERENCES BookSales(id)
);
CREATE UNIQUE INDEX UX_BookReturns_idempotency ON BookReturns(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE BookReturnItems (
    id NVARCHAR(50) PRIMARY KEY,
    return_id NVARCHAR(50) NOT NULL,
    sale_item_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    quantity DECIMAL(18, 3) NOT NULL,
    condition_code NVARCHAR(30) NOT NULL DEFAULT 'good',
    restock_qty DECIMAL(18, 3) NOT NULL DEFAULT 0,
    CONSTRAINT FK_BookReturnItems_return FOREIGN KEY (return_id) REFERENCES BookReturns(id) ON DELETE CASCADE
);

CREATE TABLE BookRefunds (
    id NVARCHAR(50) PRIMARY KEY,
    sale_id NVARCHAR(50) NOT NULL,
    return_id NVARCHAR(50) NULL,
    amount DECIMAL(18, 2) NOT NULL,
    payment_method NVARCHAR(40) NOT NULL,
    status NVARCHAR(20) NOT NULL DEFAULT 'requested',
    transaction_ref NVARCHAR(100) NULL,
    idempotency_key NVARCHAR(80) NULL,
    created_by NVARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    completed_by NVARCHAR(50) NULL,
    completed_at DATETIME2 NULL,
    CONSTRAINT FK_BookRefunds_sale FOREIGN KEY (sale_id) REFERENCES BookSales(id)
);
CREATE UNIQUE INDEX UX_BookRefunds_idempotency ON BookRefunds(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE BookstoreSequences (
    seq_key NVARCHAR(50) PRIMARY KEY,
    next_val INT NOT NULL DEFAULT 1,
    updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE BookStockReservations (
    id NVARCHAR(50) PRIMARY KEY,
    reservation_key NVARCHAR(80) NULL,
    store_id NVARCHAR(50) NOT NULL,
    student_id NVARCHAR(50) NULL,
    academic_session NVARCHAR(30) NULL,
    pack_id NVARCHAR(50) NULL,
    status NVARCHAR(20) NOT NULL DEFAULT 'active',
    expires_at DATETIME2 NOT NULL,
    created_by NVARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_BookRes_store FOREIGN KEY (store_id) REFERENCES BookstoreStores(id)
);
CREATE UNIQUE INDEX UX_BookStockReservations_key ON BookStockReservations(reservation_key) WHERE reservation_key IS NOT NULL;

CREATE TABLE BookStockReservationItems (
    id NVARCHAR(50) PRIMARY KEY,
    reservation_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    quantity DECIMAL(18, 3) NOT NULL,
    CONSTRAINT FK_BookResItems_res FOREIGN KEY (reservation_id) REFERENCES BookStockReservations(id) ON DELETE CASCADE
);

CREATE TABLE CourseProjections (
    id NVARCHAR(50) PRIMARY KEY,
    academic_session NVARCHAR(30) NOT NULL,
    campus_id NVARCHAR(50) NOT NULL,
    class_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    quantity DECIMAL(18, 3) NOT NULL,
    qty_dispatched DECIMAL(18, 3) NOT NULL CONSTRAINT DF_CourseProj_sent DEFAULT 0,
    status NVARCHAR(20) NOT NULL CONSTRAINT DF_CourseProj_status DEFAULT 'draft',
    notes NVARCHAR(500) NULL,
    created_by NVARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE UNIQUE INDEX UX_CourseProjections_line
    ON CourseProjections(academic_session, campus_id, class_id, book_id);

CREATE TABLE CoursePurchaseOrders (
    id NVARCHAR(50) PRIMARY KEY,
    order_no NVARCHAR(40) NOT NULL,
    academic_session NVARCHAR(30) NOT NULL,
    order_date DATE NOT NULL,
    status NVARCHAR(20) NOT NULL DEFAULT 'draft',
    notes NVARCHAR(500) NULL,
    created_by NVARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE UNIQUE INDEX UX_CoursePurchaseOrders_no ON CoursePurchaseOrders(order_no);

CREATE TABLE CoursePurchaseOrderItems (
    id NVARCHAR(50) PRIMARY KEY,
    po_id NVARCHAR(50) NOT NULL,
    projection_id NVARCHAR(50) NULL,
    campus_id NVARCHAR(50) NOT NULL,
    class_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    quantity DECIMAL(18, 3) NOT NULL,
    unit_cost DECIMAL(18, 4) NOT NULL DEFAULT 0,
    selling_price DECIMAL(18, 2) NOT NULL DEFAULT 0,
    sort_order INT NOT NULL DEFAULT 0,
    CONSTRAINT FK_CoursePOItems_po FOREIGN KEY (po_id) REFERENCES CoursePurchaseOrders(id)
);

CREATE TABLE WarehouseDispatches (
    id NVARCHAR(50) PRIMARY KEY,
    dispatch_no NVARCHAR(40) NOT NULL,
    po_id NVARCHAR(50) NOT NULL,
    invoice_ref NVARCHAR(100) NULL,
    dispatch_date DATE NOT NULL,
    status NVARCHAR(20) NOT NULL DEFAULT 'posted',
    notes NVARCHAR(500) NULL,
    created_by NVARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_WhDispatch_po FOREIGN KEY (po_id) REFERENCES CoursePurchaseOrders(id)
);
CREATE UNIQUE INDEX UX_WarehouseDispatches_no ON WarehouseDispatches(dispatch_no);

CREATE TABLE WarehouseDispatchItems (
    id NVARCHAR(50) PRIMARY KEY,
    dispatch_id NVARCHAR(50) NOT NULL,
    po_item_id NVARCHAR(50) NOT NULL,
    campus_id NVARCHAR(50) NOT NULL,
    class_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    qty_dispatched DECIMAL(18, 3) NOT NULL,
    unit_cost DECIMAL(18, 4) NOT NULL DEFAULT 0,
    selling_price DECIMAL(18, 2) NOT NULL DEFAULT 0,
    sort_order INT NOT NULL DEFAULT 0,
    CONSTRAINT FK_WhDispatchItems_hdr FOREIGN KEY (dispatch_id) REFERENCES WarehouseDispatches(id)
);

CREATE TABLE CampusReceivings (
    id NVARCHAR(50) PRIMARY KEY,
    dispatch_id NVARCHAR(50) NOT NULL,
    campus_id NVARCHAR(50) NOT NULL,
    status NVARCHAR(20) NOT NULL DEFAULT 'pending',
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_CampusRecv_dispatch FOREIGN KEY (dispatch_id) REFERENCES WarehouseDispatches(id)
);

CREATE TABLE CampusReceivingItems (
    id NVARCHAR(50) PRIMARY KEY,
    receiving_id NVARCHAR(50) NOT NULL,
    dispatch_item_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    class_id NVARCHAR(50) NOT NULL,
    qty_dispatched DECIMAL(18, 3) NOT NULL,
    qty_received DECIMAL(18, 3) NULL,
    qty_good DECIMAL(18, 3) NULL,
    qty_damaged DECIMAL(18, 3) NULL,
    qty_missing DECIMAL(18, 3) NULL,
    comment NVARCHAR(500) NULL,
    verified BIT NOT NULL DEFAULT 0,
    verified_by NVARCHAR(50) NULL,
    verified_at DATETIME2 NULL,
    sort_order INT NOT NULL DEFAULT 0,
    CONSTRAINT FK_CampusRecvItems_hdr FOREIGN KEY (receiving_id) REFERENCES CampusReceivings(id)
);

CREATE TABLE CourseVouchers (
    id NVARCHAR(50) PRIMARY KEY,
    voucher_no NVARCHAR(40) NOT NULL,
    batch_id NVARCHAR(50) NULL,
    kind NVARCHAR(20) NOT NULL,
    mode NVARCHAR(20) NOT NULL,
    student_id NVARCHAR(50) NOT NULL,
    campus_id NVARCHAR(50) NOT NULL,
    class_id NVARCHAR(50) NOT NULL,
    store_id NVARCHAR(50) NOT NULL,
    academic_session NVARCHAR(30) NOT NULL,
    pack_id NVARCHAR(50) NULL,
    due_date DATE NULL,
    subtotal DECIMAL(18, 2) NOT NULL DEFAULT 0,
    total DECIMAL(18, 2) NOT NULL DEFAULT 0,
    payment_status NVARCHAR(20) NOT NULL DEFAULT 'unpaid',
    paid_amount DECIMAL(18, 2) NOT NULL DEFAULT 0,
    payment_method NVARCHAR(40) NULL,
    payment_ref NVARCHAR(100) NULL,
    paid_at DATETIME2 NULL,
    issue_status NVARCHAR(20) NOT NULL DEFAULT 'not_issued',
    issued_at DATETIME2 NULL,
    issued_by NVARCHAR(50) NULL,
    stock_alert NVARCHAR(500) NULL,
    kuickpay_consumer_number NVARCHAR(18) NULL,
    status NVARCHAR(20) NOT NULL DEFAULT 'open',
    created_by NVARCHAR(50) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE UNIQUE INDEX UX_CourseVouchers_no ON CourseVouchers(voucher_no);
CREATE UNIQUE INDEX UX_CourseVouchers_kuickpay_cn ON CourseVouchers(kuickpay_consumer_number)
    WHERE kuickpay_consumer_number IS NOT NULL;

CREATE TABLE CourseVoucherItems (
    id NVARCHAR(50) PRIMARY KEY,
    voucher_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    quantity DECIMAL(18, 3) NOT NULL,
    unit_price DECIMAL(18, 2) NOT NULL,
    unit_cost DECIMAL(18, 4) NOT NULL DEFAULT 0,
    line_total DECIMAL(18, 2) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    CONSTRAINT FK_CourseVoucherItems_v FOREIGN KEY (voucher_id) REFERENCES CourseVouchers(id)
);

CREATE TABLE CourseIssues (
    id NVARCHAR(50) PRIMARY KEY,
    voucher_id NVARCHAR(50) NOT NULL,
    campus_id NVARCHAR(50) NOT NULL,
    class_id NVARCHAR(50) NOT NULL,
    student_id NVARCHAR(50) NOT NULL,
    issued_by NVARCHAR(50) NULL,
    issued_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_CourseIssues_v FOREIGN KEY (voucher_id) REFERENCES CourseVouchers(id)
);

CREATE TABLE CourseClassBalances (
    id NVARCHAR(50) PRIMARY KEY,
    campus_id NVARCHAR(50) NOT NULL,
    class_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    on_hand DECIMAL(18, 3) NOT NULL DEFAULT 0,
    extra_qty DECIMAL(18, 3) NOT NULL CONSTRAINT DF_ClassBal_extra DEFAULT 0,
    damaged DECIMAL(18, 3) NOT NULL DEFAULT 0,
    updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE UNIQUE INDEX UX_CourseClassBalances ON CourseClassBalances(campus_id, class_id, book_id);

CREATE TABLE CourseStockAdjustments (
    id NVARCHAR(50) PRIMARY KEY,
    adjustment_no NVARCHAR(40) NOT NULL,
    campus_id NVARCHAR(50) NOT NULL,
    class_id NVARCHAR(50) NOT NULL,
    store_id NVARCHAR(50) NOT NULL,
    book_id NVARCHAR(50) NOT NULL,
    adj_type NVARCHAR(30) NOT NULL,
    quantity DECIMAL(18, 3) NOT NULL,
    reason NVARCHAR(500) NOT NULL,
    status NVARCHAR(20) NOT NULL DEFAULT 'pending',
    requested_by NVARCHAR(50) NULL,
    approved_by NVARCHAR(50) NULL,
    approved_at DATETIME2 NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE CourseMasterLines (
    id NVARCHAR(50) PRIMARY KEY,
    region_name NVARCHAR(120) NOT NULL,
    class_name NVARCHAR(80) NOT NULL,
    title NVARCHAR(300) NOT NULL,
    publisher NVARCHAR(200) NULL,
    quantity INT NOT NULL DEFAULT 1,
    unit_price DECIMAL(18, 2) NOT NULL CONSTRAINT DF_CourseMasterLines_price DEFAULT 0,
    sort_order INT NOT NULL,
    shared_stationery BIT NOT NULL DEFAULT 0
);
CREATE INDEX IX_CourseMasterLines_region ON CourseMasterLines(region_name, class_name, sort_order);

CREATE TABLE CourseMasterMeta (
    source_name NVARCHAR(80) PRIMARY KEY,
    line_count INT NOT NULL,
    loaded_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE CoursePayments (
    id NVARCHAR(50) PRIMARY KEY,
    voucher_id NVARCHAR(50) NOT NULL,
    amount DECIMAL(18, 2) NOT NULL,
    method NVARCHAR(40) NOT NULL,
    transaction_ref NVARCHAR(100) NULL,
    paid_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    created_by NVARCHAR(50) NULL,
    CONSTRAINT FK_CoursePayments_v FOREIGN KEY (voucher_id) REFERENCES CourseVouchers(id)
);

INSERT INTO BookstoreStores (id, store_type, campus_id, name, is_active)
VALUES ('store-central', 'central', NULL, N'Central Book Warehouse', 1);
GO

PRINT 'FaizanSchooldbUAT2 schema created, including book selling and course shuffle.';
