// Clip-path reveal: adds .is-in to [data-reveal] and [data-reveal-group] elements
// as they scroll into view. All the motion itself lives in CSS (base.css).
//
// Why not IntersectionObserver? Chrome treats an element whose own clip-path hides it
// completely (e.g. inset(100% 0 0 0)) as "not intersecting", so it would never reveal.
// getBoundingClientRect() ignores clip-path, so a cheap throttled scroll check is used.
(function () {
  let pending = [...document.querySelectorAll("[data-reveal], [data-reveal-group]")];
  let ticking = false;

  function check() {
    ticking = false;
    const limit = window.innerHeight * 0.9;
    pending = pending.filter((el) => {
      const r = el.getBoundingClientRect();
      const visible = r.height > 0 && r.top < limit && r.bottom > 0;
      if (visible) el.classList.add("is-in");
      return !visible;
    });
    if (!pending.length) {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    }
  }

  function schedule() {
    if (!ticking) {
      ticking = true;
      setTimeout(check, 30); // throttle; setTimeout (unlike rAF) also runs in background tabs
    }
  }

  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  // Exposed so pages can re-check after un-hiding content (e.g. the admin dashboard).
  window.revealCheck = schedule;
  // Register elements created after page load (e.g. course cards rendered from the API).
  window.revealAdd = (els) => {
    pending.push(...els);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    schedule();
  };
  schedule();
})();
