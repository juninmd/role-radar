/** Evento já extraído de uma fonte, antes do filtro de região e do upsert. */
export interface Parsed {
  title: string;
  date: string;
  time: string | null;
  venue: string | null;
  city: string | null;
  price: string | null;
  link: string;
  image: string | null;
}

const MESES: Record<string, string> = {
  jan: "01",
  fev: "02",
  mar: "03",
  abr: "04",
  mai: "05",
  jun: "06",
  jul: "07",
  ago: "08",
  set: "09",
  out: "10",
  nov: "11",
  dez: "12",
};

// Dia que existe no calendário: rejeita 31/02 e 00/13.
const valido = (ano: number, mes: number, dia: number) => {
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return (
    d.getUTCFullYear() === ano &&
    d.getUTCMonth() === mes - 1 &&
    d.getUTCDate() === dia
  );
};

// HTML trata nomes de entidade sem diferenciar caixa (&AMP; é &).
const NOMES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
]);

// Surrogate isolado e código fora de Unicode não viram caractere.
function entidade(nome: string): string | null {
  if (nome[0] !== "#") return NOMES.get(nome.toLowerCase()) ?? null;
  const hex = nome[1] === "x" || nome[1] === "X";
  const cod = Number.parseInt(nome.slice(hex ? 2 : 1), hex ? 16 : 10);
  if (
    !Number.isFinite(cod) ||
    cod > 0x10ffff ||
    (cod >= 0xd800 && cod <= 0xdfff)
  )
    return null;
  return String.fromCodePoint(cod);
}

/** Tira tags e entidades, colapsa espaço. */
export const limpa = (s: string) =>
  s
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(
      /&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
      (m, nome: string) => entidade(nome) ?? m,
    )
    .replace(/\s+/g, " ")
    .trim();

// Duração do espetáculo ("Duração 2h30") vem antes do horário e não é início.
const DURACAO = /dura[çc][ãa]o\D{0,12}$/i;

// "21h00", "21:00", e também a hora cheia que os cartazes usam: "às 20h",
// "22H", "18 horas", "20hs". Hora fora de 0–23 não é horário.
const HORA =
  /(?<![\d/.])([01]?\d|2[0-3])(?:\s*[h:]\s*([0-5]\d)(?!\d)|\s*(?:h|hs|hrs?|horas?)(?![a-zà-ú\d]))/gi;

/** Primeiro horário que não seja duração, em HH:MM com zero à esquerda. */
function horaDeInicio(texto: string): string | null {
  for (const m of texto.matchAll(HORA)) {
    if (DURACAO.test(texto.slice(0, m.index))) continue;
    return `${m[1].padStart(2, "0")}:${m[2] ?? "00"}`;
  }
  // "21h" sem minutos; "18 anos" não casa porque exige o h colado.
  for (const m of texto.matchAll(/(?<!\d)(\d{1,2})\s?h(?![a-zà-ú\d])/gi)) {
    if (DURACAO.test(texto.slice(0, m.index)) || Number(m[1]) > 23) continue;
    return `${m[1].padStart(2, "0")}:00`;
  }
  return null;
}

/**
 * Data em português na forma que as bilheterias usam, com ou sem ano:
 * "14 de Ago às 19:00", "21 de agosto", "04 até 30/07 | Qui. 21h00", "12/09/2026".
 * Sem ano, assume o próximo em que a data ainda é futura.
 */
export function parseDataBr(
  raw: string,
  today: string,
): { date: string; time: string | null } | null {
  const texto = raw.trim();
  const hora = horaDeInicio(texto);

  // dd/mm/aaaa, dd.mm.aaaa, dd-mm-aaaa e dd/mm/aa
  // Ano de dois dígitos só com barra: "10-12-14" não é uma data.
  const completa = texto.match(
    /(?<!\d)(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/,
  );
  if (completa && (completa[4].length === 4 || completa[2] === "/")) {
    const ano4 = completa[4].length === 2 ? `20${completa[4]}` : completa[4];
    const [dia, mes, ano] = [completa[1], completa[3], ano4].map(Number);
    if (!valido(ano, mes, dia)) return null;
    return {
      date: `${ano4}-${completa[3].padStart(2, "0")}-${completa[1].padStart(2, "0")}`,
      time: hora,
    };
  }

  // "14 de Ago", "21 de agosto" e também "01 AGO" (cards sem a preposição).
  // Mês inteiro e sem letra colada: "10 Maria" e "2 dezenas" não são datas.
  const porExtenso = texto.match(
    /(?<!\d)(\d{1,2})º?\s*(?:de\s*)?(jan(?:eiro)?|fev(?:ereiro)?|mar(?:ço|co)?|abr(?:il)?|mai(?:o)?|jun(?:ho)?|jul(?:ho)?|ago(?:sto)?|set(?:embro)?|out(?:ubro)?|nov(?:embro)?|dez(?:embro)?)(?![a-zà-ú])\.?(?:\s*(?:de\s*)?(20\d{2})(?!\d))?/i,
  );
  // dd/mm sem ano — pega o ÚLTIMO (em "04 até 30/07" o que vale é o fim)
  const curtas = [...texto.matchAll(/(\d{1,2})\/(\d{1,2})(?!\/|\d)/g)];
  const alvo = porExtenso
    ? {
        dia: porExtenso[1],
        mes: MESES[porExtenso[2].toLowerCase().slice(0, 3)],
      }
    : curtas.length
      ? {
          dia: curtas[curtas.length - 1][1],
          mes: curtas[curtas.length - 1][2],
        }
      : null;
  if (!alvo?.mes) return null;

  const ano = Number(today.slice(0, 4));
  const dia = Number(alvo.dia);
  const mes = Number(alvo.mes);
  const iso = (y: number) =>
    `${y}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  // Ano escrito ("15 de novembro de 2027") manda: não se chuta outro.
  const anoEscrito = porExtenso?.[3] ? Number(porExtenso[3]) : null;
  if (anoEscrito)
    return valido(anoEscrito, mes, dia)
      ? { date: iso(anoEscrito), time: hora }
      : null;
  if (valido(ano, mes, dia) && iso(ano) >= today)
    return { date: iso(ano), time: hora };
  // Sem ano certo (ex.: 29/02 fora de bissexto), não chuta: só o próximo ano válido.
  return valido(ano + 1, mes, dia) ? { date: iso(ano + 1), time: hora } : null;
}

/**
 * Último dia de um evento a partir do início e do fim locais
 * ("YYYY-MM-DDTHH:MM…"). Festa que vira a madrugada — termina no dia seguinte
 * até as 8h — é de um dia só: sem isto o card dizia "sex. 30/10 a sáb. 31/10".
 * Fim "00:00" não conta como madrugada: há fonte que usa meia-noite como "sem hora".
 */
export function diaFinal(
  inicio: string,
  fim: string | null | undefined,
): string | null {
  const dia = inicio.slice(0, 10);
  const ultimo = fim?.slice(0, 10);
  if (!ultimo || !/^\d{4}-\d{2}-\d{2}$/.test(ultimo) || ultimo <= dia)
    return null;
  const seguinte = new Date(`${dia}T12:00:00Z`);
  seguinte.setUTCDate(seguinte.getUTCDate() + 1);
  const hora = fim?.slice(11, 16) ?? "";
  const madrugada =
    /^\d{2}:\d{2}$/.test(hora) && hora > "00:00" && hora <= "08:00";
  return ultimo === seguinte.toISOString().slice(0, 10) && madrugada
    ? null
    : ultimo;
}

/**
 * Classificação indicativa como cada fonte escreve ("Livre", "L", "18 anos",
 * "18+", "Classificação 16 anos") → "Livre" ou "16+". Fora de 10–18 é lixo.
 */
export function faixaEtaria(raw?: string | null): string | null {
  const t = (raw ?? "").trim();
  if (/^(livre|l)$/i.test(t) || /\blivre\b/i.test(t)) return "Livre";
  const n = Number(t.match(/\b(1[0-8])\s*(\+|anos)?/)?.[1]);
  return n >= 10 && n <= 18 ? `${n}+` : null;
}

// Rua de verdade, não nome de espaço ("CHF ESPAÇO CULTURAL"): tem número ou
// começa como logradouro.
const LOGRADOURO =
  /\d|^(r\.|rua|av\.?|avenida|al\.|alameda|rod\.?|rodovia|estrada|pra[çc]a|travessa|largo)\b/i;

/** Endereço publicável, ou null. */
export const endereco = (raw?: string | null): string | null => {
  const t = limpa(raw ?? "");
  return t.length >= 6 && LOGRADOURO.test(t) ? t : null;
};

/**
 * Trava de segurança da paginação, não um limite de produto: nenhuma fonte
 * chega perto disto (Sympla Ribeirão tem 4 páginas, Mega Bilheteria 3). Só
 * existe para um site que devolve "próxima página" para sempre não prender
 * a rodada inteira. Bater nela vira aviso no log.
 */
export const PAGINAS_SEGURANCA = 50;

export interface Pagina<T> {
  itens: T[];
  /** A fonte disse que acabou (last_page, página incompleta, só evento de fora). */
  fim?: boolean;
}

/**
 * Lê todas as páginas de uma listagem, da 1 em diante, até a fonte acabar:
 * página vazia, `fim` marcado, ou página que só repete itens já vistos (o
 * site ignorou o parâmetro de página e devolveu a mesma lista). Erro numa
 * página fica com o que já veio das anteriores.
 */
export async function todasAsPaginas<T>(
  fonte: string,
  buscar: (pagina: number) => Promise<Pagina<T>>,
  chave: (item: T) => string,
): Promise<T[]> {
  const todos: T[] = [];
  const vistos = new Set<string>();
  for (let pagina = 1; pagina <= PAGINAS_SEGURANCA; pagina++) {
    let p: Pagina<T>;
    try {
      p = await buscar(pagina);
    } catch (err) {
      if (pagina === 1) throw err;
      console.warn(`[${fonte}] página ${pagina} falhou: ${err}`);
      break;
    }
    const novos = p.itens.filter((it) => !vistos.has(chave(it)));
    for (const it of novos) vistos.add(chave(it));
    todos.push(...novos);
    if (!novos.length || p.fim) break;
    if (pagina === PAGINAS_SEGURANCA)
      console.warn(
        `[${fonte}] parou na trava de ${PAGINAS_SEGURANCA} páginas; pode haver mais`,
      );
  }
  return todos;
}
