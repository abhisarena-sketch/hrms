const connect = require('../db');
const app = require('./app');
const { startSchedule } = require('./leave');
const { startSchedule: startSyncSchedule } = require('./integrations/sync');
const { startSchedule: startReportSchedule } = require('./reportSchedule');
const { syncAllAlerts } = require('./payrollConfig');
const { expireOffers } = require('./interviews');

connect()
  .then(() => { if (process.env.LEAVE_ACCRUAL_SCHEDULE !== 'off') startSchedule(); }) // automatic daily accrual (idempotent)
  .then(() => { if (process.env.INTEGRATION_SCHEDULE !== 'off') startSyncSchedule(); }) // automatic attendance integration syncs
  .then(() => { if (process.env.REPORT_SCHEDULE !== 'off') startReportSchedule(); }) // scheduled reports
  .then(() => { if (process.env.PAYROLL_ALERT_SCHEDULE !== 'off') setInterval(() => syncAllAlerts().catch((e) => console.error('payroll alerts failed:', e.message)), 6 * 36e5).unref(); }) // payroll deadline alerts (idempotent)
  .then(() => { if (process.env.OFFER_EXPIRY_SCHEDULE !== 'off') setInterval(() => expireOffers().catch((e) => console.error('offer expiry failed:', e.message)), 36e5).unref(); }) // recruitment offers past their validity (idempotent)
  .then(() => app.listen(process.env.PORT || 4000, () => console.log('api on', process.env.PORT || 4000)))
  .catch((e) => { console.error('mongo failed:', e.message); process.exit(1); });
