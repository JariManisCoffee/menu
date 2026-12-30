import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY, isConfigured } from "./config.js";
export const configured = isConfigured();
export const supabase = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
}) : null;
export function requireConfig() {
  if (!configured) throw new Error("Supabase belum dikonfigurasi. Isi js/config.js terlebih dahulu.");
}