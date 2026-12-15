/** "www.sympla.com.br" → "sympla.com.br"; link que não é http(s) não é oferta. */
export function offerHost(link: string | null | undefined): string | null {
  const t = link?.trim();
  if (!t || !/^https?:\/\//i.test(t) || /[\r\n]/.test(t)) return null;
  try {
    return new URL(t).hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

// Nome da bilheteria pelo domínio do link: "onde compro" sem abrir o link.
export const VENDAS: [RegExp, string][] = [
  [/sympla\.com\.br/, "Sympla"],
  [/q2ingressos|quero2ingressos/, "Q2 Ingressos"],
  [/eventoon/, "Evento ON"],
  [/zig\.tickets/, "Zig"],
  [/duoticket/, "Duoticket"],
  [/oticket/, "OTicket"],
  [/guicheweb/, "Guichê Web"],
  [/articket/, "Articket"],
  [/megabilheteria/, "Mega Bilheteria"],
  [/blueticket/, "Blueticket"],
  [/ingressodigital/, "Ingresso Digital"],
  [/ingressonacional/, "Ingresso Nacional"],
  [/minhaentrada/, "Minha Entrada"],
  [/bilheteriaexpress/, "Bilheteria Express"],
  [/bilheteriadigital/, "Bilheteria Digital"],
  [/clubedoingresso/, "Clube do Ingresso"],
  [/uhuu/, "Uhuu"],
  [/ingresso\.com/, "Ingresso.com"],
  [/sescsp/, "Sesc"],
  [/sesisp/, "SESI-SP"],
  [/corridasbr/, "CorridasBR (inscrições com a organização)"],
  [/theatropedro2/, "Theatro Pedro II"],
  [/feverup/, "Fever"],
  [/ticket360/, "Ticket360"],
  [/ticketfacil/, "Ticket Fácil"],
  [/bolashow/, "Bolashow"],
];

export function vendaEm(link: string | null): string | null {
  // "https://" sem host não é URL válida: sem vendas, sem derrubar o digest.
  const host = offerHost(link);
  return host ? (VENDAS.find(([re]) => re.test(host))?.[1] ?? null) : null;
}
