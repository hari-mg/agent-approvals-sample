// The saved theme, before the first paint, so the wrong colours never flash.
try { const t = localStorage.getItem("theme"); if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; } catch { /* the device's own setting is used */ }
