import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  LogIn,
  LogOut,
  MapPin,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  ActivityLogRecord,
  BLUEPRINT_LIMITS,
  EmployeeRecord,
  OfficeSettingsRecord,
  OvertimeRequestRecord,
  PayslipRecord,
  TimeCorrectionRequestRecord,
  TimeCorrectionType,
  TimeLogRecord,
} from '@/src/lib/blueprint';
import {
  clockInEmployee,
  clockOutEmployee,
  computeOvertimeMinutesBetween,
  employeeCancelOvertimeRequest,
  employeeCancelTimeCorrectionRequest,
  employeeSubmitOvertimeRequest,
  employeeSubmitTimeCorrectionRequest,
  employeeUpdateTimeLogNote,
  formatMoney,
  updateEmployeeProfile,
} from '@/src/lib/attendanceService';
import { OperationType, auth, db, handleFirestoreError } from '@/src/lib/firebase';
import {
  CapturedLocation,
  captureCurrentLocation,
  formatMapsHref,
} from '@/src/lib/location';
import {
  computeMinutesBetween24h,
  formatDurationMinutes,
  formatLiveElapsed,
  formatPcDisplayTo24h,
  usePcClock,
} from '@/src/lib/pcClock';
import { ActivityLogsView } from './ActivityLogsView';
import { PayslipStatementModal } from './PayslipStatementModal';

export type EmployeePortalTab =
  | 'clock'
  | 'logs'
  | 'corrections'
  | 'overtime'
  | 'activity'
  | 'payslips';

interface EmployeePortalProps {
  initialEmployee: EmployeeRecord;
  officeSettings: OfficeSettingsRecord;
  activeTab: EmployeePortalTab;
  onChangeTab: (tab: EmployeePortalTab) => void;
}

type LogFilter = 'all' | 'on_time' | 'late';

export const EmployeePortal: React.FC<EmployeePortalProps> = ({
  initialEmployee,
  officeSettings,
  activeTab,
  onChangeTab,
}) => {
  const pcClock = usePcClock();
  const [employee, setEmployee] = useState<EmployeeRecord>(initialEmployee);
  const [logs, setLogs] = useState<TimeLogRecord[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [payslips, setPayslips] = useState<PayslipRecord[]>([]);
  const [loadingPayslips, setLoadingPayslips] = useState(true);
  const [overtimeRequests, setOvertimeRequests] = useState<OvertimeRequestRecord[]>([]);
  const [loadingOvertime, setLoadingOvertime] = useState(true);
  const [correctionRequests, setCorrectionRequests] = useState<TimeCorrectionRequestRecord[]>([]);
  const [loadingCorrections, setLoadingCorrections] = useState(true);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRecord[]>([]);
  const [loadingActivity, setLoadingActivity] = useState(true);
  const [viewingPayslip, setViewingPayslip] = useState<PayslipRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Overtime request form state
  const [otForm, setOtForm] = useState({
    dateKey: pcClock.dateKey,
    startTime: '17:00',
    endTime: '19:00',
    reason: '',
  });
  const [submittingOt, setSubmittingOt] = useState(false);
  const [cancellingOtId, setCancellingOtId] = useState<string | null>(null);
  const [otFeedback, setOtFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Time entry / correction request form state
  const [tcrForm, setTcrForm] = useState<{
    requestType: TimeCorrectionType;
    targetLogId: string;
    dateKey: string;
    requestedTimeIn: string;
    requestedTimeOut: string;
    reason: string;
  }>({
    requestType: 'new_entry',
    targetLogId: '',
    dateKey: pcClock.dateKey,
    requestedTimeIn: officeSettings.defaultShiftStart || '09:00',
    requestedTimeOut: '17:00',
    reason: '',
  });
  const [submittingTcr, setSubmittingTcr] = useState(false);
  const [cancellingTcrId, setCancellingTcrId] = useState<string | null>(null);
  const [tcrFeedback, setTcrFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [punctualityFilter, setPunctualityFilter] = useState<LogFilter>('all');
  const [dateFilter, setDateFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [currentLocation, setCurrentLocation] = useState<CapturedLocation | null>(null);
  const [locating, setLocating] = useState(true);

  const [editingProfile, setEditingProfile] = useState(false);
  const [profileForm, setProfileForm] = useState({
    displayName: '',
    employeeCode: initialEmployee.employeeCode,
    department: initialEmployee.department,
    shiftStart: initialEmployee.shiftStart,
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Edit Shift Note Modal
  const [editingLogNote, setEditingLogNote] = useState<TimeLogRecord | null>(null);
  const [editNoteText, setEditNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  useEffect(() => {
    if (!editingProfile) {
      setProfileForm((prev) => ({
        displayName: employee.nameConfirmed === true ? employee.displayName : prev.displayName,
        employeeCode: employee.employeeCode,
        department: employee.department,
        shiftStart: employee.shiftStart,
      }));
    }
  }, [
    editingProfile,
    employee.nameConfirmed,
    employee.displayName,
    employee.employeeCode,
    employee.department,
    employee.shiftStart,
  ]);

  const refreshLocation = useCallback(async (): Promise<CapturedLocation> => {
    setLocating(true);
    try {
      const captured = await captureCurrentLocation();
      setCurrentLocation(captured);
      return captured;
    } finally {
      setLocating(false);
    }
  }, []);

  useEffect(() => {
    void refreshLocation();
  }, [refreshLocation]);

  // Live subscription to this employee's profile & status
  useEffect(() => {
    const empPath = `employees/${initialEmployee.uid}`;
    const unsubscribe = onSnapshot(
      doc(db, 'employees', initialEmployee.uid),
      (snap) => {
        if (snap.exists()) {
          setEmployee(snap.data() as EmployeeRecord);
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, empPath);
      }
    );
    return () => unsubscribe();
  }, [initialEmployee.uid]);

  const activeAuthUid = auth.currentUser?.uid || initialEmployee.authUid || initialEmployee.uid;
  const usesStaffAuthLink = initialEmployee.accountType === 'staff' || Boolean(initialEmployee.authUid);

  // Live subscription strictly to this employee's own time logs
  useEffect(() => {
    const logsQuery = usesStaffAuthLink
      ? query(collection(db, 'time_logs'), where('authUid', '==', activeAuthUid))
      : query(collection(db, 'time_logs'), where('employeeUid', '==', initialEmployee.uid));
    const unsubscribe = onSnapshot(
      logsQuery,
      (snapshot) => {
        const items: TimeLogRecord[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TimeLogRecord, 'id'>),
        }));
        items.sort((a, b) => b.pcTimeInMs - a.pcTimeInMs);
        setLogs(items);
        setLoadingLogs(false);
      },
      (error) => {
        setLoadingLogs(false);
        handleFirestoreError(error, OperationType.LIST, 'time_logs');
      }
    );
    return () => unsubscribe();
  }, [initialEmployee.uid, activeAuthUid, usesStaffAuthLink]);

  // Live subscription strictly to this employee's issued payslips
  useEffect(() => {
    const payslipsQuery = usesStaffAuthLink
      ? query(
          collection(db, 'payslips'),
          where('authUid', '==', activeAuthUid),
          where('status', '==', 'issued')
        )
      : query(
          collection(db, 'payslips'),
          where('employeeUid', '==', initialEmployee.uid),
          where('status', '==', 'issued')
        );
    const unsubscribe = onSnapshot(
      payslipsQuery,
      (snapshot) => {
        const items: PayslipRecord[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PayslipRecord, 'id'>),
        }));
        items.sort((a, b) => b.payDate.localeCompare(a.payDate));
        setPayslips(items);
        setLoadingPayslips(false);
      },
      (error) => {
        setLoadingPayslips(false);
        handleFirestoreError(error, OperationType.LIST, 'payslips');
      }
    );
    return () => unsubscribe();
  }, [initialEmployee.uid, activeAuthUid, usesStaffAuthLink]);

  // Live subscription strictly to this employee's overtime requests
  useEffect(() => {
    const otQuery = usesStaffAuthLink
      ? query(collection(db, 'overtime_requests'), where('authUid', '==', activeAuthUid))
      : query(collection(db, 'overtime_requests'), where('employeeUid', '==', initialEmployee.uid));
    const unsubscribe = onSnapshot(
      otQuery,
      (snapshot) => {
        const items: OvertimeRequestRecord[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<OvertimeRequestRecord, 'id'>),
        }));
        items.sort((a, b) => {
          const dateCmp = b.dateKey.localeCompare(a.dateKey);
          if (dateCmp !== 0) return dateCmp;
          return (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0);
        });
        setOvertimeRequests(items);
        setLoadingOvertime(false);
      },
      (error) => {
        setLoadingOvertime(false);
        handleFirestoreError(error, OperationType.LIST, 'overtime_requests');
      }
    );
    return () => unsubscribe();
  }, [initialEmployee.uid, activeAuthUid, usesStaffAuthLink]);

  // Live subscription strictly to this employee's time correction requests
  useEffect(() => {
    const tcrQuery = usesStaffAuthLink
      ? query(
          collection(db, 'time_correction_requests'),
          where('authUid', '==', activeAuthUid)
        )
      : query(
          collection(db, 'time_correction_requests'),
          where('employeeUid', '==', initialEmployee.uid)
        );
    const unsubscribe = onSnapshot(
      tcrQuery,
      (snapshot) => {
        const items: TimeCorrectionRequestRecord[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TimeCorrectionRequestRecord, 'id'>),
        }));
        items.sort((a, b) => {
          const dateCmp = b.dateKey.localeCompare(a.dateKey);
          if (dateCmp !== 0) return dateCmp;
          return (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0);
        });
        setCorrectionRequests(items);
        setLoadingCorrections(false);
      },
      (error) => {
        setLoadingCorrections(false);
        handleFirestoreError(error, OperationType.LIST, 'time_correction_requests');
      }
    );
    return () => unsubscribe();
  }, [initialEmployee.uid, activeAuthUid, usesStaffAuthLink]);

  // Live subscription strictly to this employee's activity logs
  useEffect(() => {
    const actQuery = usesStaffAuthLink
      ? query(collection(db, 'activity_logs'), where('authUid', '==', activeAuthUid))
      : query(
          collection(db, 'activity_logs'),
          where('targetEmployeeUid', '==', initialEmployee.uid)
        );
    const unsubscribe = onSnapshot(
      actQuery,
      (snapshot) => {
        const items: ActivityLogRecord[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ActivityLogRecord, 'id'>),
        }));
        items.sort(
          (a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)
        );
        setActivityLogs(items);
        setLoadingActivity(false);
      },
      (error) => {
        setLoadingActivity(false);
        handleFirestoreError(error, OperationType.LIST, 'activity_logs');
      }
    );
    return () => unsubscribe();
  }, [initialEmployee.uid, activeAuthUid, usesStaffAuthLink]);

  const activeLog = useMemo(() => {
    if (employee.currentStatus !== 'clocked_in' || !employee.activeLogId) {
      return undefined;
    }
    return logs.find((l) => l.id === employee.activeLogId);
  }, [employee.currentStatus, employee.activeLogId, logs]);

  const stats = useMemo(() => {
    const todayKey = pcClock.dateKey;
    const sevenDaysAgoMs = pcClock.epochMs - 7 * 24 * 60 * 60 * 1000;

    let todayMinutes = 0;
    let weekMinutes = 0;

    for (const log of logs) {
      const minutes =
        log.status === 'clocked_in'
          ? Math.max(0, Math.round((pcClock.epochMs - log.pcTimeInMs) / 60000))
          : log.durationMinutes;

      if (log.pcDateKey === todayKey) {
        todayMinutes += minutes;
      }
      if (log.pcTimeInMs >= sevenDaysAgoMs) {
        weekMinutes += minutes;
      }
    }

    return {
      todayHours: formatDurationMinutes(todayMinutes),
      weekHours: formatDurationMinutes(weekMinutes),
      totalShifts: logs.length,
    };
  }, [logs, pcClock.dateKey, pcClock.epochMs]);

  const otStats = useMemo(() => {
    let pendingCount = 0;
    let approvedMinutes = 0;
    for (const item of overtimeRequests) {
      if (item.status === 'pending') pendingCount += 1;
      else if (item.status === 'approved') approvedMinutes += Math.max(0, item.approvedMinutes);
    }
    return {
      pendingCount,
      approvedHours: formatDurationMinutes(approvedMinutes),
      totalCount: overtimeRequests.length,
    };
  }, [overtimeRequests]);

  const otPreviewMinutes = useMemo(
    () => computeOvertimeMinutesBetween(otForm.startTime, otForm.endTime),
    [otForm.startTime, otForm.endTime]
  );

  const tcrStats = useMemo(() => {
    let pendingCount = 0;
    let approvedCount = 0;
    for (const item of correctionRequests) {
      if (item.status === 'pending') pendingCount += 1;
      else if (item.status === 'approved') approvedCount += 1;
    }
    return {
      pendingCount,
      approvedCount,
      totalCount: correctionRequests.length,
    };
  }, [correctionRequests]);

  const tcrPreviewMinutes = useMemo(
    () =>
      computeMinutesBetween24h(
        tcrForm.requestedTimeIn,
        tcrForm.requestedTimeOut,
        BLUEPRINT_LIMITS.TIME_CORRECTION_MINUTES_MAX
      ),
    [tcrForm.requestedTimeIn, tcrForm.requestedTimeOut]
  );

  const selectedTargetLog = useMemo(
    () => logs.find((l) => l.id === tcrForm.targetLogId),
    [logs, tcrForm.targetLogId]
  );

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((log) => {
      if (punctualityFilter !== 'all' && log.punctuality !== punctualityFilter) {
        return false;
      }
      if (dateFilter && log.pcDateKey !== dateFilter) {
        return false;
      }
      if (q) {
        const haystack =
          `${log.pcDateKey} ${log.pcTimeInDisplay} ${log.pcTimeOutDisplay} ${log.locationInLabel || ''} ${log.locationOutLabel || ''} ${log.notes}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [logs, punctualityFilter, dateFilter, searchQuery]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    const trimmedName = profileForm.displayName.trim();
    const trimmedCode = profileForm.employeeCode.trim();
    const trimmedDept = profileForm.department.trim();
    if (trimmedName.length < 2) {
      setProfileError('Please enter your complete full name (first and last name).');
      return;
    }
    if (!trimmedCode) {
      setProfileError('Employee code is required.');
      return;
    }
    if (!trimmedDept) {
      setProfileError('Department is required.');
      return;
    }
    setSavingProfile(true);
    try {
      await updateEmployeeProfile(employee.uid, {
        displayName: trimmedName,
        employeeCode: trimmedCode,
        department: trimmedDept,
        shiftStart: profileForm.shiftStart,
      });
      setEditingProfile(false);
      setFeedback({
        type: 'success',
        text: `Profile updated: ${trimmedName} (${trimmedCode} · ${trimmedDept} · Shift ${profileForm.shiftStart}).`,
      });
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : 'Unable to save your profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleTimeAction = async () => {
    setSubmitting(true);
    setFeedback(null);
    try {
      if (employee.currentStatus !== 'clocked_in' && employee.nameConfirmed !== true) {
        throw new Error('Please add and save your complete full name before timing in.');
      }

      const freshLocation = await refreshLocation();
      const punchLocation =
        freshLocation.hasLocation || !currentLocation?.hasLocation
          ? freshLocation
          : currentLocation;

      if (employee.currentStatus === 'clocked_in') {
        if (!activeLog) {
          throw new Error('Unable to locate your active shift log. Please refresh and try again.');
        }
        await clockOutEmployee(employee, activeLog, noteInput, punchLocation);
        setNoteInput('');
        setFeedback({
          type: 'success',
          text: punchLocation.hasLocation
            ? `Timed out at ${pcClock.timeDisplay} from ${punchLocation.label} and synced to Admin Portal.`
            : `Timed out at ${pcClock.timeDisplay} and synced to Admin Portal.`,
        });
      } else {
        if (!punchLocation.hasLocation) {
          throw new Error(
            'Location must be enabled before you can Time In. Please allow location access and try again.'
          );
        }
        await clockInEmployee(employee, officeSettings, noteInput, punchLocation);
        setNoteInput('');
        setFeedback({
          type: 'success',
          text: `Timed in at ${pcClock.timeDisplay} from ${punchLocation.label} and synced to Admin Portal.`,
        });
      }
    } catch (error) {
      setFeedback({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to record attendance punch.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const openEditNoteModal = (log: TimeLogRecord) => {
    setEditingLogNote(log);
    setEditNoteText(log.notes || '');
  };

  const handleSaveLogNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLogNote) return;
    setSavingNote(true);
    try {
      await employeeUpdateTimeLogNote(
        editingLogNote.id,
        editNoteText,
        employee,
        editingLogNote.pcDateKey
      );
      setEditingLogNote(null);
      setFeedback({
        type: 'success',
        text: `Updated shift note for ${editingLogNote.pcDateKey}.`,
      });
    } catch (error) {
      setFeedback({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to save shift note.',
      });
    } finally {
      setSavingNote(false);
    }
  };

  const handleSubmitOvertime = async (e: React.FormEvent) => {
    e.preventDefault();
    setOtFeedback(null);
    setSubmittingOt(true);
    try {
      await employeeSubmitOvertimeRequest(employee, otForm);
      setOtForm((prev) => ({
        ...prev,
        reason: '',
      }));
      setOtFeedback({
        type: 'success',
        text: 'Overtime request submitted and awaiting Admin approval.',
      });
    } catch (error) {
      setOtFeedback({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to submit overtime request.',
      });
    } finally {
      setSubmittingOt(false);
    }
  };

  const handleCancelOvertime = async (req: OvertimeRequestRecord) => {
    setOtFeedback(null);
    setCancellingOtId(req.id);
    try {
      await employeeCancelOvertimeRequest(
        req.id,
        employee,
        `Cancelled pending overtime for ${req.dateKey} (${req.startTime}–${req.endTime}).`
      );
      setOtFeedback({
        type: 'success',
        text: `Cancelled pending overtime request for ${req.dateKey}.`,
      });
    } catch (error) {
      setOtFeedback({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to cancel overtime request.',
      });
    } finally {
      setCancellingOtId(null);
    }
  };

  const openCorrectionForLog = (log: TimeLogRecord) => {
    const in24 = formatPcDisplayTo24h(log.pcTimeInDisplay) || '09:00';
    const out24 = formatPcDisplayTo24h(log.pcTimeOutDisplay) || '17:00';
    setTcrForm({
      requestType: 'correction',
      targetLogId: log.id,
      dateKey: log.pcDateKey,
      requestedTimeIn: in24,
      requestedTimeOut: out24,
      reason: '',
    });
    setTcrFeedback(null);
    onChangeTab('corrections');
  };

  const handleCorrectionTargetChange = (logId: string) => {
    const found = logs.find((l) => l.id === logId);
    if (!found) {
      setTcrForm((prev) => ({ ...prev, targetLogId: logId }));
      return;
    }
    setTcrForm((prev) => ({
      ...prev,
      targetLogId: logId,
      dateKey: found.pcDateKey,
      requestedTimeIn: formatPcDisplayTo24h(found.pcTimeInDisplay) || prev.requestedTimeIn,
      requestedTimeOut: formatPcDisplayTo24h(found.pcTimeOutDisplay) || prev.requestedTimeOut,
    }));
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    setTcrFeedback(null);
    setSubmittingTcr(true);
    try {
      const targetLog =
        tcrForm.requestType === 'correction'
          ? logs.find((l) => l.id === tcrForm.targetLogId)
          : undefined;
      await employeeSubmitTimeCorrectionRequest(employee, {
        requestType: tcrForm.requestType,
        targetLogId: targetLog?.id || '',
        dateKey: tcrForm.dateKey,
        originalTimeInDisplay: targetLog?.pcTimeInDisplay || '',
        originalTimeOutDisplay: targetLog?.pcTimeOutDisplay || '',
        requestedTimeIn: tcrForm.requestedTimeIn,
        requestedTimeOut: tcrForm.requestedTimeOut,
        reason: tcrForm.reason,
      });
      setTcrForm((prev) => ({
        ...prev,
        reason: '',
      }));
      setTcrFeedback({
        type: 'success',
        text: 'Time entry / correction request submitted and awaiting Admin approval.',
      });
    } catch (error) {
      setTcrFeedback({
        type: 'error',
        text:
          error instanceof Error
            ? error.message
            : 'Unable to submit time entry or correction request.',
      });
    } finally {
      setSubmittingTcr(false);
    }
  };

  const handleCancelCorrection = async (req: TimeCorrectionRequestRecord) => {
    setTcrFeedback(null);
    setCancellingTcrId(req.id);
    try {
      await employeeCancelTimeCorrectionRequest(
        req.id,
        employee,
        `Cancelled pending ${req.requestType === 'new_entry' ? 'missed entry' : 'time correction'} for ${req.dateKey}.`
      );
      setTcrFeedback({
        type: 'success',
        text: `Cancelled pending request for ${req.dateKey}.`,
      });
    } catch (error) {
      setTcrFeedback({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to cancel request.',
      });
    } finally {
      setCancellingTcrId(null);
    }
  };

  const isClockedIn = employee.currentStatus === 'clocked_in';
  const needsNameConfirmation = employee.nameConfirmed !== true;
  const showProfileForm = needsNameConfirmation || editingProfile;
  const isLocationReady = Boolean(currentLocation?.hasLocation);
  const canTimeIn =
    !isClockedIn && !needsNameConfirmation && isLocationReady && !locating && !submitting;

  return (
    <div className="max-w-[1200px] mx-auto px-6 py-8 space-y-8">
      {/* Contextual Header Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {officeSettings.officeName} <span aria-hidden="true">/</span> Employee Time Portal
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {employee.displayName}
            </h1>
            {!showProfileForm && (
              <button
                type="button"
                onClick={() => {
                  setProfileForm({
                    displayName: employee.displayName,
                    employeeCode: employee.employeeCode,
                    department: employee.department,
                    shiftStart: employee.shiftStart,
                  });
                  setProfileError(null);
                  setEditingProfile(true);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 whitespace-nowrap shrink-0"
              >
                <Edit3 className="w-3 h-3" />
                Edit Name, Code, Shift & Dept
              </button>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {employee.username && (
              <>
                <span className="font-mono text-slate-700">@{employee.username}</span>
                <span aria-hidden="true"> · </span>
              </>
            )}
            <span>{employee.employeeCode}</span>
            <span aria-hidden="true"> · </span>
            <span>{employee.department}</span>
            <span aria-hidden="true"> · </span>
            <span>{employee.jobTitle}</span>
            <span aria-hidden="true"> · </span>
            <span className="font-mono tabular-nums">Shift {employee.shiftStart}</span>
          </p>
        </div>

        {/* Clean view switcher for smaller focus or quick jump */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
          <button
            type="button"
            onClick={() => onChangeTab('clock')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'clock'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Time Clock
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('logs')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'logs'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            My Logs ({logs.length})
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('corrections')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'corrections'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Corrections (
            {tcrStats.pendingCount > 0 ? `${tcrStats.pendingCount} pending` : correctionRequests.length}
            )
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('overtime')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'overtime'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Overtime (
            {otStats.pendingCount > 0 ? `${otStats.pendingCount} pending` : overtimeRequests.length}
            )
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('activity')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'activity'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Activity ({activityLogs.length})
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('payslips')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'payslips'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            My Payslips ({payslips.length})
          </button>
        </div>
      </div>

      {/* Required Full Name & Work Details Editor */}
      {showProfileForm && (
        <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-6 space-y-4 animate-ghs-panel">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {needsNameConfirmation
                  ? 'Complete Your Employee Details'
                  : 'Edit Employee Details'}
              </h2>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                {needsNameConfirmation
                  ? 'Enter your complete full name and verify your employee code, department, and shift schedule before clocking in.'
                  : 'Update your full name, employee code, department, or shift start time.'}
              </p>
              {needsNameConfirmation && (
                <p className="text-xs text-slate-500 mt-1">
                  Account default: <span className="font-medium text-slate-700">{employee.displayName}</span>
                </p>
              )}
            </div>
          </div>

          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label
                  htmlFor="emp-profile-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Complete Full Name (Last Name, First Name)
                </label>
                <input
                  id="emp-profile-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={BLUEPRINT_LIMITS.DISPLAY_NAME_MAX}
                  value={profileForm.displayName}
                  onChange={(e) =>
                    setProfileForm({ ...profileForm, displayName: e.target.value })
                  }
                  placeholder="e.g. Santos, Maria"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="emp-profile-code"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Employee Code
                </label>
                <input
                  id="emp-profile-code"
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.EMPLOYEE_CODE_MAX}
                  value={profileForm.employeeCode}
                  onChange={(e) =>
                    setProfileForm({ ...profileForm, employeeCode: e.target.value })
                  }
                  placeholder="EMP-1024"
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="emp-profile-dept"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Department
                </label>
                <input
                  id="emp-profile-dept"
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.DEPARTMENT_MAX}
                  value={profileForm.department}
                  onChange={(e) =>
                    setProfileForm({ ...profileForm, department: e.target.value })
                  }
                  placeholder="Operations"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="emp-profile-shift"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Shift Start (24h)
                </label>
                <input
                  id="emp-profile-shift"
                  type="time"
                  required
                  value={profileForm.shiftStart}
                  onChange={(e) =>
                    setProfileForm({ ...profileForm, shiftStart: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>
            </div>

            {profileError && (
              <p role="alert" className="text-xs text-red-700">
                {profileError}
              </p>
            )}

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={savingProfile}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {savingProfile ? 'Saving...' : 'Save Details'}
              </button>
              {!needsNameConfirmation && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingProfile(false);
                    setProfileError(null);
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>
        </section>
      )}

      {activeTab === 'clock' && (
        <div key="emp-clock-tab" className="space-y-8 animate-ghs-panel">
          {/* Dominant Focal Anchor: PC Time-In / Time-Out Terminal */}
          <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-6 sm:p-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-7 space-y-4">
                <p className="text-xs font-medium text-slate-500">
                  {pcClock.timezone}
                </p>

                <div
                  className="font-mono tabular-nums text-5xl sm:text-6xl font-semibold tracking-tight text-slate-900"
                  aria-live="polite"
                >
                  {pcClock.timeDisplay}
                </div>

                <p className="text-sm font-medium text-slate-600">{pcClock.dateDisplay}</p>

                <div className="pt-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                  {isClockedIn ? (
                    <span className="inline-flex items-center gap-2 font-semibold text-emerald-700">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      Clocked In since{' '}
                      <span className="font-mono tabular-nums">
                        {activeLog?.pcTimeInDisplay || employee.lastClockInPcDisplay || '--'}
                      </span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-2 font-medium text-slate-600">
                      <Clock className="w-4 h-4 shrink-0" />
                      Currently Clocked Out
                    </span>
                  )}

                  {isClockedIn && activeLog && (
                    <span className="text-xs text-slate-500 font-mono tabular-nums">
                      Elapsed: {formatLiveElapsed(activeLog.pcTimeInMs, pcClock.epochMs)}
                    </span>
                  )}
                </div>

                {/* Live Location Status & Sync */}
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <MapPin className="w-3.5 h-3.5 text-slate-500 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-slate-700 font-medium truncate">
                        {locating
                          ? 'Detecting current location...'
                          : currentLocation?.hasLocation
                            ? currentLocation.label
                            : currentLocation?.label || 'Location not enabled'}
                      </p>
                      {!locating && currentLocation?.hasLocation && (
                        <p className="text-slate-500 font-mono tabular-nums mt-0.5">
                          {currentLocation.lat.toFixed(5)}, {currentLocation.lng.toFixed(5)}
                          <span aria-hidden="true"> · </span>
                          ±{currentLocation.accuracyM}m
                          <span aria-hidden="true"> · </span>
                          <a
                            href={formatMapsHref(currentLocation.lat, currentLocation.lng)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-sans text-slate-700 hover:text-slate-900 underline underline-offset-2"
                          >
                            View Map
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </p>
                      )}
                      {!locating && currentLocation?.status === 'denied' && (
                        <p className="text-amber-700 mt-0.5">
                          Allow browser location access so your office punch records where you synced.
                        </p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void refreshLocation()}
                    disabled={locating}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`w-3 h-3 ${locating ? 'animate-spin' : ''}`} />
                    {currentLocation?.hasLocation ? 'Refresh Location' : 'Enable Location'}
                  </button>
                </div>
              </div>

              <div className="lg:col-span-5 flex flex-col gap-4 border-t lg:border-t-0 lg:border-l border-slate-200 pt-6 lg:pt-0 lg:pl-8">
                <div>
                  <label
                    htmlFor="employee-shift-note"
                    className="block text-xs font-medium text-slate-600 mb-1.5"
                  >
                    Shift Note (Optional)
                  </label>
                  <input
                    id="employee-shift-note"
                    type="text"
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                    placeholder={
                      isClockedIn
                        ? 'Add handoff or end-of-day note...'
                        : 'Add optional check-in note...'
                    }
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900 transition-colors"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleTimeAction}
                  disabled={isClockedIn ? submitting : !canTimeIn}
                  className={`w-full min-h-[52px] inline-flex items-center justify-center gap-2.5 px-6 py-3.5 text-sm font-semibold text-white rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
                    isClockedIn
                      ? 'bg-red-700 hover:bg-red-800 focus-visible:ring-red-700'
                      : 'bg-emerald-700 hover:bg-emerald-800 focus-visible:ring-emerald-700'
                  }`}
                >
                  {isClockedIn ? (
                    <>
                      <LogOut className="w-4 h-4 shrink-0" />
                      {submitting ? 'Recording Time Out...' : 'Time Out'}
                    </>
                  ) : (
                    <>
                      <LogIn className="w-4 h-4 shrink-0" />
                      {submitting ? 'Recording Time In...' : 'Time In'}
                    </>
                  )}
                </button>

                {!isClockedIn && (needsNameConfirmation || locating || !isLocationReady) && (
                  <div className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                    <span>
                      {needsNameConfirmation
                        ? 'Add and save your complete full name above before you can Time In.'
                        : locating
                          ? 'Verifying your device location before Time In...'
                          : 'Location must be enabled before you can Time In. Click Enable Location on the left and allow access.'}
                    </span>
                  </div>
                )}

                {feedback && (
                  <div
                    role="status"
                    className={`text-xs px-3.5 py-2.5 rounded-lg border animate-ghs-panel ${
                      feedback.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-red-50 border-red-200 text-red-700'
                    }`}
                  >
                    {feedback.text}
                  </div>
                )}

                <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 text-xs">
                  <button
                    type="button"
                    onClick={() => onChangeTab('corrections')}
                    className="font-semibold text-slate-700 hover:text-slate-950 underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Time Entry / Correction (Admin Approval)
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeTab('overtime')}
                    className="font-semibold text-[#1577C8] hover:text-slate-900 underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Request Overtime (Admin Approval)
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* 4-Column Summary KPI Strip */}
          <section
            aria-label="Personal Attendance Summary"
            className="grid grid-cols-2 lg:grid-cols-4 gap-4"
          >
            <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-1">
              <p className="text-xs font-medium text-slate-500">Hours Today</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900">
                {stats.todayHours}
              </p>
            </div>
            <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-2">
              <p className="text-xs font-medium text-slate-500">Last 7 Days</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900">
                {stats.weekHours}
              </p>
            </div>
            <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-3">
              <p className="text-xs font-medium text-slate-500">Logged Shifts</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900">
                {stats.totalShifts}
              </p>
            </div>
            <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-4">
              <p className="text-xs font-medium text-slate-500">Scheduled Start</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900">
                {employee.shiftStart}
              </p>
            </div>
          </section>
        </div>
      )}

      {/* My Payslips Tab */}
      {activeTab === 'payslips' && (
        <section
          key="emp-payslips-tab"
          className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden animate-ghs-panel"
        >
          <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">My Payslips</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Official GHS Healthcare Support Services pay statements issued for your account
              </p>
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              {payslips.length} {payslips.length === 1 ? 'statement' : 'statements'}
            </div>
          </div>

          {loadingPayslips ? (
            <div className="p-6 space-y-3" aria-busy="true">
              {[1, 2, 3].map((row) => (
                <div key={row} className="h-12 bg-slate-100 rounded-md animate-pulse" />
              ))}
            </div>
          ) : payslips.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <FileText className="w-8 h-8 text-slate-300 mx-auto mb-3" />
              <p className="text-sm font-medium text-slate-900">No payslips issued yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Your issued payslips will appear here as soon as payroll releases them.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-6 whitespace-nowrap">Pay Period</th>
                    <th className="py-3 px-4 whitespace-nowrap">Pay Date</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Regular / OT Hrs</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Gross Pay</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Deductions</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Net Pay</th>
                    <th className="py-3 px-6 text-right whitespace-nowrap">Statement</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {payslips.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-6 whitespace-nowrap">
                        <div className="text-sm font-semibold text-slate-900">
                          {p.payPeriodLabel}
                        </div>
                        <div className="text-xs font-mono tabular-nums text-slate-500">
                          {p.payPeriodStart} – {p.payPeriodEnd}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                        {p.payDate}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 text-right whitespace-nowrap">
                        {p.regularHours.toFixed(2)}h
                        {p.overtimeHours > 0 ? ` + ${p.overtimeHours.toFixed(2)}h OT` : ''}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-800 text-right whitespace-nowrap">
                        {formatMoney(p.grossPay, p.currency)}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-red-700 text-right whitespace-nowrap">
                        -{formatMoney(p.deductions, p.currency)}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs font-semibold text-slate-900 text-right whitespace-nowrap">
                        {formatMoney(p.netPay, p.currency)}
                      </td>
                      <td className="py-3 px-6 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setViewingPayslip(p)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View Payslip
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* My Overtime Requests Tab */}
      {activeTab === 'overtime' && (
        <div key="emp-overtime-tab" className="space-y-6 animate-ghs-panel">
          <section
            aria-label="Overtime Summary"
            className="grid grid-cols-1 sm:grid-cols-3 gap-4"
          >
            <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-1">
              <p className="text-xs font-medium text-slate-500">Admin-Approved Overtime</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-emerald-700">
                {otStats.approvedHours}
              </p>
            </div>
            <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-2">
              <p className="text-xs font-medium text-slate-500">Pending Admin Review</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-amber-700">
                {otStats.pendingCount}
              </p>
            </div>
            <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-3">
              <p className="text-xs font-medium text-slate-500">Total OT Submissions</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900">
                {otStats.totalCount}
              </p>
            </div>
          </section>

          <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Submit Overtime Request</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  All overtime requests start as pending. Only an Admin can approve overtime hours for payroll.
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums font-semibold text-slate-700">
                Duration: {otPreviewMinutes > 0 ? formatDurationMinutes(otPreviewMinutes) : '--'}
              </span>
            </div>

            <form onSubmit={handleSubmitOvertime} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label
                    htmlFor="emp-ot-date"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Overtime Date
                  </label>
                  <input
                    id="emp-ot-date"
                    type="date"
                    required
                    value={otForm.dateKey}
                    onChange={(e) => setOtForm({ ...otForm, dateKey: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="emp-ot-start"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Start Time
                  </label>
                  <input
                    id="emp-ot-start"
                    type="time"
                    required
                    value={otForm.startTime}
                    onChange={(e) => setOtForm({ ...otForm, startTime: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="emp-ot-end"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    End Time
                  </label>
                  <input
                    id="emp-ot-end"
                    type="time"
                    required
                    value={otForm.endTime}
                    onChange={(e) => setOtForm({ ...otForm, endTime: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="emp-ot-reason"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Reason / Tasks Completed
                  </label>
                  <input
                    id="emp-ot-reason"
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                    value={otForm.reason}
                    onChange={(e) => setOtForm({ ...otForm, reason: e.target.value })}
                    placeholder="End-of-shift patient endorsement..."
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              {otFeedback && (
                <div
                  role="status"
                  className={`text-xs px-3.5 py-2.5 rounded-lg border animate-ghs-panel ${
                    otFeedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  {otFeedback.text}
                </div>
              )}

              <div className="flex items-center justify-end">
                <button
                  type="submit"
                  disabled={submittingOt || otPreviewMinutes <= 0}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {submittingOt ? 'Submitting...' : 'Submit Overtime Request'}
                </button>
              </div>
            </form>
          </section>

          <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">My Overtime Requests</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Track Admin approval status, approved hours, and reviewer notes
                </p>
              </div>
              <div className="text-xs text-slate-500 font-mono tabular-nums">
                {overtimeRequests.length} {overtimeRequests.length === 1 ? 'request' : 'requests'}
              </div>
            </div>

            {loadingOvertime ? (
              <div className="p-6 space-y-3" aria-busy="true">
                {[1, 2, 3].map((row) => (
                  <div key={row} className="h-10 bg-slate-100 rounded-md animate-pulse" />
                ))}
              </div>
            ) : overtimeRequests.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <Clock className="w-8 h-8 text-slate-300 mx-auto mb-3" />
                <p className="text-sm font-medium text-slate-900">No overtime requests yet</p>
                <p className="text-xs text-slate-500 mt-1">
                  Submit an overtime request above whenever you work approved extra hours.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-6 whitespace-nowrap">Date &amp; Window</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">Requested</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">Approved</th>
                      <th className="py-3 px-4 whitespace-nowrap">Reason</th>
                      <th className="py-3 px-4 whitespace-nowrap">Status</th>
                      <th className="py-3 px-4 whitespace-nowrap">Approver (Admin)</th>
                      <th className="py-3 px-4 whitespace-nowrap">Admin Note</th>
                      <th className="py-3 px-6 text-right whitespace-nowrap">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {overtimeRequests.map((ot) => (
                      <tr key={ot.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-6 whitespace-nowrap">
                          <div className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                            {ot.dateKey}
                          </div>
                          <div className="text-xs font-mono tabular-nums text-slate-500">
                            {ot.startTime} – {ot.endTime}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 text-right whitespace-nowrap">
                          {formatDurationMinutes(ot.requestedMinutes)}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs font-semibold text-slate-900 text-right whitespace-nowrap">
                          {ot.status === 'approved'
                            ? formatDurationMinutes(ot.approvedMinutes)
                            : '—'}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 max-w-[220px]">
                          <span className="line-clamp-2" title={ot.reason}>
                            {ot.reason}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          {ot.status === 'approved' ? (
                            <span className="font-semibold text-emerald-700">Approved</span>
                          ) : ot.status === 'rejected' ? (
                            <span className="font-semibold text-red-700">Rejected</span>
                          ) : (
                            <span className="font-semibold text-amber-700">
                              Pending Admin Approval
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          {ot.approverUid ? (
                            <div>
                              <div className="font-medium text-slate-900">{ot.approverName}</div>
                              <div className="text-[11px] font-mono text-slate-500">
                                {ot.approverEmail}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">Admin Approval Required</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 max-w-[180px] truncate">
                          {ot.adminNote || '—'}
                        </td>
                        <td className="py-3 px-6 text-right whitespace-nowrap">
                          {ot.status === 'pending' ? (
                            <button
                              type="button"
                              onClick={() => void handleCancelOvertime(ot)}
                              disabled={cancellingOtId === ot.id}
                              className="text-xs font-medium text-red-700 hover:text-red-800 underline underline-offset-2 disabled:opacity-40 cursor-pointer"
                            >
                              {cancellingOtId === ot.id ? 'Cancelling...' : 'Cancel'}
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Time Entry & Time Correction Requests Tab */}
      {activeTab === 'corrections' && (
        <div key="emp-corrections-tab" className="space-y-6 animate-ghs-panel">
          <section
            aria-label="Time Correction Summary"
            className="grid grid-cols-1 sm:grid-cols-3 gap-4"
          >
            <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-1">
              <p className="text-xs font-medium text-slate-500">Approved &amp; Applied</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-emerald-700">
                {tcrStats.approvedCount}
              </p>
            </div>
            <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-2">
              <p className="text-xs font-medium text-slate-500">Pending Admin Review</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-amber-700">
                {tcrStats.pendingCount}
              </p>
            </div>
            <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-3">
              <p className="text-xs font-medium text-slate-500">Total Requests</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900">
                {tcrStats.totalCount}
              </p>
            </div>
          </section>

          <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Submit Time Entry / Time Correction Request
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Missed a clock-in or need an existing shift corrected? All requests require Admin
                  approval before updating your official Time Logs.
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums font-semibold text-slate-700">
                Requested Shift:{' '}
                {tcrPreviewMinutes > 0 ? formatDurationMinutes(tcrPreviewMinutes) : '--'}
              </span>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
              <button
                type="button"
                onClick={() =>
                  setTcrForm((prev) => ({
                    ...prev,
                    requestType: 'new_entry',
                    targetLogId: '',
                  }))
                }
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  tcrForm.requestType === 'new_entry'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Missed Time Entry
              </button>
              <button
                type="button"
                onClick={() => {
                  const firstLog = logs[0];
                  setTcrForm((prev) => ({
                    ...prev,
                    requestType: 'correction',
                    targetLogId: prev.targetLogId || firstLog?.id || '',
                    dateKey: firstLog?.pcDateKey || prev.dateKey,
                    requestedTimeIn: firstLog
                      ? formatPcDisplayTo24h(firstLog.pcTimeInDisplay) || prev.requestedTimeIn
                      : prev.requestedTimeIn,
                    requestedTimeOut: firstLog
                      ? formatPcDisplayTo24h(firstLog.pcTimeOutDisplay) || prev.requestedTimeOut
                      : prev.requestedTimeOut,
                  }));
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  tcrForm.requestType === 'correction'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Correct Existing Time Log
              </button>
            </div>

            <form onSubmit={handleSubmitCorrection} className="space-y-4">
              {tcrForm.requestType === 'correction' && (
                <div>
                  <label
                    htmlFor="emp-tcr-log"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Select Time Log to Correct
                  </label>
                  <select
                    id="emp-tcr-log"
                    required
                    value={tcrForm.targetLogId}
                    onChange={(e) => handleCorrectionTargetChange(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900"
                  >
                    {logs.length === 0 ? (
                      <option value="">No existing time logs found</option>
                    ) : (
                      logs.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.pcDateKey} · {l.pcTimeInDisplay} – {l.pcTimeOutDisplay || 'Active'} (
                          {formatDurationMinutes(l.durationMinutes)})
                        </option>
                      ))
                    )}
                  </select>
                  {selectedTargetLog && (
                    <p className="text-[11px] font-mono text-slate-500 mt-1">
                      Original recorded time: {selectedTargetLog.pcTimeInDisplay} –{' '}
                      {selectedTargetLog.pcTimeOutDisplay || 'Active'}
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label
                    htmlFor="emp-tcr-date"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Shift Date
                  </label>
                  <input
                    id="emp-tcr-date"
                    type="date"
                    required
                    value={tcrForm.dateKey}
                    onChange={(e) => setTcrForm({ ...tcrForm, dateKey: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="emp-tcr-in"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Requested Time In
                  </label>
                  <input
                    id="emp-tcr-in"
                    type="time"
                    required
                    value={tcrForm.requestedTimeIn}
                    onChange={(e) => setTcrForm({ ...tcrForm, requestedTimeIn: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="emp-tcr-out"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Requested Time Out
                  </label>
                  <input
                    id="emp-tcr-out"
                    type="time"
                    required
                    value={tcrForm.requestedTimeOut}
                    onChange={(e) =>
                      setTcrForm({ ...tcrForm, requestedTimeOut: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="emp-tcr-reason"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Reason / Explanation
                  </label>
                  <input
                    id="emp-tcr-reason"
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                    value={tcrForm.reason}
                    onChange={(e) => setTcrForm({ ...tcrForm, reason: e.target.value })}
                    placeholder="Forgot to punch out after shift..."
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              {tcrFeedback && (
                <div
                  role="status"
                  className={`text-xs px-3.5 py-2.5 rounded-lg border animate-ghs-panel ${
                    tcrFeedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  {tcrFeedback.text}
                </div>
              )}

              <div className="flex items-center justify-end">
                <button
                  type="submit"
                  disabled={
                    submittingTcr ||
                    tcrPreviewMinutes <= 0 ||
                    (tcrForm.requestType === 'correction' && !tcrForm.targetLogId)
                  }
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {submittingTcr ? 'Submitting...' : 'Submit for Admin Approval'}
                </button>
              </div>
            </form>
          </section>

          <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  My Time Entry &amp; Correction Requests
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Admin-approved entries automatically appear in your Time Logs
                </p>
              </div>
              <div className="text-xs text-slate-500 font-mono tabular-nums">
                {correctionRequests.length}{' '}
                {correctionRequests.length === 1 ? 'request' : 'requests'}
              </div>
            </div>

            {loadingCorrections ? (
              <div className="p-6 space-y-3" aria-busy="true">
                {[1, 2, 3].map((row) => (
                  <div key={row} className="h-10 bg-slate-100 rounded-md animate-pulse" />
                ))}
              </div>
            ) : correctionRequests.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <Clock className="w-8 h-8 text-slate-300 mx-auto mb-3" />
                <p className="text-sm font-medium text-slate-900">
                  No time entry or correction requests yet
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Submit a missed punch or log correction above for Admin review.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-6 whitespace-nowrap">Date &amp; Type</th>
                      <th className="py-3 px-4 whitespace-nowrap">Requested</th>
                      <th className="py-3 px-4 whitespace-nowrap">Approved</th>
                      <th className="py-3 px-4 whitespace-nowrap">Reason</th>
                      <th className="py-3 px-4 whitespace-nowrap">Status</th>
                      <th className="py-3 px-4 whitespace-nowrap">Approver (Admin)</th>
                      <th className="py-3 px-4 whitespace-nowrap">Admin Note</th>
                      <th className="py-3 px-6 text-right whitespace-nowrap">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {correctionRequests.map((req) => (
                      <tr key={req.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-6 whitespace-nowrap">
                          <div className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                            {req.dateKey}
                          </div>
                          <div className="text-[11px] font-medium text-[#1577C8]">
                            {req.requestType === 'new_entry'
                              ? 'Missed Time Entry'
                              : 'Time Correction'}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          <div>
                            {req.requestedTimeIn} – {req.requestedTimeOut}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatDurationMinutes(req.requestedMinutes)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                          {req.status === 'approved' ? (
                            <div>
                              <div>
                                {req.approvedTimeIn} – {req.approvedTimeOut}
                              </div>
                              <div className="text-[11px] font-normal text-emerald-700">
                                {formatDurationMinutes(req.approvedMinutes)}
                              </div>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 max-w-[220px]">
                          <span className="line-clamp-2" title={req.reason}>
                            {req.reason}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          {req.status === 'approved' ? (
                            <span className="font-semibold text-emerald-700">Approved</span>
                          ) : req.status === 'rejected' ? (
                            <span className="font-semibold text-red-700">Rejected</span>
                          ) : (
                            <span className="font-semibold text-amber-700">
                              Pending Admin Approval
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          {req.approverUid ? (
                            <div>
                              <div className="font-medium text-slate-900">{req.approverName}</div>
                              <div className="text-[11px] font-mono text-slate-500">
                                {req.approverEmail}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">Admin Approval Required</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 max-w-[180px] truncate">
                          {req.adminNote || '—'}
                        </td>
                        <td className="py-3 px-6 text-right whitespace-nowrap">
                          {req.status === 'pending' ? (
                            <button
                              type="button"
                              onClick={() => void handleCancelCorrection(req)}
                              disabled={cancellingTcrId === req.id}
                              className="text-xs font-medium text-red-700 hover:text-red-800 underline underline-offset-2 disabled:opacity-40 cursor-pointer"
                            >
                              {cancellingTcrId === req.id ? 'Cancelling...' : 'Cancel'}
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* My Activity Logs Tab */}
      {activeTab === 'activity' && (
        <div key="emp-activity-tab" className="animate-ghs-panel">
          <ActivityLogsView
            logs={activityLogs}
            loading={loadingActivity}
            isAdminView={false}
            title="My Activity History"
            subtitle="Audit log of your time punches, note updates, overtime, time corrections, and Admin approvals"
          />
        </div>
      )}

      {/* Personal Attendance Logs Section (Visible on clock & logs tabs) */}
      {(activeTab === 'clock' || activeTab === 'logs') && (
      <section
        key={`emp-logs-${activeTab}`}
        className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden animate-ghs-panel"
      >
        <div className="px-6 py-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">My Attendance Logs</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Shift history synced from your PC time punches — update shift notes anytime
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search logs or notes..."
                aria-label="Search my logs"
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
              />
            </div>

            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              aria-label="Filter by date"
              className="px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:bg-white focus:border-slate-900"
            />

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'on_time', label: 'On Time' },
                  { id: 'late', label: 'Late' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPunctualityFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    punctualityFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {(dateFilter || searchQuery || punctualityFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setDateFilter('');
                  setSearchQuery('');
                  setPunctualityFilter('all');
                }}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 whitespace-nowrap shrink-0"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {loadingLogs ? (
          <div className="p-6 space-y-3" aria-busy="true">
            {[1, 2, 3, 4].map((row) => (
              <div key={row} className="h-10 bg-slate-100 rounded-md animate-pulse" />
            ))}
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <Clock className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-900">No attendance logs found</p>
            <p className="text-xs text-slate-500 mt-1">
              {logs.length === 0
                ? 'Click Time In on your Time Clock to record your first shift.'
                : 'Try clearing your date or search filters to see earlier records.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-6 whitespace-nowrap">Date</th>
                  <th className="py-3 px-4 whitespace-nowrap">PC Time In</th>
                  <th className="py-3 px-4 whitespace-nowrap">Location In</th>
                  <th className="py-3 px-4 whitespace-nowrap">PC Time Out</th>
                  <th className="py-3 px-4 whitespace-nowrap">Location Out</th>
                  <th className="py-3 px-4 whitespace-nowrap text-right">Duration</th>
                  <th className="py-3 px-4 whitespace-nowrap">Punctuality</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-6 whitespace-nowrap">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredLogs.map((log) => {
                  const isActive = log.status === 'clocked_in';
                  const liveMinutes = isActive
                    ? Math.max(0, Math.round((pcClock.epochMs - log.pcTimeInMs) / 60000))
                    : log.durationMinutes;

                  return (
                    <tr key={log.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-6 font-mono tabular-nums text-xs text-slate-900 whitespace-nowrap">
                        {log.pcDateKey}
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
                              title={log.locationInLabel || `${log.locationInLat}, ${log.locationInLng}`}
                              className="inline-flex items-center gap-1 text-slate-800 hover:text-slate-950 underline underline-offset-2 truncate max-w-full"
                            >
                              <span className="truncate">
                                {log.locationInLabel || `${log.locationInLat.toFixed(4)}, ${log.locationInLng.toFixed(4)}`}
                              </span>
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
                        {log.pcTimeOutDisplay || '—'}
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
                              title={log.locationOutLabel || `${log.locationOutLat}, ${log.locationOutLng}`}
                              className="inline-flex items-center gap-1 text-slate-800 hover:text-slate-950 underline underline-offset-2 truncate max-w-full"
                            >
                              <span className="truncate">
                                {log.locationOutLabel || `${log.locationOutLat.toFixed(4)}, ${log.locationOutLng.toFixed(4)}`}
                              </span>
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
                        {formatDurationMinutes(liveMinutes)}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {log.punctuality === 'late' ? (
                          <span className="font-medium text-amber-700">Late</span>
                        ) : (
                          <span className="font-medium text-emerald-700">On Time</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {isActive ? (
                          <span className="font-semibold text-emerald-700">Clocked In</span>
                        ) : (
                          <span className="text-slate-600">Completed</span>
                        )}
                      </td>
                      <td className="py-3 px-6 text-xs text-slate-600 max-w-[260px]">
                        <div className="flex items-center justify-between gap-2.5">
                          <span className="truncate">{log.notes || '—'}</span>
                          <div className="inline-flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEditNoteModal(log)}
                              title="Edit shift note"
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1577C8] hover:text-slate-900 cursor-pointer"
                            >
                              <Edit3 className="w-3 h-3" />
                              Note
                            </button>
                            <button
                              type="button"
                              onClick={() => openCorrectionForLog(log)}
                              title="Request time correction from Admin"
                              className="text-[11px] font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 cursor-pointer"
                            >
                              Correct
                            </button>
                          </div>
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

      {viewingPayslip && (
        <PayslipStatementModal payslip={viewingPayslip} onClose={() => setViewingPayslip(null)} />
      )}

      {/* MODAL: Edit Employee Shift Note */}
      {editingLogNote && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="emp-edit-note-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 animate-ghs-backdrop"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-lg animate-ghs-modal">
            <div className="flex items-center justify-between mb-4">
              <h3 id="emp-edit-note-title" className="text-base font-semibold text-slate-900">
                Edit Shift Note ({editingLogNote.pcDateKey})
              </h3>
              <button
                type="button"
                onClick={() => setEditingLogNote(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveLogNote} className="space-y-4">
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                {editingLogNote.pcTimeInDisplay} – {editingLogNote.pcTimeOutDisplay || 'Active'}
              </p>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Shift Note
                </label>
                <input
                  type="text"
                  value={editNoteText}
                  onChange={(e) => setEditNoteText(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                  placeholder="Add shift note or handoff summary..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditingLogNote(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingNote}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {savingNote ? 'Saving...' : 'Save Note'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
