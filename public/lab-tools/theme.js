// Light/dark switch shared by every tool page.
// Load it in <head> before theme.css so the page never flashes the wrong mode:
//   <script src="../../theme.js"></script>
// Any button with a data-theme-toggle attribute becomes the switch.
// The choice is remembered in this browser; with no choice the page follows
// the system setting (Windows: Settings > Personalization > Colors).
(function () {
  var KEY = "lab-tools-theme";
  var root = document.documentElement;

  function saved() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }
  function current() {
    if (root.dataset.theme === "light" || root.dataset.theme === "dark") return root.dataset.theme;
    return window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function label(btn) {
    var dark = current() === "dark";
    btn.textContent = dark ? "☀ Light mode" : "☾ Dark mode";
    btn.title = dark ? "Switch to light mode" : "Switch to dark mode";
  }
  function wire() {
    var buttons = document.querySelectorAll("[data-theme-toggle]");
    buttons.forEach(function (btn) {
      label(btn);
      btn.addEventListener("click", function () {
        var next = current() === "dark" ? "light" : "dark";
        root.dataset.theme = next;
        try { localStorage.setItem(KEY, next); } catch (e) { /* private window: still switches */ }
        buttons.forEach(label);
      });
    });
  }

  var s = saved();
  if (s === "light" || s === "dark") root.dataset.theme = s;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
