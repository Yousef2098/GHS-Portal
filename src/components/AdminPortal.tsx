import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calculator,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  KeyRound,
  MapPin,
  Plus,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import {
  ActivityLogRecord,
  AttendanceStatusRecord,
  BLUEPRINT_LIMITS,
  EmployeeInviteRecord,
  EmployeeRecord,
  OfficeSettingsRecord,
  OvertimeRequestRecord,
  PasswordResetRequestRecord,
  PayslipRecord,
  StaffAccountRecord,
  TimeCorrectionRequestRecord,
  TimeLogRecord,
} from '@/src/lib/blueprint';
import {
  adminCreateEmployeeInvite,
  adminCreateTimeLog,
  adminDeleteEmployeeInvite,
  adminDeleteTimeLog,
  adminForceClockOut,
  adminSaveOfficeSettings,
  adminSyncAccountsFromServer,
  adminUpdateEmployeeInvite,
  adminUpdateEmployeeProfile,
  adminUpdateTimeLog,
  exportLogsToCsv,
  sortEmployeeInvites,
  sortEmployees,
  sortStaffAccounts,
} from '@/src/lib/attendanceService';
import { OperationType, auth, db, handleFirestoreError } from '@/src/lib/firebase';
import { formatMapsHref } from '@/src/lib/location';
import {
  computeDurationFromDisplays,
  formatDurationMinutes,
  formatLiveElapsed,
  usePcClock,
} from '@/src/lib/pcClock';
import { ActivityLogsView } from './ActivityLogsView';
import { AttendanceDashboard } from './AttendanceDashboard';
import { EmployeePortal, EmployeePortalTab } from './EmployeePortal';
import { ExportAttendanceSalaryModal } from './ExportAttendanceSalaryModal';
import { LocationMapView } from './LocationMapView';
import { OvertimeManager } from './OvertimeManager';
import { PayslipsManager } from './PayslipsManager';
import { StaffAccountsManager } from './StaffAccountsManager';
import { TimeCorrectionManager } from './TimeCorrectionManager';

export type AdminViewTab =
  | 'dashboard'
  | 'live'
  | 'logs'
  | 'corrections'
  | 'overtime'
  | 'activity'
  | 'payslips'
  | 'accounts'
  | 'settings'
  | 'my_clock';

interface AdminPortalProps {
  adminUid: string;
  adminEmployee: EmployeeRecord;
  officeSettings: OfficeSettingsRecord;
  activeTab: AdminViewTab;
  onChangeTab: (tab: AdminViewTab) => void;
}

export const AdminPortal: React.FC<AdminPortalProps> = ({
  adminUid,
  adminEmployee,
  officeSettings,
  activeTab,
  onChangeTab,
}) => {
  const pcClock = usePcClock();

  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [logs, setLogs] = useState<TimeLogRecord[]>([]);
  const [invites, setInvites] = useState<EmployeeInviteRecord[]>([]);
  const [attendanceStatuses, setAttendanceStatuses] = useState<AttendanceStatusRecord[]>([]);
  const [payslips, setPayslips] = useState<PayslipRecord[]>([]);
  const [overtimeRequests, setOvertimeRequests] = useState<OvertimeRequestRecord[]>([]);
  const [timeCorrectionRequests, setTimeCorrectionRequests] = useState<
    TimeCorrectionRequestRecord[]
  >([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRecord[]>([]);
  const [loadingActivity, setLoadingActivity] = useState(true);
  const [staffAccounts, setStaffAccounts] = useState<StaffAccountRecord[]>([]);
  const [passwordResetRequests, setPasswordResetRequests] = useState<PasswordResetRequestRecord[]>([]);
  const [syncingAccounts, setSyncingAccounts] = useState(false);
  const initialStaffLoadedRef = useRef(false);
  const knownStaffUsernamesRef = useRef<Set<string>>(new Set());
  const [loadingEmployees, setLoadingEmployees] = useState(true);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [adminEmployeeTab, setAdminEmployeeTab] = useState<EmployeePortalTab>('clock');

  const [copiedLink, setCopiedLink] = useState(false);
  const [showExportSalaryModal, setShowExportSalaryModal] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Live Attendance Filters & Map State
  const [empSearch, setEmpSearch] = useState('');
  const [empStatusFilter, setEmpStatusFilter] = useState<'all' | 'clocked_in' | 'clocked_out'>('all');
  const [focusedMapUid, setFocusedMapUid] = useState<string | null>(null);
  const [showLocationMap, setShowLocationMap] = useState(true);

  // Time Logs Filters
  const [logSearch, setLogSearch] = useState('');
  const [logEmployeeFilter, setLogEmployeeFilter] = useState('all');
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | 'clocked_in' | 'clocked_out' | 'late'>('all');
  const [logDateFilter, setLogDateFilter] = useState('');

  // Edit Employee Modal
  const [editingEmployee, setEditingEmployee] = useState<EmployeeRecord | null>(null);
  const [empForm, setEmpForm] = useState({
    displayName: '',
    employeeCode: '',
    department: '',
    jobTitle: '',
    shiftStart: '09:00',
  });
  const [savingEmp, setSavingEmp] = useState(false);

  // Edit Log Modal
  const [editingLog, setEditingLog] = useState<TimeLogRecord | null>(null);
  const [logForm, setLogForm] = useState({
    pcDateKey: '',
    pcTimeInDisplay: '',
    pcTimeOutDisplay: '',
    durationMinutes: 0,
    punctuality: 'on_time' as 'on_time' | 'late',
    status: 'clocked_out' as 'clocked_in' | 'clocked_out',
    notes: '',
  });
  const [savingLog, setSavingLog] = useState(false);

  // Add Time Entry Modal
  const [creatingLog, setCreatingLog] = useState(false);
  const [createLogForm, setCreateLogForm] = useState({
    employeeUid: '',
    pcDateKey: '',
    pcTimeInDisplay: '09:00:00 AM',
    pcTimeOutDisplay: '05:00:00 PM',
    durationMinutes: 480,
    punctuality: 'on_time' as 'on_time' | 'late',
    notes: '',
  });
  const [savingNewLog, setSavingNewLog] = useState(false);

  // Confirm Delete Log Modal
  const [deletingLog, setDeletingLog] = useState<TimeLogRecord | null>(null);
  const [deletingInProgress, setDeletingInProgress] = useState(false);

  // Pre-Register Employee Form
  const [editingInviteId, setEditingInviteId] = useState<string | null>(null);
  const [inviteForm, setInviteForm] = useState({
    email: '',
    displayName: '',
    employeeCode: '',
    department: 'Operations',
    jobTitle: 'Staff Member',
    shiftStart: officeSettings.defaultShiftStart,
  });
  const [savingInvite, setSavingInvite] = useState(false);

  // Office Settings Form
  const [settingsForm, setSettingsForm] = useState({
    officeName: officeSettings.officeName,
    defaultShiftStart: officeSettings.defaultShiftStart,
    graceMinutes: officeSettings.graceMinutes,
  });
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    setSettingsForm({
      officeName: officeSettings.officeName,
      defaultShiftStart: officeSettings.defaultShiftStart,
      graceMinutes: officeSettings.graceMinutes,
    });
  }, [officeSettings]);

  // Real-time stream of ALL employees (client-sorted so no docs are filtered by index)
  useEffect(() => {
    const unsubscribe = onSnapshot(
      collection(db, 'employees'),
      (snapshot) => {
        setEmployees(sortEmployees(snapshot.docs.map((d) => d.data() as EmployeeRecord)));
        setLoadingEmployees(false);
      },
      (error) => {
        setLoadingEmployees(false);
        handleFirestoreError(error, OperationType.LIST, 'employees');
      }
    );
    return () => unsubscribe();
  }, []);

  // Real-time stream of ALL time logs
  useEffect(() => {
    const logsQuery = query(
      collection(db, 'time_logs'),
      orderBy('pcTimeInMs', 'desc'),
      limit(500)
    );
    const unsubscribe = onSnapshot(
      logsQuery,
      (snapshot) => {
        setLogs(
          snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<TimeLogRecord, 'id'>),
          }))
        );
        setLoadingLogs(false);
      },
      (error) => {
        setLoadingLogs(false);
        handleFirestoreError(error, OperationType.LIST, 'time_logs');
      }
    );
    return () => unsubscribe();
  }, []);

  // Real-time stream of pre-registered employee invites
  useEffect(() => {
    const invQuery = query(collection(db, 'employee_invites'), limit(200));
    const unsubscribe = onSnapshot(
      invQuery,
      (snapshot) => {
        setInvites(
          sortEmployeeInvites(
            snapshot.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<EmployeeInviteRecord, 'id'>),
            }))
          )
        );
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'employee_invites');
      }
    );
    return () => unsubscribe();
  }, []);

  // Real-time stream of Absent / On Leave overrides
  useEffect(() => {
    const statusQuery = query(
      collection(db, 'attendance_statuses'),
      orderBy('updatedAt', 'desc'),
      limit(500)
    );
    const unsubscribe = onSnapshot(
      statusQuery,
      (snapshot) => {
        setAttendanceStatuses(
          snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AttendanceStatusRecord, 'id'>),
          }))
        );
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'attendance_statuses');
      }
    );
    return () => unsubscribe();
  }, []);

  // Real-time stream of ALL employee payslips
  useEffect(() => {
    const payslipsQuery = query(
      collection(db, 'payslips'),
      orderBy('payDate', 'desc'),
      limit(300)
    );
    const unsubscribe = onSnapshot(
      payslipsQuery,
      (snapshot) => {
        setPayslips(
          snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<PayslipRecord, 'id'>),
          }))
        );
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'payslips');
      }
    );
    return () => unsubscribe();
  }, []);

  // Real-time stream of non-Gmail staff login accounts across ALL admins
  useEffect(() => {
    const unsubscribe = onSnapshot(
      collection(db, 'staff_accounts'),
      (snapshot) => {
        const nextAccounts = sortStaffAccounts(
          snapshot.docs.map((d) => d.data() as StaffAccountRecord)
        );
        const nextSet = new Set(nextAccounts.map((acc) => acc.username));

        if (!initialStaffLoadedRef.current) {
          initialStaffLoadedRef.current = true;
          knownStaffUsernamesRef.current = nextSet;
        } else {
          const addedByOtherAdmin = nextAccounts.filter(
            (acc) =>
              !knownStaffUsernamesRef.current.has(acc.username) && acc.createdBy !== adminUid
          );
          knownStaffUsernamesRef.current = nextSet;
          if (addedByOtherAdmin.length > 0) {
            const labels = addedByOtherAdmin
              .slice(0, 3)
              .map((a) => `${a.displayName} (@${a.username})`)
              .join(', ');
            setBannerMessage({
              type: 'success',
              text: `Synced ${addedByOtherAdmin.length} new employee account${
                addedByOtherAdmin.length === 1 ? '' : 's'
              } created by another Admin: ${labels}${addedByOtherAdmin.length > 3 ? '…' : ''}.`,
            });
          }
        }

        setStaffAccounts(nextAccounts);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'staff_accounts');
      }
    );
    return () => unsubscribe();
  }, [adminUid]);

  // Real-time stream of employee forgot-password requests
  useEffect(() => {
    const resetQuery = query(collection(db, 'password_reset_requests'), limit(100));
    const unsubscribe = onSnapshot(
      resetQuery,
      (snapshot) => {
        setPasswordResetRequests(
          snapshot.docs
            .map((d) => ({
              id: d.id,
              ...(d.data() as Omit<PasswordResetRequestRecord, 'id'>),
            }))
            .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
        );
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'password_reset_requests');
      }
    );
    return () => unsubscribe();
  }, []);

  const handleSyncAccounts = useCallback(
    async (silent = false) => {
      setSyncingAccounts(true);
      try {
        const res = await adminSyncAccountsFromServer();
        const prevSet = knownStaffUsernamesRef.current;
        const addedByOtherAdmin = initialStaffLoadedRef.current
          ? res.staffAccounts.filter(
              (acc) => !prevSet.has(acc.username) && acc.createdBy !== adminUid
            )
          : [];
        knownStaffUsernamesRef.current = new Set(res.staffAccounts.map((a) => a.username));
        initialStaffLoadedRef.current = true;

        setStaffAccounts(res.staffAccounts);
        setEmployees(res.employees);
        setInvites(res.invites);
        setPasswordResetRequests(res.passwordResetRequests);

        if (!silent) {
          setBannerMessage({
            type: 'success',
            text: `Synced ${res.staffAccounts.length} employee account${
              res.staffAccounts.length === 1 ? '' : 's'
            } and ${res.employees.length} roster profile${
              res.employees.length === 1 ? '' : 's'
            } from server${res.repairedCount > 0 ? ` (${res.repairedCount} profile synced)` : ''}.`,
          });
        } else if (addedByOtherAdmin.length > 0) {
          const labels = addedByOtherAdmin
            .slice(0, 3)
            .map((a) => `${a.displayName} (@${a.username})`)
            .join(', ');
          setBannerMessage({
            type: 'success',
            text: `Synced ${addedByOtherAdmin.length} new employee account${
              addedByOtherAdmin.length === 1 ? '' : 's'
            } created by another Admin: ${labels}${addedByOtherAdmin.length > 3 ? '…' : ''}.`,
          });
        }
      } catch (error) {
        if (!silent) {
          setBannerMessage({
            type: 'error',
            text: error instanceof Error ? error.message : 'Unable to sync accounts from server.',
          });
        }
      } finally {
        setSyncingAccounts(false);
      }
    },
    [adminUid]
  );

  // Pull fresh accounts from server when returning to browser tab or switching to account-related views
  useEffect(() => {
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void handleSyncAccounts(true);
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [handleSyncAccounts]);

  useEffect(() => {
    if (
      activeTab === 'accounts' ||
      activeTab === 'dashboard' ||
      activeTab === 'live' ||
      activeTab === 'settings'
    ) {
      void handleSyncAccounts(true);
    }
  }, [activeTab, handleSyncAccounts]);

  // Real-time stream of ALL employee overtime requests (Admin approval queue)
  useEffect(() => {
    const otQuery = query(
      collection(db, 'overtime_requests'),
      orderBy('createdAt', 'desc'),
      limit(300)
    );
    const unsubscribe = onSnapshot(
      otQuery,
      (snapshot) => {
        setOvertimeRequests(
          snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<OvertimeRequestRecord, 'id'>),
          }))
        );
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'overtime_requests');
      }
    );
    return () => unsubscribe();
  }, []);

  // Real-time stream of ALL employee time entry & correction requests
  useEffect(() => {
    const tcrQuery = query(
      collection(db, 'time_correction_requests'),
      orderBy('createdAt', 'desc'),
      limit(300)
    );
    const unsubscribe = onSnapshot(
      tcrQuery,
      (snapshot) => {
        setTimeCorrectionRequests(
          snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<TimeCorrectionRequestRecord, 'id'>),
          }))
        );
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'time_correction_requests');
      }
    );
    return () => unsubscribe();
  }, []);

  // Real-time stream of immutable system activity logs
  useEffect(() => {
    const actQuery = query(
      collection(db, 'activity_logs'),
      orderBy('createdAt', 'desc'),
      limit(400)
    );
    const unsubscribe = onSnapshot(
      actQuery,
      (snapshot) => {
        setActivityLogs(
          snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ActivityLogRecord, 'id'>),
          }))
        );
        setLoadingActivity(false);
      },
      (error) => {
        setLoadingActivity(false);
        handleFirestoreError(error, OperationType.LIST, 'activity_logs');
      }
    );
    return () => unsubscribe();
  }, []);

  const sharedOrigin = window.location.origin.replace('://ais-dev-', '://ais-pre-');
  const employeePortalUrl = `${sharedOrigin}/#MyShift_GHS`;

  const handleCopyEmployeeLink = async () => {
    try {
      await navigator.clipboard.writeText(employeePortalUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setBannerMessage({
        type: 'error',
        text: `Copy failed. Share this URL directly: ${employeePortalUrl}`,
      });
    }
  };

  const pendingResetRequests = useMemo(
    () => passwordResetRequests.filter((r) => r.status === 'pending'),
    [passwordResetRequests]
  );

  const pendingOvertimeRequests = useMemo(
    () => overtimeRequests.filter((r) => r.status === 'pending'),
    [overtimeRequests]
  );

  const pendingCorrectionRequests = useMemo(
    () => timeCorrectionRequests.filter((r) => r.status === 'pending'),
    [timeCorrectionRequests]
  );

  // Live KPI metrics
  const kpis = useMemo(() => {
    const clockedInCount = employees.filter((e) => e.currentStatus === 'clocked_in').length;
    const todayKey = pcClock.dateKey;
    const todayLogs = logs.filter((l) => l.pcDateKey === todayKey);

    let todayMinutes = 0;
    let lateCount = 0;
    let onTimeCount = 0;

    for (const log of todayLogs) {
      todayMinutes +=
        log.status === 'clocked_in'
          ? Math.max(0, Math.round((pcClock.epochMs - log.pcTimeInMs) / 60000))
          : log.durationMinutes;
      if (log.punctuality === 'late') lateCount += 1;
      else onTimeCount += 1;
    }

    const totalTodayPunches = onTimeCount + lateCount;
    const onTimeRate =
      totalTodayPunches === 0 ? '—' : `${Math.round((onTimeCount / totalTodayPunches) * 100)}%`;

    return {
      clockedInCount,
      totalEmployees: employees.length,
      todayHours: formatDurationMinutes(todayMinutes),
      onTimeRate,
      lateCount,
    };
  }, [employees, logs, pcClock.dateKey, pcClock.epochMs]);

  const activeLogByEmpId = useMemo(() => {
    const map = new Map<string, TimeLogRecord>();
    for (const log of logs) {
      if (log.status === 'clocked_in') {
        map.set(log.employeeUid, log);
      }
    }
    return map;
  }, [logs]);

  const filteredEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return employees.filter((emp) => {
      if (empStatusFilter !== 'all' && emp.currentStatus !== empStatusFilter) return false;
      if (q) {
        const text =
          `${emp.displayName} ${emp.email} ${emp.employeeCode} ${emp.department} ${emp.jobTitle} ${emp.lastLocationLabel || ''}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
  }, [employees, empSearch, empStatusFilter]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((log) => {
      if (logEmployeeFilter !== 'all' && log.employeeUid !== logEmployeeFilter) return false;
      if (logDateFilter && log.pcDateKey !== logDateFilter) return false;
      if (logStatusFilter === 'clocked_in' && log.status !== 'clocked_in') return false;
      if (logStatusFilter === 'clocked_out' && log.status !== 'clocked_out') return false;
      if (logStatusFilter === 'late' && log.punctuality !== 'late') return false;
      if (q) {
        const text =
          `${log.employeeName} ${log.employeeCode} ${log.employeeEmail} ${log.department} ${log.locationInLabel || ''} ${log.locationOutLabel || ''} ${log.notes} ${log.pcDateKey}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
  }, [logs, logSearch, logEmployeeFilter, logDateFilter, logStatusFilter]);

  const openEditEmployee = (emp: EmployeeRecord) => {
    setEditingEmployee(emp);
    setEmpForm({
      displayName: emp.displayName,
      employeeCode: emp.employeeCode,
      department: emp.department,
      jobTitle: emp.jobTitle,
      shiftStart: emp.shiftStart,
    });
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmployee) return;
    setSavingEmp(true);
    try {
      await adminUpdateEmployeeProfile(editingEmployee.uid, empForm);
      setEditingEmployee(null);
      setBannerMessage({
        type: 'success',
        text: `Updated profile for ${empForm.displayName}.`,
      });
    } catch (error) {
      setBannerMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to update employee.',
      });
    } finally {
      setSavingEmp(false);
    }
  };

  const handleForceOut = async (emp: EmployeeRecord) => {
    try {
      const activeLog = activeLogByEmpId.get(emp.uid);
      await adminForceClockOut(emp, activeLog);
      setBannerMessage({
        type: 'success',
        text: `${emp.displayName} has been clocked out at ${pcClock.timeDisplay}.`,
      });
    } catch (error) {
      setBannerMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to clock out employee.',
      });
    }
  };

  const openEditLog = (log: TimeLogRecord) => {
    setEditingLog(log);
    setLogForm({
      pcDateKey: log.pcDateKey,
      pcTimeInDisplay: log.pcTimeInDisplay,
      pcTimeOutDisplay: log.pcTimeOutDisplay,
      durationMinutes: log.durationMinutes,
      punctuality: log.punctuality,
      status: log.status,
      notes: log.notes,
    });
  };

  const handleEditLogTimeChange = (field: 'pcTimeInDisplay' | 'pcTimeOutDisplay', value: string) => {
    setLogForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'pcTimeOutDisplay' && value.trim()) {
        next.status = 'clocked_out';
      }
      const computed = computeDurationFromDisplays(next.pcTimeInDisplay, next.pcTimeOutDisplay);
      if (computed !== null) {
        next.durationMinutes = computed;
      }
      return next;
    });
  };

  const handleSaveLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLog) return;
    setSavingLog(true);
    try {
      const emp = employees.find((item) => item.uid === editingLog.employeeUid);
      await adminUpdateTimeLog(editingLog, logForm, emp);
      setEditingLog(null);
      setBannerMessage({
        type: 'success',
        text: `Updated time entry for ${editingLog.employeeName} (${logForm.pcDateKey}).`,
      });
    } catch (error) {
      setBannerMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to update time log.',
      });
    } finally {
      setSavingLog(false);
    }
  };

  const openCreateLogModal = () => {
    setCreateLogForm({
      employeeUid: employees[0]?.uid || '',
      pcDateKey: pcClock.dateKey,
      pcTimeInDisplay: '09:00:00 AM',
      pcTimeOutDisplay: '05:00:00 PM',
      durationMinutes: 480,
      punctuality: 'on_time',
      notes: '',
    });
    setCreatingLog(true);
  };

  const handleCreateLogTimeChange = (field: 'pcTimeInDisplay' | 'pcTimeOutDisplay', value: string) => {
    setCreateLogForm((prev) => {
      const next = { ...prev, [field]: value };
      const computed = computeDurationFromDisplays(next.pcTimeInDisplay, next.pcTimeOutDisplay);
      if (computed !== null) {
        next.durationMinutes = computed;
      }
      return next;
    });
  };

  const handleCreateLogSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmp = employees.find((item) => item.uid === createLogForm.employeeUid);
    if (!targetEmp) {
      setBannerMessage({ type: 'error', text: 'Please select an employee.' });
      return;
    }
    setSavingNewLog(true);
    try {
      await adminCreateTimeLog(targetEmp, {
        pcDateKey: createLogForm.pcDateKey,
        pcTimeInDisplay: createLogForm.pcTimeInDisplay,
        pcTimeOutDisplay: createLogForm.pcTimeOutDisplay,
        durationMinutes: createLogForm.durationMinutes,
        punctuality: createLogForm.punctuality,
        notes: createLogForm.notes,
      });
      setCreatingLog(false);
      setBannerMessage({
        type: 'success',
        text: `Added time entry for ${targetEmp.displayName} (${createLogForm.pcDateKey}).`,
      });
    } catch (error) {
      setBannerMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to add time entry.',
      });
    } finally {
      setSavingNewLog(false);
    }
  };

  const handleConfirmDeleteLog = async () => {
    if (!deletingLog) return;
    setDeletingInProgress(true);
    try {
      const emp = employees.find((e) => e.uid === deletingLog.employeeUid);
      await adminDeleteTimeLog(deletingLog, emp);
      setDeletingLog(null);
      setBannerMessage({
        type: 'success',
        text: 'Attendance log removed.',
      });
    } catch (error) {
      setBannerMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to remove log.',
      });
    } finally {
      setDeletingInProgress(false);
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingInvite(true);
    try {
      if (editingInviteId) {
        await adminUpdateEmployeeInvite(editingInviteId, inviteForm);
        setEditingInviteId(null);
        setBannerMessage({
          type: 'success',
          text: `Updated pre-registered profile for ${inviteForm.displayName}.`,
        });
      } else {
        await adminCreateEmployeeInvite(adminUid, inviteForm);
        setBannerMessage({
          type: 'success',
          text: 'Employee pre-registered. Their profile will apply automatically on sign-in.',
        });
      }
      setInviteForm({
        email: '',
        displayName: '',
        employeeCode: '',
        department: 'Operations',
        jobTitle: 'Staff Member',
        shiftStart: officeSettings.defaultShiftStart,
      });
    } catch (error) {
      setBannerMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to save employee directory record.',
      });
    } finally {
      setSavingInvite(false);
    }
  };

  const handleEditInvite = (inv: EmployeeInviteRecord) => {
    setEditingInviteId(inv.id);
    setInviteForm({
      email: inv.email,
      displayName: inv.displayName,
      employeeCode: inv.employeeCode,
      department: inv.department,
      jobTitle: inv.jobTitle,
      shiftStart: inv.shiftStart,
    });
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await adminSaveOfficeSettings(adminUid, settingsForm);
      setBannerMessage({
        type: 'success',
        text: 'Office schedule settings saved.',
      });
    } catch (error) {
      setBannerMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to save settings.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  if (activeTab === 'my_clock') {
    return (
      <div key="admin-my-clock" className="animate-ghs-panel">
        <EmployeePortal
          initialEmployee={adminEmployee}
          officeSettings={officeSettings}
          activeTab={adminEmployeeTab}
          onChangeTab={setAdminEmployeeTab}
        />
      </div>
    );
  }

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-8 space-y-6">
      {/* Contextual Breadcrumb & Shareable Employee Web Link */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {officeSettings.officeName} <span aria-hidden="true">/</span> Admin Console
          </p>
          <h1
            key={`admin-heading-${activeTab}`}
            className="mt-1 text-2xl font-bold tracking-tight text-slate-900 animate-ghs-panel"
          >
            {activeTab === 'dashboard' && 'Attendance Overview Dashboard'}
            {activeTab === 'live' && 'Live Office Attendance'}
            {activeTab === 'logs' && 'Employee Time Logs'}
            {activeTab === 'corrections' && 'Time Entry & Correction Approvals'}
            {activeTab === 'overtime' && 'Overtime Requests & Approvals'}
            {activeTab === 'activity' && 'System Activity Logs'}
            {activeTab === 'payslips' && 'Employee Payslips'}
            {activeTab === 'accounts' && 'Employee Accounts'}
            {activeTab === 'settings' && 'Staff Directory & Office Settings'}
          </h1>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Admin PC Clock: {pcClock.timeDisplay} · {pcClock.dateDisplay}
          </p>
        </div>

        {/* Shareable Web Link Strip */}
        <div className="flex flex-col items-start sm:items-end gap-1">
          <div className="flex items-center gap-2.5 bg-white/92 backdrop-blur-md border border-slate-200 rounded-lg px-3.5 py-2">
            <span className="text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
              Web Link:
            </span>
            <a
              href={employeePortalUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={employeePortalUrl}
              className="text-xs font-semibold text-[#1577C8] hover:underline shrink-0 whitespace-nowrap"
            >
              MyShift_GHS
            </a>
            <button
              type="button"
              onClick={handleCopyEmployeeLink}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Link
                </>
              )}
            </button>
          </div>
          <p className="text-xs text-slate-500">
            {window.location.hostname.endsWith('.run.app')
              ? 'Click Share in AI Studio before sending this link so other users can open it.'
              : 'Share this MyShift_GHS link with employees on office PCs or laptops.'}
          </p>
        </div>
      </div>

      {bannerMessage && (
        <div
          role="status"
          className={`flex items-center justify-between gap-4 px-4 py-3 text-xs rounded-lg border animate-ghs-panel ${
            bannerMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{bannerMessage.text}</span>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            aria-label="Dismiss notification"
            className="text-current opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {pendingResetRequests.length > 0 && (
        <div
          role="status"
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 text-xs rounded-lg border bg-amber-50 border-amber-200 text-amber-900 animate-ghs-panel"
        >
          <div className="flex items-center gap-2.5">
            <KeyRound className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              <strong>
                {pendingResetRequests.length} pending password reset request
                {pendingResetRequests.length === 1 ? '' : 's'}
              </strong>{' '}
              ({pendingResetRequests.map((r) => `@${r.username}`).slice(0, 3).join(', ')}
              {pendingResetRequests.length > 3 ? '…' : ''}). Set a new password so you can inform
              the employee.
            </span>
          </div>
          {activeTab !== 'accounts' && (
            <button
              type="button"
              onClick={() => onChangeTab('accounts')}
              className="px-3 py-1.5 text-xs font-semibold text-amber-950 bg-amber-200/80 hover:bg-amber-300/80 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Review in Accounts
            </button>
          )}
        </div>
      )}

      {pendingOvertimeRequests.length > 0 && activeTab !== 'overtime' && (
        <div
          role="status"
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 text-xs rounded-lg border bg-sky-50 border-sky-200 text-sky-950 animate-ghs-panel"
        >
          <div className="flex items-center gap-2.5">
            <Clock className="w-4 h-4 text-[#1577C8] shrink-0" />
            <span>
              <strong>
                {pendingOvertimeRequests.length} pending overtime request
                {pendingOvertimeRequests.length === 1 ? '' : 's'}
              </strong>{' '}
              awaiting Admin approval (
              {pendingOvertimeRequests
                .map((r) => r.employeeName)
                .slice(0, 3)
                .join(', ')}
              {pendingOvertimeRequests.length > 3 ? '…' : ''}).
            </span>
          </div>
          <button
            type="button"
            onClick={() => onChangeTab('overtime')}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-[#1577C8] hover:bg-slate-900 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Review Overtime
          </button>
        </div>
      )}

      {pendingCorrectionRequests.length > 0 && activeTab !== 'corrections' && (
        <div
          role="status"
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 text-xs rounded-lg border bg-emerald-50 border-emerald-200 text-emerald-950 animate-ghs-panel"
        >
          <div className="flex items-center gap-2.5">
            <Clock className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              <strong>
                {pendingCorrectionRequests.length} pending time entry / correction request
                {pendingCorrectionRequests.length === 1 ? '' : 's'}
              </strong>{' '}
              awaiting Admin approval (
              {pendingCorrectionRequests
                .map((r) => r.employeeName)
                .slice(0, 3)
                .join(', ')}
              {pendingCorrectionRequests.length > 3 ? '…' : ''}).
            </span>
          </div>
          <button
            type="button"
            onClick={() => onChangeTab('corrections')}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Review Corrections
          </button>
        </div>
      )}

      {/* 4-Column Office KPI Strip (shown on Live, Logs, Settings) */}
      {(activeTab === 'live' || activeTab === 'logs' || activeTab === 'settings') && (
        <section
          key={`admin-kpis-${activeTab}`}
          aria-label="Office Attendance Summary"
          className="grid grid-cols-2 lg:grid-cols-4 gap-4"
        >
          <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-1">
            <p className="text-xs font-medium text-slate-500">Clocked In Now</p>
            <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900">
              {kpis.clockedInCount}{' '}
              <span className="text-sm font-normal text-slate-400">/ {kpis.totalEmployees}</span>
            </p>
          </div>
          <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-2">
            <p className="text-xs font-medium text-slate-500">Office Hours Today</p>
            <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900">
              {kpis.todayHours}
            </p>
          </div>
          <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-3">
            <p className="text-xs font-medium text-slate-500">On-Time Rate Today</p>
            <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900">
              {kpis.onTimeRate}
            </p>
          </div>
          <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-4">
            <p className="text-xs font-medium text-slate-500">Late Arrivals Today</p>
            <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900">
              {kpis.lateCount}
            </p>
          </div>
        </section>
      )}

      {/* VIEW 0: ATTENDANCE DASHBOARD */}
      {activeTab === 'dashboard' && (
        <div key="admin-tab-dashboard" className="animate-ghs-panel">
          <AttendanceDashboard
            adminUid={adminUid}
            employees={employees}
            logs={logs}
            attendanceStatuses={attendanceStatuses}
            overtimeRequests={overtimeRequests}
            payslips={payslips}
            todayDateKey={pcClock.dateKey}
            nowEpochMs={pcClock.epochMs}
            loadingEmployees={loadingEmployees}
            onNotify={setBannerMessage}
            onEditTimeEntry={openEditLog}
          />
        </div>
      )}

      {/* VIEW 1: LIVE ATTENDANCE BOARD */}
      {activeTab === 'live' && (
        <div key="admin-tab-live" className="space-y-6 animate-ghs-panel">
          {showLocationMap && (
            <div className="animate-ghs-panel">
              <LocationMapView
                employees={filteredEmployees}
                focusedUid={focusedMapUid}
                onFocusEmployee={setFocusedMapUid}
              />
            </div>
          )}

          <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Real-Time Employee Roster
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Automatically synced whenever an employee times in or out with location
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={empSearch}
                    onChange={(e) => setEmpSearch(e.target.value)}
                    placeholder="Filter name, dept, location..."
                    aria-label="Search employees"
                    className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {(
                    [
                      { id: 'all', label: 'All Staff' },
                      { id: 'clocked_in', label: 'Clocked In' },
                      { id: 'clocked_out', label: 'Clocked Out' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setEmpStatusFilter(tab.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        empStatusFilter === tab.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setShowLocationMap((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  {showLocationMap ? 'Hide Map' : 'Show Map'}
                </button>
              </div>
            </div>

            {loadingEmployees ? (
              <div className="p-6 space-y-3" aria-busy="true">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-11 bg-slate-100 rounded-md animate-pulse" />
                ))}
              </div>
            ) : filteredEmployees.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <Users className="w-8 h-8 text-slate-300 mx-auto mb-3" />
                <p className="text-sm font-medium text-slate-900">No employees found</p>
                <p className="text-xs text-slate-500 mt-1">
                  Create employee username &amp; password accounts (no email required) in the
                  Accounts tab.
                </p>
                <button
                  type="button"
                  onClick={() => onChangeTab('accounts')}
                  className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Create Employee Account
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-6 whitespace-nowrap">Employee</th>
                      <th className="py-3 px-4 whitespace-nowrap">Code</th>
                      <th className="py-3 px-4 whitespace-nowrap">Department</th>
                      <th className="py-3 px-4 whitespace-nowrap">Shift</th>
                      <th className="py-3 px-4 whitespace-nowrap">Live Status</th>
                      <th className="py-3 px-4 whitespace-nowrap">Latest PC In</th>
                      <th className="py-3 px-4 whitespace-nowrap">Latest PC Out</th>
                      <th className="py-3 px-4 whitespace-nowrap">Synced Location</th>
                      <th className="py-3 px-4 whitespace-nowrap text-right">Active Elapsed</th>
                      <th className="py-3 px-6 whitespace-nowrap text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredEmployees.map((emp) => {
                      const isClockedIn = emp.currentStatus === 'clocked_in';
                      const activeLog = activeLogByEmpId.get(emp.uid);
                      const hasLoc =
                        emp.hasLastLocation &&
                        typeof emp.lastLocationLat === 'number' &&
                        typeof emp.lastLocationLng === 'number';
                      return (
                        <tr key={emp.uid} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 px-6">
                            <div className="text-sm font-medium text-slate-900">{emp.displayName}</div>
                            <div className="text-xs text-slate-500">
                              {emp.username ? `@${emp.username} · Staff Login` : emp.email}
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                            {emp.employeeCode}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                            {emp.department}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                            {emp.shiftStart}
                          </td>
                          <td className="py-3 px-4 text-xs whitespace-nowrap">
                            {isClockedIn ? (
                              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                Clocked In
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-slate-500">
                                <Clock className="w-3.5 h-3.5 shrink-0" />
                                Clocked Out
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-800 whitespace-nowrap">
                            {emp.lastClockInPcDisplay || '—'}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                            {isClockedIn ? 'Active' : emp.lastClockOutPcDisplay || '—'}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 max-w-[220px]">
                            {hasLoc ? (
                              <div className="min-w-0">
                                <a
                                  href={formatMapsHref(emp.lastLocationLat!, emp.lastLocationLng!)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={
                                    emp.lastLocationLabel ||
                                    `${emp.lastLocationLat}, ${emp.lastLocationLng}`
                                  }
                                  className="text-slate-800 hover:text-slate-950 underline underline-offset-2 block truncate"
                                >
                                  {emp.lastLocationLabel ||
                                    `${emp.lastLocationLat!.toFixed(4)}, ${emp.lastLocationLng!.toFixed(4)}`}
                                </a>
                                <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400">
                                  {emp.lastLocationAccuracyM ? (
                                    <span>±{emp.lastLocationAccuracyM}m</span>
                                  ) : null}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setShowLocationMap(true);
                                      setFocusedMapUid(emp.uid);
                                    }}
                                    className="font-sans text-slate-600 hover:text-slate-900 underline underline-offset-2"
                                  >
                                    Locate
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400">
                                {emp.lastLocationLabel || '—'}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-900 text-right whitespace-nowrap">
                            {isClockedIn && activeLog
                              ? formatLiveElapsed(activeLog.pcTimeInMs, pcClock.epochMs)
                              : '—'}
                          </td>
                          <td className="py-3 px-6 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-3">
                              {isClockedIn && activeLog && (
                                <button
                                  type="button"
                                  onClick={() => openEditLog(activeLog)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1577C8] hover:text-slate-900 cursor-pointer"
                                >
                                  <Clock className="w-3.5 h-3.5" />
                                  Edit Time
                                </button>
                              )}
                              {isClockedIn && (
                                <button
                                  type="button"
                                  onClick={() => handleForceOut(emp)}
                                  className="text-xs font-medium text-red-700 hover:text-red-800 underline underline-offset-2 cursor-pointer"
                                >
                                  Force Out
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditEmployee(emp)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Edit
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* VIEW 2: ALL TIME LOGS */}
      {activeTab === 'logs' && (
        <section
          key="admin-tab-logs"
          className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden animate-ghs-panel"
        >
          <div className="px-6 py-4 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">All Employee Time Logs</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Complete PC-timestamped punch ledger across all office employees
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Search employee or note..."
                  aria-label="Search time logs"
                  className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>

              <select
                value={logEmployeeFilter}
                onChange={(e) => setLogEmployeeFilter(e.target.value)}
                aria-label="Filter by employee"
                className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:bg-white focus:border-slate-900"
              >
                <option value="all">All Employees</option>
                {employees.map((emp) => (
                  <option key={emp.uid} value={emp.uid}>
                    {emp.displayName} ({emp.employeeCode})
                  </option>
                ))}
              </select>

              <input
                type="date"
                value={logDateFilter}
                onChange={(e) => setLogDateFilter(e.target.value)}
                aria-label="Filter by date"
                className="px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:bg-white focus:border-slate-900"
              />

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'clocked_in', label: 'Active' },
                    { id: 'clocked_out', label: 'Completed' },
                    { id: 'late', label: 'Late' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLogStatusFilter(tab.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      logStatusFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={openCreateLogModal}
                disabled={employees.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Time Entry
              </button>

              <button
                type="button"
                onClick={() => exportLogsToCsv(filteredLogs)}
                disabled={filteredLogs.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>

              <button
                type="button"
                onClick={() => setShowExportSalaryModal(true)}
                disabled={employees.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Export Attendance &amp; Salary CSV
              </button>
            </div>
          </div>

          {loadingLogs ? (
            <div className="p-6 space-y-3" aria-busy="true">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-10 bg-slate-100 rounded-md animate-pulse" />
              ))}
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <Clock className="w-8 h-8 text-slate-300 mx-auto mb-3" />
              <p className="text-sm font-medium text-slate-900">No time logs match your filter</p>
              <p className="text-xs text-slate-500 mt-1">
                Logs will appear here in real time as employees punch in and out.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-6 whitespace-nowrap">Date</th>
                    <th className="py-3 px-4 whitespace-nowrap">Employee</th>
                    <th className="py-3 px-4 whitespace-nowrap">Dept</th>
                    <th className="py-3 px-4 whitespace-nowrap">PC Time In</th>
                    <th className="py-3 px-4 whitespace-nowrap">Location In</th>
                    <th className="py-3 px-4 whitespace-nowrap">PC Time Out</th>
                    <th className="py-3 px-4 whitespace-nowrap">Location Out</th>
                    <th className="py-3 px-4 whitespace-nowrap text-right">Duration</th>
                    <th className="py-3 px-4 whitespace-nowrap">Punctuality</th>
                    <th className="py-3 px-4 whitespace-nowrap">PC Timezone</th>
                    <th className="py-3 px-4 whitespace-nowrap">Note</th>
                    <th className="py-3 px-6 whitespace-nowrap text-right">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredLogs.map((log) => {
                    const isActive = log.status === 'clocked_in';
                    const liveMins = isActive
                      ? Math.max(0, Math.round((pcClock.epochMs - log.pcTimeInMs) / 60000))
                      : log.durationMinutes;

                    return (
                      <tr key={log.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-6 font-mono tabular-nums text-xs text-slate-900 whitespace-nowrap">
                          {log.pcDateKey}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="text-xs font-semibold text-slate-900">
                            {log.employeeName}
                          </div>
                          <div className="text-xs text-slate-500 font-mono">{log.employeeCode}</div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {log.department}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-900 whitespace-nowrap">
                          {log.pcTimeInDisplay}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 max-w-[200px]">
                          {log.hasLocationIn &&
                          log.locationInLat !== undefined &&
                          log.locationInLng !== undefined ? (
                            <div className="min-w-0">
                              <a
                                href={formatMapsHref(log.locationInLat, log.locationInLng)}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={
                                  log.locationInLabel ||
                                  `${log.locationInLat}, ${log.locationInLng}`
                                }
                                className="text-slate-800 hover:text-slate-950 underline underline-offset-2 block truncate"
                              >
                                {log.locationInLabel ||
                                  `${log.locationInLat.toFixed(4)}, ${log.locationInLng.toFixed(4)}`}
                              </a>
                              {log.locationInAccuracyM ? (
                                <div className="text-[11px] font-mono tabular-nums text-slate-400">
                                  ±{log.locationInAccuracyM}m
                                </div>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                          {isActive ? (
                            <span className="font-semibold text-emerald-700">Clocked In</span>
                          ) : (
                            log.pcTimeOutDisplay || '—'
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 max-w-[200px]">
                          {log.hasLocationOut &&
                          log.locationOutLat !== undefined &&
                          log.locationOutLng !== undefined ? (
                            <div className="min-w-0">
                              <a
                                href={formatMapsHref(log.locationOutLat, log.locationOutLng)}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={
                                  log.locationOutLabel ||
                                  `${log.locationOutLat}, ${log.locationOutLng}`
                                }
                                className="text-slate-800 hover:text-slate-950 underline underline-offset-2 block truncate"
                              >
                                {log.locationOutLabel ||
                                  `${log.locationOutLat.toFixed(4)}, ${log.locationOutLng.toFixed(4)}`}
                              </a>
                              {log.locationOutAccuracyM ? (
                                <div className="text-[11px] font-mono tabular-nums text-slate-400">
                                  ±{log.locationOutAccuracyM}m
                                </div>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-900 text-right whitespace-nowrap">
                          {formatDurationMinutes(liveMins)}
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          {log.punctuality === 'late' ? (
                            <span className="font-medium text-amber-700">Late</span>
                          ) : (
                            <span className="font-medium text-emerald-700">On Time</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 max-w-[170px] truncate">
                          {log.pcTimezone}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 max-w-[180px] truncate">
                          {log.notes || '—'}
                        </td>
                        <td className="py-3 px-6 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => openEditLog(log)}
                              aria-label={`Edit time entry for ${log.employeeName}`}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#1577C8] hover:text-slate-900 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              Edit Time
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingLog(log)}
                              aria-label={`Delete log for ${log.employeeName}`}
                              className="text-slate-400 hover:text-red-700 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* VIEW 2.3: TIME ENTRY & CORRECTION APPROVALS (ADMIN ONLY) */}
      {activeTab === 'corrections' && (
        <div key="admin-tab-corrections" className="animate-ghs-panel">
          <TimeCorrectionManager
            adminUid={adminUid}
            adminEmail={auth.currentUser?.email || adminEmployee.email}
            adminName={adminEmployee.displayName}
            officeSettings={officeSettings}
            employees={employees}
            requests={timeCorrectionRequests}
            onNotify={setBannerMessage}
          />
        </div>
      )}

      {/* VIEW 2.4: OVERTIME APPROVALS (ADMIN ONLY) */}
      {activeTab === 'overtime' && (
        <div key="admin-tab-overtime" className="animate-ghs-panel">
          <OvertimeManager
            adminUid={adminUid}
            adminEmail={auth.currentUser?.email || adminEmployee.email}
            adminName={adminEmployee.displayName}
            employees={employees}
            overtimeRequests={overtimeRequests}
            todayDateKey={pcClock.dateKey}
            onNotify={setBannerMessage}
          />
        </div>
      )}

      {/* VIEW 2.45: SYSTEM ACTIVITY LOGS */}
      {activeTab === 'activity' && (
        <div key="admin-tab-activity" className="animate-ghs-panel">
          <ActivityLogsView
            logs={activityLogs}
            loading={loadingActivity}
            isAdminView={true}
            title="Portal Activity Logs"
            subtitle="Complete audit trail of all Admin and Employee actions across attendance, corrections, overtime, payroll, and accounts"
          />
        </div>
      )}

      {/* VIEW 2.5: EMPLOYEE PAYSLIPS */}
      {activeTab === 'payslips' && (
        <div key="admin-tab-payslips" className="animate-ghs-panel">
          <PayslipsManager
            adminUid={adminUid}
            employees={employees}
            logs={logs}
            attendanceStatuses={attendanceStatuses}
            overtimeRequests={overtimeRequests}
            payslips={payslips}
            todayDateKey={pcClock.dateKey}
            nowEpochMs={pcClock.epochMs}
            onNotify={setBannerMessage}
          />
        </div>
      )}

      {/* VIEW 2.8: EMPLOYEE ACCOUNTS (ADMIN-CREATED, NO EMAIL REQUIRED) */}
      {activeTab === 'accounts' && (
        <div key="admin-tab-accounts" className="space-y-6 animate-ghs-panel">
          <StaffAccountsManager
            adminUid={adminUid}
            employees={employees}
            staffAccounts={staffAccounts}
            passwordResetRequests={passwordResetRequests}
            defaultShiftStart={officeSettings.defaultShiftStart}
            syncingAccounts={syncingAccounts}
            onSyncAccounts={() => handleSyncAccounts(false)}
            onNotify={setBannerMessage}
          />
        </div>
      )}

      {/* VIEW 3: DIRECTORY & SETTINGS */}
      {activeTab === 'settings' && (
        <div key="admin-tab-settings" className="space-y-6 animate-ghs-panel">
          <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Employee Accounts
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Create username &amp; password logins for employees or reset passwords from the
                dedicated Accounts tab ({staffAccounts.length} active/managed account
                {staffAccounts.length === 1 ? '' : 's'}).
              </p>
            </div>
            <button
              type="button"
              onClick={() => onChangeTab('accounts')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Open Employee Accounts
            </button>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Pre-Register Employee Directory */}
          <section className="lg:col-span-7 bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-slate-700" />
                Pre-Register Google Employee
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Assign department, employee code, and shift start for staff who sign in with Google
                Gmail.
              </p>
            </div>

            <form onSubmit={handleCreateInvite} className="p-6 border-b border-slate-200 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Work Google Email
                  </label>
                  <input
                    type="email"
                    required
                    value={inviteForm.email}
                    onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                    maxLength={BLUEPRINT_LIMITS.EMAIL_MAX}
                    placeholder="jane.doe@company.com"
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={inviteForm.displayName}
                    onChange={(e) =>
                      setInviteForm({ ...inviteForm, displayName: e.target.value })
                    }
                    maxLength={BLUEPRINT_LIMITS.DISPLAY_NAME_MAX}
                    placeholder="Jane Doe"
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Employee Code
                  </label>
                  <input
                    type="text"
                    required
                    value={inviteForm.employeeCode}
                    onChange={(e) =>
                      setInviteForm({ ...inviteForm, employeeCode: e.target.value })
                    }
                    maxLength={BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX}
                    placeholder="EMP-1024"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    required
                    value={inviteForm.department}
                    onChange={(e) =>
                      setInviteForm({ ...inviteForm, department: e.target.value })
                    }
                    maxLength={BLUEPRINT_LIMITS.DEPARTMENT_MAX}
                    placeholder="Operations"
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Job Title
                  </label>
                  <input
                    type="text"
                    required
                    value={inviteForm.jobTitle}
                    onChange={(e) => setInviteForm({ ...inviteForm, jobTitle: e.target.value })}
                    maxLength={BLUEPRINT_LIMITS.JOB_TITLE_MAX}
                    placeholder="Operations Coordinator"
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Shift Start (24h HH:MM)
                  </label>
                  <input
                    type="time"
                    required
                    value={inviteForm.shiftStart}
                    onChange={(e) =>
                      setInviteForm({ ...inviteForm, shiftStart: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center gap-3">
                <button
                  type="submit"
                  disabled={savingInvite}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {savingInvite
                    ? 'Saving...'
                    : editingInviteId
                      ? 'Save Directory Changes'
                      : 'Add to Directory'}
                </button>
                {editingInviteId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingInviteId(null);
                      setInviteForm({
                        email: '',
                        displayName: '',
                        employeeCode: '',
                        department: 'Operations',
                        jobTitle: 'Staff Member',
                        shiftStart: officeSettings.defaultShiftStart,
                      });
                    }}
                    className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>

            <div className="divide-y divide-slate-100">
              {invites.length === 0 ? (
                <p className="px-6 py-8 text-xs text-slate-500 text-center">
                  No pre-registered employee profiles yet. Any employee can still sign in directly
                  via the web link and will receive default office settings.
                </p>
              ) : (
                invites.map((inv) => (
                  <div
                    key={inv.id}
                    className="px-6 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/80"
                  >
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        {inv.displayName}{' '}
                        <span className="text-xs font-mono text-slate-500">
                          · {inv.employeeCode}
                        </span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {inv.email} · {inv.department} · Shift {inv.shiftStart}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleEditInvite(inv)}
                        aria-label={`Edit ${inv.email}`}
                        className="text-slate-500 hover:text-slate-900 p-1"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => adminDeleteEmployeeInvite(inv.id)}
                        aria-label={`Remove ${inv.email}`}
                        className="text-slate-400 hover:text-red-700 p-1"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Right: Office Settings */}
          <section className="lg:col-span-5 bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-6 space-y-6">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Office Schedule Settings</h2>
              <p className="text-xs text-slate-500 mt-1">
                Default schedule applied to new employees and late-arrival calculations.
              </p>
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Office Name
                </label>
                <input
                  type="text"
                  required
                  value={settingsForm.officeName}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, officeName: e.target.value })
                  }
                  maxLength={BLUEPRINT_LIMITS.OFFICE_NAME_MAX}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Default Shift Start
                  </label>
                  <input
                    type="time"
                    required
                    value={settingsForm.defaultShiftStart}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, defaultShiftStart: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Grace Period (Minutes)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={BLUEPRINT_LIMITS.GRACE_MINUTES_MAX}
                    required
                    value={settingsForm.graceMinutes}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        graceMinutes: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {savingSettings ? 'Saving Settings...' : 'Save Office Settings'}
              </button>
            </form>
          </section>
          </div>
        </div>
      )}

      {/* MODAL: Edit Employee Profile */}
      {editingEmployee && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-emp-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 animate-ghs-backdrop"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-lg animate-ghs-modal">
            <div className="flex items-center justify-between mb-4">
              <h3 id="edit-emp-title" className="text-base font-semibold text-slate-900">
                Edit Employee Profile
              </h3>
              <button
                type="button"
                onClick={() => setEditingEmployee(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEmployee} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={empForm.displayName}
                  onChange={(e) => setEmpForm({ ...empForm, displayName: e.target.value })}
                  maxLength={BLUEPRINT_LIMITS.DISPLAY_NAME_MAX}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Employee Code
                  </label>
                  <input
                    type="text"
                    required
                    value={empForm.employeeCode}
                    onChange={(e) => setEmpForm({ ...empForm, employeeCode: e.target.value })}
                    maxLength={BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX}
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Shift Start
                  </label>
                  <input
                    type="time"
                    required
                    value={empForm.shiftStart}
                    onChange={(e) => setEmpForm({ ...empForm, shiftStart: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    required
                    value={empForm.department}
                    onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })}
                    maxLength={BLUEPRINT_LIMITS.DEPARTMENT_MAX}
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Job Title
                  </label>
                  <input
                    type="text"
                    required
                    value={empForm.jobTitle}
                    onChange={(e) => setEmpForm({ ...empForm, jobTitle: e.target.value })}
                    maxLength={BLUEPRINT_LIMITS.JOB_TITLE_MAX}
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditingEmployee(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEmp}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingEmp ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Edit Time Log */}
      {editingLog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-log-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 animate-ghs-backdrop"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-lg animate-ghs-modal">
            <div className="flex items-center justify-between mb-4">
              <h3 id="edit-log-title" className="text-base font-semibold text-slate-900">
                Edit Time Entry ({editingLog.employeeName})
              </h3>
              <button
                type="button"
                onClick={() => setEditingLog(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveLog} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Shift Date
                  </label>
                  <input
                    type="date"
                    required
                    value={logForm.pcDateKey}
                    onChange={(e) => setLogForm({ ...logForm, pcDateKey: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Shift Status
                  </label>
                  <select
                    value={logForm.status}
                    onChange={(e) =>
                      setLogForm({
                        ...logForm,
                        status: e.target.value as 'clocked_in' | 'clocked_out',
                      })
                    }
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  >
                    <option value="clocked_out">Completed (Clocked Out)</option>
                    <option value="clocked_in">Active (Clocked In)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    PC Time In
                  </label>
                  <input
                    type="text"
                    required
                    value={logForm.pcTimeInDisplay}
                    onChange={(e) => handleEditLogTimeChange('pcTimeInDisplay', e.target.value)}
                    placeholder="09:00:00 AM"
                    maxLength={BLUEPRINT_LIMITS.PC_DISPLAY_MAX}
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    PC Time Out
                  </label>
                  <input
                    type="text"
                    value={logForm.pcTimeOutDisplay}
                    onChange={(e) => handleEditLogTimeChange('pcTimeOutDisplay', e.target.value)}
                    placeholder="05:00:00 PM"
                    maxLength={BLUEPRINT_LIMITS.PC_DISPLAY_MAX}
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-700">
                      Duration (Minutes)
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const mins = computeDurationFromDisplays(
                          logForm.pcTimeInDisplay,
                          logForm.pcTimeOutDisplay
                        );
                        if (mins !== null) {
                          setLogForm((prev) => ({ ...prev, durationMinutes: mins }));
                        }
                      }}
                      title="Recalculate duration from Time In and Time Out"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1577C8] hover:text-slate-900 cursor-pointer"
                    >
                      <Calculator className="w-3 h-3" />
                      Calc
                    </button>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={BLUEPRINT_LIMITS.DURATION_MAX}
                    required
                    value={logForm.durationMinutes}
                    onChange={(e) =>
                      setLogForm({ ...logForm, durationMinutes: Number(e.target.value) || 0 })
                    }
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Punctuality
                  </label>
                  <select
                    value={logForm.punctuality}
                    onChange={(e) =>
                      setLogForm({
                        ...logForm,
                        punctuality: e.target.value as 'on_time' | 'late',
                      })
                    }
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  >
                    <option value="on_time">On Time</option>
                    <option value="late">Late</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  value={logForm.notes}
                  onChange={(e) => setLogForm({ ...logForm, notes: e.target.value })}
                  maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>

              <div className="pt-2 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const target = editingLog;
                    setEditingLog(null);
                    setDeletingLog(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Attendance
                </button>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setEditingLog(null)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingLog}
                    className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    {savingLog ? 'Saving...' : 'Save Time Entry'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Add Manual Time Entry */}
      {creatingLog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-log-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 animate-ghs-backdrop"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-lg animate-ghs-modal">
            <div className="flex items-center justify-between mb-4">
              <h3 id="create-log-title" className="text-base font-semibold text-slate-900">
                Add Employee Time Entry
              </h3>
              <button
                type="button"
                onClick={() => setCreatingLog(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateLogSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Employee
                  </label>
                  <select
                    required
                    value={createLogForm.employeeUid}
                    onChange={(e) =>
                      setCreateLogForm({ ...createLogForm, employeeUid: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  >
                    {employees.map((emp) => (
                      <option key={emp.uid} value={emp.uid}>
                        {emp.displayName} ({emp.employeeCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Shift Date
                  </label>
                  <input
                    type="date"
                    required
                    value={createLogForm.pcDateKey}
                    onChange={(e) =>
                      setCreateLogForm({ ...createLogForm, pcDateKey: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    PC Time In
                  </label>
                  <input
                    type="text"
                    required
                    value={createLogForm.pcTimeInDisplay}
                    onChange={(e) =>
                      handleCreateLogTimeChange('pcTimeInDisplay', e.target.value)
                    }
                    placeholder="09:00:00 AM"
                    maxLength={BLUEPRINT_LIMITS.PC_DISPLAY_MAX}
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    PC Time Out
                  </label>
                  <input
                    type="text"
                    value={createLogForm.pcTimeOutDisplay}
                    onChange={(e) =>
                      handleCreateLogTimeChange('pcTimeOutDisplay', e.target.value)
                    }
                    placeholder="05:00:00 PM"
                    maxLength={BLUEPRINT_LIMITS.PC_DISPLAY_MAX}
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Duration (Minutes)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={BLUEPRINT_LIMITS.DURATION_MAX}
                    required
                    value={createLogForm.durationMinutes}
                    onChange={(e) =>
                      setCreateLogForm({
                        ...createLogForm,
                        durationMinutes: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Punctuality
                  </label>
                  <select
                    value={createLogForm.punctuality}
                    onChange={(e) =>
                      setCreateLogForm({
                        ...createLogForm,
                        punctuality: e.target.value as 'on_time' | 'late',
                      })
                    }
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  >
                    <option value="on_time">On Time</option>
                    <option value="late">Late</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  value={createLogForm.notes}
                  onChange={(e) => setCreateLogForm({ ...createLogForm, notes: e.target.value })}
                  placeholder="Manual entry reason or shift note..."
                  maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setCreatingLog(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingNewLog}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {savingNewLog ? 'Adding...' : 'Add Time Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Confirm Delete Log */}
      {deletingLog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-log-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 animate-ghs-backdrop"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-sm w-full p-6 shadow-lg animate-ghs-modal">
            <h3 id="delete-log-title" className="text-base font-semibold text-slate-900">
              Delete Attendance Entry?
            </h3>
            <p className="mt-2 text-xs text-slate-600 leading-relaxed">
              This will permanently remove {deletingLog.employeeName}’s attendance record on{' '}
              <span className="font-mono">{deletingLog.pcDateKey}</span> (
              {deletingLog.pcTimeInDisplay}).
            </p>
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeletingLog(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteLog}
                disabled={deletingInProgress}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800 disabled:opacity-50 cursor-pointer"
              >
                {deletingInProgress ? 'Deleting...' : 'Delete Attendance'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showExportSalaryModal && (
        <ExportAttendanceSalaryModal
          employees={employees}
          logs={logs}
          attendanceStatuses={attendanceStatuses}
          overtimeRequests={overtimeRequests}
          payslips={payslips}
          defaultStartDate={logDateFilter || `${pcClock.dateKey.slice(0, 8)}01`}
          defaultEndDate={logDateFilter || pcClock.dateKey}
          nowEpochMs={pcClock.epochMs}
          onClose={() => setShowExportSalaryModal(false)}
          onExported={(count, s, e) =>
            setBannerMessage({
              type: 'success',
              text: `Exported attendance & salary CSV for ${count} employee${count === 1 ? '' : 's'} (${s} to ${e}).`,
            })
          }
        />
      )}
    </div>
  );
};
