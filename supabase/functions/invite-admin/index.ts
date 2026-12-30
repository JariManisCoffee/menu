// Supabase Edge Function: invite-admin
// Deploy with: supabase functions deploy invite-admin
// Set APP_ORIGIN secret to the GitHub Pages origin, e.g. https://username.github.io/repo
// This function uses the caller JWT and service role only server-side.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const origin = Deno.env.get("APP_ORIGIN")!;
  const callerClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
  const { data: { user }, error: authError } = await callerClient.auth.getUser();
  if (authError || !user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createClient(url, service);
  const { data: profile } = await admin.from("admin_profiles").select("role,is_active").eq("id", user.id).single();
  if (!profile || profile.role !== "super_admin" || !profile.is_active) return Response.json({ error: "Forbidden" }, { status: 403 });
  const { email, full_name } = await req.json();
  if (typeof email !== "string" || !email.includes("@") || typeof full_name !== "string" || !full_name.trim()) return Response.json({ error: "Email dan nama wajib diisi." }, { status: 400 });
  const { data, error } = await admin.auth.admin.inviteUserByEmail(email.trim(), { redirectTo: `${origin}/login.html?set-password=1` });
  if (error) return Response.json({ error: error.message }, { status: 400 });
  const { error: insertError } = await admin.from("admin_profiles").insert({ id: data.user.id, full_name: full_name.trim(), role: "admin", is_active: true });
  if (insertError) return Response.json({ error: "User terundang tetapi profil gagal dibuat: " + insertError.message }, { status: 500 });
  return Response.json({ message: "Undangan admin berhasil dikirim." });
});