// Jari Manis — Rekap penjualan (harian / mingguan / bulanan / tahunan) + ekspor PDF berbentuk tabel.
// Modul mandiri: dipanggil oleh tombol tab "Rekap penjualan" di halaman Kasir (js/admin/cashier.js).
import { supabase } from "../supabase.js";
import { rupiah, escapeHtml } from "../shared/utils.js";

const $ = s => document.querySelector(s);

const WITA_MS = 8 * 3600 * 1000;
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const DAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const rupiahPlain = n => `Rp ${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Math.round(Number(n) || 0) || 0)}`; // hindari "-0"
const numFmt = n => new Intl.NumberFormat("id-ID").format(Number(n) || 0);

/* ---------------------------------------------------- tanggal (WITA) */
const pad2 = n => String(n).padStart(2, "0");
/** "YYYY-MM-DD" di WITA untuk sebuah Date */
function witaDateStr(d = new Date()) {
  const w = new Date(d.getTime() + WITA_MS);
  return `${w.getUTCFullYear()}-${pad2(w.getUTCMonth() + 1)}-${pad2(w.getUTCDate())}`;
}
function parseDateStr(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function fmtDateStr(s) {
  const d = parseDateStr(s);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;
}
function fmtDateLong(s) {
  const d = parseDateStr(s);
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
const isoOf = d => d.toISOString().slice(0, 10);
function addDays(s, n) { const d = parseDateStr(s); d.setUTCDate(d.getUTCDate() + n); return isoOf(d); }
/** Rentang periode { start, end (inklusif, YYYY-MM-DD WITA), label, fileLabel } */
export function periodRange(period, value) {
  const today = witaDateStr();
  const v = value || today;
  if (period === "day") {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : today;
    return { start: d, end: d, label: fmtDateLong(d), fileLabel: `Harian_${d}`, input: "date", inputValue: d, title: "Harian" };
  }
  if (period === "week") {
    // v = tanggal di dalam minggu (ISO week: Senin–Minggu)
    const d = parseDateStr(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : today);
    const dow = (d.getUTCDay() + 6) % 7; // Senin = 0
    const start = addDays(isoOf(d), -dow);
    const end = addDays(start, 6);
    const s = parseDateStr(start), e = parseDateStr(end);
    const label = `${s.getUTCDate()} ${MONTHS[s.getUTCMonth()].slice(0, 3)} – ${e.getUTCDate()} ${MONTHS[e.getUTCMonth()].slice(0, 3)} ${e.getUTCFullYear()}`;
    return { start, end, label, fileLabel: `Mingguan_${start}_${end}`, input: "date", inputValue: start, title: "Mingguan" };
  }
  if (period === "month") {
    const m = /^\d{4}-\d{2}$/.test(v) ? v : today.slice(0, 7);
    const [y, mo] = m.split("-").map(Number);
    const start = `${m}-01`;
    const end = isoOf(new Date(Date.UTC(y, mo, 0)));
    return { start, end, label: `${MONTHS[mo - 1]} ${y}`, fileLabel: `Bulanan_${m}`, input: "month", inputValue: m, title: "Bulanan" };
  }
  // year
  const y = /^\d{4}$/.test(String(v)) ? String(v) : today.slice(0, 4);
  return { start: `${y}-01-01`, end: `${y}-12-31`, label: `Tahun ${y}`, fileLabel: `Tahunan_${y}`, input: "year", inputValue: y, title: "Tahunan" };
}
const todayValueFor = period => {
  const today = witaDateStr();
  if (period === "month") return today.slice(0, 7);
  if (period === "year") return today.slice(0, 4);
  return today;
};

/* ------------------------------------------------------------- data */
async function fetchOrders(start, end) {
  // Batas hari (WITA) → UTC ISO
  const from = new Date(parseDateStr(start).getTime() - WITA_MS).toISOString();
  const to = new Date(parseDateStr(end).getTime() + 86400000 - WITA_MS).toISOString();
  const rows = [];
  const pageSize = 1000;
  for (let page = 0; page < 20; page++) {
    const { data, error } = await supabase
      .from("orders")
      .select("id,order_code,customer_name,service_type,table_number,payment_method,status,payment_status,total,created_at,confirmed_at,order_items(product_name,qty,unit_price,line_total)")
      .in("status", ["confirmed", "completed"])
      .gte("confirmed_at", from)
      .lt("confirmed_at", to)
      .order("confirmed_at", { ascending: true })
      .range(page * pageSize, page * pageSize + pageSize - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
    if ((data || []).length < pageSize) break;
  }
  return rows;
}

const methodLabel = m => ({ qris: "QRIS", bank_transfer: "Transfer", cash: "Tunai" }[m] || m || "-");
const serviceLabel = s => (s === "take_away" ? "Take away" : "Dine-in");
const witaTime = iso => new Date(new Date(iso).getTime() + WITA_MS).toISOString().slice(11, 16);
const witaDateTime = iso => { const d = new Date(new Date(iso).getTime() + WITA_MS).toISOString(); return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} ${d.slice(11, 16)}`; };

/** Bangun struktur laporan dari daftar order. */
export function buildReport(orders, range, period) {
  const itemsMap = new Map();
  let total = 0, qtyAll = 0, dine = 0, take = 0, cash = 0, qris = 0, transfer = 0;
  for (const o of orders) {
    total += Number(o.total) || 0;
    if (o.service_type === "take_away") take++; else dine++;
    if (o.payment_method === "cash") cash += Number(o.total) || 0;
    else if (o.payment_method === "qris") qris += Number(o.total) || 0;
    else transfer += Number(o.total) || 0;
    for (const it of o.order_items || []) {
      const key = it.product_name;
      const cur = itemsMap.get(key) || { name: key, qty: 0, total: 0 };
      cur.qty += Number(it.qty) || 0;
      cur.total += Number(it.line_total) || 0;
      itemsMap.set(key, cur);
      qtyAll += Number(it.qty) || 0;
    }
  }
  const items = [...itemsMap.values()].sort((a, b) => b.qty - a.qty || b.total - a.total || a.name.localeCompare(b.name));
  const avg = orders.length ? total / orders.length : 0;
  return {
    period, range, generatedAt: new Date(),
    totals: { orders: orders.length, items: qtyAll, total, avg, dine, take, cash, qris, transfer },
    items, orders
  };
}

/* --------------------------------------------------------- tampilan */
const state = { period: "day", value: todayValueFor("day"), data: null, loading: false };

function summaryHtml(d) {
  const t = d.totals;
  const cards = [
    ["Total omzet", rupiahPlain(t.total)],
    ["Pesanan", numFmt(t.orders)],
    ["Item terjual", numFmt(t.items)],
    ["Rata-rata / pesanan", rupiahPlain(t.avg)],
    ["Dine-in / Take away", `${t.dine} / ${t.take}`],
    ["Tunai · QRIS · Transfer", `${rupiahPlain(t.cash)} · ${rupiahPlain(t.qris)} · ${rupiahPlain(t.transfer)}`]
  ];
  return cards.map(([k, v], i) => `<div class="rs-card ${i >= 4 ? "rs-wide" : ""}"><span>${k}</span><b>${escapeHtml(v)}</b></div>`).join("");
}

function itemsTableHtml(d) {
  if (!d.items.length) return `<p class="muted report-empty">Belum ada penjualan pada periode ini.</p>`;
  return `<table class="report-table"><thead><tr><th>No</th><th>Menu</th><th class="r">Qty</th><th class="r">Total</th><th class="r">%</th></tr></thead><tbody>
    ${d.items.map((it, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(it.name)}</td><td class="r">${numFmt(it.qty)}</td><td class="r">${rupiahPlain(it.total)}</td><td class="r">${d.totals.total ? ((it.total / d.totals.total) * 100).toFixed(1) + "%" : "0%"}</td></tr>`).join("")}
  </tbody><tfoot><tr><td colspan="2">Total</td><td class="r">${numFmt(d.totals.items)}</td><td class="r">${rupiahPlain(d.totals.total)}</td><td class="r">100%</td></tr></tfoot></table>`;
}

function ordersTableHtml(d) {
  if (!d.orders.length) return "";
  return `<table class="report-table report-orders"><thead><tr><th>No</th><th>ID</th><th>Waktu</th><th>Pemesan</th><th>Layanan</th><th>Bayar</th><th class="r">Total</th></tr></thead><tbody>
    ${d.orders.map((o, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(o.order_code || "-")}</td><td>${witaDateTime(o.confirmed_at || o.created_at)}</td><td>${escapeHtml(o.customer_name || "-")}</td><td>${serviceLabel(o.service_type)}${o.table_number ? " · Meja " + escapeHtml(o.table_number) : ""}</td><td>${methodLabel(o.payment_method)}</td><td class="r">${rupiahPlain(o.total)}</td></tr>`).join("")}
  </tbody><tfoot><tr><td colspan="6">Total</td><td class="r">${rupiahPlain(d.totals.total)}</td></tr></tfoot></table>`;
}

function render() {
  const wrap = $("#report-table-wrap");
  const sum = $("#report-summary");
  const d = state.data;
  if (!d) { sum.innerHTML = ""; wrap.innerHTML = `<p class="muted report-empty">Pilih periode untuk melihat rekap.</p>`; return; }
  sum.innerHTML = summaryHtml(d);
  wrap.innerHTML = `<h4 class="report-sub">Rekap per menu</h4>${itemsTableHtml(d)}<h4 class="report-sub">Daftar transaksi</h4>${d.orders.length ? ordersTableHtml(d) : `<p class="muted report-empty">Belum ada transaksi.</p>`}`;
}

async function loadReport() {
  const range = periodRange(state.period, state.value);
  state.value = range.inputValue;
  const input = $("#report-period-value");
  input.type = range.input;
  input.value = range.inputValue;
  $("#report-range-label").textContent = ({ day: "Tanggal", week: "Minggu berisi tanggal", month: "Bulan", year: "Tahun" })[state.period];
  $("#report-table-wrap").innerHTML = `<p class="muted report-empty">Memuat rekap…</p>`;
  state.loading = true;
  try {
    const orders = await fetchOrders(range.start, range.end);
    state.data = buildReport(orders, range, state.period);
    render();
  } catch (err) {
    state.data = null;
    $("#report-summary").innerHTML = "";
    $("#report-table-wrap").innerHTML = `<p class="muted report-empty">Gagal memuat rekap: ${escapeHtml(err.message)}</p>`;
  } finally {
    state.loading = false;
  }
}

/* --------------------------------------------------------------- PDF */
const pdfStyle = `
*{box-sizing:border-box}
body{font-family:"DM Sans",Arial,sans-serif;color:#1d1c17;font-size:10px;margin:0}
.rp-head{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #1d1c17;padding-bottom:8px;margin-bottom:12px}
.rp-brand{display:flex;align-items:center;gap:8px}
.rp-logo{width:34px;height:34px;border-radius:50%;border:1.5px solid #b38b50;display:flex;align-items:center;justify-content:center;font:700 12px Georgia,serif;color:#b38b50;overflow:hidden}
.rp-logo img{width:100%;height:100%;object-fit:cover}
.rp-brand b{display:block;font:700 16px Georgia,serif}
.rp-brand span{font-size:8px;letter-spacing:1.5px;text-transform:uppercase;color:#77756b}
.rp-title{text-align:right}
.rp-title h1{font:700 17px Georgia,serif;margin:0 0 2px}
.rp-title p{margin:0;font-size:9px;color:#555}
.rp-summary{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:12px}
.rp-sum{display:flex;flex-direction:column;gap:2px;border:1px solid #cfc7b8;border-radius:5px;padding:6px 8px;background:#faf7f1}
.rp-sum span{font-size:7.5px;text-transform:uppercase;letter-spacing:.8px;color:#77756b}
.rp-sum b{font-size:12px;font-weight:700}
.rp-sum.wide{grid-column:span 2}
h2{font:700 12px "DM Sans",Arial,sans-serif;margin:14px 0 6px;text-transform:uppercase;letter-spacing:1px}
table{width:100%;border-collapse:collapse;font-size:9.5px;page-break-inside:auto}
thead{display:table-header-group}
tr{page-break-inside:avoid;break-inside:avoid}
th{background:#292820;color:#fff;text-align:left;padding:6px 6px;font-size:8px;text-transform:uppercase;letter-spacing:.6px}
td{padding:5px 6px;border-bottom:1px solid #ddd6c8;white-space:nowrap}
td:nth-child(2),td:nth-child(4){white-space:normal}
table.rt-orders td:nth-child(2){white-space:nowrap}
tr:nth-child(even) td{background:#faf8f3}
tfoot{display:table-row-group}
tfoot td{font-weight:700;background:#f1ead9 !important;border-top:1.5px solid #1d1c17}
.r{text-align:right;white-space:nowrap}
.rp-foot{margin-top:16px;font-size:8px;color:#77756b;display:flex;justify-content:space-between;border-top:1px solid #cfc7b8;padding-top:6px}
`;

function reportHtml(d, settings) {
  const name = settings?.name || "Jari Manis";
  const tagline = settings?.tagline || "Coffee & Food";
  const address = settings?.address || "";
  const logo = settings?.logo_path ? supabase.storage.from("menu-images").getPublicUrl(settings.logo_path).data.publicUrl : "";
  const logoHtml = logo ? `<div class="rp-logo"><img src="${escapeHtml(logo)}" alt=""></div>` : `<div class="rp-logo">${escapeHtml(name.split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase())}</div>`;
  const t = d.totals;
  const sum = [
    ["Total omzet", rupiahPlain(t.total), ""],
    ["Jumlah pesanan", numFmt(t.orders), ""],
    ["Item terjual", numFmt(t.items), ""],
    ["Rata-rata / pesanan", rupiahPlain(t.avg), ""],
    ["Dine-in / Take away", `${t.dine} / ${t.take}`, ""],
    ["Tunai", rupiahPlain(t.cash), ""],
    ["QRIS", rupiahPlain(t.qris), ""],
    ["Transfer bank", rupiahPlain(t.transfer), ""]
  ].map(([k, v]) => `<div class="rp-sum"><span>${k}</span><b>${escapeHtml(v)}</b></div>`).join("");
  const itemRows = d.items.length
    ? d.items.map((it, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(it.name)}</td><td class="r">${numFmt(it.qty)}</td><td class="r">${rupiahPlain(it.total)}</td><td class="r">${t.total ? ((it.total / t.total) * 100).toFixed(1) + "%" : "0%"}</td></tr>`).join("")
    : `<tr><td colspan="5" class="r">Belum ada penjualan pada periode ini.</td></tr>`;
  const orderRows = d.orders.map((o, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(o.order_code || "-")}</td><td>${witaDateTime(o.confirmed_at || o.created_at)}</td><td>${escapeHtml(o.customer_name || "-")}</td><td>${serviceLabel(o.service_type)}${o.table_number ? " · Meja " + escapeHtml(o.table_number) : ""}</td><td>${methodLabel(o.payment_method)}</td><td class="r">${rupiahPlain(o.total)}</td></tr>`).join("");
  const gen = new Date(Date.now() + WITA_MS).toISOString().slice(0, 16).replace("T", " ");
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Rekap Penjualan ${escapeHtml(d.range.title)} — ${escapeHtml(d.range.label)}</title><style>${pdfStyle}</style></head><body>
  <div class="rp-head">
    <div class="rp-brand">${logoHtml}<div><b>${escapeHtml(name)}</b><span>${escapeHtml(tagline)}${address ? " · " + escapeHtml(address) : ""}</span></div></div>
    <div class="rp-title"><h1>Rekap Penjualan ${escapeHtml(d.range.title)}</h1><p>${escapeHtml(d.range.label)}</p><p>Dicetak ${gen} WITA</p></div>
  </div>
  <div class="rp-summary">${sum}</div>
  <h2>Rekap per menu</h2>
  <table><thead><tr><th style="width:28px">No</th><th>Menu</th><th class="r" style="width:50px">Qty</th><th class="r" style="width:90px">Total</th><th class="r" style="width:50px">%</th></tr></thead>
    <tbody>${itemRows}</tbody>
    <tfoot><tr><td colspan="2">TOTAL</td><td class="r">${numFmt(t.items)}</td><td class="r">${rupiahPlain(t.total)}</td><td class="r">100%</td></tr></tfoot></table>
  ${d.orders.length ? `<h2>Daftar transaksi (${d.orders.length})</h2>
  <table class="rt-orders"><thead><tr><th style="width:28px">No</th><th style="width:64px">ID</th><th style="width:92px">Waktu</th><th>Pemesan</th><th style="width:112px">Layanan</th><th style="width:52px">Bayar</th><th class="r" style="width:80px">Total</th></tr></thead>
    <tbody>${orderRows}</tbody>
    <tfoot><tr><td colspan="6">TOTAL</td><td class="r">${rupiahPlain(t.total)}</td></tr></tfoot></table>` : ""}
  <div class="rp-foot"><span>${escapeHtml(name)} · Rekap penjualan ${escapeHtml(d.range.title.toLowerCase())}</span><span>${escapeHtml(d.range.label)}</span></div>
  </body></html>`;
}

async function exportPdf() {
  if (!state.data) return;
  const btn = $("#report-export");
  const old = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = "Menyiapkan PDF…";
  try {
    const { data: settings } = await supabase.from("restaurant_settings").select("name,tagline,address,logo_path").eq("id", 1).maybeSingle();
    const html = reportHtml(state.data, settings || {});
    // Cetak lewat iframe tersembunyi: browser menawarkan "Save as PDF" (atau langsung ke printer).
    let frame = document.querySelector("#report-print-frame");
    if (!frame) {
      frame = document.createElement("iframe");
      frame.id = "report-print-frame";
      frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
      document.body.appendChild(frame);
    }
    const doc = frame.contentWindow.document;
    doc.open();
    doc.write(html);
    doc.close();
    await new Promise(r => setTimeout(r, 450));
    try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (e) { /* dialog cetak diblokir */ }
    btn.innerHTML = old;
  } catch (err) {
    btn.innerHTML = old;
    alert("Gagal membuat PDF: " + (err.message || err));
  } finally {
    btn.disabled = false;
  }
}

/* --------------------------------------------------------------- init */
export function openReportPanel() {
  const panel = $("#report-panel");
  if (!panel) return;
  panel.classList.remove("hidden");
  loadReport();
}
export function closeReportPanel() {
  const panel = $("#report-panel");
  if (panel) panel.classList.add("hidden");
}
export function initReport() {
  const panel = $("#report-panel");
  if (!panel) return;
  document.querySelectorAll(".rp-btn").forEach(b => b.onclick = () => {
    document.querySelectorAll(".rp-btn").forEach(x => x.classList.toggle("active", x === b));
    state.period = b.dataset.period;
    state.value = todayValueFor(state.period);
    loadReport();
  });
  $("#report-period-value").onchange = e => { state.value = e.target.value; loadReport(); };
  $("#report-export").onclick = exportPdf;
}

// Ekspos fungsi internal untuk pengujian (tanpa efek samping di produksi).
window.__reportDebug = { reportHtml, buildReport, periodRange, fetchOrders, state, loadReport, render, exportPdf };
