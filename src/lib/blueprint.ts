import { Timestamp } from 'firebase/firestore';

export const BOOTSTRAPPED_ADMIN_EMAILS = [
  'hiballesjho@gmail.com',
  'cedintracare@gmail.com',
  'escariojosef.20@gmail.com',
  'escariojosef20@gmail.com',
] as const;

export const BLUEPRINT_LIMITS = {
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  DISPLAY_NAME_MAX: 100,
  EMAIL_MAX: 150,
  EMPLOYEE_CODE_MAX: 32,
  DEPARTMENT_MAX: 60,
  JOB_TITLE_MAX: 80,
  SHIFT_START_PATTERN: /^([01]\d|2[0-3]):[0-5]\d$/,
  PC_ISO_MAX: 64,
  PC_DISPLAY_MAX: 32,
  PC_TIMEZONE_MAX: 80,
  DATE_KEY_PATTERN: /^\d{4}-\d{2}-\d{2}$/,
  NOTES_MAX: 240,
  DURATION_MAX: 14400,
  OFFICE_NAME_MAX: 80,
  GRACE_MINUTES_MAX: 120,
  LOCATION_LABEL_MAX: 180,
  LOCATION_ACCURACY_MAX: 100000,
  STATUS_REASON_MAX: 80,
  PAY_PERIOD_LABEL_MAX: 80,
  USERNAME_MIN: 3,
  USERNAME_MAX: 40,
  USERNAME_PATTERN: /^[a-z0-9_-]+$/,
  PASSWORD_MIN: 6,
  PASSWORD_MAX: 128,
  OVERTIME_MINUTES_MAX: 720,
  TIME_CORRECTION_MINUTES_MAX: 1440,
} as const;

export type ClockStatus = 'clocked_in' | 'clocked_out';
export type PunctualityStatus = 'on_time' | 'late';
export type AttendanceOverrideStatus = 'absent' | 'leave';
export type PayslipCurrency = 'PHP' | 'USD';
export type PayslipStatus = 'draft' | 'issued';
export type StaffAccountStatus = 'active' | 'disabled';
export type PasswordResetStatus = 'pending' | 'resolved' | 'dismissed';
export type EmployeeAccountType = 'google' | 'staff';
export type OvertimeRequestStatus = 'pending' | 'approved' | 'rejected';
export type TimeCorrectionType = 'new_entry' | 'correction';
export type TimeCorrectionStatus = 'pending' | 'approved' | 'rejected';
export type ActivityActorRole = 'admin' | 'employee';
export type ActivityCategory =
  | 'attendance'
  | 'overtime'
  | 'time_correction'
  | 'payroll'
  | 'account'
  | 'settings';

export interface StaffLoginLookupRecord {
  username: string;
  authEmail: string;
  status: StaffAccountStatus;
  updatedAt: Timestamp | null;
}

export interface StaffAccountRecord {
  username: string;
  authEmail: string;
  authVersion: number;
  employeeUid: string;
  authUid: string;
  displayName: string;
  employeeCode: string;
  department: string;
  jobTitle: string;
  shiftStart: string;
  status: StaffAccountStatus;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AuthLinkRecord {
  authUid: string;
  employeeUid: string;
  username: string;
  status: StaffAccountStatus;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PasswordResetRequestRecord {
  id: string;
  username: string;
  requesterName: string;
  note: string;
  status: PasswordResetStatus;
  adminNote: string;
  resolvedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PayslipRecord {
  id: string;
  employeeUid: string;
  employeeName: string;
  employeeEmail: string;
  employeeCode: string;
  department: string;
  jobTitle: string;
  payPeriodLabel: string;
  payPeriodStart: string;
  payPeriodEnd: string;
  payDate: string;
  currency: PayslipCurrency;
  hourlyRate: number;
  regularHours: number;
  overtimeHours: number;
  basicPay: number;
  overtimePay: number;
  allowances: number;
  deductions: number;
  grossPay: number;
  netPay: number;
  status: PayslipStatus;
  notes: string;
  createdBy: string;
  authUid?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AttendanceStatusRecord {
  id: string;
  dateKey: string;
  employeeUid: string;
  employeeName: string;
  employeeCode: string;
  department: string;
  status: AttendanceOverrideStatus;
  reason: string;
  notes: string;
  markedBy: string;
  authUid?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface OvertimeRequestRecord {
  id: string;
  employeeUid: string;
  employeeName: string;
  employeeEmail: string;
  employeeCode: string;
  department: string;
  dateKey: string;
  startTime: string;
  endTime: string;
  requestedMinutes: number;
  approvedMinutes: number;
  reason: string;
  status: OvertimeRequestStatus;
  approverUid: string;
  approverName: string;
  approverEmail: string;
  adminNote: string;
  decidedAtIso: string;
  authUid?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface TimeCorrectionRequestRecord {
  id: string;
  employeeUid: string;
  employeeName: string;
  employeeEmail: string;
  employeeCode: string;
  department: string;
  requestType: TimeCorrectionType;
  targetLogId: string;
  dateKey: string;
  originalTimeInDisplay: string;
  originalTimeOutDisplay: string;
  requestedTimeIn: string;
  requestedTimeOut: string;
  approvedTimeIn: string;
  approvedTimeOut: string;
  requestedMinutes: number;
  approvedMinutes: number;
  reason: string;
  status: TimeCorrectionStatus;
  approverUid: string;
  approverName: string;
  approverEmail: string;
  adminNote: string;
  decidedAtIso: string;
  appliedLogId: string;
  authUid?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ActivityLogRecord {
  id: string;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  actorRole: ActivityActorRole;
  action: string;
  category: ActivityCategory;
  targetEmployeeUid: string;
  targetLabel: string;
  details: string;
  pcDateKey: string;
  pcTimeDisplay: string;
  authUid?: string;
  createdAt: Timestamp | null;
}

export interface EmployeeRecord {
  uid: string;
  displayName: string;
  email: string;
  employeeCode: string;
  department: string;
  jobTitle: string;
  shiftStart: string;
  currentStatus: ClockStatus;
  activeLogId: string;
  lastClockInPcIso: string;
  lastClockInPcDisplay: string;
  lastClockOutPcIso: string;
  lastClockOutPcDisplay: string;
  lastPcTimezone: string;
  lastLocationLabel?: string;
  lastLocationLat?: number;
  lastLocationLng?: number;
  lastLocationAccuracyM?: number;
  hasLastLocation?: boolean;
  nameConfirmed?: boolean;
  authUid?: string;
  username?: string;
  accountType?: EmployeeAccountType;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface TimeLogRecord {
  id: string;
  employeeUid: string;
  employeeName: string;
  employeeEmail: string;
  employeeCode: string;
  department: string;
  status: ClockStatus;
  punctuality: PunctualityStatus;
  pcDateKey: string;
  pcTimezone: string;
  pcTimeInIso: string;
  pcTimeInDisplay: string;
  pcTimeInMs: number;
  pcTimeOutIso: string;
  pcTimeOutDisplay: string;
  pcTimeOutMs: number;
  durationMinutes: number;
  notes: string;
  locationInLabel?: string;
  locationInLat?: number;
  locationInLng?: number;
  locationInAccuracyM?: number;
  hasLocationIn?: boolean;
  locationOutLabel?: string;
  locationOutLat?: number;
  locationOutLng?: number;
  locationOutAccuracyM?: number;
  hasLocationOut?: boolean;
  authUid?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface EmployeeInviteRecord {
  id: string;
  email: string;
  displayName: string;
  employeeCode: string;
  department: string;
  jobTitle: string;
  shiftStart: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface OfficeSettingsRecord {
  officeName: string;
  defaultShiftStart: string;
  graceMinutes: number;
  updatedBy: string;
  updatedAt: Timestamp | null;
}

export const DEFAULT_OFFICE_SETTINGS: OfficeSettingsRecord = {
  officeName: 'Main Office',
  defaultShiftStart: '09:00',
  graceMinutes: 10,
  updatedBy: 'system',
  updatedAt: null,
};

export function clampString(value: string, maxLength: number, fallback = ''): string {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLength);
}

export function normalizeShiftStart(value: string, fallback = '09:00'): string {
  const trimmed = value.trim();
  return BLUEPRINT_LIMITS.SHIFT_START_PATTERN.test(trimmed) ? trimmed : fallback;
}
