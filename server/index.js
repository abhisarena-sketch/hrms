const connect = require('../db');
const app = require('./app');
const { startSchedule } = require('./leave');

connect()
  .then(() => { if (process.env.LEAVE_ACCRUAL_SCHEDULE !== 'off') startSchedule(); }) // automatic daily accrual (idempotent)
  .then(() => app.listen(process.env.PORT || 4000, () => console.log('api on', process.env.PORT || 4000)))
  .catch((e) => { console.error('mongo failed:', e.message); process.exit(1); });
