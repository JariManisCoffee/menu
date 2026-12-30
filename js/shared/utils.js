export const rupiah = value => new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:0}).format(Number(value)||0);
export const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export const toast = message => { const root=document.querySelector("#toast-root"); if(!root)return; root.innerHTML=`<div class="toast">${escapeHtml(message)}</div>`; setTimeout(()=>root.innerHTML="",3000); };
export const safeImage = path => path || "assets/images/food-placeholder.svg";