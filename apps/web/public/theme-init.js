// Applies a stored dark theme before the first paint, as e-sp9.dev does.
// Light is the default; the page itself never follows the OS setting.
(function () {
  var theme = null;
  try {
    theme = new URLSearchParams(location.search).get("theme") || localStorage.getItem("omnis-studio:theme");
  } catch (_) {}
  document.documentElement.dataset.theme = theme === "dark" ? "dark" : "light";
})();
