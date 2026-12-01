-- FaizanSchooldbUAT2 seed
-- Run after Database/create_FaizanSchooldbUAT2.sql
-- Safe to run again: existing users, campus, books, and course list are left in place.
--
-- Logins:
--   admin        / admin123        Super Admin
--   superadmin   / superadmin123   Super Admin
--   campusadmin  / campusadmin123  Admin
--   accountant   / accountant123   Accountant
--   teacher      / teacher123      Teacher
--
-- Also loads the book-module course list (catalog, 2025-2026 prices, class course lines)
-- plus one Karachi UAT campus, classes Pre-Nursery through Class 12, and three students.

USE FaizanSchooldbUAT2;
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

DECLARE @adminHash NVARCHAR(MAX) = N'$2b$10$qmnng3ZuSBa0wn3w4Mri3e1UJ5lBD9gFvnV9vx9FxqY2P6t6IXVM.';
DECLARE @accountantHash NVARCHAR(MAX) = N'$2b$10$zyrjy4PLG7rsZDHHDBC.bOWPQnuzWyr6dpFDtRJH/5/JDICUIb.kK';
DECLARE @teacherHash NVARCHAR(MAX) = N'$2b$10$R/Cc0LGXLNMXeiyzTpcxKOgjqkqCr.KyBzVxr8U3pTzzguHqO8tdm';
DECLARE @superHash NVARCHAR(MAX) = N'$2b$10$lDEDiKe9Vx.XkwKw9SM6KukfugG5ug2HZ2oqYBNA1nET/VMLj.KT.';
DECLARE @campusAdminHash NVARCHAR(MAX) = N'$2b$10$IBOpYKfrs3sGORpDxV3GJ.6xTcg4z/8nBNkNzqjsmq0QynoYFcJZO';

MERGE Users AS target
USING (VALUES
  (N'usr-super-admin', N'Super Admin', N'admin', N'admin@faizan.com', @adminHash, N'Super Admin', NULL),
  (N'usr-super-2', N'System Super Admin', N'superadmin', N'superadmin@faizan.com', @superHash, N'Super Admin', NULL),
  (N'usr-accountant', N'Head Accountant', N'accountant', N'accountant@faizan.com', @accountantHash, N'Accountant', NULL),
  (N'usr-teacher', N'Demo Teacher', N'teacher', N'teacher@faizan.com', @teacherHash, N'Teacher', NULL),
  (N'usr-campus-admin', N'Campus Administrator', N'campusadmin', N'campusadmin@faizan.com', @campusAdminHash, N'Admin', N'uat-campus-khi')
) AS source (id, fullName, username, email, passwordHash, role, campusId)
ON target.username = source.username
WHEN NOT MATCHED THEN
  INSERT (id, fullName, username, email, passwordHash, role, campusId, isActive, createdOn)
  VALUES (source.id, source.fullName, source.username, source.email, source.passwordHash, source.role, source.campusId, 1, GETDATE());
GO

IF NOT EXISTS (SELECT 1 FROM AppRoles WHERE name = N'Super Admin')
INSERT INTO AppRoles (id, name, description, isSystem, isActive, createdOn)
VALUES (N'role-7da1c9a46614d666', N'Super Admin', N'System role: Super Admin', 1, 1, GETDATE());
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'dashboard'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-4c5e994636cd568f', id, N'dashboard', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'users'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-7ff2b9f65fb99e8e', id, N'users', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'roles'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-d5e6446a75010be1', id, N'roles', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'campuses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-3ccd39fda7d6f8da', id, N'campuses', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'classes'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-d99ed4a806e3699d', id, N'classes', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'staff'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-d82e6bdcb33d7351', id, N'staff', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'inventory'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-1f7835be92553320', id, N'inventory', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'bookstore'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-572b828863c8a7b3', id, N'bookstore', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'admissions'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-ab95d11bf094e130', id, N'admissions', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'students'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-6a0fae03f9558980', id, N'students', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'documents'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-a80442c7e5fbaefc', id, N'documents', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-1db075451c75e40c', id, N'attendance', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'exams'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-678e23c267b6d929', id, N'exams', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'exam-attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-dfb7937aac5ad17b', id, N'exam-attendance', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'fee-settings'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-f00cfb7be3659536', id, N'fee-settings', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'fees'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-e4143ab51db2f346', id, N'fees', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'expenses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-2d27cbaa715faecc', id, N'expenses', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'reports'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-1fb9a1c42773bb75', id, N'reports', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Super Admin' AND p.moduleKey = N'quickpay'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-e97fbb998cdef240', id, N'quickpay', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Super Admin';
IF NOT EXISTS (SELECT 1 FROM AppRoles WHERE name = N'Admin')
INSERT INTO AppRoles (id, name, description, isSystem, isActive, createdOn)
VALUES (N'role-4e7afebcfbae000b', N'Admin', N'System role: Admin', 1, 1, GETDATE());
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'dashboard'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-4b548cd00415fa40', id, N'dashboard', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'users'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-ecf9d59ce77162bf', id, N'users', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'roles'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-fb17059f26b5aee8', id, N'roles', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'campuses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-45261f2f66f9cdc6', id, N'campuses', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'classes'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-12925e8c8b226d89', id, N'classes', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'staff'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-eb954b2f55b18eac', id, N'staff', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'inventory'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-81f46e9a4ec62e38', id, N'inventory', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'bookstore'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-2d03e25e1ed0044c', id, N'bookstore', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'admissions'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-ed10166382bc3e08', id, N'admissions', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'students'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-09ded8aa2da344bd', id, N'students', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'documents'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-ba6f9f1bd244852d', id, N'documents', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-80254cbd6c028de7', id, N'attendance', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'exams'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-f3330e6ec5a64232', id, N'exams', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'exam-attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-b84b81a46d96b27c', id, N'exam-attendance', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'fee-settings'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-7fcab286a7a3b7e9', id, N'fee-settings', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'fees'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-be4429f220caa6ad', id, N'fees', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'expenses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-0871ebf9382a16a1', id, N'expenses', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'reports'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-406cb560b69a0c7f', id, N'reports', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Admin' AND p.moduleKey = N'quickpay'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-4a636a2d1d2b7225', id, N'quickpay', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Admin';
IF NOT EXISTS (SELECT 1 FROM AppRoles WHERE name = N'Teacher')
INSERT INTO AppRoles (id, name, description, isSystem, isActive, createdOn)
VALUES (N'role-da33ddcb584a5787', N'Teacher', N'System role: Teacher', 1, 1, GETDATE());
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'dashboard'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-8ef2c19af1fc6ac3', id, N'dashboard', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'users'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-b3f2ad47d13ef5b3', id, N'users', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'roles'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-2cf333e230f89a6f', id, N'roles', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'campuses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-0ea998fe0be7843a', id, N'campuses', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'classes'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-0e6817b7d3b31594', id, N'classes', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'staff'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-f9433e1735894ddf', id, N'staff', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'inventory'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-38b8d38b56a8f73d', id, N'inventory', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'bookstore'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-d5ffed8a803616f4', id, N'bookstore', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'admissions'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-1b2771435daea6ca', id, N'admissions', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'students'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-a9ef083693fb8168', id, N'students', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'documents'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-ed3df77daf1a353b', id, N'documents', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-7459504af39d39e2', id, N'attendance', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'exams'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-13dfdd870b78dcac', id, N'exams', 1, 1, 1, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'exam-attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-b243fe51bcbb85dc', id, N'exam-attendance', 1, 1, 1, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'fee-settings'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-45e815c3ee58b2c4', id, N'fee-settings', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'fees'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-1339d56cf7bad004', id, N'fees', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'expenses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-86f92e81b303305e', id, N'expenses', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'reports'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-a57185e1a32ef459', id, N'reports', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Teacher' AND p.moduleKey = N'quickpay'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-cac10129a17a7198', id, N'quickpay', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Teacher';
IF NOT EXISTS (SELECT 1 FROM AppRoles WHERE name = N'Principal')
INSERT INTO AppRoles (id, name, description, isSystem, isActive, createdOn)
VALUES (N'role-f3b86b13dbbc1f25', N'Principal', N'System role: Principal', 1, 1, GETDATE());
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'dashboard'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-234aeab50b595b3a', id, N'dashboard', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'users'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-f271335f83ff914e', id, N'users', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'roles'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-565e896f7956ca6c', id, N'roles', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'campuses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-eaf4ec5ac4a7e62c', id, N'campuses', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'classes'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-ddffe1ad32069fe9', id, N'classes', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'staff'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-0dd840fcbe0032c5', id, N'staff', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'inventory'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-562c0a9e8eb8f475', id, N'inventory', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'bookstore'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-0aef7b795e932e8a', id, N'bookstore', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'admissions'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-50231dc6d2918112', id, N'admissions', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'students'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-3aaa907bebad31a5', id, N'students', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'documents'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-7965debb4892f7ed', id, N'documents', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-19931ccf5fd56343', id, N'attendance', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'exams'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-0b8322ef15c753cc', id, N'exams', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'exam-attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-c92cd71a5a713b6d', id, N'exam-attendance', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'fee-settings'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-88072e6b4c221fde', id, N'fee-settings', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'fees'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-c99890a8405a4823', id, N'fees', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'expenses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-86f1037086ba1541', id, N'expenses', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'reports'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-2dc6354850dffcb7', id, N'reports', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Principal' AND p.moduleKey = N'quickpay'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-4a0436d7114c7450', id, N'quickpay', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Principal';
IF NOT EXISTS (SELECT 1 FROM AppRoles WHERE name = N'Accountant')
INSERT INTO AppRoles (id, name, description, isSystem, isActive, createdOn)
VALUES (N'role-ac21a4765ce8f0ac', N'Accountant', N'System role: Accountant', 1, 1, GETDATE());
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'dashboard'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-1282602468fc6fd2', id, N'dashboard', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'users'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-427eafbbe9996ab2', id, N'users', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'roles'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-8c0abe474113ede1', id, N'roles', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'campuses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-40c0f8bff53b660f', id, N'campuses', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'classes'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-66a725506a642497', id, N'classes', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'staff'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-04e2d9b95317b121', id, N'staff', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'inventory'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-89c153cba8a4c1a7', id, N'inventory', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'bookstore'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-665965ec24b34556', id, N'bookstore', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'admissions'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-1115a13753e91a94', id, N'admissions', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'students'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-4962e1e6383bf18a', id, N'students', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'documents'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-2c687aea534cef61', id, N'documents', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-167e307442975f35', id, N'attendance', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'exams'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-fc26189b537a87ea', id, N'exams', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'exam-attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-9548c694fa92955c', id, N'exam-attendance', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'fee-settings'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-c6e63e32b8bee4b8', id, N'fee-settings', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'fees'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-f0adf037d0012ae5', id, N'fees', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'expenses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-b735f23a6af78980', id, N'expenses', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'reports'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-dee2996cfb1b5e70', id, N'reports', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Accountant' AND p.moduleKey = N'quickpay'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-07601f730fdcc6fa', id, N'quickpay', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Accountant';
IF NOT EXISTS (SELECT 1 FROM AppRoles WHERE name = N'Kuickpay Admin')
INSERT INTO AppRoles (id, name, description, isSystem, isActive, createdOn)
VALUES (N'role-b08cac0955fad84a', N'Kuickpay Admin', N'System role: Kuickpay Admin', 1, 1, GETDATE());
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'dashboard'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-4ce2962d42634b77', id, N'dashboard', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'users'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-88009c83d62337d3', id, N'users', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'roles'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-c8a8d34393d6b8c1', id, N'roles', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'campuses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-a9a91bd63fed9743', id, N'campuses', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'classes'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-93e831f04e7d8cf7', id, N'classes', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'staff'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-d7bacf7a50a30232', id, N'staff', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'inventory'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-89c5f080c65e1bf3', id, N'inventory', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'bookstore'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-326e3e6499073b09', id, N'bookstore', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'admissions'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-7463dac39874f1ea', id, N'admissions', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'students'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-202e727e750aedd5', id, N'students', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'documents'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-2342faf9713a0434', id, N'documents', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-0707ae66d2cedf88', id, N'attendance', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'exams'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-7323b468ec2e4487', id, N'exams', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'exam-attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-45643d13294369fc', id, N'exam-attendance', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'fee-settings'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-814231fbbbf2e252', id, N'fee-settings', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'fees'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-c87836b2ec13f977', id, N'fees', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'expenses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-39b9d07b45237fb5', id, N'expenses', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'reports'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-0a20ce55e4422dd4', id, N'reports', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Kuickpay Admin' AND p.moduleKey = N'quickpay'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-9e60932509b447e1', id, N'quickpay', 1, 1, 1, 1
FROM AppRoles WHERE name = N'Kuickpay Admin';
IF NOT EXISTS (SELECT 1 FROM AppRoles WHERE name = N'Student')
INSERT INTO AppRoles (id, name, description, isSystem, isActive, createdOn)
VALUES (N'role-42b32794792b4831', N'Student', N'System role: Student', 1, 1, GETDATE());
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'dashboard'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-2e6563f901f40680', id, N'dashboard', 1, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'users'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-5f4d5ba85f5681e2', id, N'users', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'roles'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-2478bb9ee0393cf2', id, N'roles', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'campuses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-fe0b15fd9f65f44b', id, N'campuses', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'classes'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-f1a2b6a28f9aa2ff', id, N'classes', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'staff'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-1e4bdc1dbff3fcfd', id, N'staff', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'inventory'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-12fda08f8fc2910f', id, N'inventory', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'bookstore'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-c8bb30d552cfe69c', id, N'bookstore', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'admissions'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-6a5846b94cf7d6fc', id, N'admissions', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'students'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-18450c31a6e6dfff', id, N'students', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'documents'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-10cd7950c9456891', id, N'documents', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-c0aaba84b3e0cc3c', id, N'attendance', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'exams'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-0bba7be1da1d482f', id, N'exams', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'exam-attendance'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-0d8a923421bd67de', id, N'exam-attendance', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'fee-settings'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-61a1b8c851d0678d', id, N'fee-settings', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'fees'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-41041c8284aaea83', id, N'fees', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'expenses'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-d1edebd866b01302', id, N'expenses', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'reports'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-24730f7071a53008', id, N'reports', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
IF NOT EXISTS (
  SELECT 1 FROM AppRolePermissions p
  JOIN AppRoles r ON r.id = p.roleId
  WHERE r.name = N'Student' AND p.moduleKey = N'quickpay'
)
INSERT INTO AppRolePermissions (id, roleId, moduleKey, canView, canCreate, canUpdate, canDelete)
SELECT N'perm-d322d8ffc47e994b', id, N'quickpay', 0, 0, 0, 0
FROM AppRoles WHERE name = N'Student';
GO

IF NOT EXISTS (SELECT 1 FROM Campuses WHERE id = N'uat-campus-khi')
INSERT INTO Campuses (id, campus_code, campus_name, city, region, address, phone, email, isActive, sibling_discount_2nd, sibling_discount_3rd)
VALUES (N'uat-campus-khi', N'UAT-KHI', N'UAT Karachi Campus', N'Karachi', N'Karachi', N'UAT seed campus', N'03001234567', N'uat.karachi@faizan.com', 1, 10, 15);

IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-b01766e45463d1af')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-b01766e45463d1af', N'uat-campus-khi', N'Pre-Nursery', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-b01766e45463d1af')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-b01766e45463d1af', N'class-b01766e45463d1af', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-0c51144e55e82dce')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-0c51144e55e82dce', N'uat-campus-khi', N'Nursery', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-0c51144e55e82dce')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-0c51144e55e82dce', N'class-0c51144e55e82dce', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-e3187e6dd6ab92cc')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-e3187e6dd6ab92cc', N'uat-campus-khi', N'KG', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-e3187e6dd6ab92cc')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-e3187e6dd6ab92cc', N'class-e3187e6dd6ab92cc', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-1e1ff67ead6655d2')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-1e1ff67ead6655d2', N'uat-campus-khi', N'Class 1', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-1e1ff67ead6655d2')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-1e1ff67ead6655d2', N'class-1e1ff67ead6655d2', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-a2a8d50c2dc1aed3')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-a2a8d50c2dc1aed3', N'uat-campus-khi', N'Class 2', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-a2a8d50c2dc1aed3')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-a2a8d50c2dc1aed3', N'class-a2a8d50c2dc1aed3', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-1a6f338cdce942a7')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-1a6f338cdce942a7', N'uat-campus-khi', N'Class 3', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-1a6f338cdce942a7')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-1a6f338cdce942a7', N'class-1a6f338cdce942a7', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-d15415e9a5c8d449')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-d15415e9a5c8d449', N'uat-campus-khi', N'Class 4', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-d15415e9a5c8d449')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-d15415e9a5c8d449', N'class-d15415e9a5c8d449', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-8d37491cb59971b1')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-8d37491cb59971b1', N'uat-campus-khi', N'Class 5', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-8d37491cb59971b1')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-8d37491cb59971b1', N'class-8d37491cb59971b1', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-df3e09d882824a11')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-df3e09d882824a11', N'uat-campus-khi', N'Class 6', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-df3e09d882824a11')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-df3e09d882824a11', N'class-df3e09d882824a11', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-e1db3ebae83d33f8')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-e1db3ebae83d33f8', N'uat-campus-khi', N'Class 7', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-e1db3ebae83d33f8')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-e1db3ebae83d33f8', N'class-e1db3ebae83d33f8', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-358c66e69dc42244')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-358c66e69dc42244', N'uat-campus-khi', N'Class 8', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-358c66e69dc42244')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-358c66e69dc42244', N'class-358c66e69dc42244', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-c09f3dc64d642ecb')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-c09f3dc64d642ecb', N'uat-campus-khi', N'Class 9', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-c09f3dc64d642ecb')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-c09f3dc64d642ecb', N'class-c09f3dc64d642ecb', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-43d8526327a8730d')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-43d8526327a8730d', N'uat-campus-khi', N'Class 10', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-43d8526327a8730d')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-43d8526327a8730d', N'class-43d8526327a8730d', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-53ea0a4b47c36c3b')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-53ea0a4b47c36c3b', N'uat-campus-khi', N'Class 11', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-53ea0a4b47c36c3b')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-53ea0a4b47c36c3b', N'class-53ea0a4b47c36c3b', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM Classes WHERE id = N'class-1865132baa2173a5')
INSERT INTO Classes (id, campus_id, class_name, section_name, capacity, shift)
VALUES (N'class-1865132baa2173a5', N'uat-campus-khi', N'Class 12', N'A', 40, N'Morning');
IF NOT EXISTS (SELECT 1 FROM FeeSettings WHERE class_id = N'class-1865132baa2173a5')
INSERT INTO FeeSettings (id, class_id, monthly_fee, admission_fee, security_fee, registration_fee, exam_fee, transport_fee, misc_fee)
VALUES (N'feeset-1865132baa2173a5', N'class-1865132baa2173a5', 5000, 10000, 2000, 1000, 500, 1500, 200);
IF NOT EXISTS (SELECT 1 FROM BookstoreStores WHERE campus_id = N'uat-campus-khi')
INSERT INTO BookstoreStores (id, store_type, campus_id, name, is_active)
VALUES (N'store-campus-uat-campus-khi', N'campus', N'uat-campus-khi', N'UAT Karachi Campus Bookstore', 1);

IF NOT EXISTS (SELECT 1 FROM Students WHERE admission_no = N'UAT-001')
INSERT INTO Students (id, campus_id, class_id, admission_no, student_name, father_name, father_mobile, gender, admission_date, status)
VALUES (N'uat-stu-001', N'uat-campus-khi', N'class-1e1ff67ead6655d2', N'UAT-001', N'Ahmed Khan', N'Imran Khan', N'03007654321', N'Male', CAST(GETDATE() AS DATE), N'Active');
IF NOT EXISTS (SELECT 1 FROM Students WHERE admission_no = N'UAT-002')
INSERT INTO Students (id, campus_id, class_id, admission_no, student_name, father_name, father_mobile, gender, admission_date, status)
VALUES (N'uat-stu-002', N'uat-campus-khi', N'class-0c51144e55e82dce', N'UAT-002', N'Ayesha Ali', N'Sajid Ali', N'03007654321', N'Female', CAST(GETDATE() AS DATE), N'Active');
IF NOT EXISTS (SELECT 1 FROM Students WHERE admission_no = N'UAT-003')
INSERT INTO Students (id, campus_id, class_id, admission_no, student_name, father_name, father_mobile, gender, admission_date, status)
VALUES (N'uat-stu-003', N'uat-campus-khi', N'class-8d37491cb59971b1', N'UAT-003', N'Hassan Raza', N'Tariq Raza', N'03007654321', N'Male', CAST(GETDATE() AS DATE), N'Active');
IF NOT EXISTS (SELECT 1 FROM QuickPayConfig)
INSERT INTO QuickPayConfig (id, merchant_id, api_key, callback_url, mode, isEnabled, consumer_prefix, next_consumer_seq, kuickpay_customer_charge)
VALUES (N'qp-1', N'QUICKPAY_DEMO', N'DEMO_API_KEY_CHANGE_ME', N'http://localhost:3000/api/payments/quickpay-callback', N'Sandbox', 0, N'00000', 1, 0);
GO

IF NOT EXISTS (SELECT 1 FROM CourseMasterMeta WHERE source_name = N'book-module-v2')
BEGIN

  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-d3a05c55b9726e91', N'FISS CONCEPT COMBINE COPY STEP1', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-91dd1f9491edbea1', N'FISS ENGLISH TEXTBOOK STEP 1', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-5d44f38ad24a4c4d', N'FISS ENGLISH WORKBOOK STEP 1', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-aca8b31df4034427', N'FISS MATHEMATICS TEXTBOOK STEP 1', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-646edbf0163b2c97', N'FISS MATHEMATICS WORKBOOK STEP 1', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-4c2cfd61957de37d', N'FISS RAH-E-ISLAM ISLAMIAT PRE NURSERY AS PER SNC', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-e116ef1f4899aac3', N'FISS URDU AMLI KITAB PEHLA QADAM', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-a75edb7d9a604658', N'FISS URDU DARSI KITAB PEHLA QADAM', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-6ea7784efffd51bd', N'FISS HOMEWORK DIARY', N'Private', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-accabe000ed3af95', N'FISS CONCEPT COMBINE COPY STEP2', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-4431d001b5fcbae9', N'FISS ENGLISH TEXTBOOK STEP 2', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-10f5b4818c4ad781', N'FISS ENGLISH WORKBOOK STEP 2', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-cfe8d702df655278', N'FISS MATHEMATICS TEXTBOOK STEP 2', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-9ca444c15d87fdc2', N'FISS MATHEMATICS WORKBOOK STEP 2', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-00ee6cdbccf94f0f', N'FISS RAH-E-ISLAM ISLAMIAT NURSERY AS PER SNC', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-0602172838002dfd', N'FISS URDU AMLI KITAB DOOSRA QADAM', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-f06a29d0bfd5d66e', N'FISS URDU DARSI KITAB DOOSRA QADAM', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-c1c95bbb7d3ab023', N'FISS LET`S READ SECOND STEP', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-d7fc2dee792e39d3', N'FISS CONCEPT COMBINE COPY STEP3', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-6abe6d550d959cfc', N'FISS ENGLISH TEXTBOOK STEP 3', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-4cd93bb64d734e3c', N'FISS ENGLISH WORKBOOK STEP 3', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-2730e31d0daf8f0d', N'FISS MATHEMATICS TEXTBOOK STEP 3', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-4b5270e5941750d0', N'FISS MATHEMATICS WORKBOOK STEP 3', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-feddf1eb8feb27b2', N'FISS RAH-E-ISLAM ISLAMIAT KG AS PER SNC', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-85a4260cc57dd4eb', N'FISS URDU AMLI KITAB TEESRA QADAM', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-ded5ccd0614dc36e', N'FISS URDU DARSI KITAB TEESRA QADAM', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-1551b97a1ba7c519', N'FISS LET`S READ THIRD STEP', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-2c70d77592ccc38c', N'FISS MY WORLD STEP 2', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-53ac6f67cd13852c', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 1', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-d928ed5056c54d69', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 1', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-a9e3425af85c4b0c', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 1', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-b7fbccf061189f2c', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 1', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-ed64c4a47c79b2e2', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 1', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-f1a35731debf349d', N'FISS EVERYDAY KNOWLEDGE BOOK 1', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-3b4150cfe0bab040', N'FISS 3 IN 1 COPY', N'Private', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-5727ebe41739b156', N'FISS MEDIUM SQUARE COPY', N'Private', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-e55384c234584374', N'FISS RED & BLUE 4 LINE COPY', N'Private', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-d8f0f2e3f5338fff', N'FISS SINGLE LINE COPY', N'Private', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-7224a3038570a77b', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 2', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-ee8a8edb41ecd6c3', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 2', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-00c3f3b2aea2fe20', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 2', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-74691cfde175af1b', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 2', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-e8ec1b5f0cde44da', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 2', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-fed5c02d9ccb808b', N'FISS EVERYDAY KNOWLEDGE BOOK 2', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-47612d03174259b8', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 3', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-53344e398ed55839', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 3', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-00000aa218b3f166', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 3', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-a171f0d36eb39b01', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 3', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-7904f6f91497d339', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 3', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-1489046438cfcbb0', N'FISS EVERYDAY KNOWLEDGE BOOK 3', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-fb25edf46749c5d4', N'STB SINDHI CLASS 3', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-f2e1f1ad23ecb45d', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 4', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-6c3fc1dff2a0fa6b', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 4', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-eba1081b137871a7', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 4', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-9a966c53ab13812c', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 4', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-90f29dc45d3cff73', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 4', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-658873ed32bd4595', N'FISS SOCIAL STUDIES 4', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-e889ef41a312c5c4', N'STB SINDHI CLASS 4', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-80ef1a1e8c7f9fd3', N'GENERAL SCIENCE 4 (NBF)', N'NBF', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-464057867de985b6', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 5', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-bd28ccdca2ee4144', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 5', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-c9d5570ea29a7c74', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 5', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-5edced0bfcc68b39', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 5', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-d5b9662345770c04', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 5', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-65127397ae8902f9', N'FISS SOCIAL STUDIES 5', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-1877c30bb0337a88', N'STB SINDHI CLASS 5', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-8c356d72e556f13b', N'GENERAL SCIENCE 5 (NBF)', N'NBF', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-a09307b82fc59600', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 6', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-0d7234ca790e2a7a', N'FISS RAH-E-ISLAM ISLAMIATE CLASS - 6 AS PER SNC', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-98aac8cd66528df3', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 6', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-5afbaef1ddb3862c', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 6', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-8c71bcf8967cf15d', N'FISS SMART ICT BOOK 6', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-bbe59665f99f9a6b', N'STB SINDHI CLASS 6', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-c5e56bfc67462b06', N'GENERAL SCIENCE 6 SNC (NBF)', N'NBF', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-89f788e58d3c6b94', N'GEOGRAPHY 6 SNC (NBF)', N'NBF', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-0e0060a7737e6896', N'HISTORY 6 SNC (NBF)', N'NBF', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-c6b16fc4b8a7573c', N'FISS RAH-E-ISLAM ISLAMIATE CLASS - 7 AS PER SNC', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-685c0e00a6f50153', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 7', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-4d1bb4cdd4656839', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 7', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-cb4242f4e41e833c', N'FISS SMART ICT BOOK 7', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-6aa770a31f89392a', N'STB SINDHI CLASS 7', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-1f3669c17677737a', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 7', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-39d9941290221375', N'GENERAL SCIENCE 7 SNC (NBF)', N'NBF', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-b1a5de3e2fe8b153', N'GEOGRAPHY 7 SNC (NBF)', N'NBF', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-6180f066e0859105', N'HISTORY 7 SNC (NBF)', N'NBF', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-059e557b4b9ba7df', N'FISS RAH-E-ISLAM ISLAMIATE CLASS - 8 AS PER SNC', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-41498354975593df', N'STB URDU LAZMI CLASS 8 (IX AND X)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-26814b35337cd2cd', N'STB PHYSICS CLASS 8 (IX)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-34bc978e14568f5e', N'STB MATHEMATICS CLASS 8 (IX)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-c440afd97c95708e', N'STB ENGLISH BOOK 1 CLASS 8 (IX)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-31aade4c3a7d911a', N'STB COMPUTER SCIENCE CLASS 8 (IX)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-41b6834e12fa3cf9', N'STB CHEMISTRY CLASS 8 (IX)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-7a68e5f6e1613e1b', N'STB BIOLOGY CLASS 8 (IX)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-534d1978e1410b05', N'STB ISLAMIAT 9 (IX AND X)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-c3f63de12a149be2', N'STB URDU LAZMI CLASS 9 (IX AND X)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-f29ea2fc1a10fe7b', N'STB PHYSICS CLASS 9 (IX)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-89d5346f83824e64', N'STB MATHEMATICS CLASS 9 (IX)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-6f6204329b5f7d44', N'STB ENGLISH BOOK 1 CLASS 9 (IX)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-2c210526e916efa5', N'STB COMPUTER SCIENCE CLASS 9 (IX)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-85138eff14a27b8d', N'STB CHEMISTRY CLASS 9 (IX)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-93b74c29b8f976ba', N'STB BIOLOGY CLASS 9 (IX)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-e2a0bc3409731266', N'STB SINDHI CLASS 10 (IX AND X)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-163ea19bba03c753', N'STB PHYSICS CLASS 10', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-96c0cc451939998e', N'STB PAKISTAN STUDIES CLASS 10 (IX AND X)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-e6f8ef9bcbe873f8', N'STB MATHEMATICS CLASS 10', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-fbe7ed42c7bf681a', N'STB ENGLISH BOOK 2 CLASS 10 (X)', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-6986fd4ece13e3bb', N'STB COMPUTER SCIENCE CLASS 10', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-58b02bf8f731e6e5', N'STB CHEMISTRY CLASS 10', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-eef55f8903d0a2a0', N'STB BIOLOGY CLASS 10', N'STB', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-a2463ff5e03a39e4', N'FISS WAQFIAT E AAMA BOOK 1', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-6e4e89a7fb77854b', N'FISS WAQFIAT E AAMA BOOK 2', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-32048e21be88dd92', N'FISS WAQFIAT E AAMABOOK 3', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-80b4e40f37f93fa2', N'FISS PIYARA PAKISTAN MASHERTI ULOOM 4', N'Qadri Publication', 1);
  INSERT INTO BookCatalog (id, title, publisher, is_active) VALUES (N'book-a98350ef0e814a41', N'FISS PIYARA PAKISTAN MASHERTI ULOOM 5', N'Qadri Publication', 1);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-29680f13bfbc328e', N'book-d3a05c55b9726e91', N'2025-2026', 0, 385.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-112356afa6dc2d3d', N'book-91dd1f9491edbea1', N'2025-2026', 0, 385.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-3611c71efee8fb61', N'book-5d44f38ad24a4c4d', N'2025-2026', 0, 505.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-bd38297e1fb68067', N'book-aca8b31df4034427', N'2025-2026', 0, 495.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-cb2bf207e716b22b', N'book-646edbf0163b2c97', N'2025-2026', 0, 475.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-43b607feb5d97334', N'book-4c2cfd61957de37d', N'2025-2026', 0, 375.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-1b3a924afdc4f054', N'book-e116ef1f4899aac3', N'2025-2026', 0, 540.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-1b3ca4b6ec8451de', N'book-a75edb7d9a604658', N'2025-2026', 0, 450.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-ffcf6c39f859bc33', N'book-6ea7784efffd51bd', N'2025-2026', 0, 180.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-0cad9881b236157e', N'book-accabe000ed3af95', N'2025-2026', 0, 400.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-22e32ef031db00aa', N'book-4431d001b5fcbae9', N'2025-2026', 0, 430.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-e0af0798d6bac384', N'book-10f5b4818c4ad781', N'2025-2026', 0, 515.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-48c670e91b599b0a', N'book-cfe8d702df655278', N'2025-2026', 0, 625.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-94a3c1565199541e', N'book-9ca444c15d87fdc2', N'2025-2026', 0, 515.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-16c42dff241bdad4', N'book-00ee6cdbccf94f0f', N'2025-2026', 0, 375.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-164c98911ea0663b', N'book-0602172838002dfd', N'2025-2026', 0, 550.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-e626a31b2ec8fa47', N'book-f06a29d0bfd5d66e', N'2025-2026', 0, 495.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-a1537a2eb0ec9274', N'book-c1c95bbb7d3ab023', N'2025-2026', 0, 315.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-11dd71b1679a73b3', N'book-d7fc2dee792e39d3', N'2025-2026', 0, 415.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-3a3fcd69fb5c0013', N'book-6abe6d550d959cfc', N'2025-2026', 0, 485.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-d89d138921f76b90', N'book-4cd93bb64d734e3c', N'2025-2026', 0, 525.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-d4911fd5ca0db49c', N'book-2730e31d0daf8f0d', N'2025-2026', 0, 635.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-18bfc8f6b3a1c861', N'book-4b5270e5941750d0', N'2025-2026', 0, 635.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-3bd9b5bdd9726e81', N'book-feddf1eb8feb27b2', N'2025-2026', 0, 375.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-576c5cc78a374dcb', N'book-85a4260cc57dd4eb', N'2025-2026', 0, 625.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-300f0bb1cbbc2ce5', N'book-ded5ccd0614dc36e', N'2025-2026', 0, 535.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-ddde7493009fd64b', N'book-1551b97a1ba7c519', N'2025-2026', 0, 330.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-879fc2a705b05b86', N'book-2c70d77592ccc38c', N'2025-2026', 0, 545.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-57744d1356aa7bde', N'book-53ac6f67cd13852c', N'2025-2026', 0, 440.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-6e767b2eb93d74da', N'book-d928ed5056c54d69', N'2025-2026', 0, 440.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-c8e79d4181b9d159', N'book-a9e3425af85c4b0c', N'2025-2026', 0, 375.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-d689de1f96850421', N'book-b7fbccf061189f2c', N'2025-2026', 0, 440.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-9452bf28da49c076', N'book-ed64c4a47c79b2e2', N'2025-2026', 0, 440.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-4c45a5026e21b498', N'book-f1a35731debf349d', N'2025-2026', 0, 665.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-39c5eae21f7c9fb7', N'book-3b4150cfe0bab040', N'2025-2026', 0, 140.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-1936ee8287cdf9bf', N'book-5727ebe41739b156', N'2025-2026', 0, 140.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-3411ad9f1406507f', N'book-e55384c234584374', N'2025-2026', 0, 140.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-ade3c3dfe7d188e5', N'book-d8f0f2e3f5338fff', N'2025-2026', 0, 140.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-a3fb41814aa391ea', N'book-7224a3038570a77b', N'2025-2026', 0, 440.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-cceef3e51f4794eb', N'book-ee8a8edb41ecd6c3', N'2025-2026', 0, 440.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-762e5c6f77b42df6', N'book-00c3f3b2aea2fe20', N'2025-2026', 0, 395.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-a257d11e00cbba8e', N'book-74691cfde175af1b', N'2025-2026', 0, 440.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-d70797cc8413f2b1', N'book-e8ec1b5f0cde44da', N'2025-2026', 0, 440.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-a04daa79afbb8fe3', N'book-fed5c02d9ccb808b', N'2025-2026', 0, 675.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-e553d609414ff383', N'book-47612d03174259b8', N'2025-2026', 0, 440.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-dd3eb858d94ce93a', N'book-53344e398ed55839', N'2025-2026', 0, 440.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-6ca73e56d194781f', N'book-00000aa218b3f166', N'2025-2026', 0, 415.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-bea1363d1fbe7052', N'book-a171f0d36eb39b01', N'2025-2026', 0, 440.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-b43e786cfc30af78', N'book-7904f6f91497d339', N'2025-2026', 0, 440.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-692ae3d16d56a40e', N'book-1489046438cfcbb0', N'2025-2026', 0, 685.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-52adda64cb336c19', N'book-fb25edf46749c5d4', N'2025-2026', 0, 91.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-9152994c75b4f60d', N'book-f2e1f1ad23ecb45d', N'2025-2026', 0, 465.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-47613c95e50975f1', N'book-6c3fc1dff2a0fa6b', N'2025-2026', 0, 465.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-dec209e236bb407d', N'book-eba1081b137871a7', N'2025-2026', 0, 435.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-471d1604db3fa14b', N'book-9a966c53ab13812c', N'2025-2026', 0, 465.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-1b896b1db4066fd5', N'book-90f29dc45d3cff73', N'2025-2026', 0, 465.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-dc66afef1f5afd07', N'book-658873ed32bd4595', N'2025-2026', 0, 560.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-3d1a15014e0e1b91', N'book-e889ef41a312c5c4', N'2025-2026', 0, 109.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-c911fab8969bce61', N'book-80ef1a1e8c7f9fd3', N'2025-2026', 0, 300.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-e82a2fa46ff69bcd', N'book-464057867de985b6', N'2025-2026', 0, 465.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-8f6fdad20624bdd6', N'book-bd28ccdca2ee4144', N'2025-2026', 0, 465.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-91c3600d1265106d', N'book-c9d5570ea29a7c74', N'2025-2026', 0, 455.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-1efd6edc14044261', N'book-5edced0bfcc68b39', N'2025-2026', 0, 465.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-5bbd42b518b0cb32', N'book-d5b9662345770c04', N'2025-2026', 0, 465.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-1ad18f347e0d002c', N'book-65127397ae8902f9', N'2025-2026', 0, 580.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-1ba30e1b30939377', N'book-1877c30bb0337a88', N'2025-2026', 0, 109.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-83bb15a5c0dafd39', N'book-8c356d72e556f13b', N'2025-2026', 0, 295.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-56d5101cb33a9e13', N'book-a09307b82fc59600', N'2025-2026', 0, 525.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-c6a13235d9b10dbf', N'book-0d7234ca790e2a7a', N'2025-2026', 0, 775.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-dacc13f0ca7a327d', N'book-98aac8cd66528df3', N'2025-2026', 0, 525.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-51fd212d8142731a', N'book-5afbaef1ddb3862c', N'2025-2026', 0, 535.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-9c55536b7ac41613', N'book-8c71bcf8967cf15d', N'2025-2026', 0, 700.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-1886d07e4d1d1711', N'book-bbe59665f99f9a6b', N'2025-2026', 0, 104.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-4f55d0400ede51b1', N'book-c5e56bfc67462b06', N'2025-2026', 0, 300.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-153aa50651f88542', N'book-89f788e58d3c6b94', N'2025-2026', 0, 220.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-3e7ec87ed4ea8e2d', N'book-0e0060a7737e6896', N'2025-2026', 0, 185.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-bd7782156caf1c8d', N'book-c6b16fc4b8a7573c', N'2025-2026', 0, 795.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-dfb2e0e23e144734', N'book-685c0e00a6f50153', N'2025-2026', 0, 530.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-28ea471c6551d605', N'book-4d1bb4cdd4656839', N'2025-2026', 0, 645.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-758ee0fabb2ad361', N'book-cb4242f4e41e833c', N'2025-2026', 0, 720.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-c20557192897a05b', N'book-6aa770a31f89392a', N'2025-2026', 0, 120.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-57e3903104cbce67', N'book-1f3669c17677737a', N'2025-2026', 0, 545.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-d17e8f7759e402f9', N'book-39d9941290221375', N'2025-2026', 0, 315.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-bf2350121c0ce704', N'book-b1a5de3e2fe8b153', N'2025-2026', 0, 190.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-4a9696d17b5c113d', N'book-6180f066e0859105', N'2025-2026', 0, 225.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-f3568d54f9ea863c', N'book-059e557b4b9ba7df', N'2025-2026', 0, 815.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-da8ec979bd5af1e0', N'book-41498354975593df', N'2025-2026', 0, 296.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-fa5b3397bc192ed9', N'book-26814b35337cd2cd', N'2025-2026', 0, 375.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-16000b855ba1c7b5', N'book-34bc978e14568f5e', N'2025-2026', 0, 512.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-1a7a5c41fb4f6e45', N'book-c440afd97c95708e', N'2025-2026', 0, 382.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-f58bb110d3a4bb09', N'book-31aade4c3a7d911a', N'2025-2026', 0, 290.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-ac0a91a55e32c4c7', N'book-41b6834e12fa3cf9', N'2025-2026', 0, 321.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-899b9fa7c9ef53f3', N'book-7a68e5f6e1613e1b', N'2025-2026', 0, 350.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-df601db3559c90b6', N'book-534d1978e1410b05', N'2025-2026', 0, 265.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-87b9316db88188f3', N'book-c3f63de12a149be2', N'2025-2026', 0, 296.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-dd9a9840dc3cc856', N'book-f29ea2fc1a10fe7b', N'2025-2026', 0, 375.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-3bac2a3c6cc5eb5f', N'book-89d5346f83824e64', N'2025-2026', 0, 512.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-c3922a12d56fed2d', N'book-6f6204329b5f7d44', N'2025-2026', 0, 382.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-2b6d58c12fac0956', N'book-2c210526e916efa5', N'2025-2026', 0, 289.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-1c51d9b69c18589f', N'book-85138eff14a27b8d', N'2025-2026', 0, 321.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-a37df5f14f30f8b0', N'book-93b74c29b8f976ba', N'2025-2026', 0, 350.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-9379ff2f147eebf7', N'book-e2a0bc3409731266', N'2025-2026', 0, 104.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-f2c56a2a76756a25', N'book-163ea19bba03c753', N'2025-2026', 0, 404.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-ea6c2bea02f59501', N'book-96c0cc451939998e', N'2025-2026', 0, 326.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-4dc7401f7ac9f17f', N'book-e6f8ef9bcbe873f8', N'2025-2026', 0, 519.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-4dd7ff64399164c0', N'book-fbe7ed42c7bf681a', N'2025-2026', 0, 326.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-2ae2c203ae8aafe0', N'book-6986fd4ece13e3bb', N'2025-2026', 0, 265.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-7ec6818f51cda92f', N'book-58b02bf8f731e6e5', N'2025-2026', 0, 247.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-0e4cd77d74e1491e', N'book-eef55f8903d0a2a0', N'2025-2026', 0, 338.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-d0f23b7380063399', N'book-a2463ff5e03a39e4', N'2025-2026', 0, 550.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-c593432659807c37', N'book-6e4e89a7fb77854b', N'2025-2026', 0, 570.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-1f1f61e5d69c6475', N'book-32048e21be88dd92', N'2025-2026', 0, 590.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-6f18ba86db15f044', N'book-80b4e40f37f93fa2', N'2025-2026', 0, 560.00);
  INSERT INTO BookPrices (id, book_id, academic_session, purchase_cost, selling_price) VALUES (N'price-4a144375d9abaab4', N'book-a98350ef0e814a41', N'2025-2026', 0, 580.00);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-799dcc672568ec8c', N'Karachi, Interior Sindh', N'Pre-Nursery', N'FISS CONCEPT COMBINE COPY STEP1', N'Qadri Publication', 1, 385.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-276e87eafa6db844', N'Karachi, Interior Sindh', N'Pre-Nursery', N'FISS ENGLISH TEXTBOOK STEP 1', N'Qadri Publication', 1, 385.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-366fb1354a7dffc7', N'Karachi, Interior Sindh', N'Pre-Nursery', N'FISS ENGLISH WORKBOOK STEP 1', N'Qadri Publication', 1, 505.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-3b00ce6acc898e19', N'Karachi, Interior Sindh', N'Pre-Nursery', N'FISS MATHEMATICS TEXTBOOK STEP 1', N'Qadri Publication', 1, 495.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-c8e20100ee1cbe60', N'Karachi, Interior Sindh', N'Pre-Nursery', N'FISS MATHEMATICS WORKBOOK STEP 1', N'Qadri Publication', 1, 475.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-8ecb6541ef7781c9', N'Karachi, Interior Sindh', N'Pre-Nursery', N'FISS RAH-E-ISLAM ISLAMIAT PRE NURSERY AS PER SNC', N'Qadri Publication', 1, 375.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f431c2610b4a0b67', N'Karachi, Interior Sindh', N'Pre-Nursery', N'FISS URDU AMLI KITAB PEHLA QADAM', N'Qadri Publication', 1, 540.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-d91e1e77bef53d8e', N'Karachi, Interior Sindh', N'Pre-Nursery', N'FISS URDU DARSI KITAB PEHLA QADAM', N'Qadri Publication', 1, 450.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-3bea595c4be981fd', N'Karachi, Interior Sindh', N'Pre-Nursery', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-77bc8d694b5bc1d4', N'Karachi, Interior Sindh', N'Nursery', N'FISS CONCEPT COMBINE COPY STEP2', N'Qadri Publication', 1, 400.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-6dcdf8cebd0920d2', N'Karachi, Interior Sindh', N'Nursery', N'FISS ENGLISH TEXTBOOK STEP 2', N'Qadri Publication', 1, 430.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-59ae9ebadc08ab2c', N'Karachi, Interior Sindh', N'Nursery', N'FISS ENGLISH WORKBOOK STEP 2', N'Qadri Publication', 1, 515.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-1ccaa1518c03d336', N'Karachi, Interior Sindh', N'Nursery', N'FISS MATHEMATICS TEXTBOOK STEP 2', N'Qadri Publication', 1, 625.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f64b4d8abbb94cd9', N'Karachi, Interior Sindh', N'Nursery', N'FISS MATHEMATICS WORKBOOK STEP 2', N'Qadri Publication', 1, 515.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f6867fc4611de582', N'Karachi, Interior Sindh', N'Nursery', N'FISS RAH-E-ISLAM ISLAMIAT NURSERY AS PER SNC', N'Qadri Publication', 1, 375.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-1b8e0a708a218830', N'Karachi, Interior Sindh', N'Nursery', N'FISS URDU AMLI KITAB DOOSRA QADAM', N'Qadri Publication', 1, 550.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-11bac6f4f5b98dae', N'Karachi, Interior Sindh', N'Nursery', N'FISS URDU DARSI KITAB DOOSRA QADAM', N'Qadri Publication', 1, 495.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-19bbc96a9d1d936c', N'Karachi, Interior Sindh', N'Nursery', N'FISS LET`S READ SECOND STEP', N'Qadri Publication', 1, 315.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-36c4fbf6c7bdae49', N'Karachi, Interior Sindh', N'Nursery', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-1d40cbf1535f7d34', N'Karachi, Interior Sindh', N'KG', N'FISS CONCEPT COMBINE COPY STEP3', N'Qadri Publication', 1, 415.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-335eea75a7800279', N'Karachi, Interior Sindh', N'KG', N'FISS ENGLISH TEXTBOOK STEP 3', N'Qadri Publication', 1, 485.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-ad0462f90c60ecca', N'Karachi, Interior Sindh', N'KG', N'FISS ENGLISH WORKBOOK STEP 3', N'Qadri Publication', 1, 525.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-5dfe65a817cee700', N'Karachi, Interior Sindh', N'KG', N'FISS MATHEMATICS TEXTBOOK STEP 3', N'Qadri Publication', 1, 635.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-133c4563f4d35209', N'Karachi, Interior Sindh', N'KG', N'FISS MATHEMATICS WORKBOOK STEP 3', N'Qadri Publication', 1, 635.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-4c62e2bc22192c18', N'Karachi, Interior Sindh', N'KG', N'FISS RAH-E-ISLAM ISLAMIAT KG AS PER SNC', N'Qadri Publication', 1, 375.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-136a745bc6a6c4c5', N'Karachi, Interior Sindh', N'KG', N'FISS URDU AMLI KITAB TEESRA QADAM', N'Qadri Publication', 1, 625.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-6bdce1746e97da14', N'Karachi, Interior Sindh', N'KG', N'FISS URDU DARSI KITAB TEESRA QADAM', N'Qadri Publication', 1, 535.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-42aca51266f90071', N'Karachi, Interior Sindh', N'KG', N'FISS LET`S READ THIRD STEP', N'Qadri Publication', 1, 330.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-8322057644581009', N'Karachi, Interior Sindh', N'KG', N'FISS MY WORLD STEP 2', N'Qadri Publication', 1, 545.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-9728de904cb8b1a3', N'Karachi, Interior Sindh', N'KG', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 11, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-cbd6f62309bbc3df', N'Karachi, Interior Sindh', N'Class 1', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 1', N'Qadri Publication', 1, 440.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-1140ab5b910f77f4', N'Karachi, Interior Sindh', N'Class 1', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 1', N'Qadri Publication', 1, 440.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-7255e1608aa598a4', N'Karachi, Interior Sindh', N'Class 1', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 1', N'Qadri Publication', 1, 375.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-3b8acbed2e4d8010', N'Karachi, Interior Sindh', N'Class 1', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 1', N'Qadri Publication', 1, 440.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-edca58b8b6f00325', N'Karachi, Interior Sindh', N'Class 1', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 1', N'Qadri Publication', 1, 440.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-cf0384166b260b8c', N'Karachi, Interior Sindh', N'Class 1', N'FISS EVERYDAY KNOWLEDGE BOOK 1', N'Qadri Publication', 1, 665.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-7664bf3b3a71ed3d', N'Karachi, Interior Sindh', N'Class 1', N'FISS 3 IN 1 COPY', N'Private', 1, 140.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-acaa05a7f6e24a44', N'Karachi, Interior Sindh', N'Class 1', N'FISS MEDIUM SQUARE COPY', N'Private', 1, 140.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-8289f790992246d6', N'Karachi, Interior Sindh', N'Class 1', N'FISS RED & BLUE 4 LINE COPY', N'Private', 1, 140.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-7003fe3241c64476', N'Karachi, Interior Sindh', N'Class 1', N'FISS SINGLE LINE COPY', N'Private', 3, 140.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-e146f4a2a984e956', N'Karachi, Interior Sindh', N'Class 1', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 11, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f38786eab3d5d237', N'Karachi, Interior Sindh', N'Class 2', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 2', N'Qadri Publication', 1, 440.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-3d3d97323d85f8f4', N'Karachi, Interior Sindh', N'Class 2', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 2', N'Qadri Publication', 1, 440.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-d2176ff89248bcb1', N'Karachi, Interior Sindh', N'Class 2', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 2', N'Qadri Publication', 1, 395.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-c26d26553f203589', N'Karachi, Interior Sindh', N'Class 2', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 2', N'Qadri Publication', 1, 440.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-83ca205f488606f3', N'Karachi, Interior Sindh', N'Class 2', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 2', N'Qadri Publication', 1, 440.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-c7abc18ac32c4c24', N'Karachi, Interior Sindh', N'Class 2', N'FISS EVERYDAY KNOWLEDGE BOOK 2', N'Qadri Publication', 1, 675.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-94ed7270c9866766', N'Karachi, Interior Sindh', N'Class 2', N'FISS 3 IN 1 COPY', N'Private', 1, 140.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-d08e44e5128c0392', N'Karachi, Interior Sindh', N'Class 2', N'FISS MEDIUM SQUARE COPY', N'Private', 1, 140.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f0df112de184551e', N'Karachi, Interior Sindh', N'Class 2', N'FISS RED & BLUE 4 LINE COPY', N'Private', 1, 140.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0703d339e02ef4d6', N'Karachi, Interior Sindh', N'Class 2', N'FISS SINGLE LINE COPY', N'Private', 3, 140.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-2531e798525190af', N'Karachi, Interior Sindh', N'Class 2', N'FISS HOMEWORK DIARY', N'Private', 3, 180.00, 11, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-293e0d642d6967f6', N'Karachi, Interior Sindh', N'Class 3', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 3', N'Qadri Publication', 3, 440.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-2ccfca336b17c883', N'Karachi, Interior Sindh', N'Class 3', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 3', N'Qadri Publication', 3, 440.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-61351c866cedade2', N'Karachi, Interior Sindh', N'Class 3', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 3', N'Qadri Publication', 3, 415.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-16ad74bf97df9d6e', N'Karachi, Interior Sindh', N'Class 3', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 3', N'Qadri Publication', 3, 440.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-fa477607ac284087', N'Karachi, Interior Sindh', N'Class 3', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 3', N'Qadri Publication', 3, 440.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-e5209470505ab545', N'Karachi, Interior Sindh', N'Class 3', N'FISS EVERYDAY KNOWLEDGE BOOK 3', N'Qadri Publication', 3, 685.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-22511af80ec30592', N'Karachi, Interior Sindh', N'Class 3', N'STB SINDHI CLASS 3', N'STB', 3, 91.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0d2be2f3ca0708f0', N'Karachi, Interior Sindh', N'Class 3', N'FISS 3 IN 1 COPY', N'Private', 3, 140.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-16bd5cf3c6e36fd9', N'Karachi, Interior Sindh', N'Class 3', N'FISS MEDIUM SQUARE COPY', N'Private', 3, 140.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-3245d25e22e40dea', N'Karachi, Interior Sindh', N'Class 3', N'FISS RED & BLUE 4 LINE COPY', N'Private', 3, 140.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-6c4afcf51e28cee8', N'Karachi, Interior Sindh', N'Class 3', N'FISS SINGLE LINE COPY', N'Private', 3, 140.00, 11, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f7333195e8ab5852', N'Karachi, Interior Sindh', N'Class 3', N'FISS HOMEWORK DIARY', N'Private', 3, 180.00, 12, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-2b5159a91d092ab9', N'Karachi, Interior Sindh', N'Class 4', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 4', N'Qadri Publication', 3, 465.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-1f537f6f5dd3bcbb', N'Karachi, Interior Sindh', N'Class 4', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 4', N'Qadri Publication', 3, 465.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-a87a447aad7190e8', N'Karachi, Interior Sindh', N'Class 4', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 4', N'Qadri Publication', 3, 435.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-238829127392d7dc', N'Karachi, Interior Sindh', N'Class 4', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 4', N'Qadri Publication', 3, 465.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-a3febf52aa525546', N'Karachi, Interior Sindh', N'Class 4', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 4', N'Qadri Publication', 3, 465.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-7bbedbd7e0dbc976', N'Karachi, Interior Sindh', N'Class 4', N'FISS SOCIAL STUDIES 4', N'Qadri Publication', 3, 560.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-223fa0004f9e983d', N'Karachi, Interior Sindh', N'Class 4', N'STB SINDHI CLASS 4', N'STB', 3, 109.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-d1a73b265e10c938', N'Karachi, Interior Sindh', N'Class 4', N'GENERAL SCIENCE 4 (NBF)', N'NBF', 3, 300.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0c51ffe7d038aa35', N'Karachi, Interior Sindh', N'Class 4', N'FISS 3 IN 1 COPY', N'Private', 3, 140.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-dbd879eef9a3e54e', N'Karachi, Interior Sindh', N'Class 4', N'FISS MEDIUM SQUARE COPY', N'Private', 3, 140.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-8bb9e31223471a86', N'Karachi, Interior Sindh', N'Class 4', N'FISS RED & BLUE 4 LINE COPY', N'Private', 3, 140.00, 11, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-ad9015beb32e936a', N'Karachi, Interior Sindh', N'Class 4', N'FISS SINGLE LINE COPY', N'Private', 3, 140.00, 12, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0b7055aedc431370', N'Karachi, Interior Sindh', N'Class 4', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 13, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-3e7741e5245b6136', N'Karachi, Interior Sindh', N'Class 5', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 5', N'Qadri Publication', 1, 465.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-3ceb39e2bc366ea5', N'Karachi, Interior Sindh', N'Class 5', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 5', N'Qadri Publication', 1, 465.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-501964d478f0d932', N'Karachi, Interior Sindh', N'Class 5', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 5', N'Qadri Publication', 1, 455.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0413ee6c23f4d01a', N'Karachi, Interior Sindh', N'Class 5', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 5', N'Qadri Publication', 1, 465.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-b7ba15d2520204d8', N'Karachi, Interior Sindh', N'Class 5', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 5', N'Qadri Publication', 1, 465.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0cc25801060bd61c', N'Karachi, Interior Sindh', N'Class 5', N'FISS SOCIAL STUDIES 5', N'Qadri Publication', 1, 580.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-41e0d7a108ed0642', N'Karachi, Interior Sindh', N'Class 5', N'STB SINDHI CLASS 5', N'STB', 1, 109.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-a0d5efd8247eb008', N'Karachi, Interior Sindh', N'Class 5', N'GENERAL SCIENCE 5 (NBF)', N'NBF', 1, 295.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-284cad036c12559b', N'Karachi, Interior Sindh', N'Class 5', N'FISS SINGLE LINE COPY', N'Private', 7, 140.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-279130a419d1d2eb', N'Karachi, Interior Sindh', N'Class 5', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-89db1aa8f07369e3', N'Karachi, Interior Sindh', N'Class 6', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 6', N'Qadri Publication', 1, 525.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-60d075fdf8856949', N'Karachi, Interior Sindh', N'Class 6', N'FISS RAH-E-ISLAM ISLAMIATE CLASS - 6 AS PER SNC', N'Qadri Publication', 1, 775.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-7d1ab15b38555074', N'Karachi, Interior Sindh', N'Class 6', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 6', N'Qadri Publication', 1, 525.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-935babd7b8c9a341', N'Karachi, Interior Sindh', N'Class 6', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 6', N'Qadri Publication', 1, 535.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-dc060643d7573afc', N'Karachi, Interior Sindh', N'Class 6', N'FISS SMART ICT BOOK 6', N'Qadri Publication', 1, 700.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-b05ca01282c759aa', N'Karachi, Interior Sindh', N'Class 6', N'STB SINDHI CLASS 6', N'STB', 1, 104.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-c6ba58cc38eb7717', N'Karachi, Interior Sindh', N'Class 6', N'GENERAL SCIENCE 6 SNC (NBF)', N'NBF', 1, 300.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-ba4e17066456784b', N'Karachi, Interior Sindh', N'Class 6', N'GEOGRAPHY 6 SNC (NBF)', N'NBF', 1, 220.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-5e5e470026863e2f', N'Karachi, Interior Sindh', N'Class 6', N'HISTORY 6 SNC (NBF)', N'NBF', 1, 185.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-91e16a3315bec824', N'Karachi, Interior Sindh', N'Class 6', N'FISS SINGLE LINE COPY', N'Private', 6, 140.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-3f76af8d1fd577c3', N'Karachi, Interior Sindh', N'Class 6', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 11, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-56a8a5fb1fecdc81', N'Karachi, Interior Sindh', N'Class 7', N'FISS RAH-E-ISLAM ISLAMIATE CLASS - 7 AS PER SNC', N'Qadri Publication', 1, 795.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-efaa26c3cfb73aba', N'Karachi, Interior Sindh', N'Class 7', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 7', N'Qadri Publication', 1, 530.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0f42de285d080108', N'Karachi, Interior Sindh', N'Class 7', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 7', N'Qadri Publication', 1, 645.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-50dd03488bfdece4', N'Karachi, Interior Sindh', N'Class 7', N'FISS SMART ICT BOOK 7', N'Qadri Publication', 1, 720.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0afd38b2391e37b3', N'Karachi, Interior Sindh', N'Class 7', N'STB SINDHI CLASS 7', N'STB', 1, 120.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-7315dbe2e39ebe50', N'Karachi, Interior Sindh', N'Class 7', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 7', N'Qadri Publication', 1, 545.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-9193c17fdfde4a5b', N'Karachi, Interior Sindh', N'Class 7', N'GENERAL SCIENCE 7 SNC (NBF)', N'NBF', 1, 315.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0d68dbbb16796462', N'Karachi, Interior Sindh', N'Class 7', N'GEOGRAPHY 7 SNC (NBF)', N'NBF', 1, 190.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-34a23633da0aed68', N'Karachi, Interior Sindh', N'Class 7', N'HISTORY 7 SNC (NBF)', N'NBF', 1, 225.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-bc180c01458d7d26', N'Karachi, Interior Sindh', N'Class 7', N'FISS SINGLE LINE COPY', N'Private', 6, 140.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-a838c401e676e274', N'Karachi, Interior Sindh', N'Class 7', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 11, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-875c3f1057cbffa4', N'Karachi, Interior Sindh', N'Class 8', N'FISS RAH-E-ISLAM ISLAMIATE CLASS - 8 AS PER SNC', N'Qadri Publication', 1, 815.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-471fafa91f18a4c5', N'Karachi, Interior Sindh', N'Class 8', N'STB URDU LAZMI CLASS 8 (IX AND X)', N'STB', 1, 296.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-be17fac679218f82', N'Karachi, Interior Sindh', N'Class 8', N'STB PHYSICS CLASS 8 (IX)', N'STB', 1, 375.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-47816a3277b674d5', N'Karachi, Interior Sindh', N'Class 8', N'STB MATHEMATICS CLASS 8 (IX)', N'STB', 1, 512.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-bbec5c75e8a09a79', N'Karachi, Interior Sindh', N'Class 8', N'STB ENGLISH BOOK 1 CLASS 8 (IX)', N'STB', 1, 382.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-ff80b8058108cf7d', N'Karachi, Interior Sindh', N'Class 8', N'STB COMPUTER SCIENCE CLASS 8 (IX)', N'STB', 1, 290.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-dba1360967d30a9d', N'Karachi, Interior Sindh', N'Class 8', N'STB CHEMISTRY CLASS 8 (IX)', N'STB', 1, 321.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f30c543cb85c8850', N'Karachi, Interior Sindh', N'Class 8', N'STB BIOLOGY CLASS 8 (IX)', N'STB', 1, 350.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f611a8f304c06041', N'Karachi, Interior Sindh', N'Class 8', N'FISS 3 IN 1 COPY', N'Private', 1, 140.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-4d7d5af9e72c02df', N'Karachi, Interior Sindh', N'Class 8', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-349d32baa28716b6', N'Karachi, Interior Sindh', N'Class 9', N'STB ISLAMIAT 9 (IX AND X)', N'STB', 1, 265.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-b616c4f665838a65', N'Karachi, Interior Sindh', N'Class 9', N'STB URDU LAZMI CLASS 9 (IX AND X)', N'STB', 1, 296.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-1f9f0e5618a5f17b', N'Karachi, Interior Sindh', N'Class 9', N'STB PHYSICS CLASS 9 (IX)', N'STB', 1, 375.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-ce1196b1b5c3ed73', N'Karachi, Interior Sindh', N'Class 9', N'STB MATHEMATICS CLASS 9 (IX)', N'STB', 1, 512.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-e53d5ca039e6889f', N'Karachi, Interior Sindh', N'Class 9', N'STB ENGLISH BOOK 1 CLASS 9 (IX)', N'STB', 1, 382.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-a8c309870e2780cd', N'Karachi, Interior Sindh', N'Class 9', N'STB COMPUTER SCIENCE CLASS 9 (IX)', N'STB', 1, 289.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-b5c83e119fc2f0cc', N'Karachi, Interior Sindh', N'Class 9', N'STB CHEMISTRY CLASS 9 (IX)', N'STB', 1, 321.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-39fc74169f673978', N'Karachi, Interior Sindh', N'Class 9', N'STB BIOLOGY CLASS 9 (IX)', N'STB', 1, 350.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-2da67c04b910ea19', N'Karachi, Interior Sindh', N'Class 10', N'STB SINDHI CLASS 10 (IX AND X)', N'STB', 1, 104.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-28bda03aa26bedef', N'Karachi, Interior Sindh', N'Class 10', N'STB PHYSICS CLASS 10', N'STB', 1, 404.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-1de1010c00ad6c17', N'Karachi, Interior Sindh', N'Class 10', N'STB PAKISTAN STUDIES CLASS 10 (IX AND X)', N'STB', 1, 326.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0d731b0b856bf1da', N'Karachi, Interior Sindh', N'Class 10', N'STB MATHEMATICS CLASS 10', N'STB', 1, 519.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-163fa3e069972e22', N'Karachi, Interior Sindh', N'Class 10', N'STB ENGLISH BOOK 2 CLASS 10 (X)', N'STB', 1, 326.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-13c0cf434148e05a', N'Karachi, Interior Sindh', N'Class 10', N'STB COMPUTER SCIENCE CLASS 10', N'STB', 1, 265.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-cc0795062be4fbf8', N'Karachi, Interior Sindh', N'Class 10', N'STB CHEMISTRY CLASS 10', N'STB', 1, 247.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-a5fccacdb0dd526a', N'Karachi, Interior Sindh', N'Class 10', N'STB BIOLOGY CLASS 10', N'STB', 1, 338.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0335a9c58f47478a', N'BLC, Punjab, KPK & AJK', N'Pre-Nursery', N'FISS CONCEPT COMBINE COPY STEP1', N'Qadri Publication', 1, 385.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-6ef0fc432e206c3a', N'BLC, Punjab, KPK & AJK', N'Pre-Nursery', N'FISS ENGLISH TEXTBOOK STEP 1', N'Qadri Publication', 1, 385.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-c3568d2db4beb3f3', N'BLC, Punjab, KPK & AJK', N'Pre-Nursery', N'FISS ENGLISH WORKBOOK STEP 1', N'Qadri Publication', 1, 505.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-85ccbc39293f45f1', N'BLC, Punjab, KPK & AJK', N'Pre-Nursery', N'FISS MATHEMATICS TEXTBOOK STEP 1', N'Qadri Publication', 1, 495.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f2542bc204c509f0', N'BLC, Punjab, KPK & AJK', N'Pre-Nursery', N'FISS MATHEMATICS WORKBOOK STEP 1', N'Qadri Publication', 1, 475.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-360b3c5876764d0a', N'BLC, Punjab, KPK & AJK', N'Pre-Nursery', N'FISS RAH-E-ISLAM ISLAMIAT PRE NURSERY AS PER SNC', N'Qadri Publication', 1, 375.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-13b5ec9b44ca0e34', N'BLC, Punjab, KPK & AJK', N'Pre-Nursery', N'FISS URDU AMLI KITAB PEHLA QADAM', N'Qadri Publication', 1, 540.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-85ec0940fb70a6b2', N'BLC, Punjab, KPK & AJK', N'Pre-Nursery', N'FISS URDU DARSI KITAB PEHLA QADAM', N'Qadri Publication', 1, 450.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-213161f439c71605', N'BLC, Punjab, KPK & AJK', N'Pre-Nursery', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f3e853f44d139f81', N'BLC, Punjab, KPK & AJK', N'Nursery', N'FISS CONCEPT COMBINE COPY STEP2', N'Qadri Publication', 1, 400.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-4c9074619dcfc418', N'BLC, Punjab, KPK & AJK', N'Nursery', N'FISS ENGLISH TEXTBOOK STEP 2', N'Qadri Publication', 1, 430.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-cafcd79efa684116', N'BLC, Punjab, KPK & AJK', N'Nursery', N'FISS ENGLISH WORKBOOK STEP 2', N'Qadri Publication', 1, 515.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-b45f49ce6befceb4', N'BLC, Punjab, KPK & AJK', N'Nursery', N'FISS MATHEMATICS TEXTBOOK STEP 2', N'Qadri Publication', 1, 625.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-d0453bd9ba77d1b5', N'BLC, Punjab, KPK & AJK', N'Nursery', N'FISS MATHEMATICS WORKBOOK STEP 2', N'Qadri Publication', 1, 515.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-13af6d7b64cae117', N'BLC, Punjab, KPK & AJK', N'Nursery', N'FISS RAH-E-ISLAM ISLAMIAT NURSERY AS PER SNC', N'Qadri Publication', 1, 375.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-9720ba8b02c08cfa', N'BLC, Punjab, KPK & AJK', N'Nursery', N'FISS URDU AMLI KITAB DOOSRA QADAM', N'Qadri Publication', 1, 550.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-9eefc9aa3afcc04e', N'BLC, Punjab, KPK & AJK', N'Nursery', N'FISS URDU DARSI KITAB DOOSRA QADAM', N'Qadri Publication', 1, 495.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-cd6692b3ff00e8bb', N'BLC, Punjab, KPK & AJK', N'Nursery', N'FISS LET`S READ SECOND STEP', N'Qadri Publication', 1, 315.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-d417dfd5d0cf73d0', N'BLC, Punjab, KPK & AJK', N'Nursery', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f77a9d3d36dffd90', N'BLC, Punjab, KPK & AJK', N'KG', N'FISS CONCEPT COMBINE COPY STEP3', N'Qadri Publication', 1, 415.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-1361b2f3ea925ed6', N'BLC, Punjab, KPK & AJK', N'KG', N'FISS ENGLISH TEXTBOOK STEP 3', N'Qadri Publication', 1, 485.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-eed46d19fa6fd10e', N'BLC, Punjab, KPK & AJK', N'KG', N'FISS ENGLISH WORKBOOK STEP 3', N'Qadri Publication', 1, 525.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-9496641a50ee295a', N'BLC, Punjab, KPK & AJK', N'KG', N'FISS MATHEMATICS TEXTBOOK STEP 3', N'Qadri Publication', 1, 635.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-7894734e1d8f277c', N'BLC, Punjab, KPK & AJK', N'KG', N'FISS MATHEMATICS WORKBOOK STEP 3', N'Qadri Publication', 1, 635.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-3a98b91d08d50bb3', N'BLC, Punjab, KPK & AJK', N'KG', N'FISS RAH-E-ISLAM ISLAMIAT KG AS PER SNC', N'Qadri Publication', 1, 375.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-4bd3740c58b1d36a', N'BLC, Punjab, KPK & AJK', N'KG', N'FISS URDU AMLI KITAB TEESRA QADAM', N'Qadri Publication', 1, 625.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-dcc2d7956dc75fd1', N'BLC, Punjab, KPK & AJK', N'KG', N'FISS URDU DARSI KITAB TEESRA QADAM', N'Qadri Publication', 1, 535.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-b529636850c8b262', N'BLC, Punjab, KPK & AJK', N'KG', N'FISS LET`S READ THIRD STEP', N'Qadri Publication', 1, 330.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-6aee531412839ec4', N'BLC, Punjab, KPK & AJK', N'KG', N'FISS MY WORLD STEP 2', N'Qadri Publication', 1, 545.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-c049addc494bd631', N'BLC, Punjab, KPK & AJK', N'KG', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 11, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-16e30afe4ae9a5b7', N'BLC, Punjab, KPK & AJK', N'Class 1', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 1', N'Qadri Publication', 1, 440.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0d507f87ef2fe412', N'BLC, Punjab, KPK & AJK', N'Class 1', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 1', N'Qadri Publication', 1, 440.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-8ec9fb7c10874cd2', N'BLC, Punjab, KPK & AJK', N'Class 1', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 1', N'Qadri Publication', 1, 375.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-3d5f4100bed4918b', N'BLC, Punjab, KPK & AJK', N'Class 1', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 1', N'Qadri Publication', 1, 440.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-001e6f19120b2e83', N'BLC, Punjab, KPK & AJK', N'Class 1', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 1', N'Qadri Publication', 1, 440.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-a6820aa918968318', N'BLC, Punjab, KPK & AJK', N'Class 1', N'FISS WAQFIAT E AAMA BOOK 1', N'Qadri Publication', 1, 550.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-e84b1c1a43491ea9', N'BLC, Punjab, KPK & AJK', N'Class 1', N'FISS 3 IN 1 COPY', N'Private', 1, 140.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-4edb9184cd00ce93', N'BLC, Punjab, KPK & AJK', N'Class 1', N'FISS MEDIUM SQUARE COPY', N'Private', 1, 140.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f66a4401cda9140e', N'BLC, Punjab, KPK & AJK', N'Class 1', N'FISS RED & BLUE 4 LINE COPY', N'Private', 1, 140.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-3183e31670067272', N'BLC, Punjab, KPK & AJK', N'Class 1', N'FISS SINGLE LINE COPY', N'Private', 3, 140.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-7337e71f16d7574e', N'BLC, Punjab, KPK & AJK', N'Class 1', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 11, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-d37077c1b6ea4524', N'BLC, Punjab, KPK & AJK', N'Class 2', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 2', N'Qadri Publication', 1, 440.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-7cb9a54d2f1a3768', N'BLC, Punjab, KPK & AJK', N'Class 2', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 2', N'Qadri Publication', 1, 440.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-703fa9d2983533ed', N'BLC, Punjab, KPK & AJK', N'Class 2', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 2', N'Qadri Publication', 1, 395.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-d3f32f42763b7a7a', N'BLC, Punjab, KPK & AJK', N'Class 2', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 2', N'Qadri Publication', 1, 440.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-445ad3f2d25baf57', N'BLC, Punjab, KPK & AJK', N'Class 2', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 2', N'Qadri Publication', 1, 440.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-5ba290ef2830d0ab', N'BLC, Punjab, KPK & AJK', N'Class 2', N'FISS WAQFIAT E AAMA BOOK 2', N'Qadri Publication', 1, 570.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-56d87798df96429a', N'BLC, Punjab, KPK & AJK', N'Class 2', N'FISS 3 IN 1 COPY', N'Private', 1, 140.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-05830f43b914758c', N'BLC, Punjab, KPK & AJK', N'Class 2', N'FISS MEDIUM SQUARE COPY', N'Private', 1, 140.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-b0c6fec74e1dff86', N'BLC, Punjab, KPK & AJK', N'Class 2', N'FISS RED & BLUE 4 LINE COPY', N'Private', 1, 140.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-7f64609d73f4ad1e', N'BLC, Punjab, KPK & AJK', N'Class 2', N'FISS SINGLE LINE COPY', N'Private', 3, 140.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-83575bbb3ec67d4f', N'BLC, Punjab, KPK & AJK', N'Class 2', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 11, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-15b48feaf581f91f', N'BLC, Punjab, KPK & AJK', N'Class 3', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 3', N'Qadri Publication', 1, 440.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-573e1a3ae87b3ad9', N'BLC, Punjab, KPK & AJK', N'Class 3', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 3', N'Qadri Publication', 1, 440.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-a1d82fa6df6426fb', N'BLC, Punjab, KPK & AJK', N'Class 3', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 3', N'Qadri Publication', 1, 415.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-c93c06c79696be20', N'BLC, Punjab, KPK & AJK', N'Class 3', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 3', N'Qadri Publication', 1, 440.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-081d115acfe6ccb8', N'BLC, Punjab, KPK & AJK', N'Class 3', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 3', N'Qadri Publication', 1, 440.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0d609333dcf67cbe', N'BLC, Punjab, KPK & AJK', N'Class 3', N'FISS WAQFIAT E AAMABOOK 3', N'Qadri Publication', 1, 590.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-aa3238613268dff5', N'BLC, Punjab, KPK & AJK', N'Class 3', N'FISS 3 IN 1 COPY', N'Private', 1, 140.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-df16d6984d36a5eb', N'BLC, Punjab, KPK & AJK', N'Class 3', N'FISS MEDIUM SQUARE COPY', N'Private', 1, 140.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-a79f891447f540c5', N'BLC, Punjab, KPK & AJK', N'Class 3', N'FISS RED & BLUE 4 LINE COPY', N'Private', 1, 140.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-6072372b970a0b2b', N'BLC, Punjab, KPK & AJK', N'Class 3', N'FISS SINGLE LINE COPY', N'Private', 3, 140.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-e3c775e17c579545', N'BLC, Punjab, KPK & AJK', N'Class 3', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 11, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-fce617190f6976ff', N'BLC, Punjab, KPK & AJK', N'Class 4', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 4', N'Qadri Publication', 1, 465.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-83d8d95baed36ad5', N'BLC, Punjab, KPK & AJK', N'Class 4', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 4', N'Qadri Publication', 1, 465.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-80381f4d8dd1c4f6', N'BLC, Punjab, KPK & AJK', N'Class 4', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 4', N'Qadri Publication', 1, 435.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-a8de9bd6d9e1fe77', N'BLC, Punjab, KPK & AJK', N'Class 4', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 4', N'Qadri Publication', 1, 465.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-dd744452d2f49991', N'BLC, Punjab, KPK & AJK', N'Class 4', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 4', N'Qadri Publication', 1, 465.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-821fab02da3b041a', N'BLC, Punjab, KPK & AJK', N'Class 4', N'FISS PIYARA PAKISTAN MASHERTI ULOOM 4', N'Qadri Publication', 1, 560.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-d0af74d1ef3479c6', N'BLC, Punjab, KPK & AJK', N'Class 4', N'GENERAL SCIENCE 4 (NBF)', N'NBF', 1, 300.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-52c5ea8ff01ac501', N'BLC, Punjab, KPK & AJK', N'Class 4', N'FISS 3 IN 1 COPY', N'Private', 1, 140.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-50c24daf0fde4cdb', N'BLC, Punjab, KPK & AJK', N'Class 4', N'FISS MEDIUM SQUARE COPY', N'Private', 1, 140.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f0f14c3a8e762c19', N'BLC, Punjab, KPK & AJK', N'Class 4', N'FISS RED & BLUE 4 LINE COPY', N'Private', 2, 140.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-60ffc3c81ee99b35', N'BLC, Punjab, KPK & AJK', N'Class 4', N'FISS SINGLE LINE COPY', N'Private', 3, 140.00, 11, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-bd02e346c192ac26', N'BLC, Punjab, KPK & AJK', N'Class 4', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 12, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-94d2653095742471', N'BLC, Punjab, KPK & AJK', N'Class 5', N'FISS 3 IN 1 WORKBOOK ECONOMIC BOOK 5', N'Qadri Publication', 1, 465.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-d60d91f6ae76d62d', N'BLC, Punjab, KPK & AJK', N'Class 5', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 5', N'Qadri Publication', 1, 465.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-37dd88ec16e70eea', N'BLC, Punjab, KPK & AJK', N'Class 5', N'FISS RAH-E-ISLAM ECONOMIC PACK CLASS 5', N'Qadri Publication', 1, 455.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-40bc01fa75d1f9e3', N'BLC, Punjab, KPK & AJK', N'Class 5', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 5', N'Qadri Publication', 1, 465.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-3f9b3a173dcc1984', N'BLC, Punjab, KPK & AJK', N'Class 5', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 5', N'Qadri Publication', 1, 465.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-4b3248d7d5da24b9', N'BLC, Punjab, KPK & AJK', N'Class 5', N'FISS PIYARA PAKISTAN MASHERTI ULOOM 5', N'Qadri Publication', 1, 580.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-115dca8fa8631cd7', N'BLC, Punjab, KPK & AJK', N'Class 5', N'GENERAL SCIENCE 5 (NBF)', N'NBF', 1, 295.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-f72455ea4a5028a6', N'BLC, Punjab, KPK & AJK', N'Class 5', N'FISS SINGLE LINE COPY', N'Private', 7, 140.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-5671cb6c9d54d29f', N'BLC, Punjab, KPK & AJK', N'Class 5', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-36277eab545163fb', N'BLC, Punjab, KPK & AJK', N'Class 6', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 6', N'Qadri Publication', 1, 525.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-890997c0a0db00aa', N'BLC, Punjab, KPK & AJK', N'Class 6', N'FISS RAH-E-ISLAM ISLAMIATE CLASS - 6 AS PER SNC', N'Qadri Publication', 1, 775.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-e7e9187ddd711810', N'BLC, Punjab, KPK & AJK', N'Class 6', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 6', N'Qadri Publication', 1, 525.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-5a86480458ef57ad', N'BLC, Punjab, KPK & AJK', N'Class 6', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 6', N'Qadri Publication', 1, 535.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-823cc0007de36896', N'BLC, Punjab, KPK & AJK', N'Class 6', N'FISS SMART ICT BOOK 6', N'Qadri Publication', 1, 700.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-129a5b16744eebbf', N'BLC, Punjab, KPK & AJK', N'Class 6', N'GENERAL SCIENCE 6 SNC (NBF)', N'NBF', 1, 300.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-13696e88c71fea22', N'BLC, Punjab, KPK & AJK', N'Class 6', N'GEOGRAPHY 6 SNC (NBF)', N'NBF', 1, 220.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-ad9db2fdd99d1937', N'BLC, Punjab, KPK & AJK', N'Class 6', N'HISTORY 6 SNC (NBF)', N'NBF', 1, 185.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-127cf11305cf13c9', N'BLC, Punjab, KPK & AJK', N'Class 6', N'FISS SINGLE LINE COPY', N'Private', 6, 140.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-386045e5ea99365d', N'BLC, Punjab, KPK & AJK', N'Class 6', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-3ebec3ea1de8c2ed', N'BLC, Punjab, KPK & AJK', N'Class 7', N'FISS RAH-E-ISLAM ISLAMIATE CLASS - 7 AS PER SNC', N'Qadri Publication', 1, 795.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0d827301e44df4e1', N'BLC, Punjab, KPK & AJK', N'Class 7', N'FISS ROSHAN SAFAR URDU ECONOMIC BOOK 7', N'Qadri Publication', 1, 530.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-0f7e36b16d709af1', N'BLC, Punjab, KPK & AJK', N'Class 7', N'FISS UNIQUE MATHEMATICS ECONOMIC BOOK 7', N'Qadri Publication', 1, 645.00, 3, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-9c19c0bb3816ea94', N'BLC, Punjab, KPK & AJK', N'Class 7', N'FISS SMART ICT BOOK 7', N'Qadri Publication', 1, 720.00, 4, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-d4e5e996d89b3270', N'BLC, Punjab, KPK & AJK', N'Class 7', N'FISS DYNAMIC ENGLISH ECONOMIC BOOK 7', N'Qadri Publication', 1, 545.00, 5, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-1275646b4b795574', N'BLC, Punjab, KPK & AJK', N'Class 7', N'GENERAL SCIENCE 7 SNC (NBF)', N'NBF', 1, 315.00, 6, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-d094bc883ddd8df3', N'BLC, Punjab, KPK & AJK', N'Class 7', N'GEOGRAPHY 7 SNC (NBF)', N'NBF', 1, 190.00, 7, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-6b296ae31a094537', N'BLC, Punjab, KPK & AJK', N'Class 7', N'HISTORY 7 SNC (NBF)', N'NBF', 1, 225.00, 8, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-ff65479038ce804e', N'BLC, Punjab, KPK & AJK', N'Class 7', N'FISS SINGLE LINE COPY', N'Private', 6, 140.00, 9, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-a6a9ad931a42dd51', N'BLC, Punjab, KPK & AJK', N'Class 7', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 10, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-15b0e973fcf5e2d3', N'BLC, Punjab, KPK & AJK', N'Class 8', N'FISS RAH-E-ISLAM ISLAMIATE CLASS - 8 AS PER SNC', N'Qadri Publication', 1, 815.00, 1, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-254fac49742f49b6', N'BLC, Punjab, KPK & AJK', N'Class 8', N'FISS 3 IN 1 COPY', N'Private', 1, 140.00, 2, 0);
  INSERT INTO CourseMasterLines (id, region_name, class_name, title, publisher, quantity, unit_price, sort_order, shared_stationery) VALUES (N'cml-01fc26fa1679120d', N'BLC, Punjab, KPK & AJK', N'Class 8', N'FISS HOMEWORK DIARY', N'Private', 1, 180.00, 3, 0);
  INSERT INTO CourseMasterMeta (source_name, line_count) VALUES (N'book-module-v2', 242);
END
GO

PRINT 'FaizanSchooldbUAT2 seed complete.';
PRINT 'Login: admin / admin123';
