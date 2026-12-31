FROM node:22-bookworm-slim AS admin
WORKDIR /app/admin
COPY admin/package*.json ./
RUN npm ci --no-audit
COPY admin/ ./
ARG VITE_CLERK_PUBLISHABLE_KEY
ARG VITE_API_URL=/api
RUN test -n "$VITE_CLERK_PUBLISHABLE_KEY" && npm run build

FROM node:22-bookworm-slim
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --no-audit --omit=dev && npm cache clean --force
COPY backend/src/ ./src/
COPY --from=admin /app/admin/dist /app/admin/dist
ENV NODE_ENV=production PORT=3000
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "src/server.js"]
