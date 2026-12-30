// Isi dengan project URL dan publishable/anon key dari Supabase.
export const SUPABASE_URL = "https://vywcggbmkxrfhfgxdmml.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_-hBq3wlVKWKfz1B4-diIAw_MFcaQkMj";
export const STORAGE_BUCKET = "menu-images";
export const BRAND_NAME = "Jari Manis";
export const BRAND_TAGLINE = "Coffee & Food";
export const isConfigured = () => !SUPABASE_URL.includes("YOUR_PROJECT") && !SUPABASE_ANON_KEY.includes("YOUR_SUPABASE");