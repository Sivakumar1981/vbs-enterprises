const express = require('express');
const router  = express.Router();
const Bill    = require('../models/Bill');
const Invoice = require('../models/Invoice');
const auth    = require('../middleware/auth');
const { buildWorkbook, MON } = require('../services/salesReport');

const IST = '+05:30';
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

/* Resolve ?month=YYYY-MM  or  ?from=YYYY-MM-DD&to=YYYY-MM-DD  (inclusive, IST) */
function range(q) {
  if (/^\d{4}-\d{2}$/.test(q.month || '')) {
    const [y, m] = q.month.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { from: `${q.month}-01`, to: `${q.month}-${String(last).padStart(2, '0')}`, name: `${MON[m - 1]}-${y}` };
  }
  if (isDay(q.from) && isDay(q.to) && q.from <= q.to) return { from: q.from, to: q.to, name: q.from === q.to ? q.from : `${q.from}_to_${q.to}` };
  return null;
}

/* GET /api/reports/sales.xlsx?month=2026-11   or   ?from=2026-11-01&to=2026-11-30 */
router.get('/sales.xlsx', auth, async (req, res) => {
  try {
    const r = range(req.query);
    if (!r) return res.status(400).json({ success: false, message: 'Give month=YYYY-MM or from & to (YYYY-MM-DD)' });
    if ((new Date(r.to) - new Date(r.from)) / 864e5 > 400) return res.status(400).json({ success: false, message: 'Range too large (max ~13 months)' });
    const a = new Date(`${r.from}T00:00:00${IST}`), b = new Date(`${r.to}T23:59:59.999${IST}`);
    const [bills, invoices] = await Promise.all([
      Bill.find({ billDate: { $gte: a, $lte: b } }).sort({ billDate: 1 }).lean(),
      Invoice.find({ invoiceDate: { $gte: a, $lte: b } }).sort({ invoiceDate: 1 }).lean()
    ]);
    const wb = buildWorkbook({ bills, invoices, from: r.from, to: r.to });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="VBS-Sales-GST-Report-${r.name}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    if (!res.headersSent) res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
