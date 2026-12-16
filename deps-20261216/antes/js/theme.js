// Script clássico (não módulo) no <head>: aplica o tema antes do primeiro paint.
// Sem escolha salva, segue o sistema operacional.
(() => {
  let saved = null;
  try {
    // store.set grava em JSON: '"light"'.
    saved = JSON.parse(localStorage.getItem("rr:theme"));
  } catch {}
  const prefersLight = matchMedia("(prefers-color-scheme: light)").matches;
  const theme =
    saved === "light" || saved === "dark"
      ? saved
      : prefersLight
        ? "light"
        : "dark";
  document.documentElement.dataset.theme = theme;

  // Fontes do Google entram por script: <link> no HTML bloqueava o primeiro
  // paint até o CSS externo chegar. Fallback de sistema aparece antes (swap).
  const fonts = document.createElement("link");
  fonts.rel = "stylesheet";
  fonts.href =
    "https://fonts.googleapis.com/css2?family=Sora:wght@500;700;800&family=Inter:wght@400;500;600&display=swap";
  document.head.append(fonts);
})();
