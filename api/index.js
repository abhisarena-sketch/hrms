// Vercel serverless entry: the whole Express app runs as one function (vercel.json rewrites /api/* here).
// The database connection is created once per warm instance and reused.
const connect = require('../db');
const app = require('../server/app');

let ready;
module.exports = async (req, res) => {
  try { await (ready ||= connect()); } catch (e) { ready = undefined; res.statusCode = 503; res.setHeader('Content-Type', 'application/json'); return res.end('{"error":"Service unavailable"}'); }
  return app(req, res);
};
