FROM node:20-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM nginx:1.27-alpine

COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY scripts/nginx-trusted-proxy.sh /docker-entrypoint.d/40-trusted-proxy.sh
RUN chmod +x /docker-entrypoint.d/40-trusted-proxy.sh

EXPOSE 80
