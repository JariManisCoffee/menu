// Jari Manis â€” keranjang, checkout, status pesanan, dan pembayaran (QRIS / transfer / cash).
import { supabase } from "../supabase.js";
import { rupiah, escapeHtml } from "../shared/utils.js";

const CART_KEY = "jm_cart_v1";
const ORDER_KEY = "jm_order_id_v1";
const DELIVERY = "https://vywcggbmkxrfhfgxdmml.supabase.co/storage/v1/object/public/menu-images/";
const PAYMENT_BUCKET = "payment-proofs";

const q = s => document.querySelector(s);
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};

const state = {
  products: [],
  settings: {},
  cart: loadCart(),
  order: null,
  view: "cart",
  polling: null,
  submitting: false,
  refreshing: false,
  proofPath: null,
  onVisible: null,
  forceClosed: false
};

const ui = {
  fab: q("#cart-fab"),
  fabCount: q("#cart-fab-count"),
  sheet: q("#cart-sheet"),
  sheetPanel: q("#cart-panel"),
  body: q("#cart-body"),
  footer: q("#cart-footer"),
  total: q("#cart-total"),
  close: q("#cart-close"),
  heading: q("#cart-title"),
  subheading: q("#cart-subtitle")
};

/* ---------------------------------------------------------------- utils */
function loadCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter(x => x && x.id && Number(x.qty) > 0) : [];
  } catch { return []; }
}
function saveCart() {
  try { localStorage.setItem(CART_KEY, JSON.stringify(state.cart)); } catch { /* ignore */ }
}
function rememberOrder(id) {
  try { id ? localStorage.setItem(ORDER_KEY, id) : localStorage.removeItem(ORDER_KEY); } catch { /* ignore */ }
}
function rememberedOrder() {
  try { return localStorage.getItem(ORDER_KEY); } catch { return null; }
}

export const countItems = () => state.cart.reduce((n, i) => n + Number(i.qty || 0), 0);
const cartTotal = () => state.cart.reduce((n, i) => n + Number(i.price || 0) * Number(i.qty || 0), 0);
const cartQty = id => state.cart.find(i => i.id === id)?.qty || 0;

const paymentLabel = m => ({ qris: "QRIS", bank_transfer: "Transfer Bank", cash: "Tunai (bayar di kasir)" }[m] || m);
const serviceLabel = s => (s === "take_away" ? "Take away" : "Dine-in");
const fmtDateTime = v => v ? new Date(v).toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "â€”";

/* ------------------------------------------------------- jam buka order */
// Semua jam disimpan & dibandingkan dalam WITA (UTC+8, tanpa DST).
const WITA_OFFSET_MS = 8 * 3600 * 1000;
const TIME_RE = /^(\d{1,2}):(\d{2})/;
function toMinutes(value) {
  const m = TIME_RE.exec(String(value || ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
function nowWitaMinutes(date = new Date()) {
  const w = new Date(date.getTime() + WITA_OFFSET_MS);
  return w.getUTCHours() * 60 + w.getUTCMinutes();
}
const fmtClock = mins => `${String(Math.floor(mins / 60) % 24).padStart(2, "0")}.${String(mins % 60).padStart(2, "0")}`;

/** Status jam pesanan saat ini berdasarkan Pengaturan. */
export function orderHours() {
  const s = state.settings || {};
  const enabled = Boolean(s.order_hours_enabled);
  const openM = toMinutes(s.order_open_time || "08:00");
  const closeM = toMinutes(s.order_close_time || "22:00");
  const nowM = nowWitaMinutes();
  let open = true;
  if (enabled && openM !== null && closeM !== null) {
    open = openM <= closeM ? (nowM >= openM && nowM < closeM) : (nowM >= openM || nowM < closeM); // dukung jam lewat tengah malam
  }
  if (state.forceClosed) open = false;
  let message = "";
  if (!state.settings.orders_enabled) message = "Pesanan online sedang tidak aktif. Silakan pesan langsung ke kasir.";
  else if (!open) message = `Close order - pesanan online tutup. Buka lagi pukul ${fmtClock(openM)} WITA.`;
  return { enabled, open: open && Boolean(state.settings.orders_enabled), message, openM, closeM, nowM };
}
export const canOrder = () => orderHours().open;

/* ------------------------------------------------------------ cart API */
export function addToCart(product) {
  if (!product?.id) return;
  if (!canOrder()) {
    toastLine(orderHours().message);
    // Pemilik keranjang lama tetap bisa melihat keranjangnya (tidak bisa checkout).
    if (countItems()) openSheet("cart");
    return;
  }
  const found = state.cart.find(i => i.id === product.id);
  if (found) found.qty = Math.min(99, Number(found.qty) + 1);
  else state.cart.push({ id: product.id, name: product.name, price: Number(product.price) || 0, qty: 1, image: product.image || "" });
  saveCart();
  renderFab(true);
  bumpFab();
  toastLine(`${product.name} ditambahkan ke pesanan`);
  if (state.view === "cart") renderPanel();
}

export function setProducts(list) {
  state.products = Array.isArray(list) ? list : [];
  syncCartAvailability();
  renderFab();
  if (ui.sheet && !ui.sheet.classList.contains("hidden") && state.view === "cart") renderPanel();
}

export function setSettings(settings) {
  state.settings = settings || {};
  state.forceClosed = false;
  window.JM_ORDER_ENABLED = Boolean(state.settings.orders_enabled);
  updateFab();
}

function syncCartAvailability() {
  if (!state.products.length || !state.cart.length) return;
  const before = state.cart.length;
  const byId = new Map(state.products.map(p => [p.id, p]));
  state.cart = state.cart.filter(item => {
    const p = byId.get(item.id);
    if (!p || !p.is_available) return false;
    item.name = p.name;
    item.price = Number(p.price) || 0;
    if (p.image_url) item.image = p.image_url;
    return true;
  });
  if (state.cart.length !== before) saveCart();
  renderFab();
}

/* ----------------------------------------------------------- cart UI */
function toastLine(text) {
  let host = q("#jm-toast");
  if (!host) {
    host = el("div", "jm-toast", "");
    host.id = "jm-toast";
    document.body.appendChild(host);
  }
  const line = el("div", "jm-toast-line", `${escapeHtml(text)}`);
  host.appendChild(line);
  requestAnimationFrame(() => line.classList.add("show"));
  setTimeout(() => {
    line.classList.remove("show");
    setTimeout(() => line.remove(), 350);
  }, 2200);
}

function bumpFab() {
  if (!ui.fab) return;
  ui.fab.classList.remove("bump");
  void ui.fab.offsetWidth;
  ui.fab.classList.add("bump");
}

export function updateFab() {
  if (!ui.fab) return;
  const hours = orderHours();
  const show = Boolean(state.settings.orders_enabled) || countItems();
  ui.fab.classList.toggle("hidden", !show);
  ui.fab.classList.toggle("is-closed", !hours.open);
  renderFab(true);
}

function renderFab(animate) {
  if (!ui.fab) return;
  const count = countItems();
  const total = cartTotal();
  const badge = q("#cart-fab-order");
  const activeOrder = state.order && ["pending", "confirmed"].includes(state.order.status) ? state.order.order_code : "";
  ui.fab.classList.toggle("has-items", count > 0);
  ui.fabCount.textContent = String(count);
  ui.fabCount.classList.toggle("hidden", count === 0);
  const closed = !orderHours().open && state.settings.orders_enabled;
  ui.fab.querySelector("#cart-fab-total").textContent = count ? rupiah(total) : (closed ? "Close order" : "Pesan sekarang");
  ui.fab.querySelector("#cart-fab-label").textContent = count ? `${count} item` : "";
  ui.fab.setAttribute("aria-label", closed && !count ? "Pesanan online tutup (close order)" : "Buka keranjang pesanan");
  if (badge) {
    badge.textContent = activeOrder ? `ID ${activeOrder}` : "";
    badge.classList.toggle("hidden", !activeOrder || count > 0);
  }
  if (!count && !state.settings.orders_enabled) ui.fab.classList.add("hidden");
  if (animate && count > 0) ui.fab.classList.add("glow");
  setTimeout(() => ui.fab?.classList.remove("glow"), 700);
}

function itemRow(item, editable = true) {
  const img = item.image || "assets/images/food-placeholder.svg";
  if (!editable) {
    return `<li class="co-item" data-id="${escapeHtml(item.id)}">
      <div class="co-item-main"><b>${escapeHtml(item.name)}</b></div>
      <span class="co-line">${item.qty}Ã—</span><span class="co-line">${rupiah(Number(item.price) * Number(item.qty))}</span>
    </li>`;
  }
  return `<li class="co-item" data-id="${escapeHtml(item.id)}">
    <img src="${escapeHtml(img)}" alt="" onerror="this.src='assets/images/food-placeholder.svg'">
    <div class="co-item-main"><b>${escapeHtml(item.name)}</b><small>${rupiah(item.price)}</small></div>
    <div class="co-qty"><button type="button" data-act="minus" aria-label="Kurangi ${escapeHtml(item.name)}">âˆ’</button><span>${item.qty}</span><button type="button" data-act="plus" aria-label="Tambah ${escapeHtml(item.name)}">ï¼‹</button></div><span class="co-line">${rupiah(Number(item.price) * Number(item.qty))}</span>
  </li>`;
}

function closedNoticeHtml(hours) {
  const sub = state.settings.orders_enabled
    ? `Pesanan online tutup. Buka lagi pukul <b>${fmtClock(hours.openM)} WITA</b>.`
    : "Silakan pesan langsung kepada kasir kami.";
  return `<div class="co-closed" role="status"><span class="co-closed-icon">â°</span><b>Close order</b><p>${sub}</p><small>Jam pesanan: ${fmtClock(hours.openM)} â€“ ${fmtClock(hours.closeM)} WITA</small></div>`;
}

function renderPanel() {
  if (!ui.sheet) return;
  const hours = orderHours();
  const enabled = hours.open;
  ui.heading.textContent = state.view === "cart" ? "Pesananmu" : (state.view === "checkout" ? "Detail pesanan" : "Status pesanan");
  if (state.view === "cart") {
    ui.subheading.textContent = state.cart.length ? `${countItems()} item Â· ${rupiah(cartTotal())}` : "Keranjang masih kosong";
    ui.body.innerHTML = `${!enabled ? closedNoticeHtml(hours) : ""}${state.cart.length
      ? `<ul class="co-items ${enabled ? "" : "locked"}">${state.cart.map(i => itemRow(i, true)).join("")}</ul>`
      : `<div class="co-empty"><span>â˜•</span><p>${enabled ? "Belum ada item di keranjang.<br>Tutup panel ini dan pilih menu favoritmu." : "Keranjang masih kosong.<br>Pesanan bisa dibuat lagi saat jam buka."}</p><button type="button" class="co-link" id="go-menu">Lihat menu</button></div>`}`;
    ui.footer.innerHTML = state.cart.length
      ? `<div class="co-total"><span>Total</span><b>${rupiah(cartTotal())}</b></div>
         <button type="button" class="co-primary" id="co-checkout" ${enabled ? "" : "disabled"}>${enabled ? "Lanjut pesan" : "Close order â€” belum bisa pesan"}</button>
         ${enabled ? "" : '<p class="co-note">Keranjangmu tetap tersimpan. Selesaikan pesanan saat jam buka.</p>'}`
      : "";
    ui.body.querySelectorAll(".co-item").forEach(row => {
      row.querySelectorAll("[data-act]").forEach(btn => btn.onclick = () => {
        const item = state.cart.find(i => i.id === row.dataset.id);
        if (!item) return;
        if (btn.dataset.act === "plus" && !canOrder()) { toastLine(hours.message); return; }
        item.qty = btn.dataset.act === "plus" ? Math.min(99, item.qty + 1) : item.qty - 1;
        if (item.qty <= 0) state.cart = state.cart.filter(i => i !== item);
        saveCart();
        renderFab();
        renderPanel();
      });
    });
    const goMenu = q("#go-menu");
    if (goMenu) goMenu.onclick = closeSheet;
    const checkout = q("#co-checkout");
    if (checkout) checkout.onclick = () => { if (!canOrder()) { toastLine(orderHours().message); renderPanel(); return; } state.view = "checkout"; renderPanel(); };
    return;
  }
  if (state.view === "checkout") {
    ui.subheading.textContent = `${countItems()} item Â· ${rupiah(cartTotal())}`;
    ui.footer.innerHTML = "";
    if (!enabled) {
      ui.body.innerHTML = `${closedNoticeHtml(hours)}<button type="button" class="co-primary" id="co-back-cart">â† Kembali ke keranjang</button>`;
      const back = q("#co-back-cart");
      if (back) back.onclick = () => { state.view = "cart"; renderPanel(); };
      return;
    }
    const s = state.settings;
    const methods = [];
    if (s.payment_qris_enabled) methods.push(["qris", "QRIS", "Scan & bayar dengan e-wallet / m-banking"]);
    if (s.payment_transfer_enabled) methods.push(["bank_transfer", "Transfer Bank", "Transfer ke rekening Jari Manis"]);
    if (s.payment_cash_enabled) methods.push(["cash", "Tunai", "Bayar ke kasir saat konfirmasi"]);
    const banks = String(s.bank_accounts || "").split("\n").map(x => x.trim()).filter(Boolean);
    ui.body.innerHTML = `<form id="co-form" class="co-form" novalidate>
      <label class="co-field">Nama pemesan<input name="customer_name" maxlength="60" required placeholder="Nama kamu" autocomplete="name"></label>
      <fieldset class="co-field"><legend>Jenis layanan</legend><div class="co-segment">
        <label><input type="radio" name="service_type" value="dine_in" checked><span>Dine-in</span></label>
        <label><input type="radio" name="service_type" value="take_away"><span>Take away</span></label>
      </div></fieldset>
      <label class="co-field" id="co-table-field">Nomor meja<input name="table_number" maxlength="10" inputmode="numeric" placeholder="Contoh: 12" required></label>
      <label class="co-field">Catatan (opsional)<textarea name="notes" maxlength="300" rows="2" placeholder="Contoh: tanpa sambal, es sedikit"></textarea></label>
      <fieldset class="co-field"><legend>Pembayaran</legend>
        <div class="co-pay-options">${methods.map(([v, t, d]) => `<label class="co-pay"><input type="radio" name="payment_method" value="${v}" ${methods.length === 1 ? "checked" : ""}><span><b>${t}</b><small>${d}</small></span></label>`).join("") || '<p class="co-note">Belum ada metode pembayaran yang aktif. Silakan bayar di kasir.</p>'}</div>
        <div class="co-rek-box hidden" id="co-rek-box">
          <span class="co-rek-title">Transfer ke rekening berikut, lalu unggah bukti pembayaran</span>
          ${banks.length ? `<ul class="co-rek">${banks.map(b => bankRowHtml(b)).join("")}</ul>` : '<p class="co-note co-note-left">Rekening tujuan tersedia dari kasir kami.</p>'}
        </div>
      </fieldset>
      <div class="co-total"><span>Total</span><b>${rupiah(cartTotal())}</b></div>
      <button type="submit" class="co-primary" ${methods.length ? "" : "disabled"}>Buat pesanan</button>
      <p class="co-note" id="co-error" role="alert"></p>
    </form>`;
    ui.body.querySelectorAll('input[name="service_type"]').forEach(r => r.onchange = () => {
      const dine = ui.body.querySelector('input[name="service_type"]:checked')?.value === "dine_in";
      q("#co-table-field").classList.toggle("hidden", !dine);
      q('#co-form [name="table_number"]').required = dine;
    });
    // Rekening hanya tampil bila pelanggan memilih "Transfer Bank".
    const syncRekening = () => {
      const method = ui.body.querySelector('input[name="payment_method"]:checked')?.value || "";
      q("#co-rek-box")?.classList.toggle("hidden", method !== "bank_transfer");
    };
    ui.body.querySelectorAll('input[name="payment_method"]').forEach(r => r.onchange = syncRekening);
    syncRekening();
    bindBankCopy(ui.body);
    const form = q("#co-form");
    form.onsubmit = e => {
      e.preventDefault();
      const f = new FormData(form);
      submitOrder({
        name: String(f.get("customer_name") || "").trim(),
        service: f.get("service_type") || "dine_in",
        table: String(f.get("table_number") || "").trim(),
        notes: String(f.get("notes") || "").trim(),
        payment: f.get("payment_method") || ""
      });
    };
    return;
  }
  // status / payment view
  if (state.order) renderOrderView();
}

async function submitOrder(payload) {
  if (state.submitting) return;
  const errorEl = q("#co-error");
  if (!payload.name) return showError(errorEl, "Nama pemesan wajib diisi.");
  if (payload.service === "dine_in" && !payload.table) return showError(errorEl, "Nomor meja wajib diisi.");
  if (!payload.payment) return showError(errorEl, "Pilih metode pembayaran.");
  if (!canOrder()) { showError(errorEl, orderHours().message); renderPanel(); return; }
  state.submitting = true;
  const btn = q(".co-primary");
  if (btn) { btn.disabled = true; btn.textContent = "Membuat pesananâ€¦"; }
  try {
    const { data, error } = await supabase.rpc("create_order", {
      p_customer_name: payload.name,
      p_service_type: payload.service,
      p_table_number: payload.service === "dine_in" ? payload.table : null,
      p_notes: payload.notes || null,
      p_payment_method: payload.payment,
      p_items: state.cart.map(i => ({ product_id: i.id, qty: Number(i.qty) }))
    });
    if (error) throw new Error(error.message || "Pesanan gagal dibuat.");
    state.order = typeof data === "string" ? JSON.parse(data) : data;
    rememberOrder(state.order.id);
    state.cart = [];
    saveCart();
    state.view = "status";
    renderPanel();
    startPolling();
    refreshOrder();
  } catch (err) {
    const msg = String(err.message || "Pesanan gagal dibuat.");
    if (msg.startsWith("CLOSE_ORDER:")) {
      // Server menolak karena di luar jam buka â†’ tampilkan keterangan close order.
      // (Jam di perangkat mungkin berbeda; paksa state jadi tertutup sampai user memuat ulang.)
      state.forceClosed = true;
      state.view = "cart";
      renderPanel();
      const notice = ui.body.querySelector(".co-closed");
      if (notice) notice.classList.add("shake");
      return;
    }
    showError(errorEl, msg);
  } finally {
    state.submitting = false;
    if (btn) { btn.disabled = false; }
  }
}

function showError(node, msg) {
  if (!node) return toastLine(msg);
  node.textContent = msg;
  node.classList.add("show");
}

/* --------------------------------------------------------- order status */
function statusBlock() {
  const o = state.order;
  if (!o) return "";
  const remaining = Math.max(0, new Date(o.expires_at).getTime() - Date.now());
  const paid = o.payment_status === "paid" || o.payment_status === "pending_review" || o.status !== "pending";
  const steps = [
    { key: "created", label: "Pesanan dibuat", done: true },
    { key: "paid", label: o.payment_method === "cash" ? "Bayar di kasir" : "Pembayaran", done: paid, active: !paid },
    { key: "confirmed", label: "Dikonfirmasi kasir", done: ["confirmed", "completed"].includes(o.status), active: paid && o.status === "pending" },
    { key: "cooked", label: "Dapur menyiapkan", done: o.status === "completed", active: o.status === "confirmed" }
  ];
  return `<section class="co-ticket ${["confirmed", "completed"].includes(o.status) ? "is-paid" : ""}">
    <span class="co-ticket-label">${ticketLabelText(o)}</span>
    <div class="co-code">${escapeHtml(o.order_code)}</div>
    <b class="co-name">${escapeHtml(o.customer_name)}</b>
    <div class="co-ticket-meta"><span>${serviceLabel(o.service_type)}${o.table_number ? ` Â· Meja ${escapeHtml(o.table_number)}` : ""} Â· ${paymentLabel(o.payment_method)}</span></div>
    ${o.status === "pending" && !paid ? `<div class="co-timer" data-expires="${o.expires_at}"><span>Berlaku selama</span><b class="co-clock">${fmtTime(remaining)}</b></div>` : ""}
    ${["confirmed", "completed"].includes(o.status) ? `<div class="co-stamp">TERKONFIRMASI</div>` : ""}
    <ol class="co-steps">${steps.map(s => `<li class="${s.done ? "done" : ""} ${s.active ? "active" : ""}">${escapeHtml(s.label)}</li>`).join("")}</ol>
  </section>`;
}

function ticketLabelText(o) {
  if (!o) return "";
  if (o.status === "pending") {
    if (o.payment_status === "unpaid") return `Bayar dengan ${paymentLabel(o.payment_method)}`;
    return "Bukti pembayaran â€” tunjukkan ke kasir";
  }
  if (o.status === "confirmed") return "Pesanan dikonfirmasi";
  if (o.status === "completed") return "Selesai â€” selamat menikmati";
  if (o.status === "expired") return "Pesanan kedaluwarsa";
  if (o.status === "cancelled") return "Pesanan dibatalkan";
  return "Pesanan tidak aktif";
}

function fmtTime(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = String(Math.floor(total / 60)).padStart(2, "0");
  const s = String(total % 60).padStart(2, "0");
  return `${m}:${s}`;
}

/** Durasi timer pembayaran (menit) dari Pengaturan. */
export const paymentTimerMinutes = () => {
  const n = Number(state.settings?.payment_timer_minutes);
  return Number.isFinite(n) && n >= 5 ? Math.min(240, Math.round(n)) : 60;
};
const timerLabel = () => (paymentTimerMinutes() >= 60 && paymentTimerMinutes() % 60 === 0 ? `${paymentTimerMinutes() / 60} jam` : `${paymentTimerMinutes()} menit`);

/* --------------------------------------------- rekening transfer */
// Satu baris rekening: "BCA 1234567890 a.n. Jari Manis" â†’ bank, nomor, atas nama.
function parseBank(line) {
  const raw = String(line || "").trim();
  // "BCA 1234567890 a.n. Jari Manis" | "BRI 0987654321" | "a.n. Bank Mandiri 1122334455" | "Bank Mandiri 1122334455 (Jari Manis)"
  const m = /^(.*?)\s*(\d[\d\s.-]{4,}\d)\s*(.*)$/.exec(raw);
  if (!m) return { raw, bank: "", number: "", holder: "" };
  const holderRe = /^(?:a\.?\s*n\.?\s*|atas\s+nama\s+)/i;
  let bank = m[1].trim();
  let holder = (m[3] || "").trim();
  const atStart = holderRe.exec(bank);
  if (atStart) { holder = bank.slice(atStart[0].length).trim(); bank = ""; }
  else if (holderRe.test(holder)) holder = holder.replace(holderRe, "").trim();
  else holder = holder.replace(/^[()]+|[()]+$/g, "").trim();
  if (!bank) bank = "Rekening";
  return { raw, bank, number: m[2].replace(/\D/g, ""), holder };
}
function bankRowHtml(line) {
  const b = parseBank(line);
  if (!b.number) return `<li class="co-rek-row"><span class="co-rek-info"><span class="co-rek-bank">${escapeHtml(b.raw)}</span></span></li>`;
  const grouped = b.number.replace(/(\d{4})(?=\d)/g, "$1 ").trim();
  const holderText = b.holder ? `${/^a\.?n\.?/i.test(b.holder) ? "" : "a.n. "}${b.holder}` : "";
  return `<li class="co-rek-row">
    <span class="co-rek-info">
      <span class="co-rek-bank">${escapeHtml(b.bank || "Rekening")}</span>
      <b class="co-rek-num">${escapeHtml(grouped)}</b>
      ${holderText ? `<small class="co-rek-holder">${escapeHtml(holderText)}</small>` : ""}
    </span>
    <button type="button" class="co-rek-copy" data-copy="${escapeHtml(b.number)}" aria-label="Salin nomor rekening ${escapeHtml(b.bank || "")}">Salin</button>
  </li>`;
}
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* lanjut ke fallback */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:-1000px;left:-1000px;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch { return false; }
}
/** Pasang aksi tombol "Salin" pada semua [data-copy] di dalam container. */
function bindBankCopy(root) {
  if (!root) return;
  root.querySelectorAll("[data-copy]").forEach(btn => {
    btn.onclick = async () => {
      const ok = await copyText(btn.dataset.copy);
      const old = btn.dataset.label || btn.textContent;
      btn.dataset.label = old;
      btn.textContent = ok ? "Tersalin âœ“" : "Gagal menyalin";
      btn.classList.toggle("copied", ok);
      toastLine(ok ? `Nomor rekening ${btn.dataset.copy} disalin` : "Gagal menyalin nomor rekening");
      setTimeout(() => { btn.textContent = old; btn.classList.remove("copied"); }, 1800);
    };
  });
}

function paymentBlock() {
  const o = state.order;
  if (o.status !== "pending" || o.payment_status === "paid") return "";
  if (o.payment_method === "cash") {
    return `<div class="co-pay-block"><h4>Bayar tunai di kasir</h4><p>Tunjukkan <b>ID ${escapeHtml(o.order_code)}</b> ke kasir, bayar <b>${rupiah(o.total)}</b>, lalu kasir akan mengonfirmasi pesananmu dan mencetak struk.</p><p class="co-note co-note-left">Selesaikan dalam <b>${timerLabel()}</b> sebelum ID kedaluwarsa.</p></div>`;
  }
  const awaiting = o.payment_status === "pending_review";
  const qrisPath = state.settings.qris_image_path;
  const qrisSrc = qrisPath ? (qrisPath.startsWith("qr/") ? DELIVERY + qrisPath : supabase.storage.from("menu-images").getPublicUrl(qrisPath).data.publicUrl) : "";
  const banks = String(state.settings.bank_accounts || "").split("\n").map(x => x.trim()).filter(Boolean);
  const proofHtml = awaiting
    ? `<div class="co-proof-done"><b>Bukti pembayaran terkirim âœ“</b><p>Menunggu verifikasi kasir. Tunjukkan ID <b>${escapeHtml(o.order_code)}</b> ke kasir.</p><button type="button" class="co-link" id="co-reupload">Ganti bukti pembayaran</button></div>`
    : `<form id="co-proof-form" class="co-proof-form">
        <label class="co-upload"><input type="file" name="proof" accept="image/png,image/jpeg,image/webp" required><span>ðŸ“· Unggah bukti ${o.payment_method === "qris" ? "pembayaran QRIS" : "transfer"}</span></label>
        <button type="submit" class="co-primary">Kirim bukti pembayaran</button>
        <p class="co-note" id="co-proof-error" role="alert"></p>
        <p class="co-note co-note-left">Bayar &amp; kirim bukti dalam <b>${timerLabel()}</b>.</p>
      </form>`;
  return `<div class="co-pay-block">
    <h4>${o.payment_method === "qris" ? "Scan QRIS" : "Transfer bank"}</h4>
    ${o.payment_method === "qris" ? (qrisSrc ? `<img class="co-qris" src="${escapeHtml(qrisSrc)}" alt="QRIS Jari Manis">` : `<p>Minta QRIS kepada kasir kami, lalu unggah bukti pembayarannya.</p>`) : (banks.length ? `<ul class="co-rek">${banks.map(b => bankRowHtml(b)).join("")}</ul>` : "<p>Rekening tujuan tersedia dari kasir kami.</p>")}
    <p class="co-pay-amount">Nominal: <b>${rupiah(o.total)}</b></p>
    ${proofHtml}
  </div>`;
}

function renderOrderView() {
  const o = state.order;
  const itemsHtml = (o.items || []).map(i => itemRow({ id: i.product_name, name: i.product_name, price: i.unit_price, qty: i.qty, image: "" }, false)).join("");
  ui.subheading.textContent = state.order.payment_status === "paid" || state.order.status !== "pending" ? "Tunjukkan bukti ini ke kasir" : "Selesaikan pembayaran";
  ui.body.innerHTML = `${statusBlock()}
    ${paymentBlock()}
    <section class="co-order-items"><h4>Rincian pesanan</h4><ul class="co-items readonly">${itemsHtml}</ul>
      <div class="co-total"><span>Total</span><b>${rupiah(o.total)}</b></div>
      <p class="co-note">Dibuat ${fmtDateTime(o.created_at)}</p>
    </section>`;
  ui.footer.innerHTML = `<button type="button" class="co-secondary" id="co-new">Pesan lagi</button><button type="button" class="co-secondary ghost" id="co-close">Tutup</button>`;


  const form = q("#co-proof-form");
  if (form) form.onsubmit = e => { e.preventDefault(); uploadProof(); };
  const reupload = q("#co-reupload");
  if (reupload) reupload.onclick = () => {
    const f = q(".co-proof-done");
    if (f) f.innerHTML = `<form id="co-proof-form" class="co-proof-form"><label class="co-upload"><input type="file" name="proof" accept="image/png,image/jpeg,image/webp" required><span>ðŸ“· Unggah bukti pembayaran baru</span></label><button type="submit" class="co-primary">Kirim bukti pembayaran</button><p class="co-note" id="co-proof-error" role="alert"></p></form>`;
    const f2 = q("#co-proof-form");
    if (f2) f2.onsubmit = ev => { ev.preventDefault(); uploadProof(); };
  };
  bindBankCopy(ui.body);
  q("#co-new") && (q("#co-new").onclick = () => {
    clearOrder();
    state.view = "cart";
    renderPanel();
  });
  q("#co-close") && (q("#co-close").onclick = closeSheet);
  tickTimer();
}

async function uploadProof() {
  const form = q("#co-proof-form");
  const input = form?.querySelector('input[type="file"]');
  const errorEl = q("#co-proof-error");
  const file = input?.files?.[0];
  if (!file) return showError(errorEl, "Pilih foto bukti pembayaran.");
  if (file.size > 5 * 1024 * 1024) return showError(errorEl, "Ukuran foto maksimal 5 MB.");
  const btn = form.querySelector("button[type=submit]");
  btn.disabled = true;
  btn.textContent = "Mengunggahâ€¦";
  try {
    const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
    const path = `${state.order.id}/${crypto.randomUUID()}.${ext}`;
    const { error: upErr } = await supabase.storage.from(PAYMENT_BUCKET).upload(path, file, { contentType: file.type || "image/jpeg", upsert: false });
    if (upErr) throw new Error(upErr.message);
    const previous = state.proofPath;
    const { data, error } = await supabase.rpc("submit_order_payment", { p_order_id: state.order.id, p_proof_path: path });
    if (error) throw new Error(error.message);
    if (previous && previous !== path) supabase.storage.from(PAYMENT_BUCKET).remove([previous]).catch(() => {});
    state.proofPath = path;
    state.order = { ...state.order, ...(typeof data === "string" ? JSON.parse(data) : data), has_proof: true };
    renderPanel();
    toastLine("Bukti pembayaran terkirim. Tunjukkan ID ke kasir.");
  } catch (err) {
    showError(errorEl, err.message || "Gagal mengunggah bukti pembayaran.");
    btn.disabled = false;
    btn.textContent = "Kirim bukti pembayaran";
  }
}

async function refreshOrder(silent = false) {
  if (!state.order?.id || state.refreshing) return;
  state.refreshing = true;
  let result;
  try {
    result = await supabase.rpc("get_order", { p_order_id: state.order.id });
  } catch (err) {
    result = { error: err };
  } finally {
    state.refreshing = false;
  }
  const data = result?.data, error = result?.error;
  if (error) { if (!silent) console.warn("get_order:", error.message); return; }
  if (!data) return;
  const next = typeof data === "string" ? JSON.parse(data) : data;
  const prevStatus = state.order.status;
  const changed = next.status !== state.order.status || next.payment_status !== state.order.payment_status;
  const itemsFilled = !(state.order.items?.length) && Boolean(next.items?.length);
  // Gabungkan tanpa menimpa field lama yang tidak dikirim server (mis. order.items).
  state.order = { ...state.order, ...next, items: next.items?.length ? next.items : state.order.items };
  if (changed) {
    renderFab();
    // Perubahan status selalu menggambar ulang tiket (termasuk saat panel sedang tertutup).
    if (state.view === "status") renderPanel();
    if (state.view === "status" && ui.sheet && !ui.sheet.classList.contains("hidden")) {
      if (next.status === "confirmed") toastLine("Pesananmu terkonfirmasi kasir. Dapur mulai menyiapkan! ðŸ³");
      if (next.status === "completed") toastLine("Selamat menikmati! Terima kasih sudah pesan di Jari Manis.");
      if (next.status === "cancelled") toastLine("Pesanan dibatalkan. Silakan hubungi kasir.");
      if (next.status === "expired") toastLine("Pesanan kedaluwarsa. Silakan buat pesanan baru.");
    }
  } else if (state.view === "status" && ui.sheet && !ui.sheet.classList.contains("hidden")) {
    // Rincian item baru tersedia setelah get_order pertama (create_order belum mengembalikan items).
    if (itemsFilled) renderPanel(); else tickTimer();
  }
  if (prevStatus === "pending" && next.status !== "pending") stopPolling();
}

function startPolling() {
  stopPolling();
  state.polling = setInterval(() => refreshOrder(true), 8000);
  // Jangan biarkan browser menunda timer di latar belakang: cek juga saat tab kembali aktif.
  if (!state.onVisible) {
    state.onVisible = () => { if (document.visibilityState === "visible") refreshOrder(true); };
    document.addEventListener("visibilitychange", state.onVisible);
  }
}
function stopPolling() {
  if (state.polling) clearInterval(state.polling);
  state.polling = null;
}

function clearOrder() {
  stopPolling();
  state.order = null;
  rememberOrder(null);
}

/* ------------------------------------------------------------- sheet UI */
function openSheet(view = state.view) {
  if (!ui.sheet) return;
  state.view = view;
  ui.sheet.classList.remove("hidden");
  document.body.classList.add("sheet-open");
  requestAnimationFrame(() => ui.sheet.classList.add("open"));
  if (view === "status" && !state.order) {
    const id = rememberedOrder();
    if (id) {
      supabase.rpc("get_order", { p_order_id: id }).then(({ data }) => {
        if (data) {
          state.order = typeof data === "string" ? JSON.parse(data) : data;
          renderPanel();
          if (state.order.status === "pending") startPolling();
        } else {
          rememberOrder(null);
          state.view = "cart";
          renderPanel();
        }
      });
    }
  }
  renderPanel();
  if (state.view === "status" && state.order) refreshOrder(true);
}

function closeSheet() {
  if (!ui.sheet) return;
  ui.sheet.classList.remove("open");
  document.body.classList.remove("sheet-open");
  setTimeout(() => ui.sheet.classList.add("hidden"), 320);
}

/* ---------------------------------------------------------------- init */
let lastTimerRefresh = 0;
let lastTickAt = 0;
function tickTimer() {
  const node = q(".co-timer");
  if (!node) return;
  const remaining = Math.max(0, new Date(node.dataset.expires).getTime() - Date.now());
  const clock = node.querySelector(".co-clock");
  if (clock) clock.textContent = remaining > 0 ? fmtTime(remaining) : "00:00";
  // Jangan berputar terus saat kedaluwarsa: cukup cek ulang ke server sesekali.
  if (remaining <= 0 && state.order?.status === "pending" && Date.now() - lastTimerRefresh > 20000) {
    lastTimerRefresh = Date.now();
    refreshOrder(true);
  }
  // Timer habis saat panel sedang ditutup â†’ tetap kedaluwarsakan (server juga menolak saat ditutup).
  if (remaining <= 0 && state.order?.status === "pending" && Date.now() - lastTickAt > 15000) {
    lastTickAt = Date.now();
    refreshOrder(true);
  }
}

export function initOrder() {
  if (!ui.fab || !ui.sheet) return;
  renderFab();
  ui.fab.onclick = () => {
    if (countItems()) openSheet("cart");
    else if (state.order && ["pending", "confirmed", "completed"].includes(state.order.status)) openSheet("status");
    else openSheet("cart");
  };
  ui.close.onclick = closeSheet;
  ui.sheet.querySelector(".co-backdrop").onclick = closeSheet;
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheet(); });
  window.addEventListener("storage", e => {
    if (e.key === CART_KEY) { state.cart = loadCart(); renderFab(); if (state.view === "cart") renderPanel(); }
  });
  setInterval(tickTimer, 1000);
  setInterval(() => {
    if (state.order?.status !== "pending") return;
    if (ui.sheet && !ui.sheet.classList.contains("hidden") && state.view === "status") refreshOrder(true);
  }, 5000);
  // Cek jam buka secara berkala supaya tombol & panel ikut berubah saat jam tutup/buka tiba.
  let lastOpen = null;
  setInterval(() => {
    const open = canOrder();
    if (lastOpen !== null && open !== lastOpen) {
      updateFab();
      if (ui.sheet && !ui.sheet.classList.contains("hidden") && ["cart", "checkout"].includes(state.view)) renderPanel();
    }
    lastOpen = open;
  }, 15000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { updateFab(); }
  });

  // Pulihkan pesanan aktif setelah refresh halaman.
  const id = rememberedOrder();
  if (id) {
    supabase.rpc("get_order", { p_order_id: id }).then(({ data }) => {
      if (!data) { rememberOrder(null); return; }
      state.order = typeof data === "string" ? JSON.parse(data) : data;
      if (state.order.status === "pending") startPolling();
      renderFab();
    });
  }
}
