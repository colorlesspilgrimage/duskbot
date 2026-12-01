// Runs before the app so the first paint already has the right ground; the shell CSP allows no inline script.
let choice: string | null = null;
try { choice = localStorage.getItem("dusk-artifacts-theme"); } catch { /* storage refused */ }
document.documentElement.dataset.theme = choice === "light" || choice === "dark" ? choice : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
