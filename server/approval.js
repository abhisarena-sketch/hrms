// Approval workflow plumbing shared by every request type (regularization, leave, ...).
// Approvers are resolved once, when the request is raised, from the active workflow. Unresolvable levels (no manager, or
// the requester is the approver) are skipped; if nothing is left the request goes to HR/Admin.
const { Master, ApprovalWorkflow, User, Notification } = require('./models');

const HR = ['super_admin', 'hr_admin'];

// `own`: a workflow that carries its own levels (a custom separation workflow) instead of one looked up here.
const buildLevels = async (org, emp, requestType, workflowId, own) => {
  const wf = own || (await ApprovalWorkflow.findOne(workflowId ? { _id: workflowId, organizationId: org, requestType } : { organizationId: org, requestType, active: true }).lean());
  const [dept, bu] = await Promise.all([emp.departmentId && Master.findById(emp.departmentId).lean(), emp.businessUnitId && Master.findById(emp.businessUnitId).lean()]);
  const by = { reporting_manager: emp.reportingManagerId, hr_manager: emp.hrManagerId, department_head: dept?.headId, business_unit_head: bu?.headId };
  const levels = [];
  for (const l of [...(wf?.levels || [])].filter((x) => x.active).sort((a, b) => a.sequence - b.sequence)) {
    const lv = { approverType: l.approverType };
    if (l.approverType === 'role') lv.role = l.role;
    else {
      const who = l.approverType === 'employee' ? l.approverId : by[l.approverType];
      if (!who || String(who) === String(emp._id) || levels.some((x) => String(x.approver) === String(who))) continue;
      lv.approver = who;
    }
    levels.push({ ...lv, sequence: levels.length + 1 });
  }
  return { workflow: wf?._id, levels: levels.length ? levels : [{ sequence: 1, approverType: 'role', role: 'hr_admin' }] };
};

const current = (r) => r.levels.find((l) => l.status === 'pending');
// HR/Admin may decide at any point; anyone else only at the level that names them. Nobody decides their own request.
const canDecide = (req, r) => r.status === 'pending' && String(r.employee) !== String(req.user.employeeId)
  && (HR.includes(req.role) || (current(r)?.approver && String(current(r).approver) === String(req.user.employeeId)));

const notify = async (org, employeeId, title, message) => {
  const u = employeeId && (await User.findOne({ organizationId: org, employeeId, status: 'active' }).select('_id').lean());
  if (u) await Notification.create({ organizationId: org, userId: u._id, audience: 'user', title, message });
};
// A named approver gets a personal notification; a role level (HR/Admin) goes to all admins.
const notifyLevel = (org, level, title, message) => (!level ? null : level.approver ? notify(org, level.approver, title, message) : Notification.create({ organizationId: org, audience: 'admins', title, message }));

module.exports = { HR, buildLevels, current, canDecide, notify, notifyLevel };
