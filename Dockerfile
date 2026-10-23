FROM node:22-slim AS build
WORKDIR /app
COPY package.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm install
COPY . .
RUN npm run build
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app .
RUN npm prune --omit=dev && useradd -r -u 1001 app && chown -R app /app
USER app
EXPOSE 5000
CMD ["node","server/src/index.js"]
