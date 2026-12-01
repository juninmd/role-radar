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
})();
