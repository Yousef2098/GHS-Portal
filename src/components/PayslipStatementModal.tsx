import React from 'react';
import { Printer, X } from 'lucide-react';
import { PayslipRecord } from '@/src/lib/blueprint';
import { formatMoney } from '@/src/lib/attendanceService';

interface PayslipStatementModalProps {
  payslip: PayslipRecord;
  onClose: () => void;
}

export const PayslipStatementModal: React.FC<PayslipStatementModalProps> = ({
  payslip,
  onClose,
}) => {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="payslip-modal-title"
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto animate-ghs-backdrop"
    >
      <div
        id="printable-payslip"
        className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full p-6 sm:p-8 shadow-xl space-y-6 animate-ghs-modal my-auto"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <p className="font-heading text-lg font-bold tracking-tight">
              <span className="text-[#1577C8]">GHS</span>{' '}
              <span className="text-[#4B9B23]">Healthcare Support Services</span>
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              San Rafael, Iloilo City, Western Visayas, Philippines
            </p>
            <h3 id="payslip-modal-title" className="mt-3 text-base font-bold text-slate-900">
              Employee Payslip Statement
            </h3>
          </div>

          <div className="flex items-center gap-2 no-print">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close payslip"
              className="p-2 text-slate-400 hover:text-slate-800 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Employee & Pay Period Metadata */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs border-b border-slate-200 pb-5">
          <div className="space-y-1.5">
            <p className="text-slate-500 font-medium">Employee Details</p>
            <p className="text-sm font-semibold text-slate-900">{payslip.employeeName}</p>
            <p className="text-slate-600">
              <span className="font-mono">{payslip.employeeCode}</span>
              <span aria-hidden="true"> · </span>
              <span>{payslip.department}</span>
            </p>
            <p className="text-slate-600">{payslip.jobTitle}</p>
            <p className="text-slate-500">{payslip.employeeEmail}</p>
          </div>

          <div className="space-y-1.5 sm:text-right">
            <p className="text-slate-500 font-medium">Pay Period</p>
            <p className="text-sm font-semibold text-slate-900">{payslip.payPeriodLabel}</p>
            <p className="text-slate-600 font-mono tabular-nums">
              {payslip.payPeriodStart} to {payslip.payPeriodEnd}
            </p>
            <p className="text-slate-600 font-mono tabular-nums">Pay Date: {payslip.payDate}</p>
            <p className="text-slate-500">
              Status:{' '}
              <span
                className={`font-semibold ${
                  payslip.status === 'issued' ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {payslip.status === 'issued' ? 'Issued' : 'Draft'}
              </span>
            </p>
          </div>
        </div>

        {/* Hours Summary */}
        <div className="grid grid-cols-3 gap-4 text-xs bg-slate-50 border border-slate-200 rounded-lg p-4">
          <div>
            <p className="text-slate-500">Hourly Rate</p>
            <p className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
              {formatMoney(payslip.hourlyRate, payslip.currency)}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Regular Hours</p>
            <p className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
              {payslip.regularHours.toFixed(2)} hrs
            </p>
          </div>
          <div>
            <p className="text-slate-500">Overtime Hours</p>
            <p className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-900">
              {payslip.overtimeHours.toFixed(2)} hrs
            </p>
          </div>
        </div>

        {/* Earnings & Deductions Table */}
        <div className="border border-slate-200 rounded-lg overflow-hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                <th className="py-2.5 px-4">Earnings / Deductions Item</th>
                <th className="py-2.5 px-4 text-right">Amount ({payslip.currency})</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr>
                <td className="py-2.5 px-4 text-slate-700">Basic Pay</td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                  {formatMoney(payslip.basicPay, payslip.currency)}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 text-slate-700">Overtime Pay</td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                  {formatMoney(payslip.overtimePay, payslip.currency)}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 text-slate-700">Allowances & Differentials</td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                  {formatMoney(payslip.allowances, payslip.currency)}
                </td>
              </tr>
              <tr className="bg-slate-50/60 font-semibold">
                <td className="py-2.5 px-4 text-slate-800">Gross Pay</td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                  {formatMoney(payslip.grossPay, payslip.currency)}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 text-red-700">Total Deductions</td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-700">
                  -{formatMoney(payslip.deductions, payslip.currency)}
                </td>
              </tr>
              <tr className="bg-slate-900 text-white">
                <td className="py-3 px-4 text-sm font-semibold">Net Pay</td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-base font-bold">
                  {formatMoney(payslip.netPay, payslip.currency)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {payslip.notes && (
          <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
            <span className="font-semibold text-slate-800">Payroll Notes: </span>
            {payslip.notes}
          </div>
        )}
      </div>
    </div>
  );
};
