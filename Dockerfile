FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json server.js ./
RUN npm ci --omit=dev
COPY lib ./lib
COPY public ./public
COPY demo/demo.html ./demo/demo.html
CMD ["node","server.js"]
