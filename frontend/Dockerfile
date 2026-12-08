FROM node:24-bookworm-slim AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /site
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS site
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /site
COPY --from=build --chown=node:node /site/.next/standalone ./
COPY --from=build --chown=node:node /site/.next/static ./.next/static
COPY --from=build --chown=node:node /site/server ./server
COPY --from=build --chown=node:node /site/lib/lead-tags.ts ./lib/lead-tags.ts
COPY --from=taxonomy catalog-taxonomy.tsv.gz ./data/seo-migration/catalog-taxonomy.tsv.gz
COPY --from=calculator calc-core.js ./core/calc-core.cjs
COPY --from=calculator calc.js ./core/calc-view.cjs
RUN mkdir -p /srv/auction-photos && chown node:node /srv/auction-photos
USER node
EXPOSE 3000
CMD ["node", "server.js"]
