// marscal.io: mobile menu and pricing switch.
(() => {
  const toggle = document.querySelector(".nav-toggle");
  const links = document.getElementById("nav-links");
  if (toggle && links) {
    const setOpen = (open) => {
      links.classList.toggle("open", open);
      toggle.setAttribute("aria-expanded", String(open));
    };
    toggle.addEventListener("click", () => setOpen(!links.classList.contains("open")));
    for (const a of links.querySelectorAll("a")) {
      a.addEventListener("click", () => setOpen(false));
    }
    // A tap outside the bar closes the menu, like Escape.
    document.addEventListener("click", (event) => {
      if (links.classList.contains("open") && !event.target.closest(".nav")) setOpen(false);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && links.classList.contains("open")) {
        setOpen(false);
        toggle.focus();
      }
    });
  }

  const billingSwitch = document.querySelector("[data-billing-switch]");
  const teamPrice = document.querySelector("[data-team-price]");
  const billingNote = document.querySelector("[data-billing-note]");
  if (billingSwitch && teamPrice && billingNote) {
    const updateBilling = () => {
      const period = billingSwitch.querySelector("input:checked")?.value;
      if (period !== "month" && period !== "year") return;
      teamPrice.textContent = teamPrice.dataset[period];
      billingNote.textContent = billingNote.dataset[period];
    };
    billingSwitch.addEventListener("change", updateBilling);
    updateBilling();
  }
})();
