import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, Download, X } from 'lucide-react';
import {
  AttendanceStatusRecord,
  EmployeeRecord,
  OvertimeRequestRecord,
  PayslipCurrency,
  PayslipRecord,
  TimeLogRecord,
} from '@/src/lib/blueprint';
import {
  EmployeeSalaryRateInput,
  OvertimeSalarySource,
  computeAttendanceSalaryRows,
  exportAttendanceAndSalaryCsv,
  formatMoney,
} from '@/src/lib/attendanceService';

interface ExportAttendanceSalaryModalProps {
  employees: EmployeeRecord[];
  logs: TimeLogRecord[];
  attendanceStatuses: AttendanceStatusRecord[];
  overtimeRequests: OvertimeRequestRecord[];
  payslips: PayslipRecord[];
  defaultStartDate: string;
  defaultEndDate: string;
  nowEpochMs: number;
  onClose: () => void;
  onExported?: (rowCount: number, startDate: string, endDate: string) => void;
}

export const ExportAttendanceSalaryModal: React.FC<ExportAttendanceSalaryModalProps> = ({
  employees,
  logs,
  attendanceStatuses,
  overtimeRequests,
  payslips,
  defaultStartDate,
  defaultEndDate,
  nowEpochMs,
  onClose,
  onExported,
}) => {
  const [startDate, setStartDate] = useState(defaultStartDate);
  const [endDate, setEndDate] = useState(defaultEndDate);
  const [currency, setCurrency] = useState<PayslipCurrency>('PHP');
  const [defaultHourlyRate, setDefaultHourlyRate] = useState<number>(0);
  const [standardDailyHours, setStandardDailyHours] = useState<number>(8);
  const [otMultiplier, setOtMultiplier] = useState<number>(1.25);
  const [overtimeSource, setOvertimeSource] = useState<OvertimeSalarySource>('approved_only');
  const [rateByUid, setRateByUid] = useState<Record<string, EmployeeSalaryRateInput>>({});

  // Pre-fill each employee's latest hourly rate, allowances, and deductions from payslips if available
  useEffect(() => {
    const latestPayslipByUid = new Map<string, PayslipRecord>();
    for (const p of payslips) {
      const existing = latestPayslipByUid.get(p.employeeUid);
      if (!existing || p.payDate > existing.payDate) {
        latestPayslipByUid.set(p.employeeUid, p);
      }
    }

    const initialRates: Record<string, EmployeeSalaryRateInput> = {};
    let detectedCurrency: PayslipCurrency | null = null;

    for (const emp of employees) {
      const latest = latestPayslipByUid.get(emp.uid);
      if (latest) {
        if (!detectedCurrency) detectedCurrency = latest.currency;
        initialRates[emp.uid] = {
          hourlyRate: latest.hourlyRate || 0,
          allowances: latest.allowances || 0,
          deductions: latest.deductions || 0,
        };
      } else {
        initialRates[emp.uid] = {
          hourlyRate: 0,
          allowances: 0,
          deductions: 0,
        };
      }
    }

    if (detectedCurrency) setCurrency(detectedCurrency);
    setRateByUid(initialRates);
  }, [employees, payslips]);

  const applyDefaultRateToAll = (nextDefaultRate: number) => {
    setDefaultHourlyRate(nextDefaultRate);
    setRateByUid((prev) => {
      const next: Record<string, EmployeeSalaryRateInput> = {};
      for (const emp of employees) {
        const cur = prev[emp.uid] || { hourlyRate: 0, allowances: 0, deductions: 0 };
        next[emp.uid] = {
          ...cur,
          hourlyRate: nextDefaultRate,
        };
      }
      return next;
    });
  };

  const updateEmployeeRate = (
    uid: string,
    field: keyof EmployeeSalaryRateInput,
    value: number
  ) => {
    setRateByUid((prev) => ({
      ...prev,
      [uid]: {
        ...(prev[uid] || { hourlyRate: defaultHourlyRate, allowances: 0, deductions: 0 }),
        [field]: Math.max(0, value),
      },
    }));
  };

  const computedRows = useMemo(() => {
    const safeStart = startDate <= endDate ? startDate : endDate;
    const safeEnd = startDate <= endDate ? endDate : startDate;
    return computeAttendanceSalaryRows({
      employees,
      logs,
      attendanceStatuses,
      overtimeRequests,
      overtimeSource,
      startDate: safeStart,
      endDate: safeEnd,
      nowEpochMs,
      currency,
      standardDailyHours,
      otMultiplier,
      rateByUid,
      defaultHourlyRate,
    });
  }, [
    employees,
    logs,
    attendanceStatuses,
    overtimeRequests,
    overtimeSource,
    startDate,
    endDate,
    nowEpochMs,
    currency,
    standardDailyHours,
    otMultiplier,
    rateByUid,
    defaultHourlyRate,
  ]);

  const totals = useMemo(() => {
    let totalHours = 0;
    let grossSalary = 0;
    let netSalary = 0;
    for (const r of computedRows) {
      totalHours += r.totalHours;
      grossSalary += r.grossSalary;
      netSalary += r.netSalary;
    }
    return { totalHours, grossSalary, netSalary };
  }, [computedRows]);

  const handleDownloadCsv = () => {
    const safeStart = startDate <= endDate ? startDate : endDate;
    const safeEnd = startDate <= endDate ? endDate : startDate;
    exportAttendanceAndSalaryCsv(computedRows, safeStart, safeEnd);
    onExported?.(computedRows.length, safeStart, safeEnd);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-salary-csv-title"
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto animate-ghs-backdrop"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full p-6 shadow-xl animate-ghs-modal my-auto space-y-5">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h3 id="export-salary-csv-title" className="text-base font-semibold text-slate-900">
              Export Attendance &amp; Salary Computation (CSV)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Computes days present, leave/absences, regular &amp; overtime hours, and net salary per employee
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Date Range & Computation Controls */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">From Date</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">To Date</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as PayslipCurrency)}
              className="w-full px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
            >
              <option value="PHP">PHP (₱)</option>
              <option value="USD">USD ($)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Apply Rate / Hr
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={defaultHourlyRate}
              onChange={(e) => applyDefaultRateToAll(Number(e.target.value) || 0)}
              placeholder="0.00"
              className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Std Hrs / Day
            </label>
            <input
              type="number"
              min={1}
              max={24}
              step="0.5"
              value={standardDailyHours}
              onChange={(e) => setStandardDailyHours(Number(e.target.value) || 8)}
              className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              OT Multiplier
            </label>
            <input
              type="number"
              min={1}
              max={5}
              step="0.05"
              value={otMultiplier}
              onChange={(e) => setOtMultiplier(Number(e.target.value) || 1.25)}
              className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-slate-900"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-600">
            <div className="flex items-center gap-2">
              <Calculator className="w-3.5 h-3.5 text-[#1577C8] shrink-0" />
              <span>
                Edit individual hourly rates, allowances, or deductions below before downloading the CSV.
              </span>
            </div>
            <label className="inline-flex items-center gap-2 text-slate-700 font-medium">
              <span>OT Source:</span>
              <select
                value={overtimeSource}
                onChange={(e) => setOvertimeSource(e.target.value as OvertimeSalarySource)}
                aria-label="Overtime computation source"
                className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-slate-900"
              >
                <option value="approved_only">Admin-Approved OT Only</option>
                <option value="auto_clock">Auto (&gt; Std Daily Hrs)</option>
              </select>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setStartDate(defaultEndDate);
                setEndDate(defaultEndDate);
              }}
              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
            >
              Single Day
            </button>
            <button
              type="button"
              onClick={() => {
                setStartDate(`${defaultEndDate.slice(0, 8)}01`);
                setEndDate(defaultEndDate);
              }}
              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
            >
              Month to Date
            </button>
          </div>
        </div>

        {/* Preview & Per-Employee Rate Adjustments */}
        <div className="border border-slate-200 rounded-lg overflow-hidden max-h-[340px] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
              <tr>
                <th className="py-2.5 px-4 whitespace-nowrap">Employee</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Present</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Reg Hrs</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">OT Hrs</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Hourly Rate</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Allowances</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Deductions</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Net Salary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {computedRows.map((row) => (
                <tr key={row.employee.uid} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    <div className="font-medium text-slate-900">{row.employee.displayName}</div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {row.employee.employeeCode} · {row.employee.department}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                    {row.daysPresent}d
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                    {row.regularHours.toFixed(2)}h
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                    {row.overtimeHours.toFixed(2)}h
                  </td>
                  <td className="py-2.5 px-3">
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      aria-label={`Hourly rate for ${row.employee.displayName}`}
                      value={row.hourlyRate}
                      onChange={(e) =>
                        updateEmployeeRate(
                          row.employee.uid,
                          'hourlyRate',
                          Number(e.target.value) || 0
                        )
                      }
                      className="w-24 px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded focus:outline-none focus:bg-white focus:border-slate-900"
                    />
                  </td>
                  <td className="py-2.5 px-3">
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      aria-label={`Allowances for ${row.employee.displayName}`}
                      value={row.allowances}
                      onChange={(e) =>
                        updateEmployeeRate(
                          row.employee.uid,
                          'allowances',
                          Number(e.target.value) || 0
                        )
                      }
                      className="w-24 px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded focus:outline-none focus:bg-white focus:border-slate-900"
                    />
                  </td>
                  <td className="py-2.5 px-3">
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      aria-label={`Deductions for ${row.employee.displayName}`}
                      value={row.deductions}
                      onChange={(e) =>
                        updateEmployeeRate(
                          row.employee.uid,
                          'deductions',
                          Number(e.target.value) || 0
                        )
                      }
                      className="w-24 px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded focus:outline-none focus:bg-white focus:border-slate-900"
                    />
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                    {formatMoney(row.netSalary, row.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Summary & Download Footer */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-slate-900 text-white rounded-lg px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-5">
            <div>
              <span className="text-slate-300">Employees: </span>
              <span className="font-mono tabular-nums font-semibold">{computedRows.length}</span>
            </div>
            <div>
              <span className="text-slate-300">Total Hours: </span>
              <span className="font-mono tabular-nums font-semibold">
                {totals.totalHours.toFixed(2)}h
              </span>
            </div>
            <div>
              <span className="text-slate-300">Total Net Payroll: </span>
              <span className="font-mono tabular-nums text-sm font-bold">
                {formatMoney(totals.netSalary, currency)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-slate-800 rounded-lg hover:bg-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              disabled={computedRows.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-900 bg-white rounded-lg hover:bg-slate-100 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download Attendance &amp; Salary CSV
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
