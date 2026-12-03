/* TShare — legal page table-of-contents and support details */
(function () {
  "use strict";

  const T = window.TShare;
  const $$ = T.$$;

  function applyContactDetails() {
    const email = T.config.supportEmail || "hello@tshare.app";
    $$("[data-support-email]").forEach(function (node) {
      node.href = "mailto:" + email;
      const strong = node.querySelector("strong");
      if (strong) strong.textContent = email;
    });
  }

  function initToc() {
    const links = $$(".legal-toc__link");
    if (!links.length || !("IntersectionObserver" in window)) return;
    const sections = links
      .map(function (link) {
        const id = link.getAttribute("href");
        return id ? document.querySelector(id) : null;
      })
      .filter(Boolean);

    const setActive = function (id) {
      links.forEach(function (link) {
        const active = link.getAttribute("href") === "#" + id;
        link.classList.toggle("is-active", active);
        if (active) link.setAttribute("aria-current", "true");
        else link.removeAttribute("aria-current");
      });
    };

    const observer = new IntersectionObserver(function (entries) {
      const visible = entries
        .filter(function (entry) { return entry.isIntersecting; })
        .sort(function (a, b) { return a.boundingClientRect.top - b.boundingClientRect.top; });
      if (visible.length) setActive(visible[0].target.id);
    }, { rootMargin: "-18% 0px -66% 0px", threshold: 0 });

    sections.forEach(function (section) { observer.observe(section); });

    const fromHash = window.location.hash.replace("#", "");
    if (fromHash && document.getElementById(fromHash)) setActive(fromHash);
    window.addEventListener("hashchange", function () {
      const id = window.location.hash.replace("#", "");
      if (id) setActive(id);
    });
  }

  function init() {
    applyContactDetails();
    initToc();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
