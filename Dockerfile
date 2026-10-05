# One image serves the API and the built client (Express serves client/dist). Wildcard hostnames are routed by the app itself.
FROM node:24-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY client/package*.json client/
RUN npm --prefix client ci
COPY client client
RUN npm --prefix client run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080 UPLOAD_DIR=/data/uploads
COPY --from=build /app/node_modules node_modules
COPY package*.json db.js ./
COPY server server
COPY --from=build /app/client/dist client/dist
EXPOSE 8080
CMD ["node", "server/index.js"]
