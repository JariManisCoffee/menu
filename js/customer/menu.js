import { supabase, configured } from "../supabase.js";
import { rupiah, escapeHtml } from "../shared/utils.js";
import { initSiteAnimations, animateMenuCards, animateChip, animateTabs } from "./animations.js";
import { addToCart, setProducts, setSettings, initOrder, updateFab, canOrder, orderHours } from "./order.js?v=20270102b";
import { toast } from "../shared/utils.js";

const grid = document.querySelector("#menu-grid");
const tabs = document.querySelector("#category-tabs");
const search = document.querySelector("#menu-search");
const message = document.querySelector("#menu-message");
const footerSocial = document.querySelector("#footer-social");
const footerAddress = document.querySelector("#footer-address");
const heroEls = {
  eyebrow: document.querySelector("#hero-eyebrow"),
  title: document.querySelector("#hero-title"),
  accent: document.querySelector("#hero-title-accent"),
  description: document.querySelector("#hero-description")
};

const mapPinIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s7-5.7 7-11a7 7 0 1 0-14 0c0 5.3 7 11 7 11Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.5" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>';

const socialIcons = {
  instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="17.2" cy="6.8" r="1.1" fill="currentColor"/></svg>',
  whatsapp: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>'
};

function instagramUrl(value) {
  const v = String(value || "").trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  const handle = v.replace(/^@+/, "").replace(/^(www\.)?instagram\.com\//i, "").replace(/\/+$/, "");
  return handle ? `https://instagram.com/${handle}` : null;
}

function whatsappUrl(value) {
  const v = String(value || "").trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  let digits = v.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("0")) digits = "62" + digits.slice(1);
  else if (digits.startsWith("8")) digits = "62" + digits;
  return `https://wa.me/${digits}`;
}

function renderSocial(settings = {}) {
  if (!footerSocial) return;
  const links = [];
  const ig = instagramUrl(settings.instagram);
  if (ig) links.push({ label: "Instagram", url: ig, icon: socialIcons.instagram });
  const wa = whatsappUrl(settings.whatsapp);
  if (wa) links.push({ label: "WhatsApp", url: wa, icon: socialIcons.whatsapp });
  footerSocial.innerHTML = links.map(l => `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer" aria-label="${l.label} Jari Manis">${l.icon}<span>${l.label}</span></a>`).join("");
  footerSocial.classList.toggle("hidden", !links.length);
}

function renderAddress(value) {
  if (!footerAddress) return;
  const address = String(value || "").trim();
  if (!address) {
    footerAddress.classList.add("hidden");
    footerAddress.innerHTML = "";
    return;
  }
  footerAddress.innerHTML = `${mapPinIcon}<span>${escapeHtml(address)}</span>`;
  footerAddress.href = /^https?:\/\//i.test(address) ? address : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
  footerAddress.classList.remove("hidden");
}

function applyHero(settings = {}) {
  const fields = [
    [heroEls.eyebrow, settings.hero_eyebrow],
    [heroEls.title, settings.hero_title],
    [heroEls.accent, settings.hero_title_accent],
    [heroEls.description, settings.description]
  ];
  fields.forEach(([el, value]) => {
    if (el && typeof value === "string" && value.trim()) el.textContent = value.trim();
  });
}

/* Logo, foto hero, dan foto suasana dari Pengaturan (fallback ke aset bawaan). */
function settingImageUrl(path) {
  if (!path) return "";
  if (/^https?:\/\//i.test(path)) return path;
  if (!configured) return "";
  return supabase.storage.from("menu-images").getPublicUrl(path).data.publicUrl;
}

function applyBranding(settings = {}) {
  // 1. Logo (header, footer, & favicon)
  const logo = settingImageUrl(settings.logo_path);
  document.querySelectorAll(".brand-mark").forEach(mark => {
    if (!mark.dataset.orig) mark.dataset.orig = mark.innerHTML;
    if (logo) mark.innerHTML = `<img class="brand-logo" src="${escapeHtml(logo)}" alt="Logo Jari Manis">`;
    else mark.innerHTML = mark.dataset.orig;
  });
  let icon = document.querySelector('link[rel="icon"]');
  if (!icon) { icon = document.createElement("link"); icon.rel = "icon"; document.head.appendChild(icon); }
  icon.href = logo || "assets/images/favicon.svg";
  icon.type = logo ? (logo.toLowerCase().includes(".png") ? "image/png" : "image/jpeg") : "image/svg+xml";

  // 2. Foto hero (bagian kanan hero)
  const heroArt = document.querySelector(".hero-art");
  if (heroArt) {
    const heroImg = settingImageUrl(settings.hero_image_path);
    if (heroImg) {
      heroArt.style.backgroundImage = `linear-gradient(0deg,rgba(25,22,17,.08),rgba(25,22,17,.03)),url("${heroImg}")`;
      heroArt.style.backgroundPosition = "center,center";
      heroArt.style.backgroundSize = "cover,cover";
      heroArt.classList.add("has-custom");
    } else {
      heroArt.style.backgroundImage = "";
      heroArt.style.backgroundPosition = "";
      heroArt.style.backgroundSize = "";
      heroArt.classList.remove("has-custom");
    }
  }

  // 3. Foto section bawah (suasana)
  const visitImg = document.querySelector(".visit-photo img");
  if (visitImg) {
    const visitUrl = settingImageUrl(settings.visit_image_path);
    if (!visitImg.dataset.orig) visitImg.dataset.orig = visitImg.getAttribute("src") || "";
    visitImg.src = visitUrl || visitImg.dataset.orig;
  }
}

let products = [], categories = [], active = "all";
let firstRender = true;
let firstTabs = true;

const publicImage = p => p.image_url || (p.image_path && configured ? supabase.storage.from("menu-images").getPublicUrl(p.image_path).data.publicUrl : p.image_path) || "assets/images/food-placeholder.svg";

const demoProducts = [
  { id: "d1", name: "Cappuccino", description: "Espresso dengan susu steamed yang lembut.", price: 28000, is_available: true, image_path: "https://images.unsplash.com/photo-157244Feed1?auto=format&fit=crop&w=700&q=80", category_id: "c1" },
  { id: "d2", name: "Iced Coffee", description: "Kopi dingin untuk menemani harimu.", price: 25000, is_available: true, image_path: "https://images.unsplash.com/photo-1461023058943-07fcbe16d735?auto=format&fit=crop&w=700&q=80", category_id: "c1" },
  { id: "d3", name: "Butter Croissant", description: "Pastry renyah dengan aroma butter.", price: 22000, is_available: false, image_path: "https://images.unsplash.com/photo-1555507036-ab1f4038808a?auto=format&fit=crop&w=700&q=80", category_id: "c2" },
  { id: "d4", name: "Pancake Berry", description: "Pancake lembut dengan buah segar.", price: 35000, is_available: true, image_path: "https://images.unsplash.com/photo-1528207776546-365bb710ee93?auto=format&fit=crop&w=700&q=80", category_id: "c2" }
];

const supportsOrder = () => typeof window.JM_ORDER_ENABLED !== "undefined" && Boolean(window.JM_ORDER_ENABLED);

function cardHtml(p) {
  const orderable = p.is_available && supportsOrder();
  const closed = orderable && !canOrder();
  return `<article class="menu-card ${p.is_available ? "" : "sold"}" data-product-id="${p.id}"><div class="menu-photo-wrap"><img class="menu-photo" src="${escapeHtml(publicImage(p))}" alt="${escapeHtml(p.name)}" loading="lazy" onerror="this.src='assets/images/food-placeholder.svg'">${p.is_available ? "" : '<span class="sold-label">Sold out</span>'}</div><div class="menu-info"><h3>${escapeHtml(p.name)}</h3><p>${escapeHtml(p.description || "")}</p><span class="menu-price">${rupiah(p.price)}</span></div>${orderable ? `<button type="button" class="menu-add ${closed ? "is-closed" : ""}" data-add="${p.id}" aria-label="${closed ? "Close order â€” pesanan online tutup" : `Tambah ${escapeHtml(p.name)} ke pesanan`}" title="${closed ? "Close order" : "Tambah ke pesanan"}">${closed ? "â°" : "ï¼‹"}</button>` : ""}</article>`;
}

function bindAddButtons() {
  grid.querySelectorAll("[data-add]").forEach(btn => {
    btn.addEventListener("click", e => {
      e.preventDefault();
      const p = products.find(x => x.id === btn.dataset.add);
      if (!p) return;
      addToCart({ id: p.id, name: p.name, price: Number(p.price) || 0, image: publicImage(p) });
    });
  });
}

// Spanduk "Close order" di atas grid menu saat di luar jam pesanan.
function renderOrderStatus() {
  let banner = document.querySelector("#order-status-banner");
  const show = supportsOrder() && Boolean(categories.length) && !canOrder();
  if (!show) { banner?.remove(); return; }
  const hours = orderHours();
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "order-status-banner";
    banner.className = "order-status-banner";
    banner.setAttribute("role", "status");
    grid.parentNode.insertBefore(banner, grid);
  }
  banner.innerHTML = `<span class="osb-icon">â°</span><div><b>Close order</b><p>${hours.message}</p></div>`;
}

function groupHeadingHtml(name, count) {
  return `<div class="menu-group-heading" role="heading" aria-level="3"><span class="menu-group-title">${escapeHtml(name)}</span><span class="menu-group-count">${count} menu</span></div>`;
}

function render() {
  const term = search.value.trim().toLowerCase();
  const filtered = products.filter(p => (active === "all" || p.category_id === active) && (`${p.name} ${p.description || ""}`).toLowerCase().includes(term));
  if (!filtered.length) {
    grid.innerHTML = '<div class="empty-state">Menu tidak ditemukan.</div>';
  } else if (active === "all") {
    // Tab "Semua": tetap tampil berkelompok per kategori, mengikuti urutan kategori.
    const activeCategories = categories.filter(c => c.is_active);
    const byCategory = new Map();
    filtered.forEach(p => {
      const key = p.category_id || "__other";
      if (!byCategory.has(key)) byCategory.set(key, []);
      byCategory.get(key).push(p);
    });
    const known = new Set(activeCategories.map(c => c.id));
    const groups = activeCategories
      .map(c => ({ name: c.name, items: byCategory.get(c.id) || [] }))
      .filter(g => g.items.length);
    const others = filtered.filter(p => !known.has(p.category_id));
    if (others.length) groups.push({ name: "Lainnya", items: others });
    grid.innerHTML = groups.map(g => groupHeadingHtml(g.name, g.items.length) + g.items.map(cardHtml).join("")).join("");
  } else {
    grid.innerHTML = filtered.map(cardHtml).join("");
  }
  bindAddButtons();
  renderOrderStatus();
  animateMenuCards(grid, { intro: firstRender && Boolean(filtered.length) });
  firstRender = false;
}

function renderTabs() {
  tabs.innerHTML = '<button class="category-chip active" data-category="all">Semua</button>' + categories.filter(c => c.is_active).map(c => `<button class="category-chip" data-category="${c.id}">${escapeHtml(c.name)}</button>`).join("");
  const buttons = [...tabs.querySelectorAll("button")];
  buttons.forEach(b => b.addEventListener("click", () => {
    active = b.dataset.category;
    buttons.forEach(x => x.classList.toggle("active", x === b));
    animateChip(b);
    render();
  }));
  animateTabs(tabs, firstTabs);
  firstTabs = false;
}

async function load() {
  if (!configured) {
    products = demoProducts;
    categories = [{ id: "c1", name: "Coffee", is_active: true }, { id: "c2", name: "Food & Pastry", is_active: true }];
    renderTabs();
    render();
    applyHero({});
    renderSocial({});
    renderAddress("");
    message.textContent = "Mode pratinjau: hubungkan Supabase untuk menampilkan menu asli.";
    return;
  }
  const [p, c, s] = await Promise.all([
    supabase.from("products").select("id,name,description,price,image_path,image_url,is_available,category_id,sort_order").eq("is_published", true).order("sort_order"),
    supabase.from("categories").select("id,name,is_active,sort_order").eq("is_active", true).order("sort_order"),
    supabase.from("restaurant_settings").select("name,tagline,description,hero_eyebrow,hero_title,hero_title_accent,address,whatsapp,instagram,orders_enabled,order_hours_enabled,order_open_time,order_close_time,payment_timer_minutes,payment_cash_enabled,payment_qris_enabled,payment_transfer_enabled,qris_image_path,bank_accounts,logo_path,hero_image_path,visit_image_path").eq("id", 1).maybeSingle()
  ]);
  if (p.error || c.error) {
    grid.innerHTML = '<div class="empty-state">Menu belum dapat dimuat. Periksa konfigurasi dan kebijakan Supabase.</div>';
    return;
  }
  products = p.data || [];
  categories = c.data || [];
  setSettings(s.data || {});
  setProducts(products);
  renderTabs();
  render();
  updateFab();
  applyHero(s.data || {});
  applyBranding(s.data || {});
  renderSocial(s.data || {});
  renderAddress(s.data?.address);
  if (s.data?.name) document.title = `${s.data.name} â€” ${s.data.tagline || "Coffee & Food"}`;
  window.JM_REFRESH_MENU = load;
  if (searchParams().has("reset-order")) {
    try { localStorage.removeItem("jm_order_id_v1"); } catch { /* ignore */ }
    toast("Riwayat pesanan di perangkat ini sudah direset.");
  }
}

function searchParams() {
  try { return new URLSearchParams(location.search); } catch { return new URLSearchParams(); }
}

initSiteAnimations();
initOrder();
search.addEventListener("input", render);
load();
// Perbarui status jam buka saat jam tutup/buka tiba (tanpa render ulang kartu).
let lastOrderOpen = null;
setInterval(() => {
  if (!products.length) return;
  const open = canOrder();
  if (open === lastOrderOpen) return;
  lastOrderOpen = open;
  document.querySelectorAll(".menu-add").forEach(btn => {
    btn.classList.toggle("is-closed", !open);
    btn.textContent = open ? "ï¼‹" : "â°";
    btn.title = open ? "Tambah ke pesanan" : "Close order";
    const name = products.find(p => p.id === btn.dataset.add)?.name || "menu";
    btn.setAttribute("aria-label", open ? `Tambah ${name} ke pesanan` : "Close order â€” pesanan online tutup");
  });
  renderOrderStatus();
}, 15000);
lastOrderOpen = canOrder();
if (configured) {
  supabase.channel("public-menu-changes")
    .on("postgres_changes", { event: "*", schema: "public", table: "products" }, load)
    .on("postgres_changes", { event: "*", schema: "public", table: "categories" }, load)
    .on("postgres_changes", { event: "*", schema: "public", table: "restaurant_settings" }, load)
    .subscribe();
}
