/* VBS Enterprises – Sales / GST report workbook builder (real .xlsx via exceljs)
   Pure function: give it bills + invoices, get back a workbook. All dates are
   grouped in Indian time (IST) so the server's timezone never shifts a bill to the wrong day. */
const ExcelJS = require('exceljs');

const COMPANY = {
  name:  process.env.COMPANY_NAME  || 'VBS ENTERPRISES (Marachekku Oil)',
  addr:  process.env.COMPANY_ADDR  || '108/7C, 5th Cross Street, Rajiv Nagar, Pallikuppam, Vanagaram, Chennai - 600077',
  gstin: process.env.COMPANY_GSTIN || '33FCHPS4318R1ZW',
  state: 'Tamil Nadu (33)'
};

const r2 = n => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
const MON = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const PAY = { cash: 'Cash', upi: 'UPI', card: 'Card' };

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
const istKey  = d => dayFmt.format(new Date(d));               // 'YYYY-MM-DD' in IST
const istTime = d => timeFmt.format(new Date(d));              // 'HH:mm' in IST
const keyDate = k => new Date(k + 'T00:00:00Z');               // Excel date cell (UTC midnight shows the right date)
const dowOf   = k => DOW[new Date(k + 'T00:00:00Z').getUTCDay()];
const dmy     = k => k.split('-').reverse().join('-');

const GOLD = 'FFC8902A', DARK = 'FF3B2410', CREAM = 'FFFAF4E8', GREY = 'FFEEEEEE';
const MONEY = '#,##0.00';

function titleBlock(ws, title, sub, span) {
  ws.mergeCells(1, 1, 1, span); ws.mergeCells(2, 1, 2, span); ws.mergeCells(3, 1, 3, span);
  ws.getCell('A1').value = COMPANY.name + '  |  GSTIN: ' + COMPANY.gstin;
  ws.getCell('A1').font = { bold: true, size: 14, color: { argb: DARK } };
  ws.getCell('A2').value = title;
  ws.getCell('A2').font = { bold: true, size: 12, color: { argb: GOLD } };
  ws.getCell('A3').value = sub;
  ws.getCell('A3').font = { italic: true, size: 10, color: { argb: 'FF666666' } };
}

/* header row at `row`; columns = [{h, w, money?, int?}] */
function headerRow(ws, row, cols) {
  cols.forEach((c, i) => {
    const cell = ws.getCell(row, i + 1);
    cell.value = c.h;
    cell.font = { bold: true, color: { argb: 'FFE8C068' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: DARK } };
    cell.alignment = { vertical: 'middle', horizontal: c.money || c.int ? 'right' : 'left', wrapText: true };
    ws.getColumn(i + 1).width = c.w || 14;
    if (c.money) ws.getColumn(i + 1).numFmt = MONEY;
  });
  ws.getRow(row).height = 32;
  ws.views = [{ state: 'frozen', ySplit: row }];
  ws.autoFilter = { from: { row, column: 1 }, to: { row, column: cols.length } };
}

/* totals row with live SUM formulas for the columns flagged sum:true */
function totalsRow(ws, row, first, last, cols, label, values) {
  cols.forEach((c, i) => {
    const cell = ws.getCell(row, i + 1);
    cell.font = { bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: CREAM } };
    cell.border = { top: { style: 'medium' }, bottom: { style: 'double' } };
    if (i === 0) cell.value = label;
    else if (c.sum && last >= first) {
      const L = ws.getColumn(i + 1).letter;
      cell.value = { formula: `SUM(${L}${first}:${L}${last})`, result: r2(values[i]) };
      cell.numFmt = c.money ? MONEY : '0';
    }
  });
}

function buildWorkbook({ bills, invoices, from, to }) {
  /* ----- normalise ----- */
  const live = invoices.filter(i => i.status !== 'cancelled');
  const period = `${dmy(from)} to ${dmy(to)}`;
  const sub = `Period: ${period}   |   Generated: ${dayFmt.format(new Date()).split('-').reverse().join('-')} ${istTime(new Date())} IST`;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'VBS Enterprises'; wb.created = new Date();

  /* ----- per-day aggregation ----- */
  const days = {};
  const dayRow = k => days[k] || (days[k] = { cn: 0, cash: 0, upi: 0, card: 0, ct: 0, cx: 0, cc: 0, cs: 0, inn: 0, ix: 0, ic: 0, is: 0, ig: 0, ir: 0, it: 0 });
  // list every calendar day in the range so zero-sale days are visible too
  for (let t = new Date(from + 'T00:00:00Z').getTime(); ; t += 864e5) {
    const k = new Date(t).toISOString().slice(0, 10); if (k > to) break; dayRow(k);
  }
  bills.forEach(b => {
    const r = dayRow(istKey(b.billDate)); const p = b.paymentType || 'cash';
    r.cn++; r[p] += b.total; r.ct += b.total; r.cx += b.taxable; r.cc += b.cgst; r.cs += b.sgst;
  });
  live.forEach(v => {
    const r = dayRow(istKey(v.invoiceDate));
    r.inn++; r.ix += v.subTotal; r.ic += v.totalCgst; r.is += v.totalSgst; r.ig += v.totalIgst; r.ir += v.rounding; r.it += v.grandTotal;
  });
  const dayKeys = Object.keys(days).sort();

  /* ================= 1. SUMMARY ================= */
  {
    const ws = wb.addWorksheet('Summary');
    titleBlock(ws, 'Monthly Sales & GST Summary', sub, 7);
    const cols = [{ h: 'Particulars', w: 38 }, { h: 'Documents', w: 12, int: 1 }, { h: 'Taxable Value', w: 16, money: 1 }, { h: 'CGST', w: 14, money: 1 }, { h: 'SGST', w: 14, money: 1 }, { h: 'IGST', w: 14, money: 1 }, { h: 'Total (₹)', w: 16, money: 1 }];
    headerRow(ws, 5, cols); ws.views = [];
    const sum = (arr, f) => r2(arr.reduce((a, x) => a + (Number(f(x)) || 0), 0));
    const C = [bills.length, sum(bills, b => b.taxable), sum(bills, b => b.cgst), sum(bills, b => b.sgst), 0, sum(bills, b => b.total)];
    const I = [live.length, sum(live, v => v.subTotal), sum(live, v => v.totalCgst), sum(live, v => v.totalSgst), sum(live, v => v.totalIgst), sum(live, v => v.grandTotal)];
    ws.addRow(['Counter (Quick) Bills – retail B2C', ...C]);
    ws.addRow(['Tax Invoices – B2B / B2C', ...I]);
    const tr = ws.addRow(['TOTAL SALES', ...C.map((x, i) => r2(x + I[i]))]);
    tr.font = { bold: true }; tr.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: CREAM } }; c.border = { top: { style: 'medium' } }; });
    [6, 7, 8].forEach(r => { for (let c = 3; c <= 7; c++) ws.getCell(r, c).numFmt = MONEY; });
    ws.getCell('A9').value = 'Total tax (CGST + SGST + IGST)'; ws.getCell('A9').font = { bold: true };
    ws.getCell('G9').value = r2(tr.getCell(4).value + tr.getCell(5).value + tr.getCell(6).value); ws.getCell('G9').numFmt = MONEY; ws.getCell('G9').font = { bold: true };

    ws.getCell('A11').value = 'Counter bills – by payment mode'; ws.getCell('A11').font = { bold: true, color: { argb: GOLD }, size: 12 };
    headerRow(ws, 12, [{ h: 'Mode' }, { h: 'Bills', int: 1 }, { h: 'Amount (₹)', money: 1 }]); ws.views = []; ws.autoFilter = undefined;
    let rr = 13;
    ['cash', 'upi', 'card'].forEach(p => {
      const l = bills.filter(b => (b.paymentType || 'cash') === p);
      ws.getRow(rr).values = [PAY[p], l.length, sum(l, b => b.total)]; ws.getCell(rr, 3).numFmt = MONEY; rr++;
    });
    ws.getRow(rr).values = ['Total', bills.length, C[5]]; ws.getRow(rr).font = { bold: true }; ws.getCell(rr, 3).numFmt = MONEY;
    ws.getCell(rr + 2, 1).value = 'Note: cancelled tax invoices are excluded from all totals (' + (invoices.length - live.length) + ' cancelled in this period).';
    ws.getCell(rr + 2, 1).font = { italic: true, color: { argb: 'FF666666' } };
  }

  /* ================= 2. DATE-WISE ================= */
  {
    const ws = wb.addWorksheet('Date-wise Sales');
    titleBlock(ws, 'Date-wise Sales Report (Counter Bills + Tax Invoices)', sub, 20);
    const cols = [
      { h: 'Date', w: 12 }, { h: 'Day', w: 7 },
      { h: 'Counter Bills', w: 9, int: 1, sum: 1 }, { h: 'Cash', w: 13, money: 1, sum: 1 }, { h: 'UPI', w: 13, money: 1, sum: 1 }, { h: 'Card', w: 13, money: 1, sum: 1 },
      { h: 'Counter Taxable', w: 14, money: 1, sum: 1 }, { h: 'Counter CGST', w: 12, money: 1, sum: 1 }, { h: 'Counter SGST', w: 12, money: 1, sum: 1 }, { h: 'Counter Total', w: 14, money: 1, sum: 1 },
      { h: 'Tax Invoices', w: 9, int: 1, sum: 1 }, { h: 'Invoice Taxable', w: 14, money: 1, sum: 1 }, { h: 'Invoice CGST', w: 12, money: 1, sum: 1 }, { h: 'Invoice SGST', w: 12, money: 1, sum: 1 }, { h: 'Invoice IGST', w: 12, money: 1, sum: 1 }, { h: 'Round Off', w: 10, money: 1, sum: 1 }, { h: 'Invoice Total', w: 14, money: 1, sum: 1 },
      { h: 'DAY TOTAL TAXABLE', w: 15, money: 1, sum: 1 }, { h: 'DAY TOTAL GST', w: 14, money: 1, sum: 1 }, { h: 'DAY GRAND TOTAL', w: 16, money: 1, sum: 1 }
    ];
    headerRow(ws, 5, cols);
    const tot = new Array(cols.length).fill(0);
    dayKeys.forEach(k => {
      const d = days[k];
      const v = [keyDate(k), dowOf(k), d.cn, d.cash, d.upi, d.card, d.cx, d.cc, d.cs, d.ct, d.inn, d.ix, d.ic, d.is, d.ig, d.ir, d.it,
        d.cx + d.ix, d.cc + d.cs + d.ic + d.is + d.ig, d.ct + d.it].map((x, i) => i < 2 ? x : r2(x));
      ws.addRow(v).getCell(1).numFmt = 'dd-mm-yyyy';
      v.forEach((x, i) => { if (i > 1) tot[i] += x; });
      if (d.cn + d.inn === 0) ws.getRow(ws.rowCount).font = { color: { argb: 'FF999999' } };
    });
    totalsRow(ws, ws.rowCount + 1, 6, ws.rowCount, cols, 'MONTH TOTAL', tot);
    ws.getColumn(1).numFmt = 'dd-mm-yyyy';
    ws.getCell(ws.rowCount, 1).numFmt = '@';
  }

  /* ================= 3. COUNTER BILLS ================= */
  {
    const ws = wb.addWorksheet('Counter Bills');
    titleBlock(ws, 'Counter (Quick) Bills – every bill', sub, 13);
    const cols = [{ h: 'Bill No', w: 12 }, { h: 'Date', w: 12 }, { h: 'Time', w: 8 }, { h: 'Payment', w: 10 }, { h: 'Items', w: 52 }, { h: 'GST %', w: 8, int: 1 },
      { h: 'Items Total', w: 13, money: 1, sum: 1 }, { h: 'Round / Disc.', w: 12, money: 1, sum: 1 }, { h: 'Taxable', w: 13, money: 1, sum: 1 }, { h: 'CGST', w: 11, money: 1, sum: 1 }, { h: 'SGST', w: 11, money: 1, sum: 1 }, { h: 'Total', w: 13, money: 1, sum: 1 }];
    headerRow(ws, 5, cols);
    const tot = new Array(cols.length).fill(0);
    [...bills].sort((a, b) => new Date(a.billDate) - new Date(b.billDate)).forEach(b => {
      const v = [b.billNo, keyDate(istKey(b.billDate)), istTime(b.billDate), PAY[b.paymentType || 'cash'], b.items.map(i => `${i.name} x${i.qty} @${i.rate}`).join('; '), b.gstRate,
        r2(b.itemsTotal), r2(b.adjustment), r2(b.taxable), r2(b.cgst), r2(b.sgst), r2(b.total)];
      const row = ws.addRow(v); row.getCell(2).numFmt = 'dd-mm-yyyy'; row.getCell(5).alignment = { wrapText: true, vertical: 'top' };
      v.forEach((x, i) => { if (i > 5) tot[i] += x; });
    });
    totalsRow(ws, ws.rowCount + 1, 6, ws.rowCount, cols, 'TOTAL', tot);
  }

  /* ================= 4. TAX INVOICE REGISTER (give this to the GST office) ================= */
  {
    const ws = wb.addWorksheet('Tax Invoice Register');
    titleBlock(ws, 'Tax Invoice Register (Outward Supplies) – for GST filing', sub, 15);
    const cols = [{ h: 'Invoice No', w: 14 }, { h: 'Invoice Date', w: 12 }, { h: 'Customer Name', w: 26 }, { h: 'Customer GSTIN', w: 18 }, { h: 'Type', w: 7 }, { h: 'Place of Supply', w: 16 }, { h: 'Supply', w: 12 },
      { h: 'Taxable Value', w: 14, money: 1, sum: 1 }, { h: 'CGST', w: 12, money: 1, sum: 1 }, { h: 'SGST', w: 12, money: 1, sum: 1 }, { h: 'IGST', w: 12, money: 1, sum: 1 }, { h: 'Round Off', w: 10, money: 1, sum: 1 }, { h: 'Invoice Value', w: 14, money: 1, sum: 1 }, { h: 'Payment Status', w: 11 }];
    headerRow(ws, 5, cols);
    const tot = new Array(cols.length).fill(0);
    [...invoices].sort((a, b) => new Date(a.invoiceDate) - new Date(b.invoiceDate) || String(a.invoiceNumber).localeCompare(String(b.invoiceNumber))).forEach(v => {
      const cancelled = v.status === 'cancelled', sign = cancelled ? 0 : 1;
      const row = ws.addRow([v.invoiceNumber + (cancelled ? ' (CANCELLED)' : ''), keyDate(istKey(v.invoiceDate)), v.billTo.name, v.billTo.gstin || '', v.billTo.gstin ? 'B2B' : 'B2C', v.placeOfSupply,
        v.taxType === 'inter' ? 'Inter-State' : 'Intra-State', r2(v.subTotal) * sign, r2(v.totalCgst) * sign, r2(v.totalSgst) * sign, r2(v.totalIgst) * sign, r2(v.rounding) * sign, r2(v.grandTotal) * sign, v.status]);
      row.getCell(2).numFmt = 'dd-mm-yyyy';
      if (cancelled) row.font = { color: { argb: 'FF999999' }, strike: true };
      [r2(v.subTotal), r2(v.totalCgst), r2(v.totalSgst), r2(v.totalIgst), r2(v.rounding), r2(v.grandTotal)].forEach((x, i) => tot[7 + i] += x * sign);
    });
    totalsRow(ws, ws.rowCount + 1, 6, ws.rowCount, cols, 'TOTAL', tot);
  }

  /* ================= 5. INVOICE LINE ITEMS (with HSN) ================= */
  const hsn = {}, rates = {};
  {
    const ws = wb.addWorksheet('Invoice Items (HSN)');
    titleBlock(ws, 'Tax Invoice – line items with HSN', sub, 14);
    const cols = [{ h: 'Invoice No', w: 14 }, { h: 'Date', w: 12 }, { h: 'Customer', w: 24 }, { h: 'Item', w: 30 }, { h: 'HSN', w: 11 }, { h: 'Qty', w: 8, int: 1, sum: 1 }, { h: 'Unit', w: 7 }, { h: 'Rate', w: 11, money: 1 }, { h: 'GST %', w: 7, int: 1 },
      { h: 'Taxable', w: 13, money: 1, sum: 1 }, { h: 'CGST', w: 11, money: 1, sum: 1 }, { h: 'SGST', w: 11, money: 1, sum: 1 }, { h: 'IGST', w: 11, money: 1, sum: 1 }, { h: 'Line Total', w: 13, money: 1, sum: 1 }];
    headerRow(ws, 5, cols);
    const tot = new Array(cols.length).fill(0);
    [...live].sort((a, b) => new Date(a.invoiceDate) - new Date(b.invoiceDate)).forEach(v => v.items.forEach(i => {
      const row = ws.addRow([v.invoiceNumber, keyDate(istKey(v.invoiceDate)), v.billTo.name, i.description, i.hsn || '', i.qty, i.unit || 'Nos', r2(i.rate), i.gstPct, r2(i.amount), r2(i.cgstAmt), r2(i.sgstAmt), r2(i.igstAmt), r2(i.total)]);
      row.getCell(2).numFmt = 'dd-mm-yyyy';
      tot[5] += i.qty; tot[9] += r2(i.amount); tot[10] += r2(i.cgstAmt); tot[11] += r2(i.sgstAmt); tot[12] += r2(i.igstAmt); tot[13] += r2(i.total);
      const hk = (i.hsn || 'NA') + '|' + (i.unit || 'Nos') + '|' + i.gstPct;
      const h = hsn[hk] || (hsn[hk] = { hsn: i.hsn || '(not entered)', desc: i.description, unit: i.unit || 'Nos', rate: i.gstPct, qty: 0, tx: 0, c: 0, s: 0, g: 0, t: 0 });
      h.qty += i.qty; h.tx += i.amount; h.c += i.cgstAmt; h.s += i.sgstAmt; h.g += i.igstAmt; h.t += i.total;
      const rk = rates[i.gstPct] || (rates[i.gstPct] = { inv: 0, cn: 0, tx: 0, c: 0, s: 0, g: 0 });
      rk.inv++; rk.tx += i.amount; rk.c += i.cgstAmt; rk.s += i.sgstAmt; rk.g += i.igstAmt;
    }));
    totalsRow(ws, ws.rowCount + 1, 6, ws.rowCount, cols, 'TOTAL', tot);
  }
  bills.forEach(b => { const rk = rates[b.gstRate] || (rates[b.gstRate] = { inv: 0, cn: 0, tx: 0, c: 0, s: 0, g: 0 }); rk.cn++; rk.tx += b.taxable; rk.c += b.cgst; rk.s += b.sgst; });

  /* ================= 6. HSN SUMMARY ================= */
  {
    const ws = wb.addWorksheet('HSN Summary');
    titleBlock(ws, 'HSN-wise Summary of Outward Supplies (Tax Invoices)', sub, 9);
    const cols = [{ h: 'HSN', w: 14 }, { h: 'Description', w: 34 }, { h: 'UQC', w: 8 }, { h: 'Total Qty', w: 10, int: 1, sum: 1 }, { h: 'GST %', w: 8, int: 1 }, { h: 'Taxable Value', w: 14, money: 1, sum: 1 }, { h: 'CGST', w: 12, money: 1, sum: 1 }, { h: 'SGST', w: 12, money: 1, sum: 1 }, { h: 'IGST', w: 12, money: 1, sum: 1 }, { h: 'Total Value', w: 14, money: 1, sum: 1 }];
    headerRow(ws, 5, cols);
    const tot = new Array(cols.length).fill(0);
    Object.values(hsn).sort((a, b) => String(a.hsn).localeCompare(b.hsn)).forEach(h => {
      ws.addRow([h.hsn, h.desc, h.unit, h.qty, h.rate, r2(h.tx), r2(h.c), r2(h.s), r2(h.g), r2(h.t)]);
      tot[3] += h.qty; tot[5] += h.tx; tot[6] += h.c; tot[7] += h.s; tot[8] += h.g; tot[9] += h.t;
    });
    totalsRow(ws, ws.rowCount + 1, 6, ws.rowCount, cols, 'TOTAL', tot);
    ws.getCell(ws.rowCount + 2, 1).value = 'Counter bills do not store an HSN code per item, so they are not split by HSN here – see the "GST Rate-wise" sheet for their tax.';
    ws.getCell(ws.rowCount, 1).font = { italic: true, color: { argb: 'FF666666' } };
  }

  /* ================= 7. GST RATE-WISE (all sales) ================= */
  {
    const ws = wb.addWorksheet('GST Rate-wise');
    titleBlock(ws, 'GST Rate-wise Summary – Counter Bills + Tax Invoices', sub, 8);
    const cols = [{ h: 'GST Rate %', w: 12, int: 1 }, { h: 'Counter Bills', w: 12, int: 1, sum: 1 }, { h: 'Invoice Lines', w: 12, int: 1, sum: 1 }, { h: 'Taxable Value', w: 16, money: 1, sum: 1 }, { h: 'CGST', w: 14, money: 1, sum: 1 }, { h: 'SGST', w: 14, money: 1, sum: 1 }, { h: 'IGST', w: 14, money: 1, sum: 1 }, { h: 'Total Tax', w: 14, money: 1, sum: 1 }];
    headerRow(ws, 5, cols);
    const tot = new Array(cols.length).fill(0);
    Object.keys(rates).sort((a, b) => a - b).forEach(k => {
      const x = rates[k], tax = x.c + x.s + x.g;
      ws.addRow([Number(k), x.cn, x.inv, r2(x.tx), r2(x.c), r2(x.s), r2(x.g), r2(tax)]);
      tot[1] += x.cn; tot[2] += x.inv; tot[3] += x.tx; tot[4] += x.c; tot[5] += x.s; tot[6] += x.g; tot[7] += tax;
    });
    totalsRow(ws, ws.rowCount + 1, 6, ws.rowCount, cols, 'TOTAL', tot);
  }

  wb.eachSheet(ws => { ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }; });
  return wb;
}

module.exports = { buildWorkbook, istKey, MON };
