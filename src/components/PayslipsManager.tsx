import React, { useMemo, useState } from 'react';
import {
  Calculator,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  AttendanceStatusRecord,
  BLUEPRINT_LIMITS,
  EmployeeRecord,
  OvertimeRequestRecord,
  PayslipCurrency,
  PayslipRecord,
  PayslipStatus,
  TimeLogRecord,
} from '@/src/lib/blueprint';
import {
  adminCreatePayslip,
  adminDeletePayslip,
  adminUpdatePayslip,
  formatMoney,
} from '@/src/lib/attendanceService';
import { ExportAttendanceSalaryModal } from './ExportAttendanceSalaryModal';
import { PayslipStatementModal } from './PayslipStatementModal';

interface PayslipsManagerProps {
  adminUid: string;
  employees: EmployeeRecord[];
  logs: TimeLogRecord[];
  attendanceStatuses: AttendanceStatusRecord[];
  overtimeRequests: OvertimeRequestRecord[];
  payslips: PayslipRecord[];
  todayDateKey: string;
  nowEpochMs: number;
  onNotify: (msg: { type: 'success' | 'error'; text: string }) => void;
}

export const PayslipsManager: React.FC<PayslipsManagerProps> = ({
  adminUid,
  employees,
  logs,
  attendanceStatuses,
  overtimeRequests,
  payslips,
  todayDateKey,
  nowEpochMs,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | PayslipStatus>('all');
  const [viewingPayslip, setViewingPayslip] = useState<PayslipRecord | null>(null);
  const [showExportSalaryModal, setShowExportSalaryModal] = useState(false);

  // Create / Edit Payslip Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPayslip, setEditingPayslip] = useState<PayslipRecord | null>(null);
  const [selectedUid, setSelectedUid] = useState('');
  const [form, setForm] = useState({
    payPeriodLabel: '',
    payPeriodStart: todayDateKey.slice(0, 8) + '01',
    payPeriodEnd: todayDateKey,
    payDate: todayDateKey,
    currency: 'PHP' as PayslipCurrency,
    hourlyRate: 0,
    regularHours: 0,
    overtimeHours: 0,
    basicPay: 0,
    overtimePay: 0,
    allowances: 0,
    deductions: 0,
    status: 'issued' as PayslipStatus,
    notes: '',
  });
  const [saving, setSaving] = useState(false);

  const filteredPayslips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return payslips.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (q) {
        const text = `${p.employeeName} ${p.employeeCode} ${p.department} ${p.payPeriodLabel} ${p.notes}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
  }, [payslips, searchQuery, statusFilter]);

  const computeLoggedHours = (uid: string, startDate: string, endDate: string): number => {
    let totalMinutes = 0;
    for (const log of logs) {
      if (
        log.employeeUid === uid &&
        log.status === 'clocked_out' &&
        log.pcDateKey >= startDate &&
        log.pcDateKey <= endDate
      ) {
        totalMinutes += log.durationMinutes;
      }
    }
    return Math.round((totalMinutes / 60) * 100) / 100;
  };

  const computeApprovedOvertimeHours = (
    uid: string,
    startDate: string,
    endDate: string
  ): number => {
    let totalMinutes = 0;
    for (const ot of overtimeRequests) {
      if (
        ot.employeeUid === uid &&
        ot.status === 'approved' &&
        ot.dateKey >= startDate &&
        ot.dateKey <= endDate
      ) {
        totalMinutes += Math.max(0, ot.approvedMinutes);
      }
    }
    return Math.round((totalMinutes / 60) * 100) / 100;
  };

  const openCreateModal = () => {
    const defaultEmp = employees[0];
    const start = todayDateKey.slice(0, 8) + '01';
    const end = todayDateKey;
    const hours = defaultEmp ? computeLoggedHours(defaultEmp.uid, start, end) : 0;
    const otHours = defaultEmp ? computeApprovedOvertimeHours(defaultEmp.uid, start, end) : 0;
    setEditingPayslip(null);
    setSelectedUid(defaultEmp?.uid || '');
    setForm({
      payPeriodLabel: `${start} to ${end}`,
      payPeriodStart: start,
      payPeriodEnd: end,
      payDate: todayDateKey,
      currency: 'PHP',
      hourlyRate: 0,
      regularHours: hours,
      overtimeHours: otHours,
      basicPay: 0,
      overtimePay: 0,
      allowances: 0,
      deductions: 0,
      status: 'issued',
      notes: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (p: PayslipRecord) => {
    setEditingPayslip(p);
    setSelectedUid(p.employeeUid);
    setForm({
      payPeriodLabel: p.payPeriodLabel,
      payPeriodStart: p.payPeriodStart,
      payPeriodEnd: p.payPeriodEnd,
      payDate: p.payDate,
      currency: p.currency,
      hourlyRate: p.hourlyRate,
      regularHours: p.regularHours,
      overtimeHours: p.overtimeHours,
      basicPay: p.basicPay,
      overtimePay: p.overtimePay,
      allowances: p.allowances,
      deductions: p.deductions,
      status: p.status,
      notes: p.notes,
    });
    setModalOpen(true);
  };

  const handleSyncHoursFromLogs = () => {
    if (!selectedUid) return;
    const hours = computeLoggedHours(selectedUid, form.payPeriodStart, form.payPeriodEnd);
    const otHours = computeApprovedOvertimeHours(
      selectedUid,
      form.payPeriodStart,
      form.payPeriodEnd
    );
    const nextBasic =
      form.hourlyRate > 0 ? Math.round(hours * form.hourlyRate * 100) / 100 : form.basicPay;
    const nextOtPay =
      form.hourlyRate > 0
        ? Math.round(otHours * form.hourlyRate * 1.25 * 100) / 100
        : form.overtimePay;
    setForm((prev) => ({
      ...prev,
      regularHours: hours,
      overtimeHours: otHours,
      basicPay: nextBasic,
      overtimePay: nextOtPay,
    }));
  };

  const handleRateOrHoursChange = (field: 'hourlyRate' | 'regularHours' | 'overtimeHours', value: number) => {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (next.hourlyRate > 0) {
        if (field === 'hourlyRate' || field === 'regularHours') {
          next.basicPay = Math.round(next.hourlyRate * next.regularHours * 100) / 100;
        }
        if (field === 'hourlyRate' || field === 'overtimeHours') {
          next.overtimePay = Math.round(next.hourlyRate * 1.25 * next.overtimeHours * 100) / 100;
        }
      }
      return next;
    });
  };

  const previewGross = Math.max(0, form.basicPay + form.overtimePay + form.allowances);
  const previewNet = Math.max(0, previewGross - form.deductions);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmp = employees.find((emp) => emp.uid === selectedUid);
    if (!editingPayslip && !targetEmp) {
      onNotify({ type: 'error', text: 'Please select an employee.' });
      return;
    }

    setSaving(true);
    try {
      if (editingPayslip) {
        await adminUpdatePayslip(editingPayslip, form);
        onNotify({
          type: 'success',
          text: `Updated payslip for ${editingPayslip.employeeName} (${form.payPeriodLabel}).`,
        });
      } else if (targetEmp) {
        await adminCreatePayslip(adminUid, targetEmp, form);
        onNotify({
          type: 'success',
          text: `Payslip ${form.status === 'issued' ? 'issued' : 'saved as draft'} for ${targetEmp.displayName}.`,
        });
      }
      setModalOpen(false);
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to save payslip.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (p: PayslipRecord) => {
    try {
      await adminDeletePayslip(p.id);
      onNotify({
        type: 'success',
        text: `Removed payslip for ${p.employeeName} (${p.payPeriodLabel}).`,
      });
    } catch (error) {
      onNotify({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to delete payslip.',
      });
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Employee Payslips</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Create, calculate from logged hours, and issue payslips for employees to view
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search employee or period..."
                aria-label="Search payslips"
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'issued', label: 'Issued' },
                  { id: 'draft', label: 'Drafts' },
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

            <button
              type="button"
              onClick={() => setShowExportSalaryModal(true)}
              disabled={employees.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Attendance &amp; Salary CSV
            </button>

            <button
              type="button"
              onClick={openCreateModal}
              disabled={employees.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Issue Payslip
            </button>
          </div>
        </div>

        {filteredPayslips.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <FileText className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-900">No payslips created yet</p>
            <p className="text-xs text-slate-500 mt-1">
              Click Issue Payslip to generate a pay statement from logged attendance hours.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-6 whitespace-nowrap">Employee</th>
                  <th className="py-3 px-4 whitespace-nowrap">Pay Period</th>
                  <th className="py-3 px-4 whitespace-nowrap">Pay Date</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Hours</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Gross Pay</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Deductions</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Net Pay</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-6 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredPayslips.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-6">
                      <div className="text-sm font-medium text-slate-900">{p.employeeName}</div>
                      <div className="text-xs text-slate-500 font-mono">
                        {p.employeeCode} · {p.department}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                      <div className="font-medium text-slate-900">{p.payPeriodLabel}</div>
                      <div className="font-mono tabular-nums text-slate-400">
                        {p.payPeriodStart} – {p.payPeriodEnd}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {p.payDate}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 text-right whitespace-nowrap">
                      {(p.regularHours + p.overtimeHours).toFixed(2)}h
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
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      {p.status === 'issued' ? (
                        <span className="font-semibold text-emerald-700">Issued</span>
                      ) : (
                        <span className="font-medium text-amber-700">Draft</span>
                      )}
                    </td>
                    <td className="py-3 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setViewingPayslip(p)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#1577C8] hover:text-slate-900 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(p)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(p)}
                          aria-label={`Delete payslip for ${p.employeeName}`}
                          className="text-slate-400 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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

      {viewingPayslip && (
        <PayslipStatementModal payslip={viewingPayslip} onClose={() => setViewingPayslip(null)} />
      )}

      {/* MODAL: Create / Edit Payslip */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="payslip-editor-title"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto animate-ghs-backdrop"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full p-6 shadow-lg animate-ghs-modal my-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 id="payslip-editor-title" className="text-base font-semibold text-slate-900">
                {editingPayslip ? `Edit Payslip (${editingPayslip.employeeName})` : 'Issue Employee Payslip'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Employee</label>
                  <select
                    value={selectedUid}
                    disabled={Boolean(editingPayslip)}
                    onChange={(e) => {
                      const nextUid = e.target.value;
                      setSelectedUid(nextUid);
                      const hrs = computeLoggedHours(nextUid, form.payPeriodStart, form.payPeriodEnd);
                      const otHrs = computeApprovedOvertimeHours(
                        nextUid,
                        form.payPeriodStart,
                        form.payPeriodEnd
                      );
                      setForm((prev) => ({
                        ...prev,
                        regularHours: hrs,
                        overtimeHours: otHrs,
                        basicPay:
                          prev.hourlyRate > 0
                            ? Math.round(hrs * prev.hourlyRate * 100) / 100
                            : prev.basicPay,
                        overtimePay:
                          prev.hourlyRate > 0
                            ? Math.round(otHrs * prev.hourlyRate * 1.25 * 100) / 100
                            : prev.overtimePay,
                      }));
                    }}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg disabled:opacity-60 focus:outline-none focus:bg-white focus:border-slate-900"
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
                    Pay Period Label
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.PAY_PERIOD_LABEL_MAX}
                    value={form.payPeriodLabel}
                    onChange={(e) => setForm({ ...form, payPeriodLabel: e.target.value })}
                    placeholder="Nov 1 – Nov 15, 2026"
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Period Start</label>
                  <input
                    type="date"
                    required
                    value={form.payPeriodStart}
                    onChange={(e) => setForm({ ...form, payPeriodStart: e.target.value })}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Period End</label>
                  <input
                    type="date"
                    required
                    value={form.payPeriodEnd}
                    onChange={(e) => setForm({ ...form, payPeriodEnd: e.target.value })}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Pay Date</label>
                  <input
                    type="date"
                    required
                    value={form.payDate}
                    onChange={(e) => setForm({ ...form, payDate: e.target.value })}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
                <span className="text-xs text-slate-600">
                  Pull completed shift hours &amp; Admin-approved overtime for this period
                </span>
                <button
                  type="button"
                  onClick={handleSyncHoursFromLogs}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-slate-900 bg-white border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                >
                  <Calculator className="w-3.5 h-3.5" />
                  Sync Hours
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
                  <select
                    value={form.currency}
                    onChange={(e) =>
                      setForm({ ...form, currency: e.target.value as PayslipCurrency })
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  >
                    <option value="PHP">PHP (₱)</option>
                    <option value="USD">USD ($)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Hourly Rate</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.hourlyRate}
                    onChange={(e) =>
                      handleRateOrHoursChange('hourlyRate', Number(e.target.value) || 0)
                    }
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Regular Hrs</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.regularHours}
                    onChange={(e) =>
                      handleRateOrHoursChange('regularHours', Number(e.target.value) || 0)
                    }
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Overtime Hrs</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.overtimeHours}
                    onChange={(e) =>
                      handleRateOrHoursChange('overtimeHours', Number(e.target.value) || 0)
                    }
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Basic Pay</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={form.basicPay}
                    onChange={(e) => setForm({ ...form, basicPay: Number(e.target.value) || 0 })}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Overtime Pay</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.overtimePay}
                    onChange={(e) =>
                      setForm({ ...form, overtimePay: Number(e.target.value) || 0 })
                    }
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Allowances</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.allowances}
                    onChange={(e) => setForm({ ...form, allowances: Number(e.target.value) || 0 })}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Deductions</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.deductions}
                    onChange={(e) => setForm({ ...form, deductions: Number(e.target.value) || 0 })}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Payslip Status
                  </label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value as PayslipStatus })}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  >
                    <option value="issued">Issued (Visible to Employee)</option>
                    <option value="draft">Draft (Admin Only)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                  <input
                    type="text"
                    maxLength={BLUEPRINT_LIMITS.NOTES_MAX}
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    placeholder="SSS, PhilHealth, Pag-IBIG, Night Diff..."
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between bg-slate-900 text-white rounded-lg px-4 py-3 text-xs">
                <div>
                  <span className="text-slate-300">Gross Pay: </span>
                  <span className="font-mono tabular-nums font-semibold">
                    {formatMoney(previewGross, form.currency)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-300">Net Pay: </span>
                  <span className="font-mono tabular-nums text-sm font-bold">
                    {formatMoney(previewNet, form.currency)}
                  </span>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : editingPayslip ? 'Save Payslip' : 'Save & Issue Payslip'}
                </button>
              </div>
            </form>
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
          defaultStartDate={`${todayDateKey.slice(0, 8)}01`}
          defaultEndDate={todayDateKey}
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
