# All files are portable JS. No architecture-specific build steps.
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production BIND_ADDRESS=0.0.0.0 PORT=8080
COPY package.json server.js ./
COPY docs/ ./docs/
COPY espn/ ./espn/
COPY ui/ ./ui/
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node","-e","fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server.js"]
