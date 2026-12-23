FROM node:22-alpine
RUN apk add --no-cache openssl

EXPOSE 3000

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json* ./
COPY extensions/free-gift-discount/package.json ./extensions/free-gift-discount/package.json
COPY extensions/free-gift-checkout-validation/package.json ./extensions/free-gift-checkout-validation/package.json

RUN npm ci --include=dev && npm cache clean --force

COPY . .

RUN npm run build
RUN npm prune --omit=dev

CMD ["npm", "run", "docker-start"]
