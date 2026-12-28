FROM mcr.microsoft.com/playwright:v1.60.0-jammy

WORKDIR /app

COPY package*.json ./
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pip \
  && pip3 install --no-cache-dir msoffcrypto-tool openpyxl \
  && rm -rf /var/lib/apt/lists/*

RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production
ENV FRESHON_HEADLESS=true
ENV NODE_OPTIONS=--max-old-space-size=320

EXPOSE 10000

# Limit dormant allocator arenas left by short-lived report workers.
ENV MALLOC_ARENA_MAX=2
ENV MALLOC_TRIM_THRESHOLD_=131072
CMD ["node", "--expose-gc", "src/startup.js"]
