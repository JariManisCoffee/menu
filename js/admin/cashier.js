// Jari Manis — Kasir: konfirmasi pesanan, lihat bukti, cetak struk 2 rangkap (customer + kitchen).
import { supabase, configured } from "../supabase.js";
import { rupiah, escapeHtml, toast } from "../shared/utils.js";
import { initReport, openReportPanel, closeReportPanel } from "./report.js";

const $ = s => document.querySelector(s);

/* Tanggal kalender WITA (UTC+8) — dipakai untuk mengelompokkan riwayat per hari. */
const WITA_MS = 8 * 3600 * 1000;
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const DAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const pad2 = n => String(n).padStart(2, "0");
const witaDateStr = value => {
  const w = new Date(new Date(value ?? Date.now()).getTime() + WITA_MS);
  return `${w.getUTCFullYear()}-${pad2(w.getUTCMonth() + 1)}-${pad2(w.getUTCDate())}`;
};
const parseDateStr = s => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const addDaysStr = (s, n) => { const d = parseDateStr(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmtDateLong = s => {
  const d = parseDateStr(s);
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
const dayTitle = s => {
  const today = witaDateStr();
  if (s === today) return "Hari ini";
  if (s === addDaysStr(today, -1)) return "Kemarin";
  return fmtDateLong(s);
};
const daySubtitle = s => { const long = fmtDateLong(s); return dayTitle(s) === long ? "" : long; };

const state = {
  orders: [], tab: "active", channel: null, loaded: false, busy: false, profile: null, settings: {},
  history: { query: "", date: "", openDays: new Set([witaDateStr()]) }
};
const paymentLabel = m => ({ qris: "QRIS", bank_transfer: "Transfer", cash: "Tunai" }[m] || m);
const serviceLabel = s => (s === "take_away" ? "Take away" : "Dine-in");
const fmtTime = v => v ? new Date(v).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) : "—";
const fmtDateTime = v => v ? new Date(v).toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
const statusLabel = o => o.status === "pending" ? (o.payment_status === "paid" || o.payment_status === "pending_review" ? "Menunggu konfirmasi" : "Menunggu pembayaran") : o.status === "confirmed" ? "Dikonfirmasi" : o.status === "completed" ? "Selesai" : o.status === "expired" ? "Kedaluwarsa" : "Dibatalkan";
const PROOF_BUCKET = "payment-proofs";
const proofCache = new Map();
const proofUrl = path => path || "";
async function loadProof(path) {
  if (!path) return "";
  if (proofCache.has(path)) return proofCache.get(path);
  const { data, error } = await supabase.storage.from(PROOF_BUCKET).createSignedUrl(path, 3600);
  const url = !error && data?.signedUrl ? data.signedUrl : "";
  proofCache.set(path, url);
  return url;
}
async function hydrateProofs() {
  const paths = [...new Set(state.orders.map(o => o.payment_proof_path).filter(Boolean))].filter(p => !proofCache.has(p));
  for (const p of paths) await loadProof(p);
  const list = state.orders.filter(o => o.payment_proof_path && proofCache.has(o.payment_proof_path));
  for (const o of list) {
    const url = proofCache.get(o.payment_proof_path);
    document.querySelectorAll(`.oc-proof-link[data-proof="${CSS.escape(o.payment_proof_path)}"]`).forEach(a => {
      if (!url) { a.classList.add("oc-proof-pending"); a.querySelector("img")?.remove(); return; }
      a.href = url;
      const img = a.querySelector("img");
      if (img && !img.getAttribute("src")) img.src = url;
    });
  }
}

function remainingText(o) {
  const ms = new Date(o.expires_at).getTime() - Date.now();
  if (ms <= 0) return "Kedaluwarsa";
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")} lagi`;
}

function orderCard(o, expanded = false) {
  const isActive = ["pending", "confirmed"].includes(o.status);
  const proof = Boolean(o.payment_proof_path);
  const items = Array.isArray(o.order_items) ? o.order_items : [];
  const accent = o.status === "confirmed" ? "confirmed" : o.status === "pending" ? (o.payment_status === "unpaid" ? "waiting" : "review") : "closed";
  return `<article class="order-card ${accent}" data-order="${o.id}">
    <header class="oc-head">
      <div><span class="oc-code">${escapeHtml(o.order_code)}</span><span class="oc-time">${fmtTime(o.created_at)}</span></div>
      <span class="oc-status">${statusLabel(o)}</span>
    </header>
    <div class="oc-main">
      <b class="oc-name">${escapeHtml(o.customer_name)}</b>
      <div class="oc-meta"><span>${serviceLabel(o.service_type)}${o.table_number ? ` · Meja ${escapeHtml(o.table_number)}` : ""}</span><span>${paymentLabel(o.payment_method)}</span><span class="oc-total">${rupiah(o.total)}</span></div>
    </div>
    <ul class="oc-items">${items.map(i => `<li><span>${i.qty}× ${escapeHtml(i.product_name)}</span><b>${rupiah(i.line_total)}</b></li>`).join("") || '<li class="muted">Item tidak tersedia</li>'}</ul>
    ${o.notes ? `<p class="oc-notes">Catatan: ${escapeHtml(o.notes)}</p>` : ""}
    ${isActive && o.status === "pending" ? `<p class="oc-timer" data-expires="${o.expires_at}">${remainingText(o)}</p>` : ""}
    ${proof ? `<a class="oc-proof-link" data-proof="${escapeHtml(o.payment_proof_path)}" target="_blank" rel="noopener noreferrer"><img alt="Bukti pembayaran ${escapeHtml(o.order_code)}" loading="lazy"><span>Lihat bukti pembayaran</span></a>` : (isActive && o.payment_method !== "cash" ? '<p class="oc-noproof">Bukti pembayaran belum diunggah.</p>' : "")}
    ${o.confirmed_at ? `<p class="oc-foot">Dikonfirmasi ${fmtDateTime(o.confirmed_at)}</p>` : ""}
    <footer class="oc-actions">
      ${o.status === "pending" ? `<button type="button" class="button button-primary" data-confirm="${o.id}">✓ Konfirmasi &amp; cetak struk</button><button type="button" class="action-button" data-cancel="${o.id}">Batalkan</button>` : ""}
      ${o.status === "confirmed" ? `<button type="button" class="button button-light" data-complete="${o.id}">Selesai</button><button type="button" class="action-button" data-reprint="${o.id}">Cetak ulang</button>` : ""}
      ${["completed", "expired", "cancelled"].includes(o.status) ? `<button type="button" class="action-button" data-reprint="${o.id}">${o.status === "completed" ? "Cetak ulang struk" : "Lihat detail"}</button>` : ""}
    </footer>
  </article>`;
}

/* ------------------------------------------------- riwayat per hari */
const historySource = () => state.orders.filter(o => !["pending", "confirmed"].includes(o.status));
const historyFiltering = () => Boolean(state.history.query.trim() || state.history.date);

function historyMatches(o) {
  const q = state.history.query.trim().toLowerCase();
  if (q) {
    const name = String(o.customer_name || "").toLowerCase();
    const code = String(o.order_code || "").toLowerCase();
    let ok = name.includes(q) || code.includes(q);
    if (!ok) {
      // "1", "01", "001", "JM-1" semuanya cocok dengan JM-001
      const digits = q.replace(/\D/g, "");
      if (digits) {
        const codeDigits = code.replace(/\D/g, "");
        ok = codeDigits === digits || codeDigits === digits.padStart(3, "0");
      }
    }
    if (!ok) return false;
  }
  if (state.history.date && witaDateStr(o.created_at) !== state.history.date) return false;
  return true;
}

function historyGroups(list) {
  const map = new Map();
  for (const o of list) {
    const d = witaDateStr(o.created_at);
    if (!map.has(d)) map.set(d, []);
    map.get(d).push(o);
  }
  return [...map.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, orders]) => ({ date, orders }));
}

const historyCompletedTotal = orders => orders
  .filter(o => o.status === "completed")
  .reduce((sum, o) => sum + (Number(o.total) || 0), 0);

function historyGroupHtml(g, today) {
  const open = state.history.openDays.has(g.date);
  const count = g.orders.length;
  const total = historyCompletedTotal(g.orders);
  const sub = daySubtitle(g.date);
  const emptyText = g.date === today ? "Belum ada riwayat pesanan hari ini." : "Tidak ada riwayat pada tanggal ini.";
  const body = count
    ? g.orders.map(o => orderCard(o)).join("")
    : `<p class="muted hd-empty">${emptyText}</p>`;
  return `<section class="history-day${open ? " open" : ""}${count ? "" : " is-empty"}" data-day="${g.date}">
    <button type="button" class="hd-head" data-day-toggle="${g.date}" aria-expanded="${open}" aria-controls="hd-${g.date}">
      <i class="bi ${open ? "bi-folder2-open" : "bi-folder2"} hd-folder" aria-hidden="true"></i>
      <span class="hd-title"><b>${escapeHtml(dayTitle(g.date))}</b>${sub ? `<small>${escapeHtml(sub)}</small>` : ""}</span>
      <span class="hd-meta"><span>${count} pesanan</span>${total > 0 ? `<span class="hd-total" title="Total pesanan selesai">${rupiah(total)}</span>` : ""}</span>
      <i class="bi bi-chevron-down hd-chev" aria-hidden="true"></i>
    </button>
    <div class="hd-body orders-grid" id="hd-${g.date}">${body}</div>
  </section>`;
}

function historyHtml() {
  const all = historySource();
  const filtered = all.filter(historyMatches);
  const q = state.history.query.trim();
  const date = state.history.date;
  const filtering = Boolean(q || date);
  const today = witaDateStr();
  const groups = historyGroups(filtered);

  const sumEl = $("#history-summary");
  if (sumEl) {
    if (filtering) {
      const bits = [];
      if (q) bits.push(`“${q}”`);
      if (date) bits.push(fmtDateLong(date));
      sumEl.textContent = `Menampilkan ${filtered.length} dari ${all.length} riwayat untuk ${bits.join(" · ")}.`;
    } else {
      sumEl.textContent = "";
    }
  }

  if (!groups.length) {
    if (filtering) {
      const parts = [];
      if (q) parts.push(`dengan “${escapeHtml(q)}”`);
      if (date) parts.push(`pada ${escapeHtml(fmtDateLong(date))}`);
      return `<p class="muted cashier-empty">Tidak ada riwayat yang cocok ${parts.join(" ")}.</p>`;
    }
    // Belum ada riwayat sama sekali: tetap tampilkan folder "Hari ini" yang kosong.
    groups.push({ date: today, orders: [] });
  } else if (!filtering) {
    const idx = groups.findIndex(g => g.date === today);
    if (idx === -1) groups.unshift({ date: today, orders: [] });
    else if (idx > 0) groups.unshift(...groups.splice(idx, 1));
  }

  return groups.map(g => historyGroupHtml(g, today)).join("");
}

function bindCardActions(root) {
  root.querySelectorAll("[data-confirm]").forEach(b => b.onclick = () => confirmOrder(b.dataset.confirm, b));
  root.querySelectorAll("[data-cancel]").forEach(b => b.onclick = () => cancelOrder(b.dataset.cancel, b));
  root.querySelectorAll("[data-complete]").forEach(b => b.onclick = () => completeOrder(b.dataset.complete, b));
  root.querySelectorAll("[data-reprint]").forEach(b => b.onclick = () => {
    const o = state.orders.find(x => x.id === b.dataset.reprint);
    if (o) printReceipt(o, o.status === "confirmed" ? "confirmed" : "reprint");
  });
}

function bindDayToggles(root) {
  root.querySelectorAll("[data-day-toggle]").forEach(btn => {
    btn.onclick = () => {
      const sec = btn.closest(".history-day");
      if (!sec) return;
      const day = btn.dataset.dayToggle;
      const open = !sec.classList.contains("open");
      sec.classList.toggle("open", open);
      btn.setAttribute("aria-expanded", String(open));
      const folder = btn.querySelector(".hd-folder");
      if (folder) folder.className = `bi ${open ? "bi-folder2-open" : "bi-folder2"} hd-folder`;
      if (open) state.history.openDays.add(day); else state.history.openDays.delete(day);
    };
  });
}

function renderList() {
  const root = $("#orders-list");
  if (!root) return;
  const isHistory = state.tab === "history";
  $("#history-toolbar")?.classList.toggle("hidden", !isHistory);
  root.classList.toggle("history-list", isHistory);
  root.classList.toggle("orders-grid", !isHistory);
  $("#count-active").textContent = String(state.orders.filter(o => ["pending", "confirmed"].includes(o.status)).length);
  updateBadge();
  if (isHistory) {
    root.innerHTML = historyHtml();
    bindDayToggles(root);
  } else {
    const list = state.orders.filter(o => ["pending", "confirmed"].includes(o.status));
    root.innerHTML = list.length ? list.map(o => orderCard(o)).join("") : `<p class="muted cashier-empty">Belum ada pesanan aktif.</p>`;
  }
  bindCardActions(root);
  tickTimers();
  hydrateProofs();
}

function onHistoryFilterChange() {
  state.history.query = $("#history-search")?.value || "";
  state.history.date = $("#history-date")?.value || "";
  if (historyFiltering()) {
    // Buka otomatis folder hari yang punya hasil pencarian.
    for (const g of historyGroups(historySource().filter(historyMatches))) state.history.openDays.add(g.date);
  } else {
    state.history.openDays = new Set([witaDateStr()]);
  }
  if (state.tab === "history") renderList();
}

function updateBadge() {
  const badge = $("#orders-badge");
  if (!badge) return;
  const count = state.orders.filter(o => o.status === "pending").length;
  badge.textContent = String(count);
  badge.classList.toggle("hidden", count === 0);
}

function tickTimers() {
  document.querySelectorAll(".oc-timer[data-expires]").forEach(node => {
    node.textContent = remainingText({ expires_at: node.dataset.expires });
  });
}

async function loadOrders() {
  if (state.tab === "report") return; // tab rekap punya pemuatan sendiri
  const { data, error } = await supabase
    .from("orders")
    .select("*,order_items(*)")
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) { toast(error.message); return; }
  state.orders = data || [];
  state.loaded = true;
  renderList();
}

function subscribeRealtime() {
  if (state.channel) return;
  state.channel = supabase
    .channel("admin-orders")
    .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, () => loadOrders())
    .subscribe(status => {
      const el = $("#orders-live");
      if (!el) return;
      const ok = status === "SUBSCRIBED";
      el.textContent = ok ? "Realtime: aktif" : "Realtime: memuat…";
      el.classList.toggle("off", !ok && status === "CHANNEL_ERROR");
    });
}

async function withBusy(btn, label, fn) {
  if (state.busy) return;
  state.busy = true;
  const old = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = label; }
  try { await fn(); } finally {
    state.busy = false;
    if (btn) { btn.disabled = false; btn.textContent = old; }
  }
}

async function confirmOrder(id, btn) {
  return withBusy(btn, "Mengonfirmasi…", async () => {
    const { data, error } = await supabase.rpc("confirm_order", { p_order_id: id });
    if (error) return toast(error.message);
    const receipt = typeof data === "string" ? JSON.parse(data) : data;
    printReceipt(receipt, "confirmed");
    toast(`Pesanan ${receipt.order_code} dikonfirmasi. Struk dicetak 2 rangkap.`);
    await loadOrders();
  });
}

async function completeOrder(id, btn) {
  return withBusy(btn, "Menyelesaikan…", async () => {
    const { error } = await supabase.rpc("complete_order", { p_order_id: id });
    if (error) return toast(error.message);
    toast("Pesanan ditandai selesai.");
    await loadOrders();
  });
}

async function cancelOrder(id, btn) {
  if (!confirm("Batalkan pesanan ini?")) return;
  return withBusy(btn, "Membatalkan…", async () => {
    const { data, error } = await supabase.rpc("cancel_order", { p_order_id: id });
    if (error) return toast(error.message);
    if (data && data.ok === false) return toast(data.error || "Pesanan tidak bisa dibatalkan.");
    toast("Pesanan dibatalkan.");
    await loadOrders();
  });
}

async function findOrder() {
  const input = $("#order-find");
  const msg = $("#order-find-message");
  msg.textContent = "";
  const digits = String(input.value || "").replace(/\D/g, "").slice(-3);
  if (!digits) { msg.textContent = "Masukkan ID, contoh JM-001."; return; }
  const code = `JM-${digits.padStart(3, "0")}`;
  const { data, error } = await supabase
    .from("orders")
    .select("*,order_items(*)")
    .eq("order_code", code)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) { msg.textContent = error.message; return; }
  if (!data) { msg.textContent = `Pesanan ${code} tidak ditemukan.`; return; }
  input.value = "";
  if (data.status === "pending" && data.payment_status === "pending_review") {
    if (confirm(`${code} — ${data.customer_name} · ${rupiah(data.total)}\nKonfirmasi pesanan dan cetak struk?`)) {
      await confirmOrder(data.id);
      return;
    }
  }
  renderWatchCard(data, msg);
}

function renderWatchCard(o, msg) {
  msg.textContent = "";
  $("#orders-list").innerHTML = `<div class="cashier-focus">${orderCard(o)}<button type="button" class="action-button" id="clear-find">← Kembali ke daftar</button></div>`;
  const root = $("#orders-list");
  root.querySelectorAll("[data-confirm]").forEach(b => b.onclick = () => confirmOrder(b.dataset.confirm, b));
  root.querySelectorAll("[data-cancel]").forEach(b => b.onclick = () => cancelOrder(b.dataset.cancel, b));
  root.querySelectorAll("[data-complete]").forEach(b => b.onclick = () => completeOrder(b.dataset.complete, b));
  root.querySelectorAll("[data-reprint]").forEach(b => b.onclick = () => printReceipt(o, "reprint"));
  hydrateProofs();
  $("#clear-find").onclick = () => {
    state.orders = state.orders.map(x => x.id === o.id ? { ...x, ...o } : x);
    loadOrders();
  };
}

/* ------------------------------------------------------------- struk */
/* Pengaturan nota (dari restaurant_settings) */
const receiptCfg = () => {
  const s = state.settings || {};
  return {
    paper: s.receipt_paper === "80" ? "80" : "58",
    font: ["small", "normal", "large"].includes(s.receipt_font_size) ? s.receipt_font_size : "normal",
    showLogo: s.receipt_show_logo !== false,
    showAddress: s.receipt_show_address !== false,
    footer: String(s.receipt_footer_text || "").trim(),
    name: String(s.name || "Jari Manis").trim() || "Jari Manis",
    tagline: String(s.tagline || "Coffee & Food").trim(),
    address: String(s.address || "").trim(),
    logo: s.logo_path ? supabase.storage.from("menu-images").getPublicUrl(s.logo_path).data.publicUrl : ""
  };
};

function receiptHtml(o, copy, cfg) {
  const isKitchen = copy === "kitchen";
  // Order dari Realtime/daftar memakai order_items; hasil RPC confirm_order memakai items.
  const items = Array.isArray(o.items) ? o.items : (Array.isArray(o.order_items) ? o.order_items : []);
  const itemsHtml = items.map(i => `<tr><td>${i.qty}× ${escapeHtml(i.product_name)}</td>${isKitchen ? "" : `<td class="r">${rupiah(i.line_total)}</td>`}</tr>`).join("");
  const logo = cfg.showLogo ? (cfg.logo ? `<img class="r-logo-img" src="${escapeHtml(cfg.logo)}" alt="">` : `<div class="r-logo">${escapeHtml(cfg.name.split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase())}</div>`) : "";
  const thanks = isKitchen ? "Mohon siapkan pesanan ini. Terima kasih!" : "Tunjukkan ID ini ke kasir. Terima kasih & selamat menikmati!";
  return `<div class="r-copy ${isKitchen ? "r-kitchen" : "r-customer"} r-paper-${cfg.paper} r-font-${cfg.font}">
    <div class="r-copy-tag">${isKitchen ? "SALINAN DAPUR" : "SALINAN PELANGGAN"}</div>
    ${cfg.showLogo || cfg.tagline ? `<div class="r-brand">${logo}<div><strong>${escapeHtml(cfg.name)}</strong>${cfg.tagline ? `<span>${escapeHtml(cfg.tagline)}</span>` : ""}</div></div>` : ""}
    ${cfg.showAddress && cfg.address ? `<div class="r-address">${escapeHtml(cfg.address)}</div>` : ""}
    <h1>${isKitchen ? "TIKET DAPUR" : "STRUK PESANAN"}</h1>
    <div class="r-code">${escapeHtml(o.order_code)}</div>
    <div class="r-row"><span>Nama</span><b>${escapeHtml(o.customer_name)}</b></div>
    <div class="r-row"><span>Layanan</span><b>${serviceLabel(o.service_type)}${o.table_number ? ` · Meja ${escapeHtml(o.table_number)}` : ""}</b></div>
    <div class="r-row"><span>Waktu</span><b>${fmtDateTime(o.confirmed_at || o.created_at)}</b></div>
    <div class="r-row"><span>Pembayaran</span><b>${paymentLabel(o.payment_method)} · ${o.payment_status === "paid" ? "LUNAS" : "BELUM DIBAYAR"}</b></div>
    <table class="r-items"><thead><tr><th>Item</th>${isKitchen ? "" : "<th class=\"r\">Harga</th>"}</tr></thead><tbody>${itemsHtml}</tbody></table>
    ${o.notes ? `<div class="r-notes"><b>CATATAN:</b> ${escapeHtml(o.notes)}</div>` : ""}
    ${isKitchen ? "" : `<div class="r-total"><span>TOTAL</span><b>${rupiah(o.total)}</b></div>`}
    ${cfg.footer ? `<p class="r-footer">${escapeHtml(cfg.footer)}</p>` : ""}
    <p class="r-thanks">${thanks}</p>
  </div>`;
}

function closePreview() {
  const el = $("#print-preview");
  if (el) el.remove();
}

/*
 * Struk dicetak 2 rangkap: salinan pelanggan (harga) + salinan dapur (tanpa harga, huruf besar).
 * Alur: isi #print-area (hanya tampil saat @media print) -> pratinjau layar -> window.print().
 * di halaman cetak setiap salinan berada di halaman terpisah (page-break).
 */
function printReceipt(o, mode) {
  const area = $("#print-area");
  if (!area) return;
  if (mode === "reprint" && !(o.items?.length || o.order_items?.length)) {
    toast("Data struk tidak lengkap.");
    return;
  }
  const cfg = receiptCfg();
  const html = receiptHtml(o, "customer", cfg) + receiptHtml(o, "kitchen", cfg);
  area.innerHTML = html;
  // Ukuran kertas nota (58mm / 80mm) lewat variabel CSS @page.
  area.style.setProperty("--receipt-paper", cfg.paper + "mm");
  closePreview();
  const preview = document.createElement("div");
  preview.id = "print-preview";
  preview.style.setProperty("--receipt-paper", cfg.paper + "mm");
  preview.innerHTML = `<div class="print-preview-actions"><button type="button" id="pp-print">🖨 Cetak (2 rangkap)</button><small>${cfg.paper}mm · pelanggan + dapur</small><button type="button" id="pp-close">Tutup</button></div><div class="print-preview-box">${html}</div>`;
  document.body.appendChild(preview);
  const doPrint = () => {
    const cleanup = () => {
      window.removeEventListener("afterprint", cleanup);
      area.innerHTML = "";
      closePreview();
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
    setTimeout(() => { if (!document.querySelector("#print-preview")) return; area.innerHTML = ""; closePreview(); }, 20000);
  };
  preview.querySelector("#pp-print").onclick = doPrint;
  preview.querySelector("#pp-close").onclick = () => { area.innerHTML = ""; closePreview(); };
  // Langsung buka dialog cetak setelah pratinjau tampil sesaat.
  setTimeout(doPrint, 350);
}

/* --------------------------------------------------------------- init */
async function loadReceiptSettings() {
  const { data } = await supabase.from("restaurant_settings").select("*").eq("id", 1).maybeSingle();
  if (data) state.settings = data;
}

async function boot() {
  if (!configured || /(^|\/)login(\.html)?$/.test(location.pathname)) return;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const { data: profile } = await supabase.from("admin_profiles").select("role,is_active").eq("id", session.user.id).single();
  if (!profile?.is_active) return;
  state.profile = profile;

  subscribeRealtime();
  loadOrders();
  loadReceiptSettings();
  // Pengaturan nota (kertas/huruf/logo/alamat/footer) ikut berubah bila diubah di Pengaturan.
  window.addEventListener("hashchange", () => { if (location.hash === "#orders") loadReceiptSettings(); });
  document.querySelector('.side-link[data-view="orders"]')?.addEventListener("click", () => loadReceiptSettings());

  $("#orders-refresh")?.addEventListener("click", loadOrders);
  $("#order-find-btn")?.addEventListener("click", findOrder);
  $("#order-find")?.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); findOrder(); } });
  // Pencarian riwayat: ID/nama + filter tanggal (hari-bulan-tahun).
  $("#history-search")?.addEventListener("input", onHistoryFilterChange);
  $("#history-search")?.addEventListener("search", onHistoryFilterChange);
  $("#history-date")?.addEventListener("change", onHistoryFilterChange);
  $("#history-reset")?.addEventListener("click", () => {
    const s = $("#history-search"); if (s) s.value = "";
    const d = $("#history-date"); if (d) d.value = "";
    state.history.query = "";
    state.history.date = "";
    state.history.openDays = new Set([witaDateStr()]);
    if (state.tab === "history") renderList();
  });
  document.querySelectorAll(".cashier-tab").forEach(t => t.onclick = () => {
    state.tab = t.dataset.tab;
    document.querySelectorAll(".cashier-tab").forEach(x => x.classList.toggle("active", x === t));
    const isReport = state.tab === "report";
    $("#orders-list")?.classList.toggle("hidden", isReport);
    if (isReport) openReportPanel(); else { closeReportPanel(); renderList(); }
  });
  initReport();
  // muat ulang ketika membuka menu Kasir
  window.addEventListener("hashchange", () => { if (location.hash === "#orders") loadOrders(); });
  document.querySelector('.side-link[data-view="orders"]')?.addEventListener("click", () => loadOrders());
  setInterval(() => { if (location.hash === "#orders" || location.hash === "") tickTimers(); }, 1000);
  // refresh senyap tiap 15 detik saat halaman kasir dibuka
  setInterval(() => { if (location.hash === "#orders") loadOrders(); }, 15000);
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();

// Dipakai modul Kasir Order (js/admin/cashier-order.js) agar struk 2 rangkap memakai pengaturan yang sama.
export { loadReceiptSettings, printReceipt };
