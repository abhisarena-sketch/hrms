const connect = require('../db');
const app = require('./app');

connect()
  .then(() => app.listen(process.env.PORT || 4000, () => console.log('api on', process.env.PORT || 4000)))
  .catch((e) => { console.error('mongo failed:', e.message); process.exit(1); });
