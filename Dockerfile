FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY web/ ./web/
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json config.example.json ./
COPY bin/ ./bin/
COPY src/ ./src/
COPY --from=build /app/web/out/ ./web/out/
RUN mkdir /data && chown node:node /data
ENV RIVERHUSH_HOME=/data RIVERHUSH_HOST=0.0.0.0
USER node
EXPOSE 8080
ENTRYPOINT ["node", "bin/riverhush.js"]
CMD ["web", "--no-open"]
