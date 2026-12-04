// Which screens belong to which module. Display only: the server (server/modules.js) is what actually refuses.
// A route listed under two modules is shown when either is on. Unlisted routes are core.
const BY_MODULE: Record<string, string[]> = {
  attendance: ['attendance-dashboard', 'my-attendance', 'regularization', 'shift-calendar', 'shift-assignment', 'shifts', 'attendance-config', 'attendance-lock', 'integrations', 'integration-logs', 'employee-mapping', 'unmapped-records', 'import-attendance', 'muster-roll'],
  leave: ['leave-approvals', 'leave-calendar', 'leave-balance', 'leave-manage', 'leave-config', 'leave-policies'],
  payroll: ['my-ctc', 'my-payslips', 'ctc-assignment', 'calculation-preview', 'my-fnf', 'payroll', 'payroll-periods', 'payroll-process', 'payroll-inputs', 'payroll-control', 'payroll-history', 'payroll-reports', 'payroll-config', 'year-end', 'employee-tax', 'fnf', 'ctc-components', 'minimum-wage', 'formula-builder', 'statutory-config'],
  recruitment: ['recruitment', 'jobs', 'candidates', 'interviews', 'offers', 'my-interviews', 'application', 'website-feed', 'hiring-config'],
  onboarding: ['onboarding', 'onboarding-setup', 'onboarding-tasks', 'hiring-config'],
};
export const UNAVAILABLE = 'This module is currently unavailable for your organization.';

let enabled: string[] = []; // set by AuthProvider from the signed-in profile; empty until known (closed by default)
export const setEnabledModules = (m: string[]) => { enabled = m; };
export const moduleOn = (key: string) => enabled.includes(key);
export const routeOn = (route: string) => {
  const owners = Object.keys(BY_MODULE).filter((k) => BY_MODULE[k].includes(route));
  return !owners.length || owners.some(moduleOn);
};
