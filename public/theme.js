// Runs before the first paint, so a saved theme never flashes. src/theme.ts saves it.
// A file rather than an inline script, because the Content-Security-Policy allows only files.
document.documentElement.dataset.theme = localStorage.getItem("cashflow-theme") ?? "device";
