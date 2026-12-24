import { beforeEach, expect, test } from "bun:test";
import { handleCommand } from "../src/bot.ts";
import {
  db,
  getChatPreferences,
  setChatPreferences,
  upsertEvent,
} from "../src/db.ts";

const cmd = (command: string, texto: string) =>
  handleCommand({ command, args: texto.split(/\s+/) }, "100")[0]?.text ?? "";
const prefs = () => getChatPreferences("100");

beforeEach(() => {
  db.exec("DELETE FROM events; DELETE FROM chat_preferences;");
});

// Quem escreve em português digita o acento: "comédia" caía em "Categoria inválida".
test("/categoria aceita acento, plural, stand-up e o formato com | da ajuda", () => {
  for (const [texto, esperado] of [
    ["comédia", ["comedia"]],
    ["Shows festas", ["show", "festa"]],
    ["stand-up", ["comedia"]],
    ["stand up", ["comedia"]],
    ["show|teatro", ["show", "teatro"]],
    ["show, cinema", ["show", "cinema"]],
    ["show show", ["show"]],
  ] as const) {
    cmd("categoria", texto);
    expect(prefs().filter_categories).toEqual([...esperado]);
  }
});

test("/categoria avisa o que não entendeu, em vez de engolir metade do pedido", () => {
  const txt = cmd("categoria", "show churrascada");
  expect(prefs().filter_categories).toEqual(["show"]);
  expect(txt).toContain("churrascada");
  expect(cmd("categoria", "constructor")).toContain("Categoria inválida");
});

// "Cidade silenciada!" para um nome que não existe no radar: nada era silenciado.
test("/silenciar só confirma cidade que existe no radar", () => {
  upsertEvent({
    title: "Show Exemplo",
    date: "2099-01-01",
    time: "20:00",
    venue: "Teatro Exemplo",
    city: "Ribeirão Preto",
    price: null,
    link: "https://ev.test/1",
    image: null,
  });
  expect(cmd("silenciar", "Ribeirao Pretto")).toContain("Não conheço");
  expect(prefs().silenced_cities).toEqual([]);

  // Sigla do estado colada: guarda o nome do radar, que é o que o filtro compara.
  expect(cmd("silenciar", "ribeirao preto/SP")).toContain("Ribeirão Preto");
  expect(prefs().silenced_cities).toEqual(["Ribeirão Preto"]);
  expect(
    handleCommand({ command: "dia", args: ["2099-01-01"] }, "100")[0]?.text,
  ).toContain("Nenhum evento");
});

test("/silenciar ainda desliga um nome antigo que já estava salvo", () => {
  db.prepare(
    "INSERT INTO chat_preferences (chat_id, silenced_cities, filter_categories) VALUES (?, ?, ?)",
  ).run("100", "Lugar Antigo", "");
  expect(cmd("silenciar", "lugar antigo")).toContain("reativada");
  expect(prefs().silenced_cities).toEqual([]);

  // Grafia antiga da mesma cidade sai com o nome certo, sem ficar presa na lista.
  setChatPreferences({
    chat_id: "100",
    silenced_cities: ["ribeirao preto/SP"],
    filter_categories: [],
  });
  expect(cmd("silenciar", "Ribeirão Preto")).toContain("reativada");
  expect(prefs().silenced_cities).toEqual([]);
});

// "/silenciar Franca, Batatais" silenciava só uma, e a outra seguia aparecendo.
test("/silenciar aceita várias cidades na mesma mensagem", () => {
  const txt = cmd("silenciar", "franca, Batatais e ribeirao preto");
  expect(txt).toContain("*Franca*, *Batatais*, *Ribeirão Preto* silenciadas");
  expect(prefs().silenced_cities).toEqual([
    "Franca",
    "Batatais",
    "Ribeirão Preto",
  ]);

  // Alterna cada uma, e avisa o que não conhece sem perder o resto.
  const outra = cmd("silenciar", "Batatais, Uberaba e Lugar Nenhum");
  expect(outra).toContain("*Uberaba* silenciada");
  expect(outra).toContain("*Batatais* reativada");
  expect(outra).toContain("Não conheço a cidade *Lugar Nenhum*.");
  expect(prefs().silenced_cities).toEqual([
    "Franca",
    "Ribeirão Preto",
    "Uberaba",
  ]);
});

test("/silenciar com a mesma cidade repetida não liga e desliga", () => {
  cmd("silenciar", "Franca, franca/SP");
  expect(prefs().silenced_cities).toEqual(["Franca"]);
  expect(cmd("silenciar", ",")).toContain("nada mudou");
});
