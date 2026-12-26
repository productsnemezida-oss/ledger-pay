FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
COPY prisma ./prisma
RUN npm ci
COPY src ./src
COPY test ./test
COPY tsconfig.json demo.mjs ./
RUN npm run build
USER node
ENV HOST=0.0.0.0
EXPOSE 3000
CMD ["sh", "-c", "npm run migrate && npm start"]
