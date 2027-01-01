// Jari Manis — Kasir Order: pesanan langsung di kasir (walk-in).
// Pesanan langsung terkonfirmasi + lunas lewat RPC admin create_cashier_order (Tunai / QRIS),
// tanpa dialog konfirmasi, lalu struk 2 rangkap langsung dicetak. Pesanan tetap masuk ke tab Kasir.
import { supabase, configured } from "../supabase.js";
import { rupiah, escapeHtml, toast } from "../shared/utils.js";
// URL harus sama persis dengan tag <script> cashier.js di admin.html agar modul tidak dieksekusi dua kali.
import { loadReceiptSettings, printReceipt } from "./cashier.js?v=20270102a";

const $ = s => document.querySelector(s);

const state = {
  products: [],
  categories: [],
  cart: new Map(), // product_id -> qty
  query: "",
  categoryId: "",
  busy: false
};

const fmt = n => rupiah(Number(n) || 0);
const productCategory = p => p.categories?.name || "";

/* ------------------------------------------------------------- menu */
async function loadMenu() {
  const [pRes, cRes] = await Promise.all([
    supabase.from("products")
      .select("id,name,price,category_id,sort_order,categories(name,sort_order,is_active)")
      .eq("is_published", true)
      .eq("is_available", true)
      .order("sort_order"),
    supabase.from("categories").select("id,name,sort_order,is_active").eq("is_active", true).order("sort_order")
  ]);
  if (pRes.error || cRes.error) {
    const err = pRes.error || cRes.error;
    toast(err.message || "Gagal memuat menu.");
    return;
  }
  state.categories = cRes.data || [];
  const catOrder = new Map(state.categories.map((c, i) => [c.id, i]));
  state.products = (pRes.data || [])
    .filter(p => catOrder.has(p.category_id))
    .sort((a, b) => (catOrder.get(a.category_id) - catOrder.get(b.category_id))
      || ((a.sort_order ?? 0) - (b.sort_order ?? 0))
      || String(a.name).localeCompare(String(b.name)));
  // Buang item keranjang yang menunya sudah tidak tersedia.
  const available = new Set(state.products.map(p => p.id));
  for (const id of [...state.cart.keys()]) if (!available.has(id)) state.cart.delete(id);
  renderCategoryOptions();
  renderProducts();
  renderCart();
}

function renderCategoryOptions() {
  const sel = $("#ko-category");
  if (!sel) return;
  if (state.categoryId && !state.categories.some(c => c.id === state.categoryId)) state.categoryId = "";
  sel.innerHTML = `<option value="">Semua kategori</option>` + state.categories.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
  sel.value = state.categoryId;
}

function visibleProducts() {
  const q = state.query.trim().toLowerCase();
  return state.products.filter(p => {
    if (state.categoryId && p.category_id !== state.categoryId) return false;
    if (!q) return true;
    return `${p.name} ${productCategory(p)}`.toLowerCase().includes(q);
  });
}

function renderProducts() {
  const root = $("#ko-products");
  if (!root) return;
  if (!state.products.length) {
    root.innerHTML = `<p class="muted ko-empty-list">Belum ada menu tersedia.</p>`;
    return;
  }
  const list = visibleProducts();
  if (!list.length) {
    root.innerHTML = `<p class="muted ko-empty-list">Menu tidak ditemukan. Coba kata kunci atau kategori lain.</p>`;
    return;
  }
  root.innerHTML = list.map(p => {
    const qty = state.cart.get(p.id) || 0;
    return `<button type="button" class="ko-prod${qty ? " in-cart" : ""}" data-add="${p.id}" aria-label="Tambah ${escapeHtml(p.name)}">
      <span class="ko-prod-name">${escapeHtml(p.name)}</span>
      <small class="ko-prod-cat">${escapeHtml(productCategory(p))}</small>
      <span class="ko-prod-foot"><b>${fmt(p.price)}</b>${qty ? `<span class="ko-prod-qty">${qty}</span>` : `<i class="bi bi-plus-lg" aria-hidden="true"></i>`}</span>
    </button>`;
  }).join("");
  root.querySelectorAll("[data-add]").forEach(b => b.onclick = () => addToCart(b.dataset.add));
}

/* -------------------------------------------------------- keranjang */
const productById = id => state.products.find(p => p.id === id);

function addToCart(id) {
  if (!productById(id)) return;
  const qty = state.cart.get(id) || 0;
  if (qty >= 99) return toast("Jumlah item maksimal 99 per menu.");
  state.cart.set(id, qty + 1);
  renderProducts();
  renderCart();
}

function changeQty(id, delta) {
  const qty = (state.cart.get(id) || 0) + delta;
  if (qty <= 0) state.cart.delete(id);
  else if (qty > 99) return toast("Jumlah item maksimal 99 per menu.");
  else state.cart.set(id, qty);
  renderProducts();
  renderCart();
}

function cartLines() {
  return [...state.cart.entries()].map(([id, qty]) => {
    const p = productById(id);
    if (!p) return null;
    const price = Number(p.price) || 0;
    return { id, qty, name: p.name, price, line: price * qty };
  }).filter(Boolean);
}

function renderCart() {
  const root = $("#ko-items");
  const totalEl = $("#ko-total");
  if (!root) return;
  const lines = cartLines();
  root.innerHTML = lines.length
    ? `<ul class="ko-list">${lines.map(l => `<li class="ko-item">
        <div class="ko-item-top"><b>${escapeHtml(l.name)}</b><button type="button" class="ko-del" data-remove="${l.id}" aria-label="Hapus ${escapeHtml(l.name)}"><i class="bi bi-x-lg"></i></button></div>
        <div class="ko-item-bottom">
          <div class="ko-qty"><button type="button" data-minus="${l.id}" aria-label="Kurangi">−</button><span>${l.qty}</span><button type="button" data-plus="${l.id}" aria-label="Tambah">+</button></div>
          <span class="ko-item-price">${fmt(l.line)}</span>
        </div>
      </li>`).join("")}</ul>`
    : `<p class="muted ko-empty">Belum ada item. Pilih menu di daftar sebelah kiri.</p>`;
  if (totalEl) totalEl.textContent = fmt(lines.reduce((sum, l) => sum + l.line, 0));
  root.querySelectorAll("[data-minus]").forEach(b => b.onclick = () => changeQty(b.dataset.minus, -1));
  root.querySelectorAll("[data-plus]").forEach(b => b.onclick = () => changeQty(b.dataset.plus, 1));
  root.querySelectorAll("[data-remove]").forEach(b => b.onclick = () => {
    state.cart.delete(b.dataset.remove);
    renderProducts();
    renderCart();
  });
}

/* ----------------------------------------------------------- form */
function selectedValue(name, fallback) {
  return document.querySelector(`input[name="${name}"]:checked`)?.value || fallback;
}

function syncService() {
  const wrap = $("#ko-table-wrap");
  if (wrap) wrap.classList.toggle("hidden", selectedValue("ko-service", "dine_in") !== "dine_in");
}

function resetForm() {
  state.cart.clear();
  for (const sel of ["#ko-name", "#ko-table", "#ko-notes"]) {
    const el = $(sel);
    if (el) el.value = "";
  }
  const dine = document.querySelector('input[name="ko-service"][value="dine_in"]');
  if (dine) dine.checked = true;
  const cash = document.querySelector('input[name="ko-pay"][value="cash"]');
  if (cash) cash.checked = true;
  syncService();
  renderProducts();
  renderCart();
  const msg = $("#ko-message");
  if (msg) msg.textContent = "";
}

async function submitOrder(e) {
  e?.preventDefault();
  const msg = $("#ko-message");
  if (msg) msg.textContent = "";
  if (state.busy) return;

  const lines = cartLines();
  if (!lines.length) {
    if (msg) msg.textContent = "Pilih minimal 1 menu terlebih dahulu.";
    toast("Pilih minimal 1 menu.");
    return;
  }
  const service = selectedValue("ko-service", "dine_in");
  const table = ($("#ko-table")?.value || "").trim();
  if (service === "dine_in" && !table) {
    if (msg) msg.textContent = "Nomor meja wajib diisi untuk Dine-in.";
    $("#ko-table")?.focus();
    return;
  }
  const payment = selectedValue("ko-pay", "cash");
  const name = ($("#ko-name")?.value || "").trim();
  const notes = ($("#ko-notes")?.value || "").trim();

  const btn = $("#ko-submit");
  const oldHtml = btn ? btn.innerHTML : "";
  state.busy = true;
  if (btn) { btn.disabled = true; btn.textContent = "Menyimpan…"; }
  try {
    await loadReceiptSettings();
    const { data, error } = await supabase.rpc("create_cashier_order", {
      p_customer_name: name || null,
      p_service_type: service,
      p_table_number: service === "dine_in" ? table : null,
      p_notes: notes || null,
      p_payment_method: payment,
      p_items: lines.map(l => ({ product_id: l.id, qty: l.qty }))
    });
    if (error) {
      if (msg) msg.textContent = error.message;
      toast(error.message);
      return;
    }
    const receipt = typeof data === "string" ? JSON.parse(data) : data;
    if (!receipt?.order_code) {
      const text = "Gagal membuat pesanan.";
      if (msg) msg.textContent = text;
      toast(text);
      return;
    }
    // Pesanan sudah confirmed + paid dari server: tanpa pertanyaan konfirmasi, langsung cetak 2 rangkap.
    resetForm();
    printReceipt(receipt, "confirmed");
    const status = $("#ko-status");
    if (status) status.textContent = `Terakhir: ${receipt.order_code} · ${fmt(receipt.total)}`;
    toast(`Pesanan ${receipt.order_code} langsung terkonfirmasi & tercetak. Masuk ke tab Kasir.`);
  } catch (err) {
    const text = err?.message || "Gagal menyimpan pesanan.";
    if (msg) msg.textContent = text;
    toast(text);
  } finally {
    state.busy = false;
    if (btn) { btn.disabled = false; btn.innerHTML = oldHtml; }
  }
}

function bindEvents() {
  const onSearch = e => { state.query = e.target.value || ""; renderProducts(); };
  $("#ko-search")?.addEventListener("input", onSearch);
  $("#ko-search")?.addEventListener("search", onSearch);
  $("#ko-category")?.addEventListener("change", e => { state.categoryId = e.target.value || ""; renderProducts(); });
  document.querySelectorAll('input[name="ko-service"]').forEach(r => r.addEventListener("change", syncService));
  $("#ko-form")?.addEventListener("submit", submitOrder);
  $("#ko-clear")?.addEventListener("click", () => { state.cart.clear(); renderProducts(); renderCart(); });
  syncService();
  renderCart();
}

async function boot() {
  if (!configured || /(^|\/)login(\.html)?$/.test(location.pathname)) return;
  if (!$("#view-cashier-order")) return;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const { data: profile } = await supabase.from("admin_profiles").select("role,is_active").eq("id", session.user.id).single();
  if (!profile?.is_active) return;
  bindEvents();
  loadMenu();
  window.addEventListener("hashchange", () => { if (location.hash === "#cashier-order") loadMenu(); });
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
