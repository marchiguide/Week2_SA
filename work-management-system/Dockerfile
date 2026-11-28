# Work Management System · Node.js 24 (built-in node:sqlite, zero npm dependencies)
FROM node:24-alpine
ENV NODE_ENV=production \
    PORT=8080 \
    APP_TZ=Asia/Bangkok \
    DB_PATH=/data/wms.db \
    NODE_NO_WARNINGS=1
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY public ./public
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=6 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]
