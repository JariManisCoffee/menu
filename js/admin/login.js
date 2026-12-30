import { supabase, configured } from "../supabase.js";
const form=document.querySelector("#login-form"),error=document.querySelector("#login-error");
form.addEventListener("submit",async e=>{e.preventDefault();error.textContent="";
 if(!configured){error.textContent="Supabase belum dikonfigurasi. Isi js/config.js.";return;}
 const {data,error:err}=await supabase.auth.signInWithPassword({email:document.querySelector("#email").value.trim(),password:document.querySelector("#password").value});
 if(err){error.textContent=err.message;return;}
 const {data:profile,error:pe}=await supabase.from("admin_profiles").select("role,is_active").eq("id",data.user.id).single();
 if(pe||!profile?.is_active){await supabase.auth.signOut();error.textContent="Akun tidak memiliki akses admin aktif.";return;}
 location.href="admin.html";
});
const setupForm=document.querySelector("#set-password-form");
if(location.search.includes("set-password=1")){
  form.classList.add("hidden"); setupForm.classList.remove("hidden");
  const {data:{session}}=await supabase.auth.getSession();
  if(!session) document.querySelector("#password-error").textContent="Link undangan tidak valid atau sudah kedaluwarsa. Minta Super Admin mengirim ulang undangan.";
  setupForm.addEventListener("submit",async e=>{
    e.preventDefault(); const password=document.querySelector("#new-password").value;
    const {error}=await supabase.auth.updateUser({password});
    if(error){document.querySelector("#password-error").textContent=error.message;return;}
    location.href="admin.html";
  });
}
