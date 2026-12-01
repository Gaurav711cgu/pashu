# Production Dockerfile for Pashu Mitra
# Zero external runtime dependencies — runs on official lightweight Node LTS
FROM node:22-alpine

# Set working directory
WORKDIR /app

# Set production environment
ENV NODE_ENV=production
ENV PORT=8080
ENV HOST=0.0.0.0
ENV APP_MODE=live
ENV DATA_DIR=/app/data

# Create data and uploads directories with permissions for node user
RUN mkdir -p /app/data && chown -R node:node /app

# Copy application files
COPY --chown=node:node package.json .
COPY --chown=node:node server.js .
COPY --chown=node:node create-admin.js .
COPY --chown=node:node seed.js .
COPY --chown=node:node lib/ ./lib/
COPY --chown=node:node ai/ ./ai/
COPY --chown=node:node public/ ./public/
COPY --chown=node:node db/ ./db/
COPY --chown=node:node scripts/ ./scripts/

# Switch to non-root user for security
USER node

# Expose server port
EXPOSE 8080

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1));"

# Launch Pashu Mitra server
CMD ["node", "server.js"]
