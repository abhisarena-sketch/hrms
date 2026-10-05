const connect = require('../db');
const app = require('./app');
const { startSchedule } = require('./leave');
const { startSchedule: startSyncSchedule } = require('./integrations/sync');
const { startSchedule: startReportSchedule } = require('./reportSchedule');

connect()
  .then(() => { if (process.env.LEAVE_ACCRUAL_SCHEDULE !== 'off') startSchedule(); }) // automatic daily accrual (idempotent)
  .then(() => { if (process.env.INTEGRATION_SCHEDULE !== 'off') startSyncSchedule(); }) // automatic attendance integration syncs
  .then(() => { if (process.env.REPORT_SCHEDULE !== 'off') startReportSchedule(); }) // scheduled reports
  .then(() => app.listen(process.env.PORT || 4000, () => console.log('api on', process.env.PORT || 4000)))
  .catch((e) => { console.error('mongo failed:', e.message); process.exit(1); });
