FROM node:22-bookworm-slim
# git is required by the worker to clone and bundle repositories.
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY src/worker/package.json src/worker/package-lock.json src/worker/
RUN npm ci --prefix src/worker
COPY . .
RUN npm run build
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start"]
