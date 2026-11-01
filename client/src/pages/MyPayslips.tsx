import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { api, ApiError, download } from '../api';
import { useAuth } from '../context/AuthContext';
import { btnGhost, card, EmptyState, ErrorState, Field, inputCls, PageHeader, Spinner, useAsync, useToast } from '../components/ui';

type Row = Record<string, any>;
const inr = (n?: number) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

// The signed-in person's own payslips only. The server refuses any other employee's, whatever this page asks for.
export const MyPayslipsPage: React.FC = () => {
  const { me } = useAuth();
  const toast = useToast();
  const [fy, setFy] = useState('');
  const s = useAsync(() => api<Row>(`/payroll/outputs/payslips/summary${fy ? `?financialYear=${encodeURIComponent(fy)}` : ''}`), [fy]);
  const get = async (p: Row) => { try { await download(`/payroll/outputs/payslips/periods/${p.periodId}/employees/${me?.user.employeeId}/download`, `payslip-${p.payrollMonth}.pdf`); } catch (x) { toast(x instanceof ApiError ? x.message : 'Something went wrong', 'error'); } };
  if (!me?.user.employeeId) return <EmptyState title="No employee profile" hint="Payslips are available once your account is linked to an employee record." />;
  return (
    <div className="space-y-4 max-w-3xl">
      <PageHeader title="My Payslips" subtitle="Your own payslips for finalized payroll months" />
      {s.loading && !s.data ? <Spinner /> : s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : (
        <>
          <Field label="Financial year" hint={s.data?.financialYear ? `Showing ${s.data.financialYear}. Type another year, for example 2025-26, and press Enter.` : undefined}>
            <input className={`${inputCls} w-40`} defaultValue={s.data?.financialYear || ''} placeholder="2026-27" onKeyDown={(e) => { if (e.key === 'Enter') setFy((e.target as HTMLInputElement).value.trim()); }} /></Field>
          {!s.data?.history?.length ? <EmptyState title="No payslips yet" hint="A payslip appears here once that month's payroll is finalized." /> : (
            <div className={`${card} overflow-x-auto`}><table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="px-4 py-2 font-medium">Month</th><th className="px-4 py-2 font-medium">Net pay</th><th className="px-4 py-2" /></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{[...s.data.history].reverse().map((p: Row) => (
                <tr key={p.periodId}><td className="px-4 py-2.5 font-medium">{monthName(p.payrollMonth)}</td><td className="px-4 py-2.5 tabular-nums">{inr(p.netPay)}</td>
                  <td className="px-4 py-2.5 text-right"><button className={btnGhost} onClick={() => get(p)}><Download className="w-4 h-4" />Download</button></td></tr>))}</tbody></table></div>)}
        </>)}
    </div>
  );
};
