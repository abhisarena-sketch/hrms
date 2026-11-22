// HRMS Configuration Agent: natural-language configuration of the NON-payroll HRMS modules. Same rule-based framework as the other agents (no LLM):
// every command recognises its wording by phrase groups, extracts structured parameters, reads the current configuration through the existing routes,
// validates, previews current -> proposed with impact, and only after the Super Admin confirms saves through the SAME routes the configuration screens
// use (so permissions, validation, locks, tenant scoping and audit are theirs). Every execute re-reads what it saved and refuses to report success unless
// the new value is really there. What has no backend is listed in hrmsCapabilities.js and answered plainly; payroll requests are pointed at the payroll agents.
const { registerAgent, callService, norm, redact } = require('./framework');
const { HttpError, PERMISSIONS, permissionsFor } = require('../lib');
const { Employee } = require('../models');
const REG = require('./hrmsCapabilities');

// A failed service call keeps its field messages, so a refusal explains itself instead of saying "Validation failed".
const call = async (ctx, method, url, body) => {
  try { return await callService(ctx, method, url, body); } catch (e) {
    if (e instanceof HttpError && e.fields) e.message = `${e.message}: ${Object.entries(e.fields).map(([k, v]) => `${k} - ${v}`).join('; ')}`.slice(0, 300);
    throw e;
  }
};
const has = (t, w) => t.includes(` ${w} `);
const clean = (s) => String(s ?? '').replace(/^["'“”\s]+|["'“”\s.!?,;]+$/g, '').replace(/\s+/g, ' ').trim();
const titled = (s) => (/[a-z]/.test(s) && !/[A-Z]/.test(s) ? s.replace(/\b[a-z]/g, (c) => c.toUpperCase()) : s);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const lower = (s) => String(s ?? '').toLowerCase();
const NEG = /\b(disable|disallow|do not|don'?t|not allow|no longer|stop|turn off|switch off|without|cannot|can'?t|prevent|not)\b/i;
const stop = /^(a|an|the|new|another|one|it|this|that)$/i;
const inText = (list, t, key = 'name') => list.filter((x) => x[key] && has(t, norm(x[key]).trim())).sort((a, b) => b[key].length - a[key].length)[0];
const verify = (ok, what) => { if (!ok) throw new HttpError(500, `${what} could not be confirmed after saving, so it is not reported as done. Check the configuration screen before trying again.`); };
const codeOf = (name, taken) => {
  const words = String(name).toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  let base = (words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] || 'X').slice(0, 6)).slice(0, 9);
  if (base.length < 2) base = words.join('').slice(0, 4) || 'XX';
  let code = base, i = 2;
  while (taken.has(code)) code = `${base}${i++}`;
  return code;
};
const rawOf = (text) => redact(text).slice(0, 300); // government IDs and long numbers masked before the text is kept
const calledOf = (text, stopWords = 'under|in|within|with|for|reporting|headed|code|at|from|on|to|that|having') => {
  const m = text.match(new RegExp(`(?:called|named|name)\\s+(?:as\\s+)?["“']?(.+?)["”']?(?=\\s+(?:${stopWords})\\b|[.!?]*\\s*$)`, 'i'));
  return m && !stop.test(clean(m[1])) ? clean(m[1]) : undefined;
};
const mapBy = (rows, f = (x) => x.name) => rows.map(f).join(', ') || 'none';
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], DAYN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const dayList = (text) => {
  const t = text.toLowerCase(), out = new Set();
  for (const m of t.matchAll(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\s*(?:to|-|–|through|till)\s*(sun|mon|tue|wed|thu|fri|sat)[a-z]*/g)) { // "Monday to Friday"
    let i = DAYS.findIndex((d) => d.startsWith(m[1])); const j = DAYS.findIndex((d) => d.startsWith(m[2])); for (let k = 0; k < 7; k++) { out.add(i); if (i === j) break; i = (i + 1) % 7; }
  }
  const rest = t.replace(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\s*(?:to|-|–|through|till)\s*(sun|mon|tue|wed|thu|fri|sat)[a-z]*/g, ' ');
  for (const m of rest.matchAll(/\b(sun|mon|tue|wed|thu|fri|sat)(?:day|s|sday|nesday|rsday|urday)?\b/g)) out.add(DAYS.findIndex((d) => d.startsWith(m[1])));
  if (/\bweekends?\b/.test(t)) { out.add(0); out.add(6); }
  return [...out].sort();
};

// ------------------------------------------------------------------------------------------------ organization structure
const KINDS = [['subDepartment', 'Sub-department', ['sub department', 'sub-department', 'subdepartment', 'sub dept', 'sub departments', 'sub-departments']],
  ['department', 'Department', ['department', 'departments', 'dept']], ['businessUnit', 'Business unit', ['business unit', 'business units']], ['jobLevel', 'Job level (grade)', ['job level', 'job levels', 'grade', 'grades']],
  ['designation', 'Designation', ['designation', 'designations', 'job title', 'job titles']], ['location', 'Location', ['location', 'locations', 'branch', 'branches']],
  ['employeeType', 'Employee type', ['employee type', 'employee types', 'employment type', 'employment types', 'employee category', 'employee categories']]];
const KIND_WORDS = KINDS.flatMap((k) => k[2]), LBL = Object.fromEntries(KINDS.map((k) => [k[0], k[1]]));
const kindOf = (t) => KINDS.find((k) => k[2].some((w) => has(t, w)))?.[0];
const KW_RE = KIND_WORDS.sort((a, b) => b.length - a.length).map((w) => w.replace(/[-\s]/g, '[-\\s]?')).join('|');
const STRUCT_NOT = ['holiday', 'calendar', 'shift', 'leave', 'workflow', 'approval', 'pipeline', 'onboarding', 'document', 'role', 'interview'];

const masterCreate = {
  id: 'hrms.master_create', name: 'Create an organization-structure record', description: 'Creates a department, sub-department, business unit, location/branch, designation, job level (grade) or employee type.',
  examples: ['Create a new department called Legal Operations', 'Add a sub-department called Contracts under Legal Operations', 'Add a Pune branch'], phrases: [['add', 'create', 'new', 'make', 'set up', 'setup', 'introduce'], KIND_WORDS], not: [...STRUCT_NOT, 'show', 'list', 'what'],
  required: ['name'], labels: { name: 'What should it be called?' }, confirm: true, service: 'POST /api/masters/:kind',
  parse: (text) => {
    const kind = kindOf(norm(text));
    let name = calledOf(text);
    const pick = (re) => { const m = text.match(re); return m && !stop.test(clean(m[1])) ? clean(m[1]) : undefined; };
    name ||= pick(new RegExp(`\\b(?:add|create|new|make|set up|setup|introduce)\\s+(?:a |an |the )?(?:new )?(.+?)\\s+(?:${KW_RE})\\b`, 'i'));
    name ||= pick(new RegExp(`\\b(?:${KW_RE})\\s+(?:for |as |: )?["“']?(.+?)["”']?(?=\\s+(?:under|in|within|with|code)\\b|[.!?]*\\s*$)`, 'i'));
    return { kind, name, code: (text.match(/\bcode\s+["']?([A-Za-z0-9_-]{1,12})/i) || [])[1], rawText: rawOf(text) };
  },
  reply: (want, text) => (want === 'name' ? clean(text).slice(0, 80) : undefined),
  async plan(ctx, p) {
    const label = LBL[p.kind], errors = [], name = titled(clean(p.name)), list = await call(ctx, 'GET', `/api/masters/${p.kind}`);
    if (!p.kind) return { errors: ['Say what to create: a department, sub-department, business unit, location, designation, job level or employee type.'] };
    if (!name || name.length > 80) errors.push('The name is required (up to 80 characters).');
    if (list.some((x) => lower(x.name) === lower(name))) errors.push(`A ${label.toLowerCase()} called ${name} already exists${list.find((x) => lower(x.name) === lower(name)).active ? '' : ' (inactive: say "Activate the ' + name + ' ' + label.toLowerCase() + '")'}.`);
    let parent;
    if (p.kind === 'subDepartment' || (p.kind === 'designation' && p.department)) {
      const deps = await call(ctx, 'GET', '/api/masters/department');
      parent = p.department && deps.find((d) => lower(d.name) === lower(p.department) && d.active);
      if (!parent && p.kind === 'subDepartment') return { clarify: { kind: 'param', param: 'department', question: 'Under which department should the sub-department be created?', options: deps.filter((d) => d.active).slice(0, 8).map((d) => d.name) } };
    }
    const code = p.kind === 'employeeType' ? undefined : (p.code ? String(p.code).toUpperCase() : codeOf(name, new Set(list.map((x) => x.code))));
    if (code && !/^[A-Z0-9_-]{1,12}$/.test(code)) errors.push('A code is 1-12 letters, digits, - or _.');
    if (code && p.code && list.some((x) => x.code === code)) errors.push(`The code ${code} is already used by ${list.find((x) => x.code === code).name}.`);
    if (errors.length) return { errors };
    const next = { name, ...(code && { code }), active: true, ...(parent && { [p.kind === 'subDepartment' ? 'parentId' : 'departmentId']: parent.id }) };
    return { summary: `Create ${label.toLowerCase()} "${name}"${code ? ` (code ${code})` : ''}${parent ? ` under ${parent.name}` : ''}.`, details: { entity: label, current: 'does not exist yet', proposed: `${name}${code ? ` (${code})` : ''}${parent ? `, under ${parent.name}` : ''}`, existingCount: list.length, next },
      warnings: [`The ${label.toLowerCase()} starts active with no employees${['department', 'businessUnit'].includes(p.kind) ? ' and no head' : ''}; employees and heads are assigned on their own records.`, ...(code && !p.code ? ['The code was generated from the name. Say "with code XYZ" to choose your own.'] : [])] };
  },
  async execute(ctx, p, plan) {
    const made = await call(ctx, 'POST', `/api/masters/${p.kind}`, plan.details.next);
    verify((await call(ctx, 'GET', `/api/masters/${p.kind}`)).some((x) => String(x.id) === String(made.id) && x.name === made.name && x.active), `The ${LBL[p.kind].toLowerCase()}`);
    return { message: `Created ${LBL[p.kind].toLowerCase()} ${made.name}${made.code ? ` (${made.code})` : ''}. It is saved and active.`, data: { code: made.code }, affected: [{ kind: p.kind, ref: made.code || made.name }], after: { name: made.name, code: made.code, active: true } };
  },
};

const masterStatus = {
  id: 'hrms.master_status', name: 'Activate or deactivate an organization-structure record', description: 'Deactivates (or re-activates) a department, location, designation and so on. Records in use are never deleted.',
  examples: ['Deactivate the Legal Operations department', 'Activate the Pune branch'], phrases: [['activate', 'deactivate', 'disable', 'enable', 'reactivate', 'inactivate', 'archive'], KIND_WORDS], not: STRUCT_NOT, required: [], confirm: true,
  service: 'PUT /api/masters/:kind/:id', parse: (text) => ({ kind: kindOf(norm(text)), activate: !/\b(deactivate|disable|inactivate|archive)\b/i.test(text), rawText: rawOf(text) }),
  reply: (want, text) => (want === 'name' ? clean(text) : undefined),
  async plan(ctx, p) {
    const list = await call(ctx, 'GET', `/api/masters/${p.kind}`), t = norm(p.rawText), target = p.name ? list.find((x) => lower(x.name) === lower(p.name)) : inText(list, t);
    if (!target) return { clarify: { kind: 'param', param: 'name', question: `Which ${LBL[p.kind].toLowerCase()}?`, options: list.slice(0, 8).map((x) => x.name) } };
    if (target.active === p.activate) return { errors: [`${target.name} is already ${p.activate ? 'active' : 'inactive'}.`] };
    return { summary: `${p.activate ? 'Activate' : 'Deactivate'} ${LBL[p.kind].toLowerCase()} ${target.name}.`, details: { entity: LBL[p.kind], current: target.active ? 'active' : 'inactive', proposed: p.activate ? 'active' : 'inactive', employeesAssigned: target.employeeCount, target: target.name, id: target.id },
      warnings: p.activate ? [] : [`${target.employeeCount} employee(s) are assigned to it. They keep it, but it can no longer be chosen for new assignments.`, 'Nothing is deleted; you can activate it again.'] };
  },
  async execute(ctx, p, plan) {
    const id = plan.details.id, cur = (await call(ctx, 'GET', `/api/masters/${p.kind}`)).find((x) => String(x.id) === String(id));
    if (!cur) throw new HttpError(404, 'The record no longer exists');
    const { name, code, description, headId, parentId, departmentId, jobLevelId, address, city, state, country, pincode } = cur;
    await call(ctx, 'PUT', `/api/masters/${p.kind}/${id}`, { name, code, description, headId, parentId, departmentId, jobLevelId, address, city, state, country, pincode, active: p.activate });
    verify((await call(ctx, 'GET', `/api/masters/${p.kind}`)).find((x) => String(x.id) === String(id))?.active === p.activate, `The ${p.activate ? 'activation' : 'deactivation'}`);
    return { message: `${name} is now ${p.activate ? 'active' : 'inactive'}.`, affected: [{ kind: p.kind, ref: code || name }], before: { active: cur.active }, after: { active: p.activate } };
  },
};

// ------------------------------------------------------------------------------------------------ organization profile and preferences
const DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD MMM YYYY'];
const CURRENCY = [[/\b(rupees?|inr)\b/i, 'INR'], [/\b(us dollars?|usd|dollars?)\b/i, 'USD'], [/\b(euros?|eur)\b/i, 'EUR'], [/\b(pounds?|gbp|sterling)\b/i, 'GBP'], [/\b(dirhams?|aed)\b/i, 'AED'], [/\bsgd\b/i, 'SGD']];
const ORG_FIELD_WORDS = [['code', ['employee id prefix', 'id prefix', 'employee code prefix', 'employee id format', 'employee id']], ['timezone', ['timezone', 'time zone']], ['currency', ['currency']], ['financialYearStartMonth', ['financial year', 'fiscal year']],
  ['dateFormat', ['date format']], ['timeFormat', ['time format', '12 hour', '24 hour', '12-hour', '24-hour', '12h', '24h']], ['weekStartDay', ['week start', 'week starts', 'first day of the week', 'start of the week']], ['name', ['organization name', 'organisation name', 'company name']], ['country', ['country']]];
const orgField = (text) => { const t = norm(text); return ORG_FIELD_WORDS.find(([, ws]) => ws.some((w) => has(t, w)))?.[0]; };
const orgValue = (field, text) => {
  const t = norm(text), m = (re) => (text.match(re) || [])[1];
  if (field === 'timezone') { const z = m(/\b([A-Za-z]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?)\b/) || (/\bIST\b/i.test(text) ? 'Asia/Kolkata' : /\b(UTC|GMT)\b/i.test(text) ? 'UTC' : undefined); try { if (z) new Intl.DateTimeFormat('en', { timeZone: z }); return z; } catch { return undefined; } }
  if (field === 'currency') return CURRENCY.find(([re]) => re.test(text))?.[1] || (m(/\b([A-Z]{3})\b/) && !/^(SET|THE|AND|FOR|USE)$/.test(m(/\b([A-Z]{3})\b/)) ? m(/\b([A-Z]{3})\b/) : undefined);
  if (field === 'financialYearStartMonth') { const i = MONTHS.findIndex((x) => has(t, x) || has(t, x.slice(0, 3))); return i >= 0 ? i + 1 : (m(/\b(1[0-2]|[1-9])\b/) ? Number(m(/\b(1[0-2]|[1-9])\b/)) : undefined); }
  if (field === 'dateFormat') return DATE_FORMATS.find((f) => text.toUpperCase().includes(f));
  if (field === 'timeFormat') return m(/\b(12|24)\b/) ? `${m(/\b(12|24)\b/)}h` : undefined;
  if (field === 'weekStartDay') { const i = DAYS.findIndex((d) => has(t, d)); return i >= 0 ? i : undefined; }
  if (field === 'code') { const c = m(/prefix\s*(?:to|as|=|is)?\s*["']?([A-Za-z]{2,6})\b/i) || m(/\b([A-Z]{2,6})\b/); return c && !/^(SET|THE|AND|FOR|USE|ID|TO)$/i.test(c) ? c.toUpperCase() : undefined; }
  if (field === 'name') return clean(m(/name\s*(?:to|as|=|is)\s*(.+)$/i) || '') || undefined;
  if (field === 'country') return clean(m(/country\s*(?:to|as|=|is)\s*(.+)$/i) || '') || undefined;
};
const orgShow = (f, v) => (f === 'financialYearStartMonth' ? MONTHS[v - 1] && titled(MONTHS[v - 1]) : f === 'weekStartDay' ? DAYN[v] : v);
const ORG_LABEL = { code: 'Employee ID prefix', timezone: 'Timezone', currency: 'Currency', financialYearStartMonth: 'Financial year starts in', dateFormat: 'Date format', timeFormat: 'Time format', weekStartDay: 'Week starts on', name: 'Organization name', country: 'Country' };
const ORG_IMPACT = { timezone: ['High impact: dates and times across attendance, leave and reports are shown in the new timezone.'], currency: ['High impact: amounts across the application are labelled in the new currency. Existing amounts are not converted.'],
  financialYearStartMonth: ['High impact: year-based views and the leave year follow the financial year, so they shift to the new start month. Existing records are not changed.'], code: ['High impact: new employee IDs use this prefix. Existing IDs are not renamed (and the prefix cannot change once any employee exists).'] };
const orgSettings = {
  id: 'hrms.org_settings', name: 'Change an organization setting', description: 'Organization name, country, currency, timezone, financial-year start, date and time format, week start, employee ID prefix.',
  examples: ['Set the timezone to Asia/Kolkata', 'Financial year starts in April', 'Use the 24-hour time format', 'Set the date format to DD/MM/YYYY'], phrases: [['set', 'change', 'update', 'configure', 'use', 'switch', 'make', 'start', 'starts'], ORG_FIELD_WORDS.flatMap(([, w]) => w)],
  not: ['show', 'what', 'payroll', 'holiday', 'department', 'location', 'attendance', 'leave'], required: ['field'], labels: { field: 'Which setting? (timezone, currency, financial year, date format, time format, week start, organization name, country, employee ID prefix)' }, confirm: true, service: 'PUT /api/org',
  parse: (text) => { const field = orgField(text); return { field, value: text }; },
  reply: (want, text) => (want === 'field' ? orgField(text) : want === 'value' ? text : undefined),
  async plan(ctx, p) {
    const value = orgValue(p.field, p.value);
    if (value === undefined || value === '') return { clarify: { kind: 'param', param: 'value', question: { timezone: 'Which timezone? (for example Asia/Kolkata)', currency: 'Which currency? (a 3-letter code such as INR or USD)', financialYearStartMonth: 'Which month does the financial year start in?', dateFormat: `Which date format? (${DATE_FORMATS.join(', ')})`,
      timeFormat: '12-hour or 24-hour?', weekStartDay: 'Which day does the week start on?', code: 'Which prefix? (2-6 capital letters, for example RLC)', name: 'What is the new name?', country: 'Which country?' }[p.field], options: p.field === 'dateFormat' ? DATE_FORMATS : p.field === 'timeFormat' ? ['12-hour', '24-hour'] : undefined } };
    const org = await call(ctx, 'GET', '/api/org'), cur = org[p.field];
    if (same(cur, value)) return { errors: [`${ORG_LABEL[p.field]} is already ${orgShow(p.field, value)}.`] };
    if (p.field === 'code' && (await Employee.exists({ organizationId: ctx.org }))) return { errors: ['The employee ID prefix is locked: employees already have IDs built from it. It can only change while the organization has no employees.'] };
    if (p.field === 'currency' && !/^[A-Z]{3}$/.test(value)) return { errors: ['A currency is a 3-letter code such as INR.'] };
    return { summary: `Change ${ORG_LABEL[p.field].toLowerCase()} from ${orgShow(p.field, cur) ?? 'not set'} to ${orgShow(p.field, value)}.`, details: { setting: ORG_LABEL[p.field], current: orgShow(p.field, cur) ?? 'not set', proposed: orgShow(p.field, value), value, field: p.field }, warnings: ORG_IMPACT[p.field] || [] };
  },
  async execute(ctx, p, plan) {
    const { field, value } = plan.details, before = (await call(ctx, 'GET', '/api/org'))[field];
    await call(ctx, 'PUT', '/api/org', { [field]: value });
    verify(same((await call(ctx, 'GET', '/api/org'))[field], value), `The ${ORG_LABEL[field].toLowerCase()}`);
    return { message: `${ORG_LABEL[field]} is now ${orgShow(field, value)} (saved and re-read).`, affected: [{ kind: 'organization', ref: field }], before: { [field]: before }, after: { [field]: value } };
  },
};

// ------------------------------------------------------------------------------------------------ attendance rules (grace, late / early, hours, weekly off)
const ACTIONS = ['none', 'half_day', 'loss_of_pay', 'deduct_leave'], ACTION_TXT = { none: 'no action', half_day: 'half-day deduction', loss_of_pay: 'loss of pay', deduct_leave: 'leave deduction' };
const ruleText = (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? `${v.allowedPerMonth} per month, then ${ACTION_TXT[v.action]}` : Array.isArray(v) ? (v.map((d) => DAYN[d]).join(', ') || 'none') : v);
const RULE_LABEL = { gracePeriodMinutes: 'Grace period (minutes)', lateComing: 'Late arrival', earlyLeaving: 'Early departure', minimumWorkingHours: 'Minimum working hours', halfDayHours: 'Half-day hours', fullDayHours: 'Full-day hours', weeklyOff: 'Weekly off', workingDays: 'Working days' };
const parseAttendance = (text) => {
  const t = norm(text), ch = {}, need = [], n = (re) => { const m = text.match(re); return m ? Number(m[1]) : undefined; };
  if (has(t, 'grace')) { const v = n(/(\d+)\s*(?:min|minutes?|mins)\b/i) ?? n(/grace[^0-9]{0,30}(\d+)/i); v === undefined ? need.push('gracePeriodMinutes') : (ch.gracePeriodMinutes = v); }
  const side = (key, re) => {
    if (!re.test(text)) return;
    const allowed = n(/(\d+)\s*(?:late|early|times|occurrences|instances|arrivals|departures)/i) ?? n(/(\d+)[^0-9]{0,15}(?:per|a|each|in a)\s*month/i), action = /half[\s-]?day(?!\s*hours)/i.test(text) ? 'half_day' : /\b(loss of pay|lop|salary deduction)\b/i.test(text) || has(t, 'lop') ? 'loss_of_pay' : /deduct(?:ion)? (?:from )?(?:a )?leave|leave deduction/i.test(text) ? 'deduct_leave' : /\b(no action|none|ignore)\b/i.test(text) ? 'none' : undefined;
    if (allowed === undefined && !action) need.push(key); else ch[key] = { allowedPerMonth: allowed, action };
  };
  side('lateComing', /\blate (?:arrivals?|coming|marks?|comers?|entry|punch)|\blate\b(?! night)/i);
  side('earlyLeaving', /\bearly (?:departures?|leaving|out|exit)|\bleave(?:s|ing)? early/i);
  for (const [k, re] of [['minimumWorkingHours', /minimum (?:working )?hours?/i], ['halfDayHours', /half[\s-]?day hours?/i], ['fullDayHours', /full[\s-]?day hours?/i]]) if (re.test(text)) { const v = n(new RegExp(`${re.source}[^0-9]{0,30}(\\d+(?:\\.\\d+)?)`, 'i')) ?? n(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)/i); v === undefined ? need.push(k) : (ch[k] = v); }
  if (/\b(weekly offs?|week off|weekends?|working days?|work ?week)\b/i.test(text)) {
    const days = dayList(text.replace(/\b(weekly offs?|working days?)\b/gi, ' $1 '));
    if (!days.length) need.push('weeklyOff');
    else if (/working days?|work ?week/i.test(text) && !/weekly offs?|weekends?/i.test(text.replace(/working days?/gi, ''))) { ch.workingDays = days; ch.weeklyOff = [0, 1, 2, 3, 4, 5, 6].filter((d) => !days.includes(d)); }
    else { ch.weeklyOff = days; ch.workingDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => !days.includes(d)); }
  }
  return { ch, need };
};
const attendanceRule = {
  id: 'hrms.attendance_rule', name: 'Change an attendance rule', description: 'Grace period, late arrival and early departure rules, minimum / half-day / full-day hours, weekly offs and working days.',
  examples: ['Set the attendance grace period to 15 minutes', 'Allow 3 late arrivals per month then half day', 'Set Saturday and Sunday as weekly off'],
  phrases: [['set', 'change', 'update', 'configure', 'make', 'allow', 'define', 'increase', 'reduce'], ['grace', 'late arrival', 'late arrivals', 'late coming', 'late mark', 'late marks', 'early departure', 'early departures', 'early leaving', 'early out', 'minimum working hours', 'minimum hours', 'half day hours', 'full day hours', 'weekly off', 'weekly offs', 'working days', 'weekends', 'weekend', 'workweek', 'work week']],
  not: ['show', 'what', 'shift', 'payroll', 'overtime', 'leave type', 'holiday'], required: [], confirm: true, service: 'PUT /api/attendance/config',
  parse: (text) => ({ rawText: rawOf(text) }), reply: (want, text) => (want === 'change' ? text : undefined),
  async plan(ctx, p) {
    const { ch, need } = parseAttendance(`${p.rawText} ${p.change || ''}`);
    if (/\b(1st|2nd|3rd|4th|5th|alternate|first|second|third|fourth|fifth)\b[^.]{0,20}\bsaturday|alternate saturday/i.test(p.rawText)) return { errors: ['Alternate-Saturday patterns are not supported: weekly offs are a fixed set of days of the week.'] };
    if (need.length) return { clarify: { kind: 'param', param: 'change', question: `I need a value for: ${need.map((k) => RULE_LABEL[k]).join(', ')}. For example "grace period 15 minutes", "allow 3 late arrivals per month then half day", "Saturday and Sunday weekly off".` } };
    if (!Object.keys(ch).length) return { clarify: { kind: 'param', param: 'change', question: 'Which rule? Grace period, late arrival, early departure, minimum / half-day / full-day hours, or weekly off / working days. Include the new value.' } };
    const cur = await call(ctx, 'GET', '/api/attendance/config'), next = {}, errors = [];
    for (const [k, v] of Object.entries(ch)) {
      const val = k === 'lateComing' || k === 'earlyLeaving' ? { allowedPerMonth: v.allowedPerMonth ?? cur[k].allowedPerMonth, action: v.action || cur[k].action } : v;
      if (k === 'gracePeriodMinutes' && !(Number.isInteger(val) && val >= 0 && val <= 180)) errors.push('The grace period must be a whole number of minutes from 0 to 180.');
      if (['lateComing', 'earlyLeaving'].includes(k) && !(Number.isInteger(val.allowedPerMonth) && val.allowedPerMonth >= 0 && val.allowedPerMonth <= 31 && ACTIONS.includes(val.action))) errors.push(`${RULE_LABEL[k]}: allowed occurrences must be 0 to 31 per month with an action.`);
      if (['minimumWorkingHours', 'halfDayHours', 'fullDayHours'].includes(k) && !(val >= 0 && val <= 24)) errors.push(`${RULE_LABEL[k]} must be between 0 and 24.`);
      if (!same(cur[k], val)) next[k] = val;
    }
    const m = { ...cur, ...next };
    if (m.halfDayHours > m.fullDayHours) errors.push('Half-day hours cannot exceed full-day hours.');
    if (m.minimumWorkingHours > m.fullDayHours) errors.push('Minimum working hours cannot exceed full-day hours.');
    if (errors.length) return { errors };
    if (!Object.keys(next).length) return { errors: ['That is already the current configuration; nothing to change.'] };
    return { summary: `Change attendance rules: ${Object.entries(next).map(([k, v]) => `${RULE_LABEL[k]} ${ruleText(k, cur[k])} -> ${ruleText(k, v)}`).join('; ')}.`,
      details: { current: Object.fromEntries(Object.keys(next).map((k) => [RULE_LABEL[k], ruleText(k, cur[k])])), proposed: Object.fromEntries(Object.entries(next).map(([k, v]) => [RULE_LABEL[k], ruleText(k, v)])), next },
      warnings: ['This is the organization-wide default. Shifts store their own grace, late and early rules, so existing shifts are not changed; a shift that sets its own weekly off keeps it.', ...(next.weeklyOff ? ['Working days were set to the remaining days of the week so the two never overlap.'] : [])] };
  },
  async execute(ctx, p, plan) {
    const next = plan.details.next, before = await call(ctx, 'GET', '/api/attendance/config');
    await call(ctx, 'PUT', '/api/attendance/config', next);
    const after = await call(ctx, 'GET', '/api/attendance/config');
    verify(Object.entries(next).every(([k, v]) => same(after[k], v)), 'The attendance rule change');
    return { message: `Attendance rules updated and re-read: ${Object.entries(next).map(([k, v]) => `${RULE_LABEL[k]} = ${ruleText(k, v)}`).join('; ')}.`, affected: [{ kind: 'attendanceConfig', ref: Object.keys(next).join(',') }],
      before: Object.fromEntries(Object.keys(next).map((k) => [k, before[k]])), after: Object.fromEntries(Object.keys(next).map((k) => [k, after[k]])) };
  },
};

// ------------------------------------------------------------------------------------------------ shifts
const clock = (h, mi, ap, rawH) => {
  h = Number(h); mi = Number(mi || 0);
  if (mi > 59) return null;
  if (ap) { ap = ap.toLowerCase()[0]; if (h < 1 || h > 12) return null; h = (h % 12) + (ap === 'p' ? 12 : 0); }
  else if (!(h > 12 || h === 0 || /^0\d/.test(rawH))) return null; // 24-hour clock times only; "9" or "6" alone are ambiguous
  return h > 23 ? null : `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
};
const parseWindow = (text) => {
  const m = text.replace(/\d{4}-\d{2}-\d{2}/g, ' ').match(/(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?\s*(?:to|-|–|—|till|until|through)\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?/i);
  if (!m) return undefined;
  const startTime = clock(m[1], m[2], m[3]?.replace(/\./g, ''), m[1]), endTime = clock(m[4], m[5], m[6]?.replace(/\./g, ''), m[4]);
  return startTime && endTime ? { startTime, endTime } : undefined;
};
const mins = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
const shiftCreate = {
  id: 'hrms.shift_create', name: 'Create a shift', description: 'Creates a fixed or overnight shift with start and end times (and an optional break).', examples: ['Create a night shift from 9 PM to 6 AM', 'Add a general shift 09:30 to 18:30 with a 60 minute break'],
  phrases: [['create', 'add', 'new', 'set up', 'define', 'make'], ['shift']], not: ['assign', 'rotation', 'swap', 'roster', 'show', 'list'], required: ['name', 'window'],
  labels: { name: 'What should the shift be called?', window: 'What are the start and end times? Use AM/PM or the 24-hour clock (for example 9 PM to 6 AM, or 21:00 to 06:00).' }, confirm: true, service: 'POST /api/shifts',
  parse: (text) => {
    let name = calledOf(text, 'from|with|starting|that|between|running|and|for');
    const m = !name && text.match(/\b(?:create|add|new|set up|define|make)\s+(?:a |an |the )?(?:new )?(.+?)\s+shift\b/i);
    if (m && !stop.test(clean(m[1]))) name = `${titled(clean(m[1]))} Shift`;
    return { name, window: parseWindow(text), breakMinutes: Number((text.match(/(\d+)\s*(?:min|minutes?)\s*(?:lunch |tea )?break/i) || [])[1] || 0) || undefined };
  },
  reply: (want, text) => (want === 'name' ? clean(text).slice(0, 80) : want === 'window' ? parseWindow(text) : undefined),
  async plan(ctx, p) {
    const list = await call(ctx, 'GET', '/api/shifts'), errors = [], name = clean(p.name), { startTime, endTime } = p.window, br = p.breakMinutes || 0;
    if (!name || name.length > 80) errors.push('The shift name is required (up to 80 characters).');
    if (list.some((s) => lower(s.name) === lower(name))) errors.push(`A shift called ${name} already exists.`);
    if (startTime === endTime) errors.push('The end time must differ from the start time.');
    const span = (mins(endTime) - mins(startTime) + 1440) % 1440, overnight = mins(endTime) < mins(startTime);
    if (br >= span) errors.push('The break must be shorter than the shift.');
    if (errors.length) return { errors };
    const code = codeOf(name.replace(/\bshift\b/i, '').trim() || name, new Set(list.map((s) => s.code))), hours = Math.round(((span - br) / 60) * 100) / 100;
    return { summary: `Create ${overnight ? 'overnight ' : ''}shift "${name}" (${code}) from ${startTime} to ${endTime}${overnight ? ' (next day)' : ''}, ${hours} working hours${br ? ` after a ${br} minute break` : ''}.`,
      details: { current: 'does not exist yet', proposed: `${name} (${code}), ${startTime}-${endTime}${overnight ? ' overnight' : ''}`, type: overnight ? 'overnight' : 'fixed', workingHours: hours, graceAndLateRules: 'taken from the organization attendance defaults', next: { name, code, type: overnight ? 'overnight' : 'fixed', startTime, endTime, breakMinutes: br } },
      warnings: ['No employee is assigned to the shift yet; assign it from Shift management.', ...(overnight ? ['The shift crosses midnight, so it is created as an overnight shift.'] : [])] };
  },
  async execute(ctx, p, plan) {
    const made = await call(ctx, 'POST', '/api/shifts', plan.details.next);
    const saved = (await call(ctx, 'GET', '/api/shifts')).find((s) => String(s.id) === String(made.id));
    verify(saved && saved.startTime === plan.details.next.startTime && saved.endTime === plan.details.next.endTime && saved.active, 'The shift');
    return { message: `Created shift ${saved.name} (${saved.code}), ${saved.startTime}-${saved.endTime}${saved.overnight ? ' overnight' : ''}, ${saved.workingHours} working hours.`, data: { code: saved.code }, affected: [{ kind: 'shift', ref: saved.code }], after: { name: saved.name, type: saved.type, startTime: saved.startTime, endTime: saved.endTime } };
  },
};

// ------------------------------------------------------------------------------------------------ leave types
const ACCRUALS = [['monthly', /\bmonthly\b|\bper month\b|\bevery month\b/i], ['quarterly', /\bquarterly\b/i], ['half_yearly', /\bhalf[\s-]?yearly\b/i], ['yearly', /\b(yearly|annual|annually|per year|every year)\b/i]];
const NUMD = /(\d+(?:\.\d+)?)\s*days?/i;
const leaveProps = (text) => {
  const ch = {}, neg = NEG.test(text), num = (re) => { const m = text.match(re); return m ? Number(m[1]) : undefined; };
  const ent = num(/(?:entitlement|quota|days per year|allowance)[^0-9]{0,25}(\d+(?:\.\d+)?)/i) ?? num(/(\d+(?:\.\d+)?)\s*days?\s*(?:of\s*)?(?:per year|a year|annual|annually|entitlement|quota|each year)/i);
  if (ent !== undefined) ch.annualEntitlement = ent;
  const acc = ACCRUALS.find(([, re]) => re.test(text)); if (acc) ch.accrualFrequency = acc[0];
  if (/carry[\s-]?forward|carried forward/i.test(text)) { ch.carryForward = !neg || /\bwith\b|\ballow/i.test(text) && !/\b(no|not|disallow|disable)\b[^.]{0,15}carry/i.test(text); const mx = num(/carry[\s-]?forward[^0-9]{0,30}(\d+(?:\.\d+)?)/i) ?? num(/(?:up to|max(?:imum)?(?: of)?)\s*(\d+(?:\.\d+)?)\s*days?[^.]{0,25}carr/i) ?? num(/(?:up to|max(?:imum)?(?: of)?)\s*(\d+(?:\.\d+)?)\s*days?/i); if (mx !== undefined) ch.maxCarryForward = mx; }
  if (/encash/i.test(text)) ch.encashmentAllowed = !/\b(no|not|disallow|disable|stop|without|cannot|can'?t|don'?t)\b[^.]{0,20}encash/i.test(text) && !/encash\w*\s+(?:is |are )?(?:not|disabled)/i.test(text);
  if (/half[\s-]?day(?!\s*hours)/i.test(text)) ch.allowHalfDay = !/\b(no|not|disallow|disable|stop|without|cannot|can'?t|don'?t)\b[^.]{0,20}half/i.test(text);
  if (/\bno approval\b|without approval|not require[sd]? approval|(?:doesn'?t|don'?t|do not|does not) require approval/i.test(text)) ch.requiresApproval = false; else if (/require[sd]?\s+approval|approval (?:is )?(?:required|mandatory)/i.test(text)) ch.requiresApproval = true;
  if (/medical certificate|attachment|supporting document/i.test(text)) { ch.requiresAttachment = !/\b(no|not|without|disable|stop)\b[^.]{0,15}(?:certificate|attachment|document)/i.test(text); const a = num(/after\s*(\d+(?:\.\d+)?)\s*days?/i); if (a !== undefined) ch.attachmentAfterDays = a; }
  if (/at a time|per request|continuous|consecutive|per application|in one go|single request/i.test(text)) { const mx = num(/(\d+(?:\.\d+)?)\s*days?/i); if (mx !== undefined) ch[/minimum|at least|min\b/i.test(text) ? 'minDays' : 'maxDays'] = mx; }
  return ch;
};
const LEAVE_LABEL = { annualEntitlement: 'Annual entitlement (days)', accrualFrequency: 'Accrual', carryForward: 'Carry forward', maxCarryForward: 'Max carry forward (days)', encashmentAllowed: 'Encashment', allowHalfDay: 'Half-day leave', requiresApproval: 'Needs approval', requiresAttachment: 'Needs attachment', attachmentAfterDays: 'Attachment after (days)', minDays: 'Minimum days', maxDays: 'Maximum days' };
const yn = (v) => (v === true ? 'yes' : v === false ? 'no' : v);
const leaveBody = (l) => ({ name: l.name, code: l.code, paid: l.paid, annualEntitlement: l.annualEntitlement, accrualFrequency: l.accrualFrequency, carryForward: l.carryForward, maxCarryForward: l.maxCarryForward, encashmentAllowed: l.encashmentAllowed, requiresApproval: l.requiresApproval, minDays: l.minDays, maxDays: l.maxDays, allowHalfDay: l.allowHalfDay, requiresAttachment: l.requiresAttachment, attachmentAfterDays: l.attachmentAfterDays, active: l.active });
const leaveProblems = (b) => {
  const e = [];
  if (!b.paid && b.annualEntitlement > 0) e.push('Unpaid leave has no entitlement.');
  if (!(b.annualEntitlement >= 0 && b.annualEntitlement <= 366)) e.push('The entitlement must be 0 to 366 days.');
  if (b.carryForward && !(b.maxCarryForward >= 0 && b.maxCarryForward <= 366)) e.push('The carry-forward limit must be 0 to 366 days.');
  if (b.maxDays > 0 && b.maxDays < b.minDays) e.push('The maximum days cannot be less than the minimum days.');
  if (b.maxDays && !(b.maxDays >= 0 && b.maxDays <= 366)) e.push('The maximum days must be 0 to 366.');
  return e;
};
const leaveCreate = {
  id: 'hrms.leave_type_create', name: 'Create a leave type', description: 'Adds a leave type with its entitlement, accrual, carry-forward, encashment and approval settings.',
  examples: ['Add a new leave type called Compensatory Off', 'Create an unpaid leave type called Sabbatical', 'Add a leave type called Study Leave with 5 days per year, monthly accrual'],
  phrases: [['add', 'create', 'new', 'define', 'set up', 'introduce'], ['leave type', 'leave types', 'type of leave']], not: ['show', 'list', 'what', 'workflow', 'approval flow'], required: ['name'], labels: { name: 'What should the leave type be called?' }, confirm: true, service: 'POST /api/leave-types',
  parse: (text) => {
    let name = calledOf(text, 'with|that|for|which|where|having|worth');
    const m = !name && text.match(/\b(?:add|create|new|define|introduce)\s+(?:a |an |the )?(?:new )?(?:unpaid |paid )?(.+?)\s+leave(?: type)?\b/i);
    if (m && !stop.test(clean(m[1])) && !/^(leave|type|unpaid|paid)$/i.test(clean(m[1]))) name = clean(m[1]);
    return { name, paid: /\bunpaid\b|without pay/i.test(text) ? false : true, ...leaveProps(text) };
  },
  reply: (want, text) => (want === 'name' ? clean(text).slice(0, 60) : want === 'maxCarryForward' && /^\d+(\.\d+)?$/.test(text.trim()) ? Number(text) : undefined),
  async plan(ctx, p) {
    const list = await call(ctx, 'GET', '/api/leave-types'), name = titled(clean(p.name)), errors = [];
    if (!name || name.length > 60) errors.push('The leave type name is required (up to 60 characters).');
    if (list.some((l) => lower(l.name) === lower(name))) errors.push(`A leave type called ${name} already exists.`);
    if (p.carryForward && p.maxCarryForward === undefined) return { clarify: { kind: 'param', param: 'maxCarryForward', question: 'How many days can be carried forward at most?' } };
    const body = { name, code: codeOf(name, new Set(list.map((l) => l.code))), paid: p.paid !== false, annualEntitlement: p.paid === false ? 0 : p.annualEntitlement ?? 0, accrualFrequency: p.accrualFrequency || 'none', carryForward: !!p.carryForward, maxCarryForward: p.carryForward ? p.maxCarryForward : 0,
      encashmentAllowed: !!p.encashmentAllowed, requiresApproval: p.requiresApproval !== false, minDays: p.minDays ?? 0.5, maxDays: p.maxDays ?? 0, allowHalfDay: p.allowHalfDay !== false, requiresAttachment: !!p.requiresAttachment, attachmentAfterDays: p.requiresAttachment ? p.attachmentAfterDays ?? 0 : 0 };
    errors.push(...leaveProblems(body));
    if (errors.length) return { errors };
    return { summary: `Create ${body.paid ? 'paid' : 'unpaid'} leave type "${name}" (${body.code}): ${body.annualEntitlement} days a year, accrual ${body.accrualFrequency.replace('_', ' ')}, ${body.carryForward ? `carry forward up to ${body.maxCarryForward} days` : 'no carry forward'}, ${body.encashmentAllowed ? 'encashable' : 'not encashable'}, ${body.requiresApproval ? 'needs approval' : 'no approval'}.`,
      details: { current: 'does not exist yet', proposed: name, code: body.code, paid: yn(body.paid), annualEntitlement: body.annualEntitlement, accrual: body.accrualFrequency, carryForward: yn(body.carryForward), encashment: yn(body.encashmentAllowed), needsApproval: yn(body.requiresApproval), next: body },
      warnings: [...(body.paid && !body.annualEntitlement ? ['No days are granted automatically (0 entitlement). Balances are added through leave balance adjustments, or set an entitlement: "Set ' + name + ' entitlement to N days".'] : []), 'Settings not mentioned use the defaults shown above. Approval follows the leave approval workflow.'] };
  },
  async execute(ctx, p, plan) {
    const b = plan.details.next, made = await call(ctx, 'POST', '/api/leave-types', b);
    const saved = (await call(ctx, 'GET', '/api/leave-types')).find((l) => String(l.id) === String(made.id));
    verify(saved && saved.name === b.name && saved.active && saved.paid === b.paid && saved.annualEntitlement === b.annualEntitlement, 'The leave type');
    return { message: `Created leave type ${saved.name} (${saved.code}). It is saved and active.`, data: { code: saved.code }, affected: [{ kind: 'leaveType', ref: saved.code }], after: { name: saved.name, paid: saved.paid, annualEntitlement: saved.annualEntitlement } };
  },
};
const leaveUpdate = {
  id: 'hrms.leave_type_update', name: 'Change a leave type', description: 'Changes an existing leave type: entitlement, accrual, carry-forward, encashment, half-day, approval, attachment, minimum/maximum days.',
  examples: ['Set Casual Leave entitlement to 12 days', 'Allow carry forward of up to 5 days for Earned Leave', 'Disable half-day for Sick Leave'],
  phrases: [['set', 'change', 'update', 'make', 'allow', 'enable', 'disable', 'increase', 'reduce', 'decrease', 'turn on', 'turn off', 'stop', 'no'], ['entitlement', 'carry forward', 'carry-forward', 'carryforward', 'encashment', 'encash', 'accrual', 'accrue', 'half day leave', 'half-day leave', 'half day', 'leave quota', 'quota', 'maximum days', 'minimum days', 'medical certificate', 'days per year']],
  not: ['probation', 'sandwich', 'negative', 'payroll', 'show', 'what', 'hours', 'grace', 'late', 'workflow', 'approval flow', 'shift', 'create', 'add', 'new'], required: [], confirm: true, service: 'PUT /api/leave-types/:id',
  parse: (text) => ({ rawText: rawOf(text), changes: leaveProps(text) }), reply: (want, text) => (want === 'leaveType' ? clean(text) : want === 'change' ? text : undefined),
  async plan(ctx, p) {
    const types = await call(ctx, 'GET', '/api/leave-types'), t = norm(p.rawText), cur = p.leaveType ? types.find((l) => lower(l.name) === lower(p.leaveType) || lower(l.code) === lower(p.leaveType)) : inText(types, t) || types.find((l) => has(t, lower(l.code)));
    if (!cur) return { clarify: { kind: 'param', param: 'leaveType', question: 'Which leave type?', options: types.filter((l) => l.active).slice(0, 8).map((l) => l.name) } };
    const ch = { ...p.changes, ...(p.change ? leaveProps(p.change) : {}) };
    if (/\b(probation|sandwich|negative balance|eligib)/i.test(p.rawText)) return { errors: ['Probation restrictions, sandwich-leave rules, negative balances and eligibility conditions have no configuration in the leave engine, so I cannot set them.'] };
    if (!Object.keys(ch).length) return { clarify: { kind: 'param', param: 'change', question: `What should change for ${cur.name}? For example entitlement, carry forward (with a limit), encashment, half-day, approval, medical certificate, or maximum days.` } };
    const next = { ...leaveBody(cur), ...ch };
    if (ch.carryForward === false) next.maxCarryForward = 0;
    if (next.carryForward && ch.maxCarryForward === undefined && !cur.carryForward) return { clarify: { kind: 'param', param: 'change', question: `${cur.name} does not carry forward yet. How many days can be carried forward at most?` } };
    const errors = leaveProblems(next), diff = Object.keys(LEAVE_LABEL).filter((k) => !same(cur[k], next[k]) && (k in ch || k === 'maxCarryForward'));
    if (errors.length) return { errors };
    if (!diff.length) return { errors: [`${cur.name} already has those settings; nothing to change.`] };
    return { summary: `Change leave type ${cur.name}: ${diff.map((k) => `${LEAVE_LABEL[k]} ${yn(cur[k])} -> ${yn(next[k])}`).join('; ')}.`, details: { leaveType: cur.name, current: Object.fromEntries(diff.map((k) => [LEAVE_LABEL[k], yn(cur[k])])), proposed: Object.fromEntries(diff.map((k) => [LEAVE_LABEL[k], yn(next[k])])), id: cur.id, next, changed: diff },
      warnings: ['Existing leave balances are not recalculated by this change; it applies to new accruals and new requests.', ...(diff.includes('annualEntitlement') ? ['A different entitlement affects how many days employees are granted from the next accrual.'] : [])] };
  },
  async execute(ctx, p, plan) {
    const { id, next, changed } = plan.details, cur = (await call(ctx, 'GET', '/api/leave-types')).find((l) => String(l.id) === String(id));
    if (!cur) throw new HttpError(404, 'The leave type no longer exists');
    await call(ctx, 'PUT', `/api/leave-types/${id}`, next);
    const saved = (await call(ctx, 'GET', '/api/leave-types')).find((l) => String(l.id) === String(id));
    verify(saved && changed.every((k) => same(saved[k], next[k])), 'The leave type change');
    return { message: `${saved.name} updated and re-read: ${changed.map((k) => `${LEAVE_LABEL[k]} = ${yn(saved[k])}`).join('; ')}.`, affected: [{ kind: 'leaveType', ref: saved.code }], before: Object.fromEntries(changed.map((k) => [k, cur[k]])), after: Object.fromEntries(changed.map((k) => [k, saved[k]])) };
  },
};

// ------------------------------------------------------------------------------------------------ approval workflows
const REQ_TYPES = [['employee_request', 'employee requests', ['employee document', 'document request', 'document requests', 'employee request', 'employee requests', 'employee service request']], ['attendance_regularization', 'attendance regularization', ['regularization', 'regularisation', 'attendance correction', 'attendance request', 'attendance requests']],
  ['separation', 'separation', ['separation', 'resignation', 'exit', 'offboarding']], ['job_requisition', 'job requisition', ['requisition', 'requisitions', 'hiring request', 'job request', 'headcount']], ['leave', 'leave', ['leave', 'leaves', 'leave request', 'leave requests', 'time off']], ['other', 'other requests', ['other request', 'other requests']]];
const reqTypeOf = (t) => REQ_TYPES.find(([, , ws]) => ws.some((w) => has(t, w)))?.[0];
const APPROVER_TXT = { reporting_manager: 'Reporting manager', hr_manager: 'HR manager', department_head: 'Department head', business_unit_head: 'Business unit head', 'role:hr_admin': 'HR Admin', 'role:super_admin': 'Super Admin' };
const approversOf = (text) => {
  let s = ` ${norm(text)} `.replace(/\bhr manager\b/g, ' §hrm ').replace(/\b(?:department|dept) head\b|\bhead of (?:the )?department\b|\bhod\b/g, ' §dh ').replace(/\b(?:business unit|bu) head\b/g, ' §buh ').replace(/\bsuper admin\b/g, ' §sa ')
    .replace(/\bhr admin\b|\bhr team\b|\bhuman resources\b|\bhr\b/g, ' §hr ').replace(/\b(?:reporting|line|direct) manager\b|\bmanagers?\b|\bsupervisor\b/g, ' §rm ');
  const map = { '§rm': 'reporting_manager', '§hrm': 'hr_manager', '§dh': 'department_head', '§buh': 'business_unit_head', '§hr': 'role:hr_admin', '§sa': 'role:super_admin' }, out = [];
  for (const m of s.matchAll(/§\w+/g)) if (!out.includes(map[m[0]])) out.push(map[m[0]]);
  return out;
};
const levelOf = (a, i) => ({ sequence: i + 1, approverType: a.startsWith('role:') ? 'role' : a, ...(a.startsWith('role:') && { role: a.slice(5) }), active: true });
const keyOf = (l) => (l.approverType === 'role' ? `role:${l.role}` : l.approverType === 'employee' ? `employee:${l.approverId}` : l.approverType);
const chain = (levels) => levels.filter((l) => l.active !== false).map((l, i) => `${i + 1}. ${APPROVER_TXT[keyOf(l)] || (l.approver ? 'Named approver' : keyOf(l))}`).join(' > ') || 'none';
const WF_UNSUPPORTED = /\b(parallel|simultaneous(?:ly)?|escalat\w*|delegat\w*|sla|turnaround|due[\s-]?date|deadline|conditional\w*|threshold|reminders?)\b/i;
const workflowSet = {
  id: 'hrms.workflow_set', name: 'Configure an approval workflow', description: 'Creates or changes the sequential approval levels for leave, attendance regularization, employee requests, separation or job requisitions.',
  examples: ['Make manager approval mandatory for leave requests', 'Create an approval workflow for employee document requests', 'Set attendance regularization approval to reporting manager then HR'],
  phrases: [['approval workflow', 'approval workflows', 'approval flow', 'approval chain', 'approvals', 'approval', 'approver', 'approvers', 'workflow'], ['create', 'add', 'set', 'make', 'change', 'update', 'configure', 'require', 'mandatory', 'define', 'set up', 'needs', 'must', 'route']],
  not: ['payroll', 'show', 'what', 'list', 'leave type', 'pipeline', 'offer approval'], required: [], confirm: true, service: 'POST/PUT /api/approval-workflows',
  parse: (text) => ({ requestType: reqTypeOf(norm(text)), approvers: approversOf(text), ensure: /\b(mandatory|compulsory|required|must|ensure|always|include|also)\b/i.test(text), unsupported: (text.match(WF_UNSUPPORTED) || [])[0], rawText: rawOf(text) }),
  reply: (want, text) => (want === 'requestType' ? reqTypeOf(norm(text)) : want === 'approvers' ? approversOf(text) : undefined),
  async plan(ctx, p) {
    if (p.unsupported) return { errors: [`"${p.unsupported}" is not supported: the approval engine runs sequential levels only. It has no parallel approvals, escalation, delegation, SLA or conditional routing, so I will not set it up and pretend. I can configure the sequential approvers.`] };
    if (/\bpayroll\b/i.test(p.rawText)) return { errors: ['Payroll approvals belong to payroll; use the Payroll Configuration Agent.'] };
    if (!p.requestType) return { clarify: { kind: 'param', param: 'requestType', question: 'Which requests is the workflow for?', options: REQ_TYPES.map(([, label]) => label) } };
    const list = await call(ctx, 'GET', `/api/approval-workflows?requestType=${p.requestType}`), ex = list.find((w) => w.active) || list[0];
    if (!p.approvers?.length) return { clarify: { kind: 'param', param: 'approvers', question: 'Who should approve, in order? For example "reporting manager, then HR".', options: ['Reporting manager', 'Reporting manager, then HR', 'HR only', 'Department head, then HR'] } };
    let want = p.approvers.map(levelOf);
    if (ex && p.ensure) { // "make manager approval mandatory": keep the existing levels, put missing approvers first
      const have = ex.levels.filter((l) => l.active), missing = p.approvers.filter((a) => !have.some((l) => keyOf(l) === a));
      if (!missing.length) return { errors: [`${p.approvers.map((a) => APPROVER_TXT[a]).join(' and ')} already ${p.approvers.length > 1 ? 'are' : 'is'} an active approval level for ${p.requestType.replace('_', ' ')} requests (${chain(ex.levels)}).`] };
      want = [...missing, ...have.map(keyOf)].map(levelOf);
    }
    if (want.length > 10) return { errors: ['A workflow can have at most 10 levels.'] };
    const levels = want.map((l, i) => ({ ...l, sequence: i + 1 })), cur = ex ? chain(ex.levels) : 'no workflow (requests go to HR/Admin)';
    if (ex && ex.active && same(ex.levels.filter((l) => l.active).map(keyOf), levels.map(keyOf))) return { errors: [`The ${p.requestType.replace('_', ' ')} workflow already has exactly that chain (${chain(ex.levels)}).`] };
    const name = ex?.name || `${titled(REQ_TYPES.find((r) => r[0] === p.requestType)[1])} Approval`;
    return { summary: `${ex ? 'Change' : 'Create'} the ${p.requestType.replace('_', ' ')} approval workflow ${ex ? `from ${cur} ` : ''}to ${chain(levels)}.`, details: { workflow: name, requestType: p.requestType.replace('_', ' '), current: cur, proposed: chain(levels), id: ex?.id, next: { name, requestType: p.requestType, levels, active: true } },
      warnings: ['Requests already pending keep the approvers they were routed to; the new chain applies to requests raised after this change.', 'If the requester has no one at a level (no reporting manager, for example) that level is skipped; if no level is left the request goes to HR/Admin.', ...(ex && !ex.active ? ['The workflow is currently inactive and will be activated.'] : [])] };
  },
  async execute(ctx, p, plan) {
    const { id, next } = plan.details;
    const saved = id ? await call(ctx, 'PUT', `/api/approval-workflows/${id}`, next) : await call(ctx, 'POST', '/api/approval-workflows', next);
    const back = (await call(ctx, 'GET', `/api/approval-workflows?requestType=${next.requestType}`)).find((w) => String(w.id) === String(saved.id));
    verify(back && back.active && same(back.levels.filter((l) => l.active).map(keyOf), next.levels.map(keyOf)), 'The approval workflow');
    return { message: `${back.name} is saved and active: ${chain(back.levels)}. Re-read from the workflow settings.`, affected: [{ kind: 'approvalWorkflow', ref: next.requestType }], before: { levels: plan.details.current }, after: { levels: chain(back.levels) } };
  },
};

// ------------------------------------------------------------------------------------------------ holiday calendars
const mIdx = (s) => MONTHS.findIndex((m) => m === s.toLowerCase() || (s.length >= 3 && m.startsWith(s.toLowerCase())));
const dateIn = (text) => {
  let m = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([A-Za-z]{3,9})\.?,?\s+(20\d{2})\b/) || null;
  if (m && mIdx(m[2]) >= 0) return `${m[3]}-${String(mIdx(m[2]) + 1).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
  m = text.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/);
  if (m && mIdx(m[1]) >= 0) return `${m[3]}-${String(mIdx(m[1]) + 1).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
};
const monthDay = (text) => { const m = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([A-Za-z]{3,9})\b/) , n = text.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/); if (m && mIdx(m[2]) >= 0) return [mIdx(m[2]) + 1, Number(m[1])]; if (n && mIdx(n[1]) >= 0) return [mIdx(n[1]) + 1, Number(n[2])]; };
const hasDate = (t) => !!(dateIn(t) || monthDay(t));
const valid = (iso) => { const d = new Date(`${iso}T00:00:00Z`); return !isNaN(d) && d.toISOString().slice(0, 10) === iso; };
const holidayAdd = {
  id: 'hrms.holiday_add', name: 'Add a holiday', description: 'Adds a holiday (national, regional, company or optional) to a holiday calendar.', examples: ['Add Diwali as a company holiday on 2026-11-08', 'Declare 25 December 2026 a holiday for Christmas'],
  phrases: [['add', 'declare', 'mark', 'create', 'set', 'new'], ['holiday', 'holidays']], not: ['show', 'list', 'what', 'working', 'weekly'], when: (t) => !(/\bholiday calendars?\b/i.test(t) && !hasDate(t)), required: ['name'], labels: { name: 'What is the holiday called?' }, confirm: true, service: 'POST /api/holiday-calendars/:id/holidays',
  parse: (text) => {
    let name = calledOf(text, 'on|from|dated|in|to|date|for|as');
    const f = !name && (text.match(/\bholiday\s+(?:for|of)\s+["“']?(.+?)["”']?(?=\s+(?:on|in|to|from|dated)\b|[.!?]*$)/i) || text.match(/\b(?:add|declare|mark|create|set)\s+(?:a |an |the )?(?:new )?(.+?)\s+(?:as\s+)?(?:an? )?(?:national |regional |company |optional |public )?holiday/i) || text.match(/\bfor\s+["“']?([A-Z][\w &'-]{2,40}?)["”']?(?=\s+(?:on|in|to|from|dated)\b|[.!?]*$)/));
    if (f && !stop.test(clean(f[1])) && !hasDate(f[1])) name = clean(f[1]);
    const type = /\boptional\b/i.test(text) ? 'optional' : /\bnational\b|\bpublic\b/i.test(text) ? 'national' : /\bregional\b/i.test(text) ? 'regional' : 'company';
    return { name: name && titled(name), type, hdate: dateIn(text), hmd: monthDay(text), rawText: rawOf(text) };
  },
  reply: (want, text) => (want === 'name' ? clean(text).slice(0, 100) : want === 'hdate' ? dateIn(text) : want === 'calendar' ? clean(text) : undefined),
  async plan(ctx, p) {
    const cals = (await call(ctx, 'GET', '/api/holiday-calendars?status=active')), t = norm(p.rawText);
    let cal = p.calendar ? cals.find((c) => lower(c.name) === lower(p.calendar)) : inText(cals, t) || (p.hdate && cals.find((c) => c.year === Number(p.hdate.slice(0, 4)) && cals.filter((x) => x.year === c.year).length === 1)) || cals.find((c) => c.isDefault) || (cals.length === 1 ? cals[0] : undefined);
    if (!cal) return { clarify: { kind: 'param', param: 'calendar', question: cals.length ? 'Which holiday calendar?' : 'There is no active holiday calendar. Say "Create a 2026 holiday calendar" first.', options: cals.slice(0, 8).map((c) => c.name) } };
    let date = p.hdate;
    if (!date && p.hmd && cal.year) date = `${cal.year}-${String(p.hmd[0]).padStart(2, '0')}-${String(p.hmd[1]).padStart(2, '0')}`;
    if (!date) return { clarify: { kind: 'param', param: 'hdate', question: 'On which date? (YYYY-MM-DD, for example 2026-11-08)' } };
    const full = await call(ctx, 'GET', `/api/holiday-calendars/${cal.id}`), errors = [];
    if (!valid(date)) errors.push(`${date} is not a valid date.`);
    else if (cal.year && Number(date.slice(0, 4)) !== cal.year) errors.push(`The ${cal.name} calendar is for ${cal.year}; ${date} falls outside it.`);
    if (full.holidays.some((h) => String(h.date).slice(0, 10) === date && lower(h.name) === lower(p.name))) errors.push(`${p.name} is already a holiday on ${date}.`);
    if (errors.length) return { errors };
    const clash = full.holidays.filter((h) => String(h.date).slice(0, 10) === date).map((h) => h.name);
    return { summary: `Add ${p.type} holiday "${p.name}" on ${date} to the ${cal.name} calendar.`, details: { calendar: cal.name, current: `${full.holidays.length} holiday(s)`, proposed: `${p.name} - ${date} (${p.type})`, next: { id: cal.id, name: p.name, date, type: p.type } },
      warnings: [...(clash.length ? [`Another holiday is already on ${date}: ${clash.join(', ')}.`] : []), 'Attendance and leave use the calendar of an employee\'s location (or the default calendar), so the holiday applies to people on this calendar.'] };
  },
  async execute(ctx, p, plan) {
    const n = plan.details.next, saved = await call(ctx, 'POST', `/api/holiday-calendars/${n.id}/holidays`, { name: n.name, date: n.date, type: n.type });
    verify((await call(ctx, 'GET', `/api/holiday-calendars/${n.id}`)).holidays.some((h) => String(h.date).slice(0, 10) === n.date && h.name === n.name), 'The holiday');
    return { message: `Added holiday ${n.name} on ${n.date} (${n.type}) to ${saved.name}.`, affected: [{ kind: 'holiday', ref: `${saved.name} ${n.date}` }], after: { name: n.name, date: n.date, type: n.type } };
  },
};
const calendarCreate = {
  id: 'hrms.holiday_calendar_create', name: 'Create a holiday calendar', description: 'Creates a holiday calendar for a year (holidays are added afterwards).', examples: ['Create a 2027 holiday calendar'], phrases: [['create', 'new', 'set up', 'add'], ['holiday calendar', 'holiday calendars']],
  not: ['show', 'list'], when: (t) => !hasDate(t), required: ['year'], labels: { year: 'Which year is the calendar for?' }, confirm: true, service: 'POST /api/holiday-calendars',
  parse: (text) => ({ year: Number((text.match(/\b(20\d{2})\b/) || [])[1]) || undefined, name: calledOf(text, 'for|in|with|of') }),
  reply: (want, text) => (want === 'year' && /\b(20\d{2})\b/.test(text) ? Number(text.match(/\b(20\d{2})\b/)[1]) : undefined),
  async plan(ctx, p) {
    const name = clean(p.name) || `${p.year} Holiday Calendar`, list = await call(ctx, 'GET', '/api/holiday-calendars');
    if (!(p.year >= 2000 && p.year <= 2100)) return { errors: ['The year must be between 2000 and 2100.'] };
    if (list.some((c) => lower(c.name) === lower(name))) return { errors: [`A calendar called ${name} already exists.`] };
    return { summary: `Create holiday calendar "${name}" for ${p.year}.`, details: { current: `${list.length} calendar(s)`, proposed: name, year: p.year, next: { name, year: p.year } }, warnings: ['The calendar starts empty and is not the default. Add holidays, and choose it as the default under Organization Settings if needed.'] };
  },
  async execute(ctx, p, plan) {
    const made = await call(ctx, 'POST', '/api/holiday-calendars', plan.details.next);
    verify((await call(ctx, 'GET', '/api/holiday-calendars')).some((c) => String(c.id) === String(made.id) && c.active), 'The holiday calendar');
    return { message: `Created holiday calendar ${made.name} (${made.year}).`, affected: [{ kind: 'holidayCalendar', ref: made.name }], after: { name: made.name, year: made.year } };
  },
};

// ------------------------------------------------------------------------------------------------ recruitment / onboarding document rules and switches
const DOC_NOT = ['workflow', 'approval', 'approvals', 'template', 'templates', 'policy', 'numbering', 'expiry', 'renewal', 'placeholder', 'document upload', 'upload documents', 'candidate upload', 'early joining', 'document category', 'document type', 'task'];
const docChanges = (text) => {
  const ch = {}, neg = NEG.test(text);
  if (/\b(optional|not mandatory|not required|no longer (?:mandatory|required))\b/i.test(text)) ch.mandatory = false; else if (/\b(mandatory|compulsory|required|must|require)\b/i.test(text)) ch.mandatory = true;
  if (/\b(replace|replacement|re-?upload|resubmit)\b/i.test(text)) ch.replacement = !/\b(not|don'?t|disallow|stop|cannot|can'?t|prevent|no)\b[^.]{0,25}(replace|re-?upload|resubmit)/i.test(text);
  if (/\bupload\b/i.test(text) && /\b(enable|disable|turn on|turn off)\b/i.test(text)) ch.uploadEnabled = !neg;
  const mb = text.match(/(\d+(?:\.\d+)?)\s*mb\b/i); if (mb) ch.maxSizeMb = Number(mb[1]);
  return ch;
};
const CAT_LABEL = { mandatory: 'Mandatory', replacement: 'Candidates may replace a document', uploadEnabled: 'Upload enabled', maxSizeMb: 'Max size (MB)' };
const docCategory = {
  id: 'hrms.doc_category', name: 'Change document requirements', description: 'Makes a document (Aadhaar, PAN, address proof, certificates...) mandatory or optional during onboarding, and sets replacement, upload and size rules.',
  examples: ['Make the Aadhaar document mandatory during onboarding', 'Allow candidates to replace rejected documents', 'Make PAN optional'], phrases: [['make', 'set', 'mark', 'require', 'allow', 'enable', 'disable', 'change', 'update', 'let', 'turn on', 'turn off', 'stop', 'limit'],
    ['document', 'documents', 'aadhaar', 'pan', 'certificate', 'certificates', 'address proof', 'payslips', 'bank documents', 'relieving letter', 'replace', 'replacement', 'upload']], not: [...DOC_NOT, 'show', 'what', 'leave', 'payroll'], required: [], confirm: true, service: 'PUT /api/hiring-config/document-categories/:id',
  parse: (text) => ({ rawText: rawOf(text), changes: docChanges(text) }), reply: (want, text) => (want === 'category' ? clean(text) : undefined),
  async plan(ctx, p) {
    const cats = (await call(ctx, 'GET', '/api/hiring-config/document-categories')).items.filter((c) => c.active), t = norm(p.rawText);
    const ch = p.changes || {};
    if (!Object.keys(ch).length) return { clarify: { kind: 'param', param: 'category', question: 'What should change: mandatory/optional, whether candidates can replace documents, upload on/off, or a size limit?' } };
    const named = p.category ? cats.filter((c) => lower(c.label) === lower(p.category)) : cats.filter((c) => has(t, norm(c.label).trim()) || has(t, c.key.replace(/_/g, ' ')));
    const all = /^all\b/i.test(p.category || '') || (!named.length && /\b(all|any|every|documents|candidates)\b/i.test(p.rawText) && !p.category);
    const targets = named.length ? named : all ? cats : [];
    if (!targets.length) return { clarify: { kind: 'param', param: 'category', question: 'Which document category?', options: [...cats.slice(0, 8).map((c) => c.label), 'All documents'] } };
    const changed = targets.map((c) => ({ c, diff: Object.entries(ch).filter(([k, v]) => !same(c[k], v)) })).filter((x) => x.diff.length);
    if (!changed.length) return { errors: [`${named.length ? named.map((c) => c.label).join(', ') : 'Every document category'} already ${named.length ? 'has' : 'have'} that setting; nothing to change.`] };
    if (ch.maxSizeMb !== undefined && !(ch.maxSizeMb >= 0.1 && ch.maxSizeMb <= 5)) return { errors: ['The size limit must be between 0.1 and 5 MB (the platform limit is 5 MB).'] };
    return { summary: `Change ${changed.length} document categor${changed.length === 1 ? 'y' : 'ies'}: ${changed.map((x) => `${x.c.label} (${x.diff.map(([k, v]) => `${CAT_LABEL[k]}: ${yn(x.c[k])} -> ${yn(v)}`).join(', ')})`).join('; ')}.`,
      details: { categories: changed.map((x) => x.c.label).join(', '), current: Object.fromEntries(changed.map((x) => [x.c.label, x.diff.map(([k]) => `${CAT_LABEL[k]} ${yn(x.c[k])}`).join(', ')])), proposed: Object.fromEntries(changed.map((x) => [x.c.label, x.diff.map(([k, v]) => `${CAT_LABEL[k]} ${yn(v)}`).join(', ')])), next: changed.map((x) => ({ id: x.c.id, label: x.c.label, set: Object.fromEntries(x.diff) })) },
      warnings: [...(changed.some((x) => 'mandatory' in Object.fromEntries(x.diff)) ? ['Joiners who are already onboarding follow the new mandatory rule, except documents HR has already verified.'] : []), ...(all ? ['No category was named, so this applies to every active document category (only those that would change are listed).'] : [])] };
  },
  async execute(ctx, p, plan) {
    for (const x of plan.details.next) await call(ctx, 'PUT', `/api/hiring-config/document-categories/${x.id}`, x.set);
    const back = (await call(ctx, 'GET', '/api/hiring-config/document-categories')).items;
    verify(plan.details.next.every((x) => { const c = back.find((b) => String(b.id) === String(x.id)); return c && Object.entries(x.set).every(([k, v]) => same(c[k], v)); }), 'The document requirement change');
    return { message: `Updated ${plan.details.next.length} document categor${plan.details.next.length === 1 ? 'y' : 'ies'} (${plan.details.next.map((x) => x.label).join(', ')}) and re-read the saved rules.`, affected: plan.details.next.map((x) => ({ kind: 'documentCategory', ref: x.label })), before: plan.details.current, after: plan.details.proposed };
  },
};
const docCategoryCreate = {
  id: 'hrms.doc_category_create', name: 'Add a document category', description: 'Adds a custom document category that candidates/joiners can upload (optionally mandatory).', examples: ['Add a document category called Passport', 'Create a mandatory document category called Driving Licence'],
  phrases: [['add', 'create', 'new', 'define'], ['document category', 'document categories', 'document type', 'document types']], not: ['show', 'list'], required: ['name'], labels: { name: 'What should the document category be called?' }, confirm: true, service: 'POST /api/hiring-config/document-categories',
  parse: (text) => ({ name: calledOf(text, 'with|that|which|and|as|mandatory|optional'), mandatory: /\b(mandatory|compulsory|required)\b/i.test(text) }), reply: (want, text) => (want === 'name' ? clean(text).slice(0, 80) : undefined),
  async plan(ctx, p) {
    const label = titled(clean(p.name)), cats = (await call(ctx, 'GET', '/api/hiring-config/document-categories')).items;
    if (label.length < 2) return { errors: ['Enter a name of at least 2 characters.'] };
    if (cats.some((c) => lower(c.label) === lower(label))) return { errors: [`A document category called ${label} already exists.`] };
    return { summary: `Add document category "${label}" (${p.mandatory ? 'mandatory' : 'optional'}, PDF/PNG/JPG/WebP/DOCX up to 5 MB, replacement allowed).`, details: { current: 'does not exist yet', proposed: label, mandatory: yn(!!p.mandatory), next: { label, mandatory: !!p.mandatory } }, warnings: ['It appears for candidates and joiners according to the document upload switch. Change formats or size afterwards by asking.'] };
  },
  async execute(ctx, p, plan) {
    const made = await call(ctx, 'POST', '/api/hiring-config/document-categories', plan.details.next);
    verify((await call(ctx, 'GET', '/api/hiring-config/document-categories')).items.some((c) => String(c.id) === String(made.id) && c.mandatory === plan.details.next.mandatory), 'The document category');
    return { message: `Added document category ${made.label} (${made.mandatory ? 'mandatory' : 'optional'}).`, affected: [{ kind: 'documentCategory', ref: made.label }], after: { label: made.label, mandatory: made.mandatory } };
  },
};
const HS = { candidateDocumentUpload: ['Candidate document upload', ['document upload', 'upload documents', 'candidate upload', 'candidate document upload', 'document uploads']], allowEarlyJoining: ['Early joining', ['early joining']] };
const hiringSetting = {
  id: 'hrms.hiring_setting', name: 'Candidate document upload / early joining switch', description: 'Turns candidate document upload (the portal master switch) or early joining on or off.', examples: ['Disable candidate document upload', 'Allow candidates to upload documents', 'Allow early joining'],
  phrases: [['turn on', 'turn off', 'enable', 'disable', 'allow', 'disallow', 'stop', 'switch on', 'switch off', 'prevent', 'let'], Object.values(HS).flatMap((x) => x[1])], not: ['show', 'what', 'payroll'], required: [], confirm: true, service: 'PUT /api/hiring-config/settings',
  parse: (text) => { const t = norm(text), field = Object.entries(HS).find(([, [, ws]]) => ws.some((w) => has(t, w)))?.[0]; return { field, on: !NEG.test(text) }; },
  async plan(ctx, p) {
    const cur = await call(ctx, 'GET', '/api/hiring-config/settings');
    if (cur[p.field] === p.on) return { errors: [`${HS[p.field][0]} is already ${p.on ? 'on' : 'off'}.`] };
    return { summary: `Turn ${HS[p.field][0].toLowerCase()} ${p.on ? 'on' : 'off'} (currently ${cur[p.field] ? 'on' : 'off'}).`, details: { setting: HS[p.field][0], current: cur[p.field] ? 'on' : 'off', proposed: p.on ? 'on' : 'off', field: p.field },
      warnings: p.field === 'candidateDocumentUpload' && !p.on ? ['High impact: candidates can no longer upload or replace documents. Earlier uploads are kept.'] : [] };
  },
  async execute(ctx, p, plan) {
    const f = plan.details.field;
    await call(ctx, 'PUT', '/api/hiring-config/settings', { [f]: p.on });
    verify((await call(ctx, 'GET', '/api/hiring-config/settings'))[f] === p.on, `The ${HS[f][0].toLowerCase()} setting`);
    return { message: `${HS[f][0]} is now ${p.on ? 'on' : 'off'} (saved and re-read).`, affected: [{ kind: 'recruitmentSetting', ref: f }], before: { [f]: !p.on }, after: { [f]: p.on } };
  },
};

// ------------------------------------------------------------------------------------------------ recruitment pipeline interview rounds
const NUMW = { one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }, RTYPES = ['technical', 'hr', 'managerial', 'custom'];
const roundSpec = (text) => {
  const types = [...text.toLowerCase().matchAll(/\b(technical|hr|managerial|custom)\b/g)].map((m) => m[1]);
  const n = text.match(/\b(one|two|three|four|five|six|\d)\b\s+(?:\w+\s+)?(?:interview\s+)?rounds?/i), explicit = n ? NUMW[n[1].toLowerCase()] || Number(n[1]) : undefined;
  const count = explicit || types.length || 1;
  return { count, types: Array.from({ length: count }, (_, i) => types[i] || 'custom'), name: calledOf(text, 'to|in|for|of|at') };
};
const pipelineRounds = {
  id: 'hrms.pipeline_rounds', name: 'Add interview rounds to a recruitment pipeline', description: 'Adds interview rounds (technical, HR, managerial, custom) to a stage of a recruitment pipeline template.', examples: ['Add two interview rounds to the recruitment pipeline', 'Add a technical round and an HR round to the Interview stage'],
  phrases: [['add', 'create', 'insert', 'include', 'new'], ['interview round', 'interview rounds', 'round', 'rounds', 'technical round', 'hr round'], ['pipeline', 'recruitment', 'hiring']], not: ['show', 'list', 'what', 'payroll'], required: [], confirm: true, service: 'PUT /api/hiring-config/templates/:id (+ publish)',
  parse: (text) => ({ rounds: roundSpec(text), rawText: rawOf(text) }), reply: (want, text) => (want === 'pipeline' || want === 'stage' ? clean(text) : undefined),
  async plan(ctx, p) {
    const tpls = (await call(ctx, 'GET', '/api/hiring-config/templates?kind=pipeline')).items, t = norm(p.rawText);
    if (!tpls.length) return { errors: ['There is no recruitment pipeline template yet, so there is nothing to add rounds to. Create a pipeline in Hiring Configuration > Pipelines first (until then the standard hiring board is used).'] };
    const tpl = p.pipeline ? tpls.find((x) => lower(x.name) === lower(p.pipeline)) : inText(tpls, t) || (tpls.length === 1 ? tpls[0] : undefined);
    if (!tpl) return { clarify: { kind: 'param', param: 'pipeline', question: 'Which pipeline?', options: tpls.slice(0, 8).map((x) => x.name) } };
    if (tpl.status === 'published' && tpl.dirty) return { errors: [`${tpl.name} has unsaved-to-live edits by someone else. Publish or discard them in Hiring Configuration first, so this change does not publish their draft.`] };
    const full = await call(ctx, 'GET', `/api/hiring-config/templates/${tpl.id}`), stages = full.content.stages;
    const stage = p.stage ? stages.find((s) => lower(s.name) === lower(p.stage)) : inText(stages, t) || (stages.filter((s) => /interview/i.test(s.name)).length === 1 ? stages.find((s) => /interview/i.test(s.name)) : undefined) || (stages.filter((s) => s.rounds?.length).length === 1 ? stages.find((s) => s.rounds?.length) : undefined);
    if (!stage || stage.kind !== 'open') return { clarify: { kind: 'param', param: 'stage', question: `Which stage of ${tpl.name} should get the rounds?`, options: stages.filter((s) => s.kind === 'open').map((s) => s.name) } };
    const { count, types, name } = p.rounds, have = stage.rounds || [];
    if (have.length + count > 6) return { errors: [`A stage can have at most 6 interview rounds; ${stage.name} has ${have.length} and this would add ${count}.`] };
    const taken = new Set(have.map((r) => lower(r.name))), added = types.map((ty, i) => { let nm = count === 1 && name ? name : ty === 'custom' ? `Interview Round ${have.length + i + 1}` : `${titled(ty)} Round`, k = 2; const base = nm; while (taken.has(lower(nm))) nm = `${base} ${k++}`; taken.add(lower(nm)); return { name: nm, type: ty, roles: [], durationMin: 45 }; });
    const next = stages.map((s) => (s.name === stage.name ? { ...s, rounds: [...have, ...added] } : s));
    return { summary: `Add ${count} interview round${count === 1 ? '' : 's'} (${added.map((r) => r.name).join(', ')}) to the ${stage.name} stage of the ${tpl.name} pipeline${tpl.status === 'published' ? ' and publish it' : ' (saved as a draft)'}.`,
      details: { pipeline: tpl.name, stage: stage.name, current: have.length ? have.map((r) => r.name).join(', ') : 'no rounds', proposed: [...have, ...added].map((r) => r.name).join(', '), status: tpl.status, id: tpl.id, next: { name: tpl.name, departmentIds: tpl.departmentIds, content: { stages: next } }, publish: tpl.status === 'published', before: tpl.publishedVersion, stageName: stage.name, expect: have.length + added.length },
      warnings: [...(tpl.status === 'published' ? ['Publishing creates a new pipeline version used by applications moved from now on; applications already in progress keep the version they used.'] : ['The pipeline is not published, so the change is saved as a draft and is not live until it is published in Hiring Configuration.']), 'Rounds start with a 45 minute duration and no default interviewers; refine them in Hiring Configuration.'] };
  },
  async execute(ctx, p, plan) {
    const d = plan.details;
    await call(ctx, 'PUT', `/api/hiring-config/templates/${d.id}`, d.next);
    if (d.publish) await call(ctx, 'POST', `/api/hiring-config/templates/${d.id}/publish`, {});
    const back = await call(ctx, 'GET', `/api/hiring-config/templates/${d.id}`), st = back.content.stages.find((s) => s.name === d.stageName);
    verify(st && st.rounds.length === d.expect && (!d.publish || (back.status === 'published' && !back.dirty && back.publishedVersion > d.before)), 'The pipeline change');
    return { message: `${d.stage} now has ${st.rounds.length} interview round(s): ${st.rounds.map((r) => r.name).join(', ')}.${d.publish ? ` Published as version ${back.publishedVersion}.` : ' Saved as a draft.'}`, affected: [{ kind: 'pipeline', ref: `${d.pipeline}/${d.stage}` }], before: { rounds: d.current }, after: { rounds: d.proposed } };
  },
};

// ------------------------------------------------------------------------------------------------ onboarding tasks
const OWNERS = { it: 'IT', facilities: 'Facilities', reporting_manager: 'Reporting manager', hr: 'HR', other: 'Other' };
const ownerOf = (text) => (/\b(?:IT|I\.T\.)\b|\bit (?:team|desk|department|support)\b/i.test(text) ? 'it' : /\bfacilit/i.test(text) ? 'facilities' : /\b(?:reporting |line )?manager\b/i.test(text) ? 'reporting_manager' : /\bhr\b|\bhuman resources\b/i.test(text) ? 'hr' : undefined);
const onboardingTask = {
  id: 'hrms.onboarding_task', name: 'Add an onboarding task', description: 'Adds an onboarding task template: who owns it, when it is due relative to joining, mandatory or optional, optionally for one department.',
  examples: ['Add an onboarding task called Laptop Setup owned by IT, due 2 days before joining', 'Create an optional onboarding task called Buddy Introduction for the HR team'], phrases: [['add', 'create', 'new', 'define'], ['onboarding task', 'onboarding tasks', 'joining task', 'joining tasks']], not: ['show', 'list', 'what'],
  required: ['name', 'ownerType'], labels: { name: 'What is the task called?', ownerType: 'Who owns the task? (IT, Facilities, Reporting manager or HR)' }, confirm: true, service: 'POST /api/onboarding/task-templates',
  parse: (text) => {
    let name = calledOf(text, 'owned|assigned|due|by|for|in|with|to be|owner');
    const m = !name && text.match(/\bonboarding task\s+(?:to |for |: )?["“']?(.+?)["”']?(?=\s+(?:owned|assigned|due|by|for the|in the|with)\b|[.!?]*$)/i);
    if (m && !stop.test(clean(m[1]))) name = clean(m[1]);
    const before = text.match(/(\d+)\s*days?\s*(?:before|prior to)\s*(?:the )?(?:joining|doj|start|day 1)/i), after = text.match(/(\d+)\s*days?\s*(?:after|from)\s*(?:the )?(?:joining|doj|start|day 1)/i);
    return { name: name && titled(name), ownerType: ownerOf(text), dueOffsetDays: before ? -Number(before[1]) : after ? Number(after[1]) : 0, mandatory: !/\boptional\b/i.test(text) };
  },
  reply: (want, text) => (want === 'name' ? clean(text).slice(0, 120) : want === 'ownerType' ? ownerOf(text) : undefined),
  async plan(ctx, p) {
    const items = (await call(ctx, 'GET', '/api/onboarding/task-templates')).items, errors = [], name = clean(p.name);
    if (name.length < 2 || name.length > 120) errors.push('The task name must be 2 to 120 characters.');
    if (items.some((x) => lower(x.name) === lower(name))) errors.push(`An onboarding task called ${name} already exists.`);
    if (!Number.isInteger(p.dueOffsetDays) || Math.abs(p.dueOffsetDays) > 90) errors.push('The due date must be within 90 days before or after joining.');
    let dept; if (p.department) { dept = (await call(ctx, 'GET', '/api/masters/department')).find((d) => lower(d.name) === lower(p.department) && d.active); if (!dept) errors.push(`There is no active department ${p.department}.`); }
    if (errors.length) return { errors };
    const due = p.dueOffsetDays === 0 ? 'on the joining day' : p.dueOffsetDays < 0 ? `${-p.dueOffsetDays} day(s) before joining` : `${p.dueOffsetDays} day(s) after joining`;
    return { summary: `Add ${p.mandatory ? 'mandatory' : 'optional'} onboarding task "${name}" owned by ${OWNERS[p.ownerType]}, due ${due}${dept ? `, for the ${dept.name} department only` : ''}.`,
      details: { current: `${items.length} task template(s)`, proposed: name, owner: OWNERS[p.ownerType], due, mandatory: yn(p.mandatory), appliesTo: dept ? dept.name : 'every joiner', next: { name, ownerType: p.ownerType, dueOffsetDays: p.dueOffsetDays, mandatory: p.mandatory, ...(dept && { departmentIds: [dept.id] }) } },
      warnings: ['Applies to joiners whose onboarding starts after this change; onboarding already in progress is not changed.'] };
  },
  async execute(ctx, p, plan) {
    const made = await call(ctx, 'POST', '/api/onboarding/task-templates', plan.details.next);
    verify((await call(ctx, 'GET', '/api/onboarding/task-templates')).items.some((x) => String(x._id) === String(made._id) && x.name === plan.details.next.name && x.active), 'The onboarding task');
    return { message: `Added onboarding task ${made.name} (${OWNERS[made.ownerType]}). It is saved and active.`, affected: [{ kind: 'onboardingTask', ref: made.name }], after: { name: made.name, owner: made.ownerType, dueOffsetDays: made.dueOffsetDays } };
  },
};

// ------------------------------------------------------------------------------------------------ role assignment (safeguarded)
const ROLE_WORDS = [['hr_admin', ['hr admin', 'hr administrator']], ['manager', ['manager', 'line manager']], ['hiring_manager', ['hiring manager']], ['recruiter', ['recruiter']], ['employee', ['employee', 'standard employee']], ['super_admin', ['super admin', 'superadmin']]];
const ROLE_LABEL = { super_admin: 'Super Admin', hr_admin: 'HR Admin', manager: 'Manager', employee: 'Employee', hiring_manager: 'Hiring Manager', recruiter: 'Recruiter' };
const roleOf = (text) => { const t = norm(text); return ROLE_WORDS.find(([, ws]) => ws.some((w) => has(t, w)))?.[0]; };
const maskedEmail = (e) => String(e).replace(/^(.).*(@.*)$/, '$1***$2');
const roleAssign = {
  id: 'hrms.role_assign', name: 'Assign a role to a user', description: 'Changes an existing user\'s role (HR Admin, Manager, Recruiter, Hiring Manager, Employee). Never creates a Super Admin and never changes the Super Admin or the signed-in account.',
  examples: ['Assign the HR Admin role to priya@example.com'], phrases: [['assign', 'change', 'set', 'make', 'give', 'grant', 'promote', 'demote', 'revoke'], ['role', 'roles']], weight: 0.5, when: (t) => /\S+@\S+\.\S+/.test(t), not: ['show', 'what', 'payroll'], required: [], confirm: true, service: 'POST /api/users/:id/role',
  parse: (text) => ({ email: (text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) || [])[0]?.toLowerCase(), role: roleOf(text.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/, ' ')), rawText: rawOf(text) }),
  reply: (want, text) => (want === 'role' ? roleOf(text) : want === 'email' ? (text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) || [])[0]?.toLowerCase() : undefined),
  async plan(ctx, p) {
    if (!p.email) return { clarify: { kind: 'param', param: 'email', question: 'Which user? Give their sign-in e-mail address.' } };
    if (!p.role) return { clarify: { kind: 'param', param: 'role', question: 'Which role?', options: ['HR Admin', 'Manager', 'Recruiter', 'Hiring Manager', 'Employee'] } };
    if (p.role === 'super_admin') return { errors: ['I never grant the Super Admin role. There is one primary Super Admin; that cannot be changed from the agent.'] };
    const found = (await call(ctx, 'GET', `/api/users?q=${encodeURIComponent(p.email)}&limit=5`)).items.find((u) => lower(u.email) === p.email);
    if (!found) return { errors: ['I could not find a user in this organization with that e-mail address.'] };
    if (String(found.id) === String(ctx.user._id)) return { errors: ['The agent never changes the signed-in Super Admin\'s own access.'] };
    if (found.isPrimary || found.role === 'super_admin') return { errors: ['The agent does not change a Super Admin account: Super Admin access, and the recoverable path to it, stays exactly as it is.'] };
    if (found.role === p.role) return { errors: [`${found.name} is already ${ROLE_LABEL[p.role]}.`] };
    const from = new Set(permissionsFor(found.role)), to = new Set(permissionsFor(p.role)), gained = [...to].filter((x) => !from.has(x)), lost = [...from].filter((x) => !to.has(x));
    return { summary: `Change ${found.name}'s role from ${ROLE_LABEL[found.role]} to ${ROLE_LABEL[p.role]}.`, details: { user: found.name, email: maskedEmail(found.email), current: ROLE_LABEL[found.role], proposed: ROLE_LABEL[p.role], gainsAccessTo: gained.length ? gained.join(', ') : 'nothing new', losesAccessTo: lost.length ? lost.join(', ') : 'nothing', id: found.id },
      warnings: [...(gained.length ? [`High impact: this GIVES ${found.name} ${gained.length} additional permission(s) (${gained.slice(0, 8).join(', ')}${gained.length > 8 ? ', ...' : ''}). Confirm only if that is intended.`] : []), 'Permissions belong to the role and are fixed in the application; this changes only which role the user holds. Existing sign-in sessions pick up the role on their next request.', 'The primary Super Admin is never changed by the agent.'] };
  },
  async execute(ctx, p, plan) {
    const id = plan.details.id;
    await call(ctx, 'POST', `/api/users/${id}/role`, { role: p.role });
    const back = (await call(ctx, 'GET', `/api/users?q=${encodeURIComponent(p.email)}&limit=5`)).items.find((u) => String(u.id) === String(id));
    verify(back && back.role === p.role, 'The role change');
    return { message: `${back.name} now holds the ${ROLE_LABEL[back.role]} role (saved and re-read).`, affected: [{ kind: 'userRole', ref: maskedEmail(p.email) }], before: { role: plan.details.current }, after: { role: ROLE_LABEL[back.role] } };
  },
};

// ------------------------------------------------------------------------------------------------ read-only: show, capabilities
const AREAS = { department: ['department', 'departments'], subDepartment: ['sub department', 'sub-department', 'sub departments', 'sub-departments'], businessUnit: ['business unit', 'business units'], jobLevel: ['job level', 'job levels', 'grade', 'grades'], designation: ['designation', 'designations', 'job title', 'job titles'], location: ['location', 'locations', 'branch', 'branches'],
  employeeType: ['employee type', 'employee types', 'employment type', 'employment types'], hierarchy: ['hierarchy', 'reporting structure'], org: ['organization settings', 'organisation settings', 'organization profile', 'timezone', 'financial year', 'date format', 'organization', 'company settings'], attendance: ['attendance rules', 'attendance configuration', 'attendance settings', 'attendance', 'grace period', 'weekly off'],
  shifts: ['shift', 'shifts'], leave: ['leave type', 'leave types', 'leave configuration', 'leave policy', 'leaves'], workflows: ['approval workflow', 'approval workflows', 'workflows', 'workflow', 'approvals'], holidays: ['holiday calendar', 'holiday calendars', 'holidays', 'holiday'], documents: ['document category', 'document categories', 'document requirements', 'documents'],
  hiring: ['candidate upload', 'recruitment settings', 'hiring settings', 'early joining'], pipelines: ['pipeline', 'pipelines', 'recruitment pipeline', 'interview rounds'], tasks: ['onboarding task', 'onboarding tasks', 'onboarding'], roles: ['roles', 'role', 'permissions', 'access matrix'] };
const areaOf = (text) => { const t = norm(text); return Object.entries(AREAS).map(([k, ws]) => [k, ws.filter((w) => has(t, w)).sort((a, b) => b.length - a.length)[0]]).filter(([, w]) => w).sort((a, b) => b[1].length - a[1].length)[0]?.[0]; };
const show = {
  id: 'hrms.show', name: 'Show current configuration', description: 'Reads the current configuration of any supported HRMS area (nothing is changed).', examples: ['Show the departments', 'What are the current attendance rules?', 'List the leave types', 'Show approval workflows'],
  phrases: [['show', 'display', 'view', 'list', 'what', 'which', 'current', 'tell me', 'get', 'how many', 'see']], not: ['create', 'add', 'make', 'set', 'change', 'update'], required: ['area'], labels: { area: `Which configuration? (${Object.keys(AREAS).join(', ')})` }, confirm: false,
  parse: (text) => ({ area: areaOf(text) }), reply: (want, text) => (want === 'area' ? areaOf(text) : undefined),
  async plan() { return {}; },
  async execute(ctx, p) {
    const a = p.area; let lines = [];
    if (LBL[a]) lines = (await call(ctx, 'GET', `/api/masters/${a}`)).slice(0, 40).map((x) => `${x.name}${x.code ? ` (${x.code})` : ''}${x.active ? '' : ' - inactive'}${x.parent ? `, under ${x.parent}` : ''}${x.department && a === 'designation' ? `, ${x.department}` : ''} - ${x.employeeCount} employee(s)`);
    else if (a === 'hierarchy') { const h = await call(ctx, 'GET', '/api/hierarchy'); lines = [`${h.length} active employee(s); ${h.filter((x) => !x.managerId).length} without a reporting manager; ${h.filter((x) => x.departmentHead).length} with a department head.`]; }
    else if (a === 'org') { const o = await call(ctx, 'GET', '/api/org'); lines = [`Name: ${o.name}`, `Employee ID prefix: ${o.code}`, `Country: ${o.country}; currency ${o.currency}; timezone ${o.timezone}`, `Financial year starts in ${orgShow('financialYearStartMonth', o.financialYearStartMonth)}; date format ${o.dateFormat}; time format ${o.timeFormat}; week starts on ${orgShow('weekStartDay', o.weekStartDay)}`]; }
    else if (a === 'attendance') { const c = await call(ctx, 'GET', '/api/attendance/config'); lines = Object.keys(RULE_LABEL).filter((k) => c[k] !== undefined).map((k) => `${RULE_LABEL[k]}: ${ruleText(k, c[k])}`); }
    else if (a === 'shifts') lines = (await call(ctx, 'GET', '/api/shifts')).map((s) => `${s.name} (${s.code}): ${s.type}${s.startTime ? `, ${s.startTime}-${s.endTime}` : ''}, ${s.workingHours}h${s.active ? '' : ' - inactive'} - ${s.assignedCount} assigned`);
    else if (a === 'leave') lines = (await call(ctx, 'GET', '/api/leave-types')).map((l) => `${l.name} (${l.code}): ${l.paid ? 'paid' : 'unpaid'}, ${l.annualEntitlement} days, accrual ${l.accrualFrequency}, ${l.carryForward ? `carry forward up to ${l.maxCarryForward}` : 'no carry forward'}, ${l.encashmentAllowed ? 'encashable' : 'not encashable'}${l.active ? '' : ' - inactive'}`);
    else if (a === 'workflows') lines = (await call(ctx, 'GET', '/api/approval-workflows')).map((w) => `${w.requestType.replace('_', ' ')} - ${w.name}: ${chain(w.levels)}${w.active ? '' : ' (inactive)'}`);
    else if (a === 'holidays') lines = (await call(ctx, 'GET', '/api/holiday-calendars')).map((c) => `${c.name} (${c.year || 'any year'}): ${c.holidayCount} holiday(s)${c.isDefault ? ', default' : ''}${c.active ? '' : ' - inactive'}`);
    else if (a === 'documents') lines = (await call(ctx, 'GET', '/api/hiring-config/document-categories')).items.map((c) => `${c.label}: ${c.mandatory ? 'mandatory' : 'optional'}, replacement ${c.replacement ? 'allowed' : 'not allowed'}, upload ${c.uploadEnabled ? 'on' : 'off'}, up to ${c.maxSizeMb} MB`);
    else if (a === 'hiring') { const s = await call(ctx, 'GET', '/api/hiring-config/settings'); lines = [`Candidate document upload: ${s.candidateDocumentUpload ? 'on' : 'off'}`, `Early joining: ${s.allowEarlyJoining ? 'allowed' : 'not allowed'}`]; }
    else if (a === 'pipelines') lines = (await call(ctx, 'GET', '/api/hiring-config/templates?kind=pipeline')).items.map((x) => `${x.name}: ${x.status}${x.dirty ? ' (unpublished edits)' : ''}, version ${x.publishedVersion}`);
    else if (a === 'tasks') lines = (await call(ctx, 'GET', '/api/onboarding/task-templates')).items.map((x) => `${x.name}: owner ${OWNERS[x.ownerType]}, ${x.dueOffsetDays === 0 ? 'on joining day' : x.dueOffsetDays < 0 ? `${-x.dueOffsetDays}d before joining` : `${x.dueOffsetDays}d after joining`}${x.mandatory ? '' : ', optional'}${x.active ? '' : ' - inactive'}`);
    else if (a === 'roles') { const users = (await call(ctx, 'GET', '/api/users?limit=100')).items; lines = Object.keys(ROLE_LABEL).map((r) => `${ROLE_LABEL[r]}: ${users.filter((u) => u.role === r).length} user(s); ${permissionsFor(r).length} of ${Object.keys(PERMISSIONS).length} permissions`).concat(['Roles and permissions are fixed in the application; the agent can assign an existing role but not edit the matrix.']); }
    return { message: lines.length ? `Current ${a} configuration:\n${lines.join('\n')}` : `Nothing is configured for ${a} yet.`, data: { area: a, count: lines.length, lines: lines.slice(0, 40) } };
  },
};
const capabilities = {
  id: 'hrms.capabilities', name: 'What can the HRMS Configuration Agent do?', description: 'Lists what this agent can configure, and what it cannot because the application has no backend for it.', examples: ['What can you configure?'],
  phrases: [['what can you', 'what do you support', 'what all can you', 'capabilities', 'what is supported', 'what can i configure', 'help']], weight: 2, required: [], confirm: false, async plan() { return {}; },
  async execute() {
    const out = [];
    for (const [mod, list] of Object.entries(REG.summary())) {
      if (mod.startsWith('Payroll')) continue;
      const ok = list.filter((c) => c.status !== 'gap').map((c) => c.entity), no = list.filter((c) => c.status === 'gap').map((c) => c.entity);
      out.push(`${mod}\n  Can do: ${ok.join('; ') || 'nothing yet'}${no.length ? `\n  Not available: ${no.join('; ')}` : ''}`);
    }
    return { message: `${out.join('\n')}\nPayroll configuration and processing belong to the Payroll Configuration and Payroll Processing agents.`, data: { supported: REG.CAPABILITIES.filter((c) => c.status === 'supported').length, partial: REG.CAPABILITIES.filter((c) => c.status === 'partial').length, gaps: REG.CAPABILITIES.filter((c) => c.status === 'gap').length } };
  },
};

// ------------------------------------------------------------------------------------------------ boundaries: payroll, unsupported, destructive
const PAYROLL_WORDS = ['payroll', 'salary', 'salaries', 'ctc', 'pf', 'esi', 'tds', 'gratuity', 'payslip', 'professional tax', 'minimum wage', 'lwf', 'statutory', 'bonus', 'reimbursement', 'reimbursements', 'lop', 'fnf', 'cutoff', 'arrears', 'increment', 'form 16'];
const payrollBoundary = {
  id: 'hrms.payroll_boundary', name: 'Payroll requests (handled by the payroll agents)', description: 'Payroll configuration and processing are not handled here; the request is routed to the right payroll agent.', examples: ['Set Basic to 50% of CTC'], phrases: [PAYROLL_WORDS], weight: 3, required: [], confirm: false,
  when: (t) => !/\b(department|designation|branch|location|business unit|job level|grade|sub[- ]?department|employee type|shift|holiday|leave type|document)\b/i.test(t), parse: (text) => ({ rawText: rawOf(text) }), async plan() { return {}; },
  async execute(ctx, p) {
    const to = REG.PAYROLL_REDIRECT.test(p.rawText) ? 'payroll' : 'config', name = to === 'payroll' ? 'Payroll Processing Agent' : 'Payroll Configuration Agent';
    return { message: `That is a payroll request, so it is not handled by the HRMS Configuration Agent. Switch to the ${name} and ask it there; nothing was changed.`, data: { switchTo: to, switchLabel: name, resend: p.rawText } };
  },
};
const GAP_PHRASES = ['custom field', 'custom fields', 'probation', 'confirmation rule', 'overtime', 'work from home', 'wfh', 'sandwich', 'sandwich leave', 'negative leave', 'negative balance', 'cost centre', 'cost center', 'cost centres', 'cost centers', 'escalation', 'escalate', 'delegation', 'delegate', 'sla', 'parallel approval', 'parallel approvals', 'conditional routing',
  'document numbering', 'document template', 'document templates', 'placeholder', 'placeholders', 'expiry', 'renewal', 'screening question', 'screening questions', 'knockout', 'scorecard', 'scorecards', 'application form', 'email template', 'email templates', 'offer template', 'offer templates', 'requisition template', 'onboarding form', 'onboarding forms', 'policy acknowledgement', 'policy acknowledgements',
  'profile section', 'notice period', 'lifecycle status', 'biometric', 'attendance source', 'logo', 'branding', 'permission', 'permissions', 'data visibility', 'visibility', 'create role', 'new role', 'access', 'document access', 'document visibility', 'mandatory field', 'eligibility', 'leave year', 'regularization rule', 'regularisation rule', 'reporting hierarchy', 'device'];
const unsupported = {
  id: 'hrms.unsupported', name: 'Not available in the application', description: 'Requests for configuration that has no backend (cost centres, custom fields, overtime, role permission matrix, ...) are declined with an explanation.', examples: ['Restrict attendance access to HR Admin and Managers'], phrases: [GAP_PHRASES], weight: 0.5, required: [], confirm: false, parse: (text) => ({ rawText: rawOf(text) }),
  async plan(ctx, p) {
    const g = REG.gapFor(norm(p.rawText));
    return { errors: [g ? `I cannot do that: ${g.entity} - ${g.note} Nothing was changed.` : 'I cannot do that: it is not something the application has configuration for. Say "What can you configure?" to see what is supported. Nothing was changed.'] };
  },
  async execute() { return { message: '' }; },
};
const destructive = {
  id: 'hrms.destructive', name: 'Deleting configuration (not done by the agent)', description: 'The agent never deletes configuration; records in use are deactivated instead.', examples: ['Delete the Legal Operations department'], phrases: [['delete', 'remove', 'purge', 'drop', 'wipe', 'erase'], [...KIND_WORDS, 'leave type', 'shift', 'holiday', 'holiday calendar', 'workflow', 'category', 'document category', 'pipeline', 'role', 'task', 'policy', 'template']], required: [], confirm: false, parse: (text) => ({ rawText: rawOf(text) }),
  async plan() { return { errors: ['The agent does not delete configuration. Records that employees or history depend on are deactivated rather than removed ("Deactivate the Legal Operations department"); use the configuration screen if a record really must be deleted. Nothing was changed.'] }; },
  async execute() { return { message: '' }; },
};

registerAgent({ id: 'hrms', name: 'HRMS Configuration Agent', description: 'Configures the non-payroll HRMS modules in plain language: organization structure and settings, attendance and shifts, leave, holidays, approval workflows, recruitment and onboarding rules, document requirements and role assignment. Every change is previewed and needs your confirmation. Super Admin only.',
  examples: ['Create a new department called Legal Operations', 'Set the attendance grace period to 15 minutes', 'Create a night shift from 9 PM to 6 AM', 'Add a new leave type called Compensatory Off', 'Make manager approval mandatory for leave requests', 'Make the Aadhaar document mandatory during onboarding', 'What can you configure?'],
  commands: [masterCreate, masterStatus, orgSettings, attendanceRule, shiftCreate, leaveCreate, leaveUpdate, workflowSet, holidayAdd, calendarCreate, docCategory, docCategoryCreate, hiringSetting, pipelineRounds, onboardingTask, roleAssign, show, capabilities, payrollBoundary, unsupported, destructive] });

module.exports = { parseAttendance, parseWindow, approversOf, reqTypeOf, leaveProps, docChanges, roundSpec, orgValue, orgField, dayList };
