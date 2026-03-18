# ── Base: Node.js 22 (Debian Bookworm slim) ──────────────────
FROM node:22-bookworm-slim

# Bibliotecas de sistema necessárias para o Puppeteer/Chromium no Linux
RUN apt-get update && apt-get install -y \
  ca-certificates \
  fonts-liberation \
  libatk-bridge2.0-0 \
  libatk1.0-0 \
  libc6 \
  libcairo2 \
  libcups2 \
  libdbus-1-3 \
  libexpat1 \
  libfontconfig1 \
  libgbm1 \
  libgcc1 \
  libglib2.0-0 \
  libgtk-3-0 \
  libnspr4 \
  libnss3 \
  libpango-1.0-0 \
  libpangocairo-1.0-0 \
  libstdc++6 \
  libx11-6 \
  libx11-xcb1 \
  libxcb1 \
  libxcomposite1 \
  libxcursor1 \
  libxdamage1 \
  libxext6 \
  libxfixes3 \
  libxi6 \
  libxrandr2 \
  libxrender1 \
  libxss1 \
  libxtst6 \
  lsb-release \
  wget \
  xdg-utils \
  --no-install-recommends && rm -rf /var/lib/apt/lists/*

# Diretório de trabalho dentro do container
WORKDIR /app

# Copia package.json primeiro para aproveitar cache de layers
COPY package*.json ./

# Instala dependências (Puppeteer baixa o Chromium automaticamente)
RUN npm install --omit=dev

# Copia o restante do projeto
COPY . .

# Porta padrão (o Dokploy sobrescreve via variável PORT)
EXPOSE 3000

# Inicia o bot
CMD ["node", "server.js"]
