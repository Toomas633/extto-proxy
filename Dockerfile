FROM node:26-alpine

USER node

WORKDIR /app

COPY server.js ./
COPY src/ ./src/

ENV NODE_ENV=production \
    TZ=UTC \
    BASE_URL=https://extranet.torrentbay.st \
    SOLVER_URL=http://flaresolverr:8191/v1 \
    API_KEY=generate_your_api_key_here \
    WITH_ADULT=true \
    STRIP_SEASON_FROM_SEARCH=true \
    ENABLE_IMDB_SEARCH=true

EXPOSE 8998

CMD ["node", "server.js"]
