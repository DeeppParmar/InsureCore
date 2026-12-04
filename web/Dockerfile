FROM node:22-alpine AS builder
WORKDIR /app
COPY web/package*.json ./web/
RUN npm --prefix web ci
COPY web ./web
RUN npm --prefix web run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/web/package*.json ./web/
COPY --from=builder /app/web/node_modules ./web/node_modules
COPY --from=builder /app/web/.next ./web/.next
EXPOSE 3000
CMD ["npm", "--prefix", "web", "run", "start"]
