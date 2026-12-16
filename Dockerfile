# Dependencias de producao num estagio com shell; o runtime e o distroless do Bun
# (glibc, sem shell nem apt), que segue compativel com o sqlite-vec.
FROM oven/bun:1-slim AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production \
  && mkdir -p /data

FROM oven/bun:1-distroless
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json bun.lock ./
COPY src ./src
COPY public ./public

# executa app sem privilegio (DS-0002); mesmo uid 10001 de antes, para o PVC
# e o initContainer de chown continuarem valendo. /data ja nasce gravavel por ele.
COPY --from=deps --chown=10001:10001 /data /data
ENV DB_PATH=/data/store.db
VOLUME ["/data"]
USER 10001:10001
# O ENTRYPOINT da imagem distroless ja e o bun.
CMD ["run", "src/index.ts"]
