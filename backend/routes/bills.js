const express = require('express');
const router  = express.Router();
const Bill    = require('../models/Bill');
const BillCounter = require('../models/BillCounter');
const auth    = require('../middleware/auth');

const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const clean = (s, max) => String(s == null ? '' : s).trim().slice(0, max);\n
// Reconcile the shared counter to the highest bill number still present.
// Called after deletion so deleting the latest bill makes that number available again.
async function reconcileVbsCounter() {
  const docs = await Bill.find({ billNo: { $regex: '^VBS-' } }, 'billNo').lean();
  let highest = 0;
  for (const doc of docs) {
    const match = /^VBS-(\\d+)$/.exec(doc.billNo || '');
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  await BillCounter.updateOne({ _id: 'VBS' }, { $max: { seq: highest } }, { upsert: true });
  // Only lower the counter when the highest remaining saved bill is below it.
  await BillCounter.updateOne({ _id: 'VBS', seq: { $gt: highest } }, { $set: { seq: highest } });
}


// Atomically reserve the next shared bill number before printing.
router.post('/reserve-number', async (req, res) => {
  try {
    const prefix = 'VBS';
    const re = /^VBS-(\d+)$/;
    const docs = await Bill.find({ billNo: { $regex: '^VBS-' } }, 'billNo').lean();
    let highest = 0;
    for (const doc of docs) { const m = re.exec(doc.billNo || ''); if (m) highest = Math.max(highest, Number(m[1])); }
    // Reconcile the counter with all existing VBS bills on every reservation.
    // $max is atomic, so simultaneous requests cannot move the sequence backwards.
    try { await BillCounter.updateOne({ _id: prefix }, { $max: { seq: highest } }, { upsert: true }); }
    catch (e) { if (e.code !== 11000) throw e; }
    const counter = await BillCounter.findOneAndUpdate(
      { _id: prefix },
      { $inc: { seq: 1 } },
      { new: true, upsert: true }
    );
    res.json({ success: true, billNo: prefix + '-' + String(counter.seq).padStart(4, '0') });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// Highest bill number used so far for a prefix (legacy compatibility)
router.get('/next-number', auth, async (req, res) => {
  try {
    const prefix = String(req.query.prefix || 'B').replace(/[^A-Za-z0-9]/g, '').slice(0, 6) || 'B';
    const re = new RegExp('^' + prefix + '-(\\d+)$');
    const docs = await Bill.find({ billNo: { $regex: '^' + prefix + '-' } }, 'billNo').sort({ createdAt: -1 }).limit(1000).lean();
    let max = 0;
    for (const d of docs) { const m = re.exec(d.billNo || ''); if (m) max = Math.max(max, parseInt(m[1], 10)); }
    res.json({ success: true, last: max });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// List bills (optional ?from=YYYY-MM-DD&to=YYYY-MM-DD&limit=N)
router.get('/', auth, async (req, res) => {
  try {
    const q = {};
    if (req.query.from || req.query.to) {
      q.billDate = {};
      if (req.query.from) q.billDate.$gte = new Date(req.query.from + 'T00:00:00');
      if (req.query.to)   q.billDate.$lte = new Date(req.query.to + 'T23:59:59.999');
    }
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 2000, 1), 5000);
    const bills = await Bill.find(q).sort({ billDate: -1 }).limit(limit);
    res.json({ success: true, bills });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// Save a bill (already printed on the phone). Safe to call repeatedly with the same clientId.
router.post('/', async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.clientId || !b.billNo) return res.status(400).json({ success: false, message: 'clientId and billNo required' });
    if (!Array.isArray(b.items) || !b.items.length) return res.status(400).json({ success: false, message: 'At least one item required' });

    const existing = await Bill.findOne({ clientId: b.clientId });
    if (existing) return res.json({ success: true, duplicate: true, bill: existing });

    // Reject a bill number already stored. The shared reservation endpoint is the
    // normal source of numbers; this guard also protects against stale clients.
    const numberAlreadyUsed = await Bill.findOne({ billNo: b.billNo }).select('_id').lean();
    if (numberAlreadyUsed) {
      return res.status(409).json({ success: false, duplicate: true, message: 'This bill number is already used. Please refresh and print again.' });
    }

    // GST sanity check: taxable + CGST + SGST must equal the total that was entered
    const total = r2(b.total), parts = r2(b.taxable) + r2(b.cgst) + r2(b.sgst);
    if (!(total >= 0) || Math.abs(parts - total) > 0.011) {
      return res.status(400).json({ success: false, message: 'GST split does not add up to the total' });
    }

    const bill = await Bill.create({
      clientId: b.clientId, billNo: b.billNo,
      billDate: b.billDate ? new Date(b.billDate) : Date.now(),
      customerName: clean(b.customerName, 60), customerPhone: clean(b.customerPhone, 20),
      items: b.items.map(i => ({
        productId: i.productId || '', name: i.name, tamilName: i.tamilName || '',
        qty: Number(i.qty), rate: Number(i.rate), amount: Number(i.amount)
      })),
      paymentType: ['cash', 'upi', 'card'].includes(b.paymentType) ? b.paymentType : 'cash',
      itemsTotal: r2(b.itemsTotal), adjustment: r2(b.adjustment || 0),
      gstRate: Number(b.gstRate) || 5,
      taxable: r2(b.taxable), cgst: r2(b.cgst), sgst: r2(b.sgst), total
    });
    res.status(201).json({ success: true, bill });
  } catch (err) {
    if (err.code === 11000) return res.json({ success: true, duplicate: true });
    res.status(500).json({ success: false, message: err.message });
  }
});

// Delete by the phone's own id (used by "Delete" in Recent bills). Safe if it was never saved.
router.delete('/by-client/:clientId', auth, async (req, res) => {
  try {
    const r = await Bill.deleteOne({ clientId: req.params.clientId });
    if (r.deletedCount) await reconcileVbsCounter();
    res.json({ success: true, deleted: r.deletedCount || 0 });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// Delete a bill (admin)
router.delete('/:id', auth, async (req, res) => {
  try {
    const bill = await Bill.findById(req.params.id);
    if (!bill) return res.status(404).json({ success: false, message: 'Not found' });
    await bill.deleteOne();
    await reconcileVbsCounter();
    res.json({ success: true, message: 'Bill deleted' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

module.exports = router;
