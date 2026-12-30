import { supabase, configured } from "../supabase.js";
import { rupiah, escapeHtml } from "../shared/utils.js";
import { initSiteAnimations, animateMenuCards, animateChip, animateTabs } from "./animations.js";

const grid = document.querySelector("#menu-grid");
const tabs = document.querySelector("#category-tabs");
const search = document.querySelector("#menu-search");
const message = document.querySelector("#menu-message");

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

function render() {
  const term = search.value.trim().toLowerCase();
  const filtered = products.filter(p => (active === "all" || p.category_id === active) && (`${p.name} ${p.description || ""}`).toLowerCase().includes(term));
  grid.innerHTML = filtered.length
    ? filtered.map(p => `<article class="menu-card ${p.is_available ? "" : "sold"}"><div class="menu-photo-wrap"><img class="menu-photo" src="${escapeHtml(publicImage(p))}" alt="${escapeHtml(p.name)}" loading="lazy" onerror="this.src='assets/images/food-placeholder.svg'">${p.is_available ? "" : '<span class="sold-label">Sold out</span>'}</div><div class="menu-info"><h3>${escapeHtml(p.name)}</h3><p>${escapeHtml(p.description || "")}</p><span class="menu-price">${rupiah(p.price)}</span></div></article>`).join("")
    : '<div class="empty-state">Menu tidak ditemukan.</div>';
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
    message.textContent = "Mode pratinjau: hubungkan Supabase untuk menampilkan menu asli.";
    return;
  }
  const [p, c, s] = await Promise.all([
    supabase.from("products").select("id,name,description,price,image_path,image_url,is_available,category_id,sort_order").eq("is_published", true).order("sort_order"),
    supabase.from("categories").select("id,name,is_active,sort_order").eq("is_active", true).order("sort_order"),
    supabase.from("restaurant_settings").select("name,tagline").eq("id", 1).maybeSingle()
  ]);
  if (p.error || c.error) {
    grid.innerHTML = '<div class="empty-state">Menu belum dapat dimuat. Periksa konfigurasi dan kebijakan Supabase.</div>';
    return;
  }
  products = p.data || [];
  categories = c.data || [];
  renderTabs();
  render();
  if (s.data?.name) document.title = `${s.data.name} — ${s.data.tagline || "Coffee & Food"}`;
}

initSiteAnimations();
search.addEventListener("input", render);
load();
if (configured) {
  supabase.channel("public-menu-changes")
    .on("postgres_changes", { event: "*", schema: "public", table: "products" }, load)
    .on("postgres_changes", { event: "*", schema: "public", table: "categories" }, load)
    .on("postgres_changes", { event: "*", schema: "public", table: "restaurant_settings" }, load)
    .subscribe();
}
