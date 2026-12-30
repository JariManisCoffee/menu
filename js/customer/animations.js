// GSAP + Motion animations for the customer menu page.
// Remote libraries are loaded dynamically so the menu keeps working if a CDN is unreachable.

const GSAP_URL = "https://esm.sh/gsap@3.15.1";
const MOTION_URL = "https://esm.sh/motion@15.0.3";

let libsPromise = null;

function loadLibs() {
  if (!libsPromise) {
    libsPromise = Promise.all([import(GSAP_URL), import(MOTION_URL)])
      .then(([gsapModule, motionModule]) => ({
        gsap: gsapModule.gsap ?? gsapModule.default,
        animate: motionModule.animate,
        inView: motionModule.inView
      }))
      .catch((error) => {
        console.warn("Animasi GSAP/Motion gagal dimuat:", error);
        return null;
      });
  }
  return libsPromise;
}

function prefersReducedMotion() {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

function canHover() {
  return Boolean(window.matchMedia?.("(hover: hover) and (pointer: fine)").matches);
}

// Hero intro (GSAP) + scroll reveals (Motion inView). Called once when the page loads.
export async function initSiteAnimations() {
  const libs = await loadLibs();
  if (!libs || prefersReducedMotion()) return;
  const { gsap, animate, inView } = libs;

  const heroCopy = document.querySelector(".hero-copy");
  if (heroCopy && gsap) {
    const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
    tl.from(".hero-copy .eyebrow", { y: 14, opacity: 0, duration: 0.5 })
      .from(".hero h1", { y: 26, opacity: 0, duration: 0.8 }, "-=0.25")
      .from(".hero-copy > p", { y: 16, opacity: 0, duration: 0.55 }, "-=0.45")
      .from(".hero-copy .text-link", { y: 12, opacity: 0, duration: 0.45 }, "-=0.35")
      .from(".hero-art", { scale: 0.94, opacity: 0, duration: 0.95, ease: "power2.out", clearProps: "transform" }, 0.12);
  }

  if (typeof inView !== "function" || !("IntersectionObserver" in window)) return;
  const revealTargets = document.querySelectorAll("[data-reveal]");
  if (!revealTargets.length) return;

  revealTargets.forEach((el) => { el.style.opacity = "0"; });
  inView("[data-reveal]", (el) => {
    animate(el, { opacity: [0, 1], y: [24, 0] }, {
      duration: 0.65,
      delay: Number(el.dataset.revealDelay || 0)
    });
  }, { amount: 0.15 });

  // Slow zoom-out on the ambience photo when it scrolls into view (Motion).
  const photo = document.querySelector(".visit-photo img");
  if (photo) {
    photo.style.transform = "scale(1.08)";
    inView(photo, (el) => {
      animate(el, { scale: [1.08, 1] }, { duration: 1.25 });
    }, { amount: 0.2 });
  }
}

function bindCardHover(cards, gsap) {
  if (!gsap || !canHover()) return;
  cards.forEach((card) => {
    card.addEventListener("pointerenter", () => {
      gsap.to(card, { y: -5, scale: 1.015, duration: 0.28, ease: "power2.out", overwrite: "auto" });
    });
    card.addEventListener("pointerleave", () => {
      gsap.to(card, { y: 0, scale: 1, duration: 0.32, ease: "power2.out", overwrite: "auto" });
    });
  });
}

// Animate rendered menu cards: GSAP stagger for entrance/hover, Motion for price pop and empty state.
export async function animateMenuCards(container, { intro = false } = {}) {
  const libs = await loadLibs();
  if (!libs || prefersReducedMotion()) return;
  const { gsap, animate } = libs;

  const cards = [...container.querySelectorAll(".menu-card")];
  if (!cards.length) {
    const empty = container.querySelector(".empty-state");
    if (empty && typeof animate === "function") {
      animate(empty, { opacity: [0, 1], y: [10, 0] }, { duration: 0.35 });
    }
    return;
  }

  if (intro && typeof animate === "function") {
    cards.forEach((card, index) => {
      const price = card.querySelector(".menu-price");
      if (!price) return;
      animate(price, { scale: [0.82, 1.08, 1], opacity: [0, 1, 1] }, {
        duration: 0.5,
        delay: 0.2 + Math.min(index, 7) * 0.05
      });
    });
  }

  if (!gsap) return;
  const headings = [...container.querySelectorAll(".menu-group-heading")];
  if (headings.length) {
    gsap.fromTo(headings,
      { opacity: 0, y: 10 },
      { opacity: 1, y: 0, duration: 0.35, ease: "power2.out", stagger: 0.04, clearProps: "transform,opacity" }
    );
  }
  gsap.fromTo(cards,
    { opacity: 0, y: intro ? 26 : 12, scale: intro ? 0.96 : 1 },
    {
      opacity: 1, y: 0, scale: 1,
      duration: intro ? 0.55 : 0.3,
      ease: intro ? "power3.out" : "power2.out",
      stagger: intro ? (headings.length ? 0.035 : 0.055) : 0.02,
      clearProps: "transform,opacity",
      onComplete: () => bindCardHover(cards, gsap)
    }
  );
}

// Small GSAP bounce when a category chip becomes active.
export async function animateChip(chip) {
  const libs = await loadLibs();
  if (!libs || prefersReducedMotion() || !chip) return;
  libs.gsap.fromTo(chip, { scale: 0.92 }, { scale: 1, duration: 0.35, ease: "back.out(2.2)", clearProps: "transform" });
}

// Gentle GSAP stagger for category tabs on first paint.
export async function animateTabs(container, intro = false) {
  if (!intro) return;
  const libs = await loadLibs();
  if (!libs || prefersReducedMotion()) return;
  const chips = container.querySelectorAll(".category-chip");
  if (!chips.length) return;
  libs.gsap.fromTo(chips,
    { opacity: 0, y: 8 },
    { opacity: 1, y: 0, duration: 0.35, ease: "power2.out", stagger: 0.035, clearProps: "transform,opacity" }
  );
}
