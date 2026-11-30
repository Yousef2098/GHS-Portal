import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CalendarOff,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RotateCcw,
  Search,
  Trash2,
  UserX,
  Users,
  X,
} from 'lucide-react';
import {
  AttendanceOverrideStatus,
  AttendanceStatusRecord,
  BLUEPRINT_LIMITS,
  EmployeeRecord,
  OvertimeRequestRecord,
  PayslipRecord,
  TimeLogRecord,
} from '@/src/lib/blueprint';
import {
  DailyAttendanceCsvRow,
  adminClearAttendanceStatus,
  adminDeleteAllEmployeeAttendance,
  adminDeleteEmployeeAndAttendance,
  adminDeleteEmployeeDayAttendance,
  adminSetAttendanceStatus,
  exportDailySummaryToCsv,
} from '@/src/lib/attendanceService';
import { formatDurationMinutes } from '@/src/lib/pcClock';
import { ExportAttendanceSalaryModal } from './ExportAttendanceSalaryModal';

interface AttendanceDashboardProps {
  adminUid: string;
  employees: EmployeeRecord[];
  logs: TimeLogRecord[];
  attendanceStatuses: AttendanceStatusRecord[];
  overtimeRequests: OvertimeRequestRecord[];
  payslips: PayslipRecord[];
  todayDateKey: string;
  nowEpochMs: number;
  loadingEmployees: boolean;
  onNotify: (msg: { type: 'success' | 'error'; text: string }) => void;
  onEditTimeEntry: (log: TimeLogRecord) => void;
}

type DailyClassification = 'present' | 'absent' | 'leave';
type DashboardFilter = 'all' | DailyClassification;

interface EvaluatedRow {
  employee: EmployeeRecord;
  classification: DailyClassification;
  override?: AttendanceStatusRecord;
  dayLogs: TimeLogRecord[];
  isClockedInNow: boolean;
  firstInDisplay: string;
  punctuality: 'on_time' | 'late' | null;
  totalMinutes: number;
  detailLabel: string;
  notes: string;
}

const LEAVE_PRESETS = [
  'Paid Leave',
  'Sick Leave',
  'Vacation Leave',
  'Emergency Leave',
  'Maternity / Paternity Leave',
  'Official Business',
];

const ABSENT_PRESETS = [
  'Unexcused Absence',
  'No Call / No Show',
  'Medical Absence',
  'Personal Emergency',
];

export const AttendanceDashboard: React.FC<AttendanceDashboardProps> = ({
  adminUid,
  employees,
  logs,
  attendanceStatuses,
  overtimeRequests,
  payslips,
  todayDateKey,
  nowEpochMs,
  loadingEmployees,
  onNotify,
  onEditTimeEntry,
}) => {
  const [selectedDate, setSelectedDate] = useState(todayDateKey);
  const [statusFilter, setStatusFilter] = useState<DashboardFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Mark Leave / Absent Modal State
  const [modalEmployee, setModalEmployee] = useState<EmployeeRecord | null>(null);
  const [modalExistingOverride, setModalExistingOverride] = useState<AttendanceStatusRecord | null>(null);
  const [modalStatus, setModalStatus] = useState<AttendanceOverrideStatus>('leave');
  const [modalReason, setModalReason] = useState('Paid Leave');
  const [modalNotes, setModalNotes] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);
  const [deletingStatus, setDeletingStatus] = useState(false);

  // Delete Attendance Modal State
  const [deleteModalRow, setDeleteModalRow] = useState<EvaluatedRow | null>(null);
  const [deletingScope, setDeletingScope] = useState<'day' | 'all_logs' | 'employee' | null>(null);
  const [showExportSalaryModal, setShowExportSalaryModal] = useState(false);

  const isViewingToday = selectedDate === todayDateKey;

  const evaluatedRows = useMemo<EvaluatedRow[]>(() => {
    const logsByUid = new Map<string, TimeLogRecord[]>();
    for (const log of logs) {
      if (log.pcDateKey !== selectedDate) continue;
      const list = logsByUid.get(log.employeeUid) || [];
      list.push(log);
      logsByUid.set(log.employeeUid, list);
    }

    const overrideByUid = new Map<string, AttendanceStatusRecord>();
    for (const rec of attendanceStatuses) {
      if (rec.dateKey === selectedDate) {
        overrideByUid.set(rec.employeeUid, rec);
      }
    }

    return employees.map((emp) => {
      const dayLogs = (logsByUid.get(emp.uid) || []).slice().sort((a, b) => a.pcTimeInMs - b.pcTimeInMs);
      const override = overrideByUid.get(emp.uid);
      const hasPunchOnDate = dayLogs.length > 0;
      const isClockedInToday = isViewingToday && emp.currentStatus === 'clocked_in';

      if (hasPunchOnDate || isClockedInToday) {
        const firstLog = dayLogs[0];
        let totalMinutes = 0;
        for (const l of dayLogs) {
          totalMinutes +=
            l.status === 'clocked_in'
              ? Math.max(0, Math.round((nowEpochMs - l.pcTimeInMs) / 60000))
              : l.durationMinutes;
        }
        const firstInDisplay = firstLog?.pcTimeInDisplay || emp.lastClockInPcDisplay || '--';
        const punctuality = firstLog?.punctuality || null;
        const activeNow = isClockedInToday || dayLogs.some((l) => l.status === 'clocked_in');
        const detailParts = [
          `In ${firstInDisplay}`,
          punctuality === 'late' ? 'Late' : punctuality === 'on_time' ? 'On Time' : '',
          activeNow ? 'Active now' : totalMinutes > 0 ? formatDurationMinutes(totalMinutes) : 'Completed',
        ].filter(Boolean);

        return {
          employee: emp,
          classification: 'present',
          override,
          dayLogs,
          isClockedInNow: activeNow,
          firstInDisplay,
          punctuality,
          totalMinutes,
          detailLabel: detailParts.join(' · '),
          notes: dayLogs.map((l) => l.notes).filter(Boolean).join('; '),
        };
      }

      if (override?.status === 'leave') {
        return {
          employee: emp,
          classification: 'leave',
          override,
          dayLogs: [],
          isClockedInNow: false,
          firstInDisplay: '—',
          punctuality: null,
          totalMinutes: 0,
          detailLabel: override.reason || 'On Leave',
          notes: override.notes || '',
        };
      }

      if (override?.status === 'absent') {
        return {
          employee: emp,
          classification: 'absent',
          override,
          dayLogs: [],
          isClockedInNow: false,
          firstInDisplay: '—',
          punctuality: null,
          totalMinutes: 0,
          detailLabel: override.reason || 'Marked Absent',
          notes: override.notes || '',
        };
      }

      return {
        employee: emp,
        classification: 'absent',
        override: undefined,
        dayLogs: [],
        isClockedInNow: false,
        firstInDisplay: '—',
        punctuality: null,
        totalMinutes: 0,
        detailLabel: isViewingToday ? `No time-in yet (Shift ${emp.shiftStart})` : 'No time-in recorded',
        notes: '',
      };
    });
  }, [employees, logs, attendanceStatuses, selectedDate, isViewingToday, nowEpochMs]);

  const summary = useMemo(() => {
    const totalStaff = evaluatedRows.length;
    let presentCount = 0;
    let activeNowCount = 0;
    let absentCount = 0;
    let markedAbsentCount = 0;
    let leaveCount = 0;

    for (const row of evaluatedRows) {
      if (row.classification === 'present') {
        presentCount += 1;
        if (row.isClockedInNow) activeNowCount += 1;
      } else if (row.classification === 'leave') {
        leaveCount += 1;
      } else {
        absentCount += 1;
        if (row.override?.status === 'absent') markedAbsentCount += 1;
      }
    }

    const absentAndLeaveTotal = absentCount + leaveCount;
    const presentPct = totalStaff > 0 ? Math.round((presentCount / totalStaff) * 100) : 0;
    const leavePct = totalStaff > 0 ? Math.round((leaveCount / totalStaff) * 100) : 0;
    const absentPct = totalStaff > 0 ? Math.max(0, 100 - presentPct - leavePct) : 0;

    return {
      totalStaff,
      presentCount,
      activeNowCount,
      completedCount: Math.max(0, presentCount - activeNowCount),
      absentCount,
      markedAbsentCount,
      unmarkedAbsentCount: Math.max(0, absentCount - markedAbsentCount),
      leaveCount,
      absentAndLeaveTotal,
      presentPct,
      leavePct,
      absentPct,
    };
  }, [evaluatedRows]);

  const departmentBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { department: string; total: number; present: number; leave: number; absent: number }
    >();

    for (const row of evaluatedRows) {
      const dept = row.employee.department || 'General Staff';
      const entry = map.get(dept) || {
        department: dept,
        total: 0,
        present: 0,
        leave: 0,
        absent: 0,
      };
      entry.total += 1;
      if (row.classification === 'present') entry.present += 1;
      else if (row.classification === 'leave') entry.leave += 1;
      else entry.absent += 1;
      map.set(dept, entry);
    }

    return Array.from(map.values()).sort((a, b) => a.department.localeCompare(b.department));
  }, [evaluatedRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return evaluatedRows.filter((row) => {
      if (statusFilter !== 'all' && row.classification !== statusFilter) return false;
      if (q) {
        const text = `${row.employee.displayName} ${row.employee.email} ${row.employee.employeeCode} ${row.employee.department} ${row.detailLabel} ${row.notes}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
  }, [evaluatedRows, statusFilter, searchQuery]);

  const openMarkModal = (emp: EmployeeRecord, initialStatus: AttendanceOverrideStatus, existing?: AttendanceStatusRecord) => {
    setModalEmployee(emp);
    setModalExistingOverride(existing || null);
    setModalStatus(initialStatus);
    if (existing && existing.status === initialStatus && existing.reason) {
      setModalReason(existing.reason);
    } else {
      setModalReason(initialStatus === 'leave' ? LEAVE_PRESETS[0] : ABSENT_PRESETS[0]);
    }
    setModalNotes(existing?.notes || '');
  };

  const handleSaveStatusModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalEmployee) return;
    setSavingStatus(true);
    try {
      await adminSetAttendanceStatus(adminUid, {
        dateKey: selectedDate,
        employee: modalEmployee,
        status: modalStatus,
        reason: modalReason,
        notes: modalNotes,
      });
      onNotify({
        type: 'success',
        text: `${modalEmployee.displayName} marked as ${
          modalStatus === 'leave' ? 'On Leave' : 'Absent'
        } for ${selectedDate}.`,
      });
      setModalEmployee(null);
      setModalExistingOverride(null);
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to save attendance status.',
      });
    } finally {
      setSavingStatus(false);
    }
  };

  const handleDeleteStatusModal = async () => {
    if (!modalEmployee || !modalExistingOverride) return;
    setDeletingStatus(true);
    try {
      await adminClearAttendanceStatus(selectedDate, modalEmployee.uid);
      onNotify({
        type: 'success',
        text: `Deleted attendance status for ${modalEmployee.displayName} (${selectedDate}).`,
      });
      setModalEmployee(null);
      setModalExistingOverride(null);
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to delete attendance status.',
      });
    } finally {
      setDeletingStatus(false);
    }
  };

  const handleClearOverride = async (row: EvaluatedRow) => {
    try {
      await adminClearAttendanceStatus(selectedDate, row.employee.uid);
      onNotify({
        type: 'success',
        text: `Cleared leave/absence status for ${row.employee.displayName} on ${selectedDate}.`,
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to clear status.',
      });
    }
  };

  const handleDeleteAttendanceScope = async (scope: 'day' | 'all_logs' | 'employee') => {
    if (!deleteModalRow) return;
    const { employee, dayLogs, override } = deleteModalRow;
    setDeletingScope(scope);
    try {
      if (scope === 'day') {
        await adminDeleteEmployeeDayAttendance(
          employee,
          selectedDate,
          dayLogs,
          Boolean(override)
        );
        onNotify({
          type: 'success',
          text: `Deleted attendance record for ${employee.displayName} on ${selectedDate}.`,
        });
      } else if (scope === 'all_logs') {
        const count = await adminDeleteAllEmployeeAttendance(employee);
        onNotify({
          type: 'success',
          text: `Cleared ${count} attendance record${count === 1 ? '' : 's'} for ${employee.displayName}.`,
        });
      } else {
        await adminDeleteEmployeeAndAttendance(employee);
        onNotify({
          type: 'success',
          text: `Removed ${employee.displayName} and all their attendance records from the portal.`,
        });
      }
      setDeleteModalRow(null);
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to delete attendance.',
      });
    } finally {
      setDeletingScope(null);
    }
  };

  const handleExportDaily = () => {
    const csvRows: DailyAttendanceCsvRow[] = filteredRows.map((r) => ({
      dateKey: selectedDate,
      employeeCode: r.employee.employeeCode,
      employeeName: r.employee.displayName,
      email: r.employee.email,
      department: r.employee.department,
      shiftStart: r.employee.shiftStart,
      classification:
        r.classification === 'present'
          ? 'Present'
          : r.classification === 'leave'
            ? 'On Leave'
            : 'Absent',
      detail: r.detailLabel,
      notes: r.notes,
    }));
    exportDailySummaryToCsv(selectedDate, csvRows);
  };

  return (
    <div className="space-y-6">
      {/* 4-Column Present / Absent / On Leave Totals */}
      <section aria-label="Daily Attendance Totals" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Total Present</p>
            <CheckCircle2 className="w-4 h-4 text-[#4B9B23] shrink-0" />
          </div>
          <p className="mt-2 font-mono tabular-nums text-3xl font-bold text-slate-900">
            {summary.presentCount}{' '}
            <span className="text-sm font-normal text-slate-400">/ {summary.totalStaff}</span>
          </p>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {summary.presentPct}% attendance · {summary.activeNowCount} active
          </p>
        </div>

        <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Total Absent</p>
            <UserX className="w-4 h-4 text-red-700 shrink-0" />
          </div>
          <p className="mt-2 font-mono tabular-nums text-3xl font-bold text-red-700">
            {summary.absentCount}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {summary.markedAbsentCount} marked · {summary.unmarkedAbsentCount} no punch
          </p>
        </div>

        <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Total On Leave</p>
            <CalendarOff className="w-4 h-4 text-amber-700 shrink-0" />
          </div>
          <p className="mt-2 font-mono tabular-nums text-3xl font-bold text-amber-700">
            {summary.leaveCount}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            Scheduled or approved leave
          </p>
        </div>

        <div className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-5 ghs-card-hover animate-ghs-stagger-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Total Absents / Leave</p>
            <Users className="w-4 h-4 text-[#1577C8] shrink-0" />
          </div>
          <p className="mt-2 font-mono tabular-nums text-3xl font-bold text-slate-900">
            {summary.absentAndLeaveTotal}{' '}
            <span className="text-sm font-normal text-slate-400">/ {summary.totalStaff}</span>
          </p>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {summary.absentCount} absent + {summary.leaveCount} leave
          </p>
        </div>
      </section>

      {/* Visual Breakdown & Department Summary */}
      <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Daily Attendance Distribution
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              {selectedDate} {isViewingToday ? '(Today)' : ''} · {summary.totalStaff} total staff
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600">
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <span>Date:</span>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value || todayDateKey)}
                aria-label="Dashboard date"
                className="px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900"
              />
            </label>

            {!isViewingToday && (
              <button
                type="button"
                onClick={() => setSelectedDate(todayDateKey)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                Today
              </button>
            )}

            <button
              type="button"
              onClick={handleExportDaily}
              disabled={filteredRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export Daily CSV
            </button>

            <button
              type="button"
              onClick={() => setShowExportSalaryModal(true)}
              disabled={employees.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Attendance &amp; Salary CSV
            </button>
          </div>
        </div>

        {/* Distribution Bar */}
        <div className="space-y-2">
          <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden flex">
            {summary.presentPct > 0 && (
              <div
                style={{ width: `${summary.presentPct}%` }}
                className="bg-[#4B9B23] h-full transition-all duration-300"
                title={`Present: ${summary.presentCount}`}
              />
            )}
            {summary.leavePct > 0 && (
              <div
                style={{ width: `${summary.leavePct}%` }}
                className="bg-amber-500 h-full transition-all duration-300"
                title={`On Leave: ${summary.leaveCount}`}
              />
            )}
            {summary.absentPct > 0 && (
              <div
                style={{ width: `${summary.absentPct}%` }}
                className="bg-red-600 h-full transition-all duration-300"
                title={`Absent: ${summary.absentCount}`}
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs text-slate-600 font-mono tabular-nums">
            <span className="inline-flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#4B9B23] inline-block" />
              Present: {summary.presentCount} ({summary.presentPct}%)
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" />
              On Leave: {summary.leaveCount} ({summary.leavePct}%)
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-xs bg-red-600 inline-block" />
              Absent: {summary.absentCount} ({summary.absentPct}%)
            </span>
          </div>
        </div>

        {/* Department Summary Table */}
        {departmentBreakdown.length > 0 && (
          <div className="pt-4 border-t border-slate-200 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2 pr-4 whitespace-nowrap">Department</th>
                  <th className="py-2 px-4 text-right whitespace-nowrap">Total Staff</th>
                  <th className="py-2 px-4 text-right whitespace-nowrap">Present</th>
                  <th className="py-2 px-4 text-right whitespace-nowrap">On Leave</th>
                  <th className="py-2 px-4 text-right whitespace-nowrap">Absent</th>
                  <th className="py-2 pl-4 text-right whitespace-nowrap">Attendance Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {departmentBreakdown.map((dept) => {
                  const rate = dept.total > 0 ? Math.round((dept.present / dept.total) * 100) : 0;
                  return (
                    <tr key={dept.department} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-4 font-medium text-slate-900 whitespace-nowrap">
                        {dept.department}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {dept.total}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700">
                        {dept.present}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-amber-700">
                        {dept.leave}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-red-700">
                        {dept.absent}
                      </td>
                      <td className="py-2.5 pl-4 text-right font-mono tabular-nums text-slate-700">
                        {rate}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Daily Roster Breakdown Table */}
      <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Staff Attendance Breakdown ({selectedDate})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              View Present staff or mark Absent and On Leave records for any employee
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search staff, dept, reason..."
                aria-label="Search attendance dashboard"
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: `All (${summary.totalStaff})` },
                  { id: 'present', label: `Present (${summary.presentCount})` },
                  { id: 'absent', label: `Absent (${summary.absentCount})` },
                  { id: 'leave', label: `On Leave (${summary.leaveCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                    statusFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loadingEmployees ? (
          <div className="p-6 space-y-3" aria-busy="true">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-11 bg-slate-100 rounded-md animate-pulse" />
            ))}
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <Users className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-900">No matching staff records</p>
            <p className="text-xs text-slate-500 mt-1">
              Adjust your search or status filter to view other staff members.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-6 whitespace-nowrap">Employee</th>
                  <th className="py-3 px-4 whitespace-nowrap">Code & Dept</th>
                  <th className="py-3 px-4 whitespace-nowrap">Shift</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-4 whitespace-nowrap">Details</th>
                  <th className="py-3 px-4 whitespace-nowrap">Notes</th>
                  <th className="py-3 px-6 whitespace-nowrap text-right">Mark Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredRows.map((row) => (
                  <tr key={row.employee.uid} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-6">
                      <div className="text-sm font-medium text-slate-900">
                        {row.employee.displayName}
                      </div>
                      <div className="text-xs text-slate-500">
                        {row.employee.username
                          ? `@${row.employee.username} · Staff Login`
                          : row.employee.email}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <div className="font-mono tabular-nums text-slate-800">
                        {row.employee.employeeCode}
                      </div>
                      <div className="text-slate-500">{row.employee.department}</div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {row.employee.shiftStart}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      {row.classification === 'present' ? (
                        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          Present
                        </span>
                      ) : row.classification === 'leave' ? (
                        <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700">
                          <CalendarOff className="w-3.5 h-3.5 shrink-0" />
                          On Leave
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 font-semibold text-red-700">
                          <UserX className="w-3.5 h-3.5 shrink-0" />
                          Absent
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 max-w-[240px]">
                      <span className="block truncate" title={row.detailLabel}>
                        {row.detailLabel}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 max-w-[200px] truncate">
                      {row.notes || '—'}
                    </td>
                    <td className="py-3 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        {row.classification === 'present' ? (
                          row.dayLogs[0] ? (
                            <button
                              type="button"
                              onClick={() => onEditTimeEntry(row.dayLogs[0])}
                              className="text-xs font-medium text-[#1577C8] hover:text-slate-900 underline underline-offset-2 cursor-pointer"
                            >
                              Edit Time
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">Timed In</span>
                          )
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openMarkModal(row.employee, 'leave', row.override)}
                              className="text-xs font-medium text-amber-700 hover:text-amber-900 underline underline-offset-2 cursor-pointer"
                            >
                              {row.classification === 'leave' ? 'Edit Leave' : 'Mark Leave'}
                            </button>
                            <button
                              type="button"
                              onClick={() => openMarkModal(row.employee, 'absent', row.override)}
                              className="text-xs font-medium text-red-700 hover:text-red-900 underline underline-offset-2 cursor-pointer"
                            >
                              {row.override?.status === 'absent' ? 'Edit Absent' : 'Mark Absent'}
                            </button>
                            {row.override && (
                              <button
                                type="button"
                                onClick={() => void handleClearOverride(row)}
                                className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                              >
                                Clear
                              </button>
                            )}
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setDeleteModalRow(row)}
                          aria-label={`Delete attendance for ${row.employee.displayName}`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* MODAL: Mark Absent or On Leave */}
      {modalEmployee && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mark-status-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 animate-ghs-backdrop"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-lg animate-ghs-modal">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 id="mark-status-title" className="text-base font-semibold text-slate-900">
                  Update Daily Attendance Status
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {modalEmployee.displayName} · <span className="font-mono">{selectedDate}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalEmployee(null)}
                aria-label="Close modal"
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveStatusModal} className="space-y-4">
              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">
                  Classification
                </span>
                <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setModalStatus('leave');
                      setModalReason(LEAVE_PRESETS[0]);
                    }}
                    className={`py-2 text-xs font-semibold rounded-md cursor-pointer ${
                      modalStatus === 'leave'
                        ? 'bg-white text-amber-800 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    On Leave
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setModalStatus('absent');
                      setModalReason(ABSENT_PRESETS[0]);
                    }}
                    className={`py-2 text-xs font-semibold rounded-md cursor-pointer ${
                      modalStatus === 'absent'
                        ? 'bg-white text-red-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Absent
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="attendance-status-reason"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {modalStatus === 'leave' ? 'Leave Type' : 'Absence Reason'}
                </label>
                <select
                  id="attendance-status-reason"
                  value={modalReason}
                  onChange={(e) => setModalReason(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900"
                >
                  {(modalStatus === 'leave' ? LEAVE_PRESETS : ABSENT_PRESETS).map((preset) => (
                    <option key={preset} value={preset}>
                      {preset}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="attendance-status-notes"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Notes (Optional)
                </label>
                <input
                  id="attendance-status-notes"
                  type="text"
                  value={modalNotes}
                  onChange={(e) => setModalNotes(e.target.value)}
                  maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                  placeholder={
                    modalStatus === 'leave'
                      ? 'e.g. Approved PTO, returning Monday'
                      : 'e.g. Notified supervisor at 08:30'
                  }
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
                />
              </div>

              <div
                className={`pt-2 flex items-center gap-3 ${
                  modalExistingOverride ? 'justify-between' : 'justify-end'
                }`}
              >
                {modalExistingOverride && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteStatusModal()}
                    disabled={deletingStatus || savingStatus}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {deletingStatus ? 'Deleting...' : 'Delete Attendance'}
                  </button>
                )}

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setModalEmployee(null);
                      setModalExistingOverride(null);
                    }}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingStatus || deletingStatus}
                    className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    {savingStatus ? 'Saving...' : 'Save Status'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Delete Attendance Options from Dashboard */}
      {deleteModalRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dashboard-delete-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 animate-ghs-backdrop"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-lg animate-ghs-modal space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="dashboard-delete-title" className="text-base font-semibold text-slate-900">
                  Delete Attendance
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {deleteModalRow.employee.displayName} ({deleteModalRow.employee.employeeCode}) ·{' '}
                  <span className="font-mono">{selectedDate}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteModalRow(null)}
                disabled={Boolean(deletingScope)}
                aria-label="Close modal"
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              {(deleteModalRow.dayLogs.length > 0 || Boolean(deleteModalRow.override)) && (
                <button
                  type="button"
                  onClick={() => void handleDeleteAttendanceScope('day')}
                  disabled={Boolean(deletingScope)}
                  className="w-full text-left px-4 py-3 rounded-lg border border-red-200 bg-red-50/70 hover:bg-red-100/70 disabled:opacity-50 cursor-pointer"
                >
                  <div className="text-xs font-semibold text-red-800">
                    {deletingScope === 'day'
                      ? 'Deleting daily attendance...'
                      : `Delete Attendance for ${selectedDate}`}
                  </div>
                  <div className="text-xs text-red-700/80 mt-0.5">
                    Removes {deleteModalRow.dayLogs.length} punch
                    {deleteModalRow.dayLogs.length === 1 ? '' : 'es'}
                    {deleteModalRow.override ? ' and Leave/Absent status' : ''} for this date.
                  </div>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleDeleteAttendanceScope('all_logs')}
                disabled={Boolean(deletingScope)}
                className="w-full text-left px-4 py-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                <div className="text-xs font-semibold text-slate-900">
                  {deletingScope === 'all_logs'
                    ? 'Clearing attendance history...'
                    : 'Clear All Attendance History'}
                </div>
                <div className="text-xs text-slate-600 mt-0.5">
                  Deletes all time logs and leave/absent records for this employee while keeping their account in the roster.
                </div>
              </button>

              <button
                type="button"
                onClick={() => void handleDeleteAttendanceScope('employee')}
                disabled={Boolean(deletingScope)}
                className="w-full text-left px-4 py-3 rounded-lg border border-red-300 bg-white hover:bg-red-50 disabled:opacity-50 cursor-pointer"
              >
                <div className="text-xs font-semibold text-red-700">
                  {deletingScope === 'employee'
                    ? 'Removing employee...'
                    : 'Remove Employee & All Attendance'}
                </div>
                <div className="text-xs text-slate-600 mt-0.5">
                  Permanently removes this employee and all their attendance records from the dashboard and roster.
                </div>
              </button>
            </div>

            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={() => setDeleteModalRow(null)}
                disabled={Boolean(deletingScope)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                Cancel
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
          defaultStartDate={`${selectedDate.slice(0, 8)}01`}
          defaultEndDate={selectedDate}
          nowEpochMs={nowEpochMs}
          onClose={() => setShowExportSalaryModal(false)}
          onExported={(count, s, e) =>
            onNotify({
              type: 'success',
              text: `Exported attendance & salary CSV for ${count} employee${count === 1 ? '' : 's'} (${s} to ${e}).`,
            })
          }
        />
      )}
    </div>
  );
};
