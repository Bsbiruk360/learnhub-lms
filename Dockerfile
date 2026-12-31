FROM node:22.16-bookworm-slim
ENV NODE_ENV=production \
    PORT=3000 \
    DB_FILE=/data/lms.db \
    UPLOAD_DIR=/data/uploads \
    BACKUP_DIR=/data/backups
WORKDIR /app
COPY . /app
RUN mkdir -p /data/uploads /data/backups && chown -R node:node /app /data
USER node
EXPOSE 3000
CMD ["node", "--no-warnings", "server.js"]
