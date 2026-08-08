FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM nginx:1.29-alpine
ENV NGINX_ENVSUBST_FILTER=^SUPABASE_PUBLISHABLE_KEY$
COPY deploy/default.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/10-validate-env.sh /docker-entrypoint.d/10-validate-env.sh
RUN chmod +x /docker-entrypoint.d/10-validate-env.sh
RUN rm -rf /usr/share/nginx/html/*
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
