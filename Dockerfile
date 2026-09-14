FROM node:24-bookworm-slim

WORKDIR /app
COPY package.json config.example.json ./
COPY bin/ ./bin/
COPY src/ ./src/
COPY web/ ./web/
RUN mkdir /data && chown node:node /data
ENV RIVERHUSH_HOME=/data RIVERHUSH_HOST=0.0.0.0
USER node
EXPOSE 8080
ENTRYPOINT ["node", "bin/riverhush.js"]
CMD ["web", "--no-open"]
