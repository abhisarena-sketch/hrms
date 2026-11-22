// HRMS Configuration Agent: the capability registry. Built from the routes and models that actually exist in this codebase (not from a wish list).
// status: 'supported' = the agent configures it through the existing service; 'partial' = some actions only; 'gap' = no functional backend (or not editable
// at runtime), so the agent states that plainly and never claims to have done it. Payroll is a boundary: it belongs to the other two agents.
// `commands` are agent command ids (hrmsAgent.js); `keywords` (gaps) are the words that make the agent answer with the explanation.
const S = 'supported', P = 'partial', G = 'gap';

const CAPABILITIES = [
  // ---- Organization configuration
  { id: 'org.settings', module: 'Organization', entity: 'Organization profile and preferences', status: S, actions: ['view', 'update'], model: 'Organization', service: 'PUT /api/org',
    permission: 'super_admin', validation: 'name/country/currency (ISO code)/timezone (IANA)/financial-year month/date and time formats/week start; employee ID prefix locked once employees exist',
    dependencies: 'Holiday calendar default, attendance day boundaries, year-based reports', commands: ['hrms.org_settings', 'hrms.show'] },
  { id: 'org.branding', module: 'Organization', entity: 'Logo and branding', status: G, actions: [], model: 'Organization.logo', service: 'PUT /api/org (image upload)', permission: 'super_admin', commands: [],
    keywords: ['logo', 'branding', 'brand colour', 'brand color'], note: 'a logo is an image upload, which cannot be done from chat. Upload it in Organization Settings.' },

  // ---- Organization structure
  { id: 'structure.masters', module: 'Organization structure', entity: 'Departments, sub-departments, business units, locations/branches, designations, job levels (grades), employee types (categories)', status: S,
    actions: ['view', 'create', 'activate', 'deactivate'], model: 'Master (kind)', service: 'POST/PUT /api/masters/:kind', permission: 'departments / designations / jobLevels / businessUnits / locations / employeeTypes',
    validation: 'unique name and code (1-12 letters/digits), parent department required for a sub-department, records in use are deactivated, never deleted', dependencies: 'Employees, holiday calendars, designations under a department',
    commands: ['hrms.master_create', 'hrms.master_status', 'hrms.show'] },
  { id: 'structure.hierarchy', module: 'Organization structure', entity: 'Reporting hierarchy', status: P, actions: ['view'], model: 'Employee.reportingManagerId, Master.headId', service: 'GET /api/hierarchy', permission: 'orgStructure',
    commands: ['hrms.show'], keywords: ['reporting hierarchy', 'reporting line', 'change reporting manager'], note: 'the hierarchy is derived from each employee\'s reporting manager and each department/business-unit head. The agent can show it; manager and head assignments are made on the employee and department records.' },
  { id: 'structure.costcentre', module: 'Organization structure', entity: 'Cost centres', status: G, actions: [], model: 'none', service: 'none', permission: '-', commands: [], keywords: ['cost centre', 'cost center', 'cost centres', 'cost centers'],
    note: 'cost centres do not exist in the application yet, so there is nothing for the agent to configure. A department or business unit can be created instead.' },

  // ---- Employee core
  { id: 'employee.idrule', module: 'Employee core', entity: 'Employee ID prefix', status: P, actions: ['update'], model: 'Organization.code', service: 'PUT /api/org', permission: 'super_admin', commands: ['hrms.org_settings'],
    validation: '2-6 capital letters; locked once any employee exists', note: 'the employee ID prefix is the organization code, and it cannot change after the first employee is created. Number format and padding are fixed.' },
  { id: 'employee.rules', module: 'Employee core', entity: 'Probation, confirmation, notice period, lifecycle statuses, custom fields, profile sections, mandatory fields', status: G, actions: [], model: 'none (fixed in code)', service: 'none',
    permission: '-', commands: [], keywords: ['probation', 'confirmation rule', 'notice period', 'custom field', 'custom fields', 'profile section', 'mandatory employee', 'mandatory field', 'lifecycle status', 'employee status'],
    note: 'these are fixed in the application (lifecycle statuses) or have no configuration model (custom fields, probation and confirmation rules, mandatory profile fields). The notice period default lives in the Full & Final settlement configuration, which is payroll and is handled by the Payroll Configuration Agent.' },
  { id: 'employee.documents', module: 'Employee core', entity: 'Document categories and upload validation (formats, size, mandatory, replacement)', status: S, actions: ['view', 'create', 'update'], model: 'DocumentCategory', service: 'POST/PUT /api/hiring-config/document-categories',
    permission: 'hiringConfig', validation: 'formats pdf/png/jpg/webp/docx, 0.1-5 MB', dependencies: 'Joiners already onboarding follow a changed mandatory rule, except verified documents', commands: ['hrms.doc_category', 'hrms.doc_category_create', 'hrms.show'] },

  // ---- Attendance
  { id: 'attendance.rules', module: 'Attendance', entity: 'Grace period, late arrival, early departure, minimum/half/full-day hours, weekly offs and working days', status: S, actions: ['view', 'update'], model: 'AttendanceConfig', service: 'PUT /api/attendance/config',
    permission: 'attendanceConfig', validation: 'grace 0-180 min, occurrences 0-31, half-day hours <= full-day hours, a day cannot be both working and weekly off', dependencies: 'Shifts inherit these defaults; muster and day records', commands: ['hrms.attendance_rule', 'hrms.show'] },
  { id: 'attendance.shifts', module: 'Attendance', entity: 'Shifts (fixed, overnight, flexible)', status: S, actions: ['view', 'create'], model: 'Shift', service: 'POST /api/shifts', permission: 'shiftManagement',
    validation: 'unique name and code, overnight ends the next day, break shorter than the shift', dependencies: 'Shift assignments and rotations (assigning people is not done by the agent)', commands: ['hrms.shift_create', 'hrms.show'] },
  { id: 'attendance.holidays', module: 'Attendance', entity: 'Holiday calendars and holidays', status: S, actions: ['view', 'create calendar', 'add holiday'], model: 'HolidayCalendar', service: 'POST /api/holiday-calendars, POST /api/holiday-calendars/:id/holidays',
    permission: 'holidayCalendar', validation: 'holiday date must fall in the calendar year, no duplicate holiday on a date', commands: ['hrms.holiday_calendar_create', 'hrms.holiday_add', 'hrms.show'] },
  { id: 'attendance.policies', module: 'Attendance', entity: 'Overtime, work-from-home policy, regularization rules, device and attendance-source settings', status: G, actions: [], model: 'none', service: 'none', permission: '-', commands: [],
    keywords: ['overtime', 'work from home', 'wfh', 'regularization rule', 'regularisation rule', 'attendance source', 'biometric', 'device'],
    note: 'there is no overtime or work-from-home policy model. Regularization requests follow an approval workflow (which I can configure); device and punch integrations are set up in Attendance Integrations.' },

  // ---- Leave
  { id: 'leave.types', module: 'Leave management', entity: 'Leave types: entitlement, accrual, carry-forward, encashment, half-day, min/max days, attachment, approval', status: S, actions: ['view', 'create', 'update'], model: 'LeaveType',
    service: 'POST/PUT /api/leave-types', permission: 'leaveConfig', validation: 'unique name/code, unpaid leave has no entitlement, max days >= min days (half-day steps)', dependencies: 'Leave balances, approval workflow for leave', commands: ['hrms.leave_type_create', 'hrms.leave_type_update', 'hrms.show'] },
  { id: 'leave.rules', module: 'Leave management', entity: 'Sandwich leave, negative balance, probation restrictions, eligibility conditions, leave-year setting', status: G, actions: [], model: 'none', service: 'none', permission: '-', commands: [],
    keywords: ['sandwich', 'negative leave', 'negative balance', 'eligibility', 'leave year', 'probation restriction'],
    note: 'those rules have no configuration in the leave engine. The leave year follows the organization financial year (which I can change under Organization settings).' },

  // ---- Recruitment
  { id: 'recruitment.pipeline', module: 'Recruitment', entity: 'Recruitment pipelines: stages and interview rounds', status: P, actions: ['view', 'add interview rounds'], model: 'RecruitmentTemplate (kind pipeline)', service: 'PUT /api/hiring-config/templates/:id + publish',
    permission: 'hiringConfig', validation: 'at most 6 rounds per stage, valid round type', dependencies: 'Applications moved through the department pipeline', commands: ['hrms.pipeline_rounds', 'hrms.show'] },
  { id: 'recruitment.settings', module: 'Recruitment', entity: 'Candidate document upload switch, early joining', status: S, actions: ['view', 'update'], model: 'RecruitmentSetting', service: 'PUT /api/hiring-config/settings', permission: 'hiringConfig', commands: ['hrms.hiring_setting', 'hrms.show'] },
  { id: 'recruitment.content', module: 'Recruitment', entity: 'Requisition templates, screening and knockout questions, scorecards, application forms, e-mail and offer templates', status: G, actions: [], model: 'RecruitmentTemplate / InterviewScorecard', service: 'Hiring Configuration screens', permission: 'hiringConfig', commands: [],
    keywords: ['screening question', 'knockout', 'scorecard', 'application form', 'requisition template', 'email template', 'e-mail template', 'offer template', 'offer letter'],
    note: 'these are structured, versioned documents (questions, criteria, rich text with placeholders) that need a form to edit safely. Use Hiring Configuration; I can configure pipeline interview rounds, document rules and the upload switches.' },

  // ---- Onboarding
  { id: 'onboarding.tasks', module: 'Onboarding', entity: 'Onboarding task templates (owner, due date, mandatory, department)', status: S, actions: ['view', 'create'], model: 'OnboardingTaskTemplate', service: 'POST /api/onboarding/task-templates', permission: 'onboardingManage',
    validation: 'owner type, due offset -90..90 days', dependencies: 'Applies to joiners whose onboarding starts after the change', commands: ['hrms.onboarding_task', 'hrms.show'] },
  { id: 'onboarding.forms', module: 'Onboarding', entity: 'Onboarding forms and fields, policy acknowledgements, welcome guides', status: G, actions: [], model: 'OnboardingForm / OnboardingPolicy', service: 'Onboarding configuration screens', permission: 'onboardingManage', commands: [],
    keywords: ['onboarding form', 'form field', 'policy acknowledgement', 'policy acknowledgment', 'welcome', 'bank information', 'statutory information'],
    note: 'forms are versioned layouts and policies are uploaded documents. Document requirements (for example making Aadhaar mandatory) are configured through document categories, which I can do.' },

  // ---- Document management
  { id: 'documents.advanced', module: 'Document management', entity: 'Document templates, placeholders, numbering, access permissions, approvals, expiry and renewal, generation', status: G, actions: [], model: 'none', service: 'none', permission: '-', commands: [],
    keywords: ['document template', 'placeholder', 'document numbering', 'expiry', 'renewal', 'document access', 'document visibility', 'document generation'],
    note: 'only document categories and upload rules exist as configuration. Letter templates, numbering, expiry/renewal and per-document access rules are not part of the application.' },

  // ---- Workflow and approvals
  { id: 'workflow.approvals', module: 'Workflow and approvals', entity: 'Approval workflows: sequential levels and approver assignment for leave, regularization, employee requests, separation, job requisitions', status: S, actions: ['view', 'create', 'update'], model: 'ApprovalWorkflow',
    service: 'POST/PUT /api/approval-workflows', permission: 'approvalWorkflows', validation: '1-10 levels, unique sequence, one active workflow per request type, payroll request type belongs to payroll',
    dependencies: 'Requests already pending keep the approvers resolved when they were raised', commands: ['hrms.workflow_set', 'hrms.show'] },
  { id: 'workflow.advanced', module: 'Workflow and approvals', entity: 'Parallel approvals, conditional routing, escalation, delegation, SLA and due dates', status: G, actions: [], model: 'none', service: 'none', permission: '-', commands: [],
    keywords: ['parallel', 'conditional', 'escalat', 'delegat', 'sla', 'due date', 'deadline', 'reminder'],
    note: 'the workflow engine runs sequential levels only; there is no escalation, delegation, SLA or conditional routing. Notifications to approvers are sent by the engine itself.' },

  // ---- Roles and permissions
  { id: 'roles.assign', module: 'Roles and permissions', entity: 'Role assignment to a user', status: S, actions: ['view', 'assign'], model: 'User.role', service: 'POST /api/users/:id/role', permission: 'super_admin',
    validation: 'never the primary Super Admin, never to Super Admin, never the signed-in admin\'s own account', commands: ['hrms.role_assign', 'hrms.show'] },
  { id: 'roles.matrix', module: 'Roles and permissions', entity: 'Creating roles, module/action permissions, data visibility, department/location scoping', status: G, actions: [], model: 'lib.PERMISSIONS (fixed in code)', service: 'none', permission: '-', commands: [],
    keywords: ['permission', 'permissions', 'access', 'visibility', 'create role', 'new role', 'role permission'],
    note: 'roles and their permissions are fixed in the application code, not stored as editable data, so they cannot be created or changed at runtime. This is also what guarantees the agent can never grant itself or anyone else extra access. I can assign an existing role to a user (with a preview) and show the current role matrix.' },

  // ---- Payroll boundary
  { id: 'payroll.boundary', module: 'Payroll (not here)', entity: 'All payroll configuration and processing', status: G, actions: [], model: '-', service: '-', permission: '-', commands: ['hrms.payroll_boundary'],
    keywords: [], note: 'Payroll Configuration Agent (salary components, PF, cut-offs, LOP) and Payroll Processing Agent (runs, payslips, F&F) own this.' },
];

const gaps = () => CAPABILITIES.filter((c) => c.status === G && c.keywords?.length);
// The explanation for a request that touches something with no backend: the first gap whose keyword appears in the (normalized) text.
const gapFor = (normText) => gaps().find((g) => g.keywords.some((k) => normText.includes(` ${k}`)));
const summary = () => {
  const by = {};
  for (const c of CAPABILITIES) (by[c.module] ||= []).push(c);
  return by;
};
const PAYROLL_REDIRECT = /\b(run|process|finali[sz]e|generate|recalculate|reopen|lock|unlock|validate|settle|payslips?|f&f|fnf|full and final)\b/i;

module.exports = { CAPABILITIES, gapFor, gaps, summary, PAYROLL_REDIRECT };
