# Stage 1: Build the customized Bigcapital webapp and its shared workspace deps
FROM node:22-alpine AS builder

WORKDIR /app

ENV HUSKY=0
ENV NODE_OPTIONS=--max-old-space-size=3072
ENV VITE_SKIP_LEGACY=true

RUN npm install -g pnpm@9.15.9

# Copy workspace manifests and shared packages first for better Docker layer caching
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml lerna.json ./
COPY packages/webapp/package.json ./packages/webapp/
COPY shared ./shared

# Install only webapp and its workspace dependencies (skips server & playwright)
RUN pnpm install --frozen-lockfile --filter "@bigcapital/webapp..."

# Build shared workspace packages in their own cached layer
RUN pnpm --filter "@bigcapital/utils" \
         --filter "@bigcapital/sdk-ts" \
         --filter "@bigcapital/pdf-templates" \
         --filter "@bigcapital/email-components" \
         run build

# Copy webapp source and build the production bundle
COPY packages/webapp ./packages/webapp
RUN pnpm --filter "@bigcapital/webapp" run build

# Stage 2: Serve static assets with nginx
FROM nginx:stable-alpine

COPY packages/webapp/nginx/sites/default.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/packages/webapp/dist /usr/share/nginx/html

EXPOSE 80
