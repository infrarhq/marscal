// Applies the saved theme before first paint so a dark choice never flashes light.
// A file, not an inline script, because the production CSP is script-src 'self'.
try {
  const theme = localStorage.getItem("marscal.theme");
  if (theme === "light" || theme === "dark") {
    document.documentElement.setAttribute("data-theme", theme);
  }
} catch {
  // Storage blocked: the theme is applied when the app loads.
}
