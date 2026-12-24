// Dashboard com agenda fictícia, para ver o app e refazer os prints do README
// sem raspar nada. Uso: bun run demo (banco em /tmp, porta em PORT ou 3000).
import { env } from "../src/config/env.ts";
import { db, upsertEvent } from "../src/db.ts";
import type { WeatherMap } from "../src/web/catalog.ts";
import { geoKey } from "../src/web/geocode.ts";
import { CITY_COORDS } from "../src/web/places.ts";
import { serve } from "../src/web/server.ts";
import { cacheCoord, saveSnapshot } from "../src/web/store.ts";

// O seed apaga a agenda: só roda num banco de demonstração.
if (!/demo/.test(env.dbPath))
  throw new Error(
    `DB_PATH=${env.dbPath} não parece banco de demonstração; use "bun run demo".`,
  );

const hoje = new Date().toLocaleDateString("en-CA", {
  timeZone: "America/Sao_Paulo",
});

const addDays = (dia: string, n: number) =>
  new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

type Role = {
  em: number;
  title: string;
  time?: string;
  fim?: string;
  venue: string;
  city: string;
  price?: string;
  dias?: number;
  idade?: string;
  status?: string;
  loja?: string;
  texto?: string;
};

const LOCAIS: Record<string, [city: string, dLat: number, dLng: number]> = {
  "Teatro do Ipê": ["Franca", 0.004, 0.006],
  "Armazém 1928": ["Franca", -0.012, 0.011],
  "Praça do Coreto": ["Franca", 0.001, -0.002],
  "Ginásio das Colinas": ["Franca", 0.016, -0.014],
  "Galpão Mogiana": ["Ribeirão Preto", 0.01, 0.008],
  "Teatro Laranjeiras": ["Ribeirão Preto", -0.008, 0.004],
  "Parque do Cafezal": ["Ribeirão Preto", -0.022, -0.016],
  "Sítio Boa Vista": ["Batatais", 0.012, 0.02],
  "Recinto da Estação": ["Uberaba", -0.01, 0.012],
};

const AGENDA: Role[] = [
  {
    em: 0,
    title: "Feira gastronômica do Coreto",
    time: "18:00",
    fim: "22:30",
    venue: "Praça do Coreto",
    city: "Franca",
    price: "Entrada gratuita",
    idade: "Livre",
    texto: "Doze barracas, chopp artesanal e música ao vivo no coreto.",
  },
  {
    em: 0,
    title: "Stand-up: Noite da Comédia Caipira",
    time: "20:30",
    fim: "22:00",
    venue: "Teatro Laranjeiras",
    city: "Ribeirão Preto",
    price: "R$ 45 a R$ 90",
    idade: "14 anos",
  },
  {
    em: 0,
    title: "Orquestra Jovem do Cerrado: concerto de Natal",
    time: "19:30",
    fim: "21:00",
    venue: "Teatro do Ipê",
    city: "Franca",
    price: "Entrada gratuita",
    idade: "Livre",
  },
  {
    em: 1,
    title: "Baile do Armazém: anos 80 e 90",
    time: "22:00",
    fim: "04:00",
    venue: "Armazém 1928",
    city: "Franca",
    price: "R$ 40",
    idade: "18 anos",
    loja: "https://www.sympla.com.br/evento/demo-baile",
    texto:
      "Duas pistas, DJs convidados e hits dos anos 80 e 90 até de madrugada.",
  },
  {
    em: 1,
    title: "Circo Estrela do Interior",
    time: "16:00",
    fim: "17:40",
    venue: "Parque do Cafezal",
    city: "Ribeirão Preto",
    price: "R$ 30",
    dias: 9,
    idade: "Livre",
  },
  {
    em: 2,
    title: "Banda Trem das Onze Horas: tributo ao rock nacional",
    time: "21:00",
    fim: "23:30",
    venue: "Galpão Mogiana",
    city: "Ribeirão Preto",
    price: "R$ 60",
    idade: "16 anos",
    loja: "https://www.sympla.com.br/evento/demo-rock",
  },
  {
    em: 2,
    title: "Corrida das Colinas 5 km e 10 km",
    time: "07:00",
    fim: "10:00",
    venue: "Ginásio das Colinas",
    city: "Franca",
    price: "R$ 85",
    idade: "16 anos",
  },
  {
    em: 2,
    title: "Roda de samba no quintal",
    time: "15:00",
    fim: "19:00",
    venue: "Sítio Boa Vista",
    city: "Batatais",
    price: "R$ 25",
    idade: "Livre",
  },
  {
    em: 3,
    title: "Teatro infantil: O Tatu que Queria Voar",
    time: "11:00",
    fim: "12:00",
    venue: "Teatro do Ipê",
    city: "Franca",
    price: "R$ 20",
    idade: "Livre",
  },
  {
    em: 3,
    title: "Feira do vinil e do café",
    time: "09:00",
    fim: "17:00",
    venue: "Praça do Coreto",
    city: "Franca",
    price: "Entrada gratuita",
    idade: "Livre",
  },
  {
    em: 5,
    title: "Exposição Ferrovias do Interior",
    time: "10:00",
    venue: "Galpão Mogiana",
    city: "Ribeirão Preto",
    price: "Entrada gratuita",
    dias: 40,
    idade: "Livre",
  },
  {
    em: 7,
    title: "Réveillon do Recinto com queima de fogos",
    time: "21:00",
    fim: "05:00",
    venue: "Recinto da Estação",
    city: "Uberaba",
    price: "R$ 120",
    idade: "18 anos",
    loja: "https://www.sympla.com.br/evento/demo-reveillon",
  },
  {
    em: 9,
    title: "Festival de Forró Pé de Serra",
    time: "20:00",
    fim: "02:00",
    venue: "Armazém 1928",
    city: "Franca",
    price: "R$ 50",
    idade: "16 anos",
    status: "ultimos",
  },
  {
    em: 10,
    title: "Basquete: Franca Colinas x Ribeirão",
    time: "19:00",
    fim: "21:00",
    venue: "Ginásio das Colinas",
    city: "Franca",
    price: "R$ 30",
    idade: "Livre",
  },
  {
    em: 12,
    title: "Musical A Moça do Trem",
    time: "20:00",
    fim: "22:10",
    venue: "Teatro Laranjeiras",
    city: "Ribeirão Preto",
    price: "R$ 70 a R$ 140",
    idade: "10 anos",
    status: "esgotado",
  },
  {
    em: 16,
    title: "Oficina de cerâmica para iniciantes",
    time: "14:00",
    fim: "17:00",
    venue: "Teatro do Ipê",
    city: "Franca",
    price: "R$ 35",
    idade: "12 anos",
  },
];

db.exec("DELETE FROM events; DELETE FROM event_offers; DELETE FROM geocache;");
for (const r of AGENDA) {
  const date = addDays(hoje, r.em);
  const ev = {
    title: r.title,
    date,
    time: r.time ?? null,
    end_time: r.fim ?? null,
    end_date: r.dias ? addDays(date, r.dias) : null,
    venue: r.venue,
    city: r.city,
    price: r.price ?? null,
    link: r.loja ?? `https://example.com/${encodeURIComponent(r.title)}`,
    image: null,
    description: r.texto ?? null,
    age_rating: r.idade ?? null,
  };
  upsertEvent(ev);
  // Mesmo rolê em outra bilheteria: mostra o bloco "Onde comprar".
  if (r.loja)
    upsertEvent({
      ...ev,
      price: `R$ ${Number(r.price?.match(/\d+/)?.[0]) + 8}`,
      link: r.loja.replace("www.sympla.com.br", "www.guicheweb.com.br"),
    });
  if (r.status)
    db.prepare("UPDATE events SET status = ? WHERE title = ?").run(
      r.status,
      r.title,
    );
}
// Só os dois últimos ficam com o selo NOVO (entrou nas últimas 24 h).
db.prepare("UPDATE events SET created_at = ? WHERE date < ?").run(
  `${addDays(hoje, -7)}T12:00:00.000Z`,
  addDays(hoje, 11),
);
for (const [venue, [city, dLat, dLng]] of Object.entries(LOCAIS)) {
  const c = CITY_COORDS[city];
  cacheCoord(geoKey({ venue, city }), { lat: c.lat + dLat, lng: c.lng + dLng });
}

const clima: WeatherMap = {};
for (const city of new Set(AGENDA.map((r) => r.city)))
  clima[city] = Object.fromEntries(
    Array.from({ length: 16 }, (_, i) => [
      addDays(hoje, i),
      {
        min: 18 + (i % 3),
        max: 28 + (i % 4),
        chuva: (i * 23) % 80,
        code: i % 3 === 2 ? 61 : 2,
      },
    ]),
  );
saveSnapshot("clima", clima);
saveSnapshot("cinema", []);

serve(env.port);
