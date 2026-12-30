// Supabase Edge Function: invite-admin
// Deploy with: supabase functions deploy invite-admin
// Set APP_ORIGIN secret to the GitHub Pages origin, e.g. https://username.github.io/repo
// This function uses the caller JWT and service role only server-side.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const appOrigin = Deno.env.get("APP_ORIGIN") ?? "";
const corsOrigin = appOrigin ? new URL(appOrigin).origin : "*";
const corsHeaders = {
  "Access-Control-Allow-Origin": corsOrigin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Unauthorized" }, 401);
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const origin = Deno.env.get("APP_ORIGIN")!;
  const callerClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
  const { data: { user }, error: authError } = await callerClient.auth.getUser();
  if (authError || !user) return json({ error: "Unauthorized" }, 401);
  const admin = createClient(url, service);
  const { data: profile } = await admin.from("admin_profiles").select("role,is_active").eq("id", user.id).single();
  if (!profile || profile.role !== "super_admin" || !profile.is_active) return json({ error: "Forbidden" }, 403);
  const { email, full_name } = await req.json();
  if (typeof email !== "string" || !email.includes("@") || typeof full_name !== "string" || !full_name.trim()) return json({ error: "Email dan nama wajib diisi." }, 400);
  const { data, error } = await admin.auth.admin.inviteUserByEmail(email.trim(), { redirectTo: `${origin}/login.html?set-password=1` });
  if (error) return json({ error: error.message }, 400);
  const { error: insertError } = await admin.from("admin_profiles").insert({ id: data.user.id, full_name: full_name.trim(), role: "admin", is_active: true });
  if (insertError) return json({ error: "User terundang tetapi profil gagal dibuat: " + insertError.message }, 500);
  return json({ message: "Undangan admin berhasil dikirim." });
});
