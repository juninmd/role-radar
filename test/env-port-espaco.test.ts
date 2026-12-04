import { expect, test } from "bun:test";

// PORT só com espaços virava Number("  ") = 0, ou seja, porta aleatória do SO.
test("PORT só com espaços usa a porta padrão", async () => {
  process.env.PORT = "   ";
  try {
    const caminho: string = "../src/config/env.ts?port-espaco";
    const { env } = await import(caminho);
    expect(env.port).toBe(3000);
  } finally {
    delete process.env.PORT;
  }
});
