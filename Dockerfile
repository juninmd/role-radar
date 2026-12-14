FROM oven/bun:1-slim
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY src ./src
COPY public ./public

# executa app sem privilegio (DS-0002); /data já nasce gravável por ele
RUN groupadd -g 10001 app && useradd -u 10001 -m -g app -s /bin/sh app \
  && mkdir -p /data && chown app:app /data
ENV DB_PATH=/data/store.db
VOLUME ["/data"]
USER app
CMD ["bun", "run", "src/index.ts"]
