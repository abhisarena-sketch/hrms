// CTC engine: formula parser/evaluator, dependency ordering, calculation and minimum-wage check.
// It contains no salary formula, rate or amount. Everything it computes comes from the organization's configured components,
// PF (statutory) configuration and wage rules. Formulas are parsed into a tree and walked: there is no eval() and no JavaScript in a formula.
const { HttpError } = require('./lib');

class FormulaError extends Error {}
const bad = (m) => { throw new FormulaError(m); };

const FUNCTIONS = { MIN: [1, Infinity], MAX: [1, Infinity], ROUND: [1, 2], FLOOR: [1, 1], CEIL: [1, 1], ABS: [1, 1] };
const KEYWORDS = ['AND', 'OR'];
// Values read from the matching PF configuration; formulas may use them like components.
const PF_VARS = ['PF_EMPLOYEE_RATE', 'PF_EMPLOYER_RATE', 'PF_WAGE_CEILING', 'PF_MAX_CONTRIBUTION'];
const CODE_RE = /^[A-Z][A-Z0-9_]{0,29}$/;
// The CTC being structured: passed per calculation as inputs.ANNUAL_CTC (never stored in a component), so formulas can split it.
const INPUT_VARS = ['ANNUAL_CTC'];
const RESERVED = [...Object.keys(FUNCTIONS), ...KEYWORDS, ...PF_VARS, ...INPUT_VARS];
const PERIODS = { monthly: 12, quarterly: 4, half_yearly: 2, annual: 1, one_time: 1, manual: 1 };

// ---------- tokenizer ----------
const tokenize = (src) => {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    let m;
    if ((m = /^(\d+(\.\d+)?|\.\d+)/.exec(src.slice(i)))) { out.push({ t: 'num', v: parseFloat(m[0]) }); i += m[0].length; continue; }
    if ((m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i)))) {
      const name = m[0]; i += name.length;
      if (KEYWORDS.includes(name.toUpperCase())) out.push({ t: 'op', v: name.toUpperCase() });
      else out.push({ t: 'id', v: name });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '>=' || two === '<=') { out.push({ t: 'op', v: two }); i += 2; continue; }
    if (['==', '!=', '<>', '&&', '||', '**'].includes(two)) bad(`Unsupported operator '${two}'${two === '==' ? " (use a single '=' to compare)" : ''}`);
    if ('+-*/%<>='.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    if ('(),'.includes(c)) { out.push({ t: c }); i++; continue; }
    if ('^&|!~?:;'.includes(c)) bad(`Unsupported operator '${c}'`);
    bad(`Invalid character '${c}'`);
  }
  return out;
};

// ---------- parser: OR < AND < comparison < + - < * / % < unary - ----------
const parse = (src) => {
  const toks = tokenize(src);
  if (!toks.length) bad('Formula is empty');
  let p = 0;
  const peek = () => toks[p];
  const isOp = (...v) => peek()?.t === 'op' && v.includes(peek().v);
  const bin = (next, ...ops) => () => {
    let l = next();
    while (isOp(...ops)) { const op = toks[p++].v; l = { k: 'bin', op, l, r: next() }; }
    return l;
  };
  const primary = () => {
    const t = toks[p++];
    if (!t) bad('Formula ends unexpectedly');
    if (t.t === 'num') return { k: 'num', v: t.v };
    if (t.t === '(') { const e = or(); if (toks[p++]?.t !== ')') bad("Missing closing parenthesis ')'"); return e; }
    if (t.t === 'id') {
      if (peek()?.t === '(') {
        p++;
        const name = t.v.toUpperCase();
        if (!FUNCTIONS[name] || t.v !== name) bad(`Unsupported function '${t.v}'. Supported: ${Object.keys(FUNCTIONS).join(', ')}`);
        const args = [];
        if (peek()?.t !== ')') do { args.push(or()); } while (peek()?.t === ',' && ++p);
        if (toks[p++]?.t !== ')') bad(`Missing closing parenthesis for ${name}(`);
        const [lo, hi] = FUNCTIONS[name];
        if (args.length < lo || args.length > hi) bad(`${name} takes ${lo === hi ? lo : hi === Infinity ? `at least ${lo}` : `${lo} to ${hi}`} argument(s)`);
        return { k: 'fn', name, args };
      }
      if (!CODE_RE.test(t.v)) bad(`Invalid component reference '${t.v}': use the component code in capitals (letters, digits, underscore)`);
      return { k: 'ref', code: t.v };
    }
    bad(t.t === 'op' ? `Unexpected operator '${t.v}'` : `Unexpected '${t.t}'`);
  };
  const unary = () => (isOp('-') ? (p++, { k: 'neg', e: unary() }) : isOp('+') ? (p++, unary()) : primary());
  const mul = bin(unary, '*', '/', '%'), add = bin(mul, '+', '-');
  const cmp = bin(add, '>', '<', '>=', '<=', '=');
  const and = bin(cmp, 'AND'), or = bin(and, 'OR');
  const ast = or();
  if (p < toks.length) bad(toks[p].t === ')' ? "Unmatched closing parenthesis ')'" : toks[p].t === 'op' ? `Unexpected operator '${toks[p].v}'` : 'Two values with no operator between them');
  return ast;
};

const BOOL = (b) => (b ? 1 : 0);
const evalAst = (n, vars) => {
  switch (n.k) {
    case 'num': return n.v;
    case 'ref': if (!(n.code in vars)) bad(`No value for '${n.code}'`); return vars[n.code];
    case 'neg': return -evalAst(n.e, vars);
    case 'fn': {
      const a = n.args.map((x) => evalAst(x, vars));
      switch (n.name) {
        case 'MIN': return Math.min(...a);
        case 'MAX': return Math.max(...a);
        case 'FLOOR': return Math.floor(a[0]);
        case 'CEIL': return Math.ceil(a[0]);
        case 'ABS': return Math.abs(a[0]);
        default: { const f = 10 ** (a[1] ?? 0); return Math.round((a[0] + Number.EPSILON) * f) / f; } // ROUND
      }
    }
    default: {
      const l = evalAst(n.l, vars), r = evalAst(n.r, vars);
      switch (n.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': if (r === 0) bad('Division by zero'); return l / r;
        case '%': if (r === 0) bad('Division by zero (in %)'); return l % r;
        case '>': return BOOL(l > r);
        case '<': return BOOL(l < r);
        case '>=': return BOOL(l >= r);
        case '<=': return BOOL(l <= r);
        case '=': return BOOL(l === r);
        case 'AND': return BOOL(l !== 0 && r !== 0);
        default: return BOOL(l !== 0 || r !== 0); // OR
      }
    }
  }
};
const refsOf = (n, set = new Set()) => {
  if (n.k === 'ref') set.add(n.code);
  else if (n.k === 'neg') refsOf(n.e, set);
  else if (n.k === 'fn') n.args.forEach((a) => refsOf(a, set));
  else if (n.k === 'bin') { refsOf(n.l, set); refsOf(n.r, set); }
  return set;
};
// A divisor made only of numbers is checked before anything runs.
const constOf = (n) => {
  if (n.k === 'num') return n.v;
  if (n.k === 'neg') { const v = constOf(n.e); return v === undefined ? v : -v; }
  if (n.k === 'bin' && ['+', '-', '*', '/', '%'].includes(n.op)) {
    const l = constOf(n.l), r = constOf(n.r);
    if (l === undefined || r === undefined) return undefined;
    return n.op === '+' ? l + r : n.op === '-' ? l - r : n.op === '*' ? l * r : r === 0 ? undefined : n.op === '/' ? l / r : l % r;
  }
  return undefined;
};
const staticChecks = (n) => {
  if (n.k === 'neg') staticChecks(n.e);
  else if (n.k === 'fn') n.args.forEach(staticChecks);
  else if (n.k === 'bin') {
    staticChecks(n.l); staticChecks(n.r);
    if ((n.op === '/' || n.op === '%') && constOf(n.r) === 0) bad('Division by zero: the divisor is always 0');
  }
};

// Validates a formula's text and its references. known: Map(code -> component) of the organization's components.
// Returns { errors: [], refs: [] }; never throws.
const validateFormula = (src, { selfCode, known, requireActive = false } = {}) => {
  const errors = [];
  let ast;
  try { ast = parse(String(src ?? '')); staticChecks(ast); } catch (e) { if (e instanceof FormulaError) return { errors: [e.message], refs: [] }; throw e; }
  const refs = [...refsOf(ast)];
  for (const r of refs) {
    if (PF_VARS.includes(r) || INPUT_VARS.includes(r)) continue;
    if (r === selfCode) errors.push(`Component '${r}' cannot refer to itself`);
    else if (known && !known.has(r)) errors.push(`Missing component: '${r}' does not exist`);
    else if (known && requireActive && known.get(r).status !== 'active') errors.push(`Component '${r}' is inactive`);
  }
  return { errors, refs, ast };
};
const evaluate = (src, vars) => {
  try {
    const v = evalAst(parse(src), vars);
    if (!Number.isFinite(v)) bad('The result is not a number');
    return v;
  } catch (e) { if (e instanceof FormulaError) throw new HttpError(400, e.message); throw e; }
};

// ---------- dependencies ----------
const pfBase = (pfs) => [...new Set(pfs.flatMap((c) => c.applicableComponents || []))];
// Codes this component needs calculated first. A statutory component depends on the PF wage components (from the given PF configs).
const depsOf = (c, pfs = []) => {
  const d = new Set();
  if (c.calculationType === 'formula' && c.formula) { try { refsOf(parse(c.formula), d); } catch { /* reported by validateFormula */ } }
  if (c.calculationType === 'percentage' && c.percentOf) d.add(c.percentOf);
  if (c.calculationType === 'statutory') pfBase(pfs).forEach((x) => d.add(x));
  if ((c.minPercent != null || c.maxPercent != null) && c.percentOf) d.add(c.percentOf);
  [...PF_VARS, ...INPUT_VARS].forEach((v) => d.delete(v));
  return d;
};

// Dependencies first; ties keep displayOrder then code, so the result never depends on how the list happens to be sorted.
// Throws FormulaError naming the loop if there is one. Dependencies on codes outside the list are ignored here (reported elsewhere).
const orderComponents = (comps, pfs = []) => {
  const by = new Map(comps.map((c) => [c.code, c]));
  const deps = new Map(comps.map((c) => [c.code, [...depsOf(c, pfs)].filter((x) => by.has(x) || x === c.code)]));
  const sorted = [], state = new Map();
  const tie = (a, b) => (by.get(a).displayOrder ?? 0) - (by.get(b).displayOrder ?? 0) || (a < b ? -1 : 1);
  const visit = (code, path) => {
    if (state.get(code) === 2) return;
    if (state.get(code) === 1) { const loop = [...path.slice(path.indexOf(code)), code]; bad(loop.length === 2 ? `Component '${code}' cannot refer to itself` : `Circular reference: ${loop.join(' → ')}`); }
    state.set(code, 1);
    for (const d of deps.get(code).sort(tie)) visit(d, [...path, code]);
    state.set(code, 2); sorted.push(by.get(code));
  };
  [...by.keys()].sort(tie).forEach((c) => visit(c, []));
  return sorted;
};

// ---------- configuration lookups ----------
const lc = (s) => String(s ?? '').trim().toLowerCase();
const inEffect = (x, at) => x.status === 'active' && new Date(x.effectiveFrom) <= at && (!x.effectiveTo || new Date(x.effectiveTo) >= at);
const best = (list, dims, ctx) => {
  let top = null;
  for (const r of list) {
    let score = 0, ok = true;
    for (const [field, key] of dims) {
      if (!lc(r[field])) continue;
      if (lc(r[field]) === lc(ctx[key])) score++; else { ok = false; break; }
    }
    if (ok && (!top || score > top.score || (score === top.score && new Date(r.effectiveFrom) > new Date(top.r.effectiveFrom)))) top = { r, score };
  }
  return top?.r;
};
const pickPf = (pfs, ctx) => best(pfs.filter((p) => inEffect(p, ctx.asOf)), [['state', 'state'], ['employeeCategory', 'employeeCategory']], ctx);
const pickWageRule = (rules, ctx) => best(rules.filter((r) => inEffect(r, ctx.asOf)), [['state', 'state'], ['zone', 'zone'], ['employmentCategory', 'employmentCategory'], ['skillCategory', 'skillCategory'], ['jobCategory', 'jobCategory']], ctx);

// ---------- calculation ----------
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const roundTo = (v, rule, dp) => {
  if (rule === 'none') return v;
  const f = 10 ** dp, x = v * f;
  return (rule === 'up' ? Math.ceil(x - 1e-9) : rule === 'down' ? Math.floor(x + 1e-9) : Math.round(x + Number.EPSILON * Math.sign(x))) / f;
};
const pfValue = (c, pf, vals) => {
  const rate = c.statutory?.side === 'employer' ? pf.employerRate : pf.employeeRate;
  let wage = (pf.applicableComponents || []).reduce((s, k) => s + (vals[k] ?? 0), 0);
  if (pf.wageCeiling != null) wage = Math.min(wage, pf.wageCeiling);
  const v = (wage * rate) / 100;
  return pf.maxContribution != null ? Math.min(v, pf.maxContribution) : v;
};
// PF for a given wage, by the same rule the structure engine uses: wage limited to the ceiling, rate applied, each side limited to the maximum.
// EPS (when configured) is the part of the employer contribution that goes to the pension scheme; the rest is the employer's provident fund share.
const pfAmounts = (pf, wage) => {
  const pfWage = pf.wageCeiling != null ? Math.min(wage, pf.wageCeiling) : wage;
  const cap = (v) => (pf.maxContribution != null ? Math.min(v, pf.maxContribution) : v);
  const employee = cap((pfWage * pf.employeeRate) / 100), employer = cap((pfWage * pf.employerRate) / 100);
  let eps = 0;
  if (pf.epsRate) eps = Math.min(employer, (Math.min(wage, pf.epsWageCeiling ?? pf.wageCeiling ?? Infinity) * pf.epsRate) / 100);
  return { wage, pfWage, employee, employer, eps, employerPf: employer - eps };
};
const SUMMARY = { earnings: ['type', 'earning'], deductions: ['type', 'deduction'], employerContributions: ['type', 'employer_contribution'], benefits: ['type', 'benefit'], reimbursements: ['type', 'reimbursement'], employerCost: ['type', 'employer_cost'], informational: ['type', 'informational'], variablePay: ['category', 'variable'], bonuses: ['category', 'bonus'], incentives: ['category', 'incentive'] };
const summarize = (lines) => {
  const out = {};
  for (const [k, [f, v]] of Object.entries(SUMMARY)) { const a = lines.filter((l) => l[f] === v).reduce((s, l) => s + l.annual, 0); out[k] = { annual: r2(a), monthly: r2(a / 12) }; }
  const ctc = lines.filter((l) => l.includeInCtc).reduce((s, l) => s + l.annual, 0);
  out.annualCtc = r2(ctc); out.monthlyCtc = r2(ctc / 12);
  return out;
};

const calculate = ({ components, pfConfigs = [], wageRules = [], ctx }) => {
  const asOf = ctx.asOf;
  const active = components.filter((c) => inEffect(c, asOf));
  const codes = new Set(active.map((c) => c.code));
  const pf = pickPf(pfConfigs, ctx);
  const problems = [];
  for (const c of active) {
    if (c.calculationType === 'formula') {
      const v = validateFormula(c.formula, { selfCode: c.code, known: new Map(active.map((x) => [x.code, x])) });
      problems.push(...v.errors.map((e) => `${c.code}: ${e}`));
    }
    if (c.calculationType === 'percentage' && !codes.has(c.percentOf)) problems.push(`${c.code}: '${c.percentOf}' is not an active component on this date`);
  }
  if (pf) for (const k of pf.applicableComponents || []) if (!codes.has(k)) problems.push(`PF configuration: '${k}' is not an active component on this date`);
  if (problems.length) throw new HttpError(400, problems.join('; '));
  let ordered;
  try { ordered = orderComponents(active, pf ? [pf] : []); } catch (e) { if (e instanceof FormulaError) throw new HttpError(400, e.message); throw e; }

  const vals = {}, ctcVar = ctx.inputs?.ANNUAL_CTC;
  const pfVars = pf ? { PF_EMPLOYEE_RATE: pf.employeeRate, PF_EMPLOYER_RATE: pf.employerRate, PF_WAGE_CEILING: pf.wageCeiling ?? Number.MAX_SAFE_INTEGER, PF_MAX_CONTRIBUTION: pf.maxContribution ?? Number.MAX_SAFE_INTEGER } : {};
  const lines = ordered.map((c) => {
    const notes = [], given = ctx.inputs?.[c.code];
    let v;
    try {
      if (c.calculationType === 'fixed') v = given ?? c.amount ?? (notes.push('No amount configured'), 0);
      else if (c.calculationType === 'manual') v = given ?? (notes.push('No value entered'), 0);
      else if (c.calculationType === 'percentage') v = ((c.percentage ?? 0) / 100) * vals[c.percentOf];
      else if (c.calculationType === 'statutory') v = pf ? pfValue(c, pf, vals) : (notes.push('No PF configuration applies'), 0);
      else {
        if (!pf && refsOf(parse(c.formula)).size && [...refsOf(parse(c.formula))].some((r) => PF_VARS.includes(r))) bad('No PF configuration applies on this date');
        if (ctcVar === undefined && refsOf(parse(c.formula)).has('ANNUAL_CTC')) bad('Enter the Annual CTC to calculate this');
        v = evalAst(parse(c.formula), { ...pfVars, ...(ctcVar !== undefined && { ANNUAL_CTC: ctcVar }), ...vals });
      }
    } catch (e) { if (e instanceof FormulaError) throw new HttpError(400, `${c.code}: ${e.message}`); throw e; }
    if (!Number.isFinite(v)) throw new HttpError(400, `${c.code}: the result is not a number`);
    // component rules: percent limits are relative to percentOf, then absolute limits; computed values are brought inside, and the note says so
    const base = c.percentOf ? vals[c.percentOf] : undefined;
    const lo = [c.minValue, c.minPercent != null && base != null ? (base * c.minPercent) / 100 : undefined].filter((x) => x != null);
    const hi = [c.maxValue, c.maxPercent != null && base != null ? (base * c.maxPercent) / 100 : undefined].filter((x) => x != null);
    if (lo.length && v < Math.max(...lo)) { v = Math.max(...lo); notes.push(`Raised to the minimum (${r2(v)})`); }
    if (hi.length && v > Math.min(...hi)) { v = Math.min(...hi); notes.push(`Capped at the maximum (${r2(v)})`); }
    v = roundTo(v, c.roundingRule || 'nearest', c.decimalPrecision ?? 2);
    vals[c.code] = v;
    const periods = c.annualPeriods ?? PERIODS[c.frequency] ?? 1;
    return { code: c.code, name: c.name, type: c.type, category: c.category || '', calculationType: c.calculationType, frequency: c.frequency, displayOrder: c.displayOrder ?? 0, includeInCtc: c.includeInCtc !== false, basicWage: !!c.basicWage, amount: v, periods, annual: v * periods, monthly: (v * periods) / 12, notes, ...(c.statutory?.kind && { statutory: { kind: c.statutory.kind, side: c.statutory.side } }) };
  }).sort((a, b) => a.displayOrder - b.displayOrder || (a.code < b.code ? -1 : 1));

  const result = { asOf: asOf.toISOString().slice(0, 10), components: lines, order: ordered.map((c) => c.code), pf: pf ? { id: pf._id, state: pf.state, employeeCategory: pf.employeeCategory } : null };
  result.minimumWage = checkWage(wageRules, ctx, lines);
  result.summary = summarize(lines);
  // With an Annual CTC supplied, the structure must add back to it (a negative balancing component shows up here as a difference)
  // monthly amounts are rounded to paise, so 12 x them may differ from the CTC by up to 6 paise
  if (ctcVar !== undefined) { const total = result.summary.annualCtc; result.reconciliation = { annualCtc: ctcVar, total, difference: r2(total - ctcVar), ok: Math.abs(total - ctcVar) < 0.06 }; }
  for (const l of lines) { l.annual = r2(l.annual); l.monthly = r2(l.monthly); }
  return result;
};

// ---------- minimum wage ----------
const checkWage = (rules, ctx, lines) => {
  const rule = ctx.state ? pickWageRule(rules, ctx) : undefined;
  if (!rule) return { status: 'No Rule Found', rule: null };
  const wageLines = rule.applicableComponents?.length ? lines.filter((l) => rule.applicableComponents.includes(l.code)) : lines.filter((l) => l.type === 'earning');
  const sum = (ls) => ls.reduce((s, l) => s + l.annual, 0) / 12;
  const monthly = sum(wageLines);
  const perMonth = rule.wagePeriod === 'monthly' ? 1 : rule.wagePeriod === 'daily' ? rule.daysPerMonth || 26 : (rule.daysPerMonth || 26) * (rule.hoursPerDay || 8);
  const checks = [{ check: 'wage', required: r2(rule.minimumWage), actual: r2(monthly / perMonth), shortfallMonthly: Math.max(0, rule.minimumWage * perMonth - monthly) }];
  if (rule.minimumBasic != null) { const b = sum(lines.filter((l) => l.basicWage)); checks.push({ check: 'basic', required: rule.minimumBasic, actual: r2(b), shortfallMonthly: Math.max(0, rule.minimumBasic - b) }); }
  if (rule.minimumGross != null) { const g = sum(lines.filter((l) => l.type === 'earning')); checks.push({ check: 'gross', required: rule.minimumGross, actual: r2(g), shortfallMonthly: Math.max(0, rule.minimumGross - g) }); }
  for (const c of checks) { c.difference = r2(c.actual - c.required); c.ok = c.shortfallMonthly <= 0.005; }
  const w = checks[0];
  const out = { rule: { id: rule._id, state: rule.state, zone: rule.zone, employmentCategory: rule.employmentCategory, skillCategory: rule.skillCategory, jobCategory: rule.jobCategory, effectiveFrom: rule.effectiveFrom, wagePeriod: rule.wagePeriod }, enforcement: rule.enforcement,
    applicableMinimumWage: w.required, calculatedWage: w.actual, difference: w.difference, wagePeriod: rule.wagePeriod, checks };
  if (checks.every((c) => c.ok)) return { ...out, status: 'Compliant' };
  if (rule.enforcement === 'warning') return { ...out, status: 'Warning' };
  out.status = 'Below Minimum Wage';
  if (rule.enforcement === 'block') return { ...out, blocked: true };
  // auto adjust: the shortfall goes to one component (the basic component if marked, else the last applicable earning), and totals are recomputed.
  // Components that depend on it are not recalculated.
  const shortfall = Math.max(...checks.map((c) => c.shortfallMonthly));
  const pool = wageLines.filter((l) => l.type === 'earning');
  const target = pool.find((l) => l.basicWage) || pool[pool.length - 1];
  if (!target) return { ...out, note: 'No earning component to adjust' };
  const add = r2((shortfall * 12) / target.periods);
  target.amount = r2(target.amount + add); target.annual += add * target.periods; target.monthly = target.annual / 12; target.notes.push(`Auto-adjusted by ${add} to meet the minimum wage`);
  return { ...out, adjustment: { component: target.code, amount: add, perPeriod: true }, note: 'Dependent components were not recalculated after the adjustment' };
};

module.exports = { best, inEffect, roundTo, pfAmounts, checkWage, FormulaError, FUNCTIONS, PF_VARS, INPUT_VARS, CODE_RE, RESERVED, PERIODS, parse, evaluate, validateFormula, refsOf, depsOf, orderComponents, pickPf, pickWageRule, calculate, summarize, r2 };
