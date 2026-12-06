# אישורטאבו - production image
# Playwright base image: Chromium is needed for the online-form adapters (adapters/cityforms.js)
FROM mcr.microsoft.com/playwright:v1.59.1-noble
ENV NODE_ENV=production \
    TZ=Asia/Jerusalem \
    PORT=3000
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
RUN chmod +x docker-entrypoint.sh
EXPOSE 3000
ENTRYPOINT ["./docker-entrypoint.sh"]
