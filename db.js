require('dotenv').config();
const mongoose = require('mongoose');

const connect = () => mongoose.connect(process.env.MONGODB_URI);
module.exports = connect;

if (require.main === module) {
  connect()
    .then(() => { console.log('connected to', mongoose.connection.name); return mongoose.disconnect(); })
    .catch((e) => { console.error('connection failed:', e.message); process.exit(1); });
}
