FROM node:20-alpine

WORKDIR /app

# install deps first (cache layer)
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# copy app code
COPY . .

ENV NODE_ENV=production
ENV PORT=3030
EXPOSE 3030

# healthcheck hits the public settings endpoint
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/settings || exit 1

CMD ["node", "server.js"]
