FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
RUN test "$VITE_SUPABASE_URL" = "https://ldhknedocspavyunogwt.supabase.co"
ENV VITE_SUPABASE_URL=${VITE_SUPABASE_URL}
ENV VITE_SUPABASE_PUBLISHABLE_KEY=${VITE_SUPABASE_PUBLISHABLE_KEY}
RUN node -e 'const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? ""; if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) { console.error("invalid public build configuration"); process.exit(1); }'
RUN npm run build

FROM nginx:1.29-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
RUN rm -rf /usr/share/nginx/html/*
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
