/** Perguntas do "Fim de semana": [chave, título, [[valor, rótulo]]]. */
export const PLAN_Q = [
  [
    "company",
    "Com quem?",
    [
      ["sozinho", "🧍 Sozinho"],
      ["date", "💘 Date"],
      ["amigos", "🍻 Amigos"],
      ["familia", "👨‍👩‍👧 Família"],
    ],
  ],
  [
    "vibe",
    "Qual a vibe?",
    [
      ["agitar", "🔥 Agitar"],
      ["rir", "😂 Dar risada"],
      ["cultura", "🎭 Cultura"],
      ["relaxar", "😌 De boa"],
      ["comer", "🍔 Comer bem"],
      ["esporte", "🏀 Esporte"],
      ["surpresa", "🎁 Surpreenda"],
    ],
  ],
  [
    "budget",
    "Quanto por pessoa, no fim de semana todo?",
    [
      ["0", "Nada"],
      ["100", "Até R$100"],
      ["200", "Até R$200"],
      ["qualquer", "Tanto faz"],
    ],
  ],
  [
    "pace",
    "Qual o ritmo?",
    [
      ["leve", "🌿 1 por dia"],
      ["cheio", "⚡ Até 2 por dia"],
    ],
  ],
  [
    "reach",
    "Quão longe topa ir?",
    [
      ["5", "🚶 Perto (5 km)"],
      ["20", "🚗 Na cidade (20 km)"],
      ["120", "🛣️ Pego estrada"],
    ],
  ],
];

export const PLAN_DEFAULTS = {
  company: "amigos",
  vibe: "surpresa",
  budget: "200",
  pace: "cheio",
  reach: "20",
};

/** Resposta salva por outra versão (ou corrompida) volta ao padrão, campo a campo. */
export function planAnswers(saved) {
  const src = saved && typeof saved === "object" ? saved : {};
  return Object.fromEntries(
    PLAN_Q.map(([k, , opts]) => [
      k,
      opts.some(([v]) => v === src[k]) ? src[k] : PLAN_DEFAULTS[k],
    ]),
  );
}
