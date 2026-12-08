export type PermissionAction = 'view' | 'create' | 'update' | 'delete';

export interface ModulePermission {
  view: boolean;
  create: boolean;
  update: boolean;
  delete: boolean;
}

export type PermissionMap = Record<string, ModulePermission>;

export const SUPER_ADMIN_ROLE = 'Super Admin';

export function isSuperAdminRole(roleName: string | null | undefined): boolean {
  return String(roleName || '').trim() === SUPER_ADMIN_ROLE;
}

/** Keep in sync with FEE_PAGE_FEATURES in server/rolePermissions.ts */
export const FEE_PAGE_FEATURES: Array<{ key: string; inherits: 'view' | 'create' }> = [
  { key: 'fees-history', inherits: 'view' },
  { key: 'fees-runs', inherits: 'view' },
  { key: 'fees-bulk', inherits: 'create' },
  { key: 'fees-single', inherits: 'create' },
  { key: 'fees-custom', inherits: 'create' },
  { key: 'fees-ledger', inherits: 'view' },
  { key: 'fees-download', inherits: 'view' },
  { key: 'fees-import', inherits: 'create' },
  { key: 'fees-extra', inherits: 'create' },
];

export function isFeePageModule(moduleKey: string): boolean {
  return FEE_PAGE_FEATURES.some((feature) => feature.key === moduleKey);
}

export function isKuickpayRole(roleName: string | null | undefined): boolean {
  const role = String(roleName || '').trim().toLowerCase();
  return role.includes('kuickpay') || role.includes('quickpay');
}

/**
 * Fee-page switch. Super Admin and Kuickpay always pass.
 * A session saved before these switches existed falls back to the Fees right
 * so current users keep the tabs they already have until the next login.
 */
export function canUseFeeFeature(
  map: PermissionMap | undefined,
  moduleKey: string,
  roleName?: string | null
): boolean {
  if (isSuperAdminRole(roleName) || isKuickpayRole(roleName)) return true;
  const feature = FEE_PAGE_FEATURES.find((item) => item.key === moduleKey);
  if (!feature) return false;
  if (map && Object.prototype.hasOwnProperty.call(map, moduleKey)) {
    return Boolean(map[moduleKey]?.view);
  }
  const fees = map?.fees;
  if (!fees) return false;
  return feature.inherits === 'create' ? Boolean(fees.create) : Boolean(fees.view);
}

export const PATH_TO_MODULE: Record<string, string> = {
  '/': 'dashboard',
  '/users': 'users',
  '/roles': 'roles',
  '/campuses': 'campuses',
  '/classes': 'classes',
  '/staff': 'staff',
  '/inventory': 'inventory',
  '/books': 'bookstore',
  '/bookstore': 'bookstore',
  '/admissions': 'admissions',
  '/students': 'students',
  '/documents': 'documents',
  '/attendance': 'attendance',
  '/exams': 'exams',
  '/marks-entry': 'exams',
  '/exam-attendance': 'exam-attendance',
  '/fee-settings': 'fee-settings',
  '/fees': 'fees',
  '/expenses': 'expenses',
  '/reports': 'reports',
  '/finance-desk': 'finance-desk',
  '/quickpay': 'quickpay',
  '/chat': 'chat',
};

export const ALL_MODULE_KEYS = [...new Set(Object.values(PATH_TO_MODULE))];

export function fullPermissionMap(): PermissionMap {
  const map: PermissionMap = {};
  for (const key of ALL_MODULE_KEYS) {
    map[key] = { view: true, create: true, update: true, delete: true };
  }
  return map;
}

export function moduleFromPath(pathname: string): string {
  if (PATH_TO_MODULE[pathname]) return PATH_TO_MODULE[pathname];
  const match = Object.entries(PATH_TO_MODULE)
    .filter(([path]) => path !== '/')
    .sort((a, b) => b[0].length - a[0].length)
    .find(([path]) => pathname === path || pathname.startsWith(`${path}/`));
  return match?.[1] ?? 'dashboard';
}

export function emptyPermissionMap(moduleKeys: string[]): PermissionMap {
  const map: PermissionMap = {};
  for (const key of moduleKeys) {
    map[key] = { view: false, create: false, update: false, delete: false };
  }
  return map;
}

export function hasPermission(
  map: PermissionMap | undefined,
  moduleKey: string,
  action: PermissionAction,
  roleName?: string | null
): boolean {
  if (isSuperAdminRole(roleName)) return true;
  if (!map) return false;
  return Boolean(map[moduleKey]?.[action]);
}

/** First route the user can open after login (avoids bouncing back to login when dashboard is denied). */
export function firstAccessiblePath(
  map: PermissionMap | undefined,
  roleName?: string | null
): string | null {
  if (isSuperAdminRole(roleName)) return '/';
  const order = [
    '/',
    '/students',
    '/admissions',
    '/classes',
    '/campuses',
    '/fees',
    '/attendance',
    '/exams',
    '/marks-entry',
    '/exam-attendance',
    '/documents',
    '/expenses',
    '/reports',
    '/finance-desk',
    '/staff',
    '/users',
    '/roles',
    '/inventory',
    '/bookstore',
    '/books',
    '/fee-settings',
    '/quickpay',
    '/chat',
  ];
  for (const path of order) {
    const moduleKey = PATH_TO_MODULE[path];
    if (moduleKey && hasPermission(map, moduleKey, 'view', roleName)) return path;
  }
  return null;
}
