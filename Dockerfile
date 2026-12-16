FROM node:24-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
# xlsx 的修補版（0.20.x）不在 npm，隨專案放在 server/vendor（server/Dockerfile 也用同一份）
COPY server/vendor ./server/vendor
RUN npm ci

COPY . .
RUN npm run build

FROM nginx:1.30-alpine

COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY scripts/nginx-trusted-proxy.sh /docker-entrypoint.d/40-trusted-proxy.sh
RUN chmod +x /docker-entrypoint.d/40-trusted-proxy.sh

EXPOSE 80
