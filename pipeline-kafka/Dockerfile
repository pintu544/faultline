FROM node:24-slim
WORKDIR /usr/src/app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY . ./
CMD ["node", "index.js"]
