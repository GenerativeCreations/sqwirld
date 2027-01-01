# Pinned to a specific 24.x minor (not the floating node:24-alpine) so a build is reproducible
# and a base-image change is a reviewable bump, not silent drift. (A8)
#
# Was node:20.19-alpine. Node 20 left Maintenance LTS in April 2026, so that base had stopped
# receiving security patches entirely and carried ~16 months of unpatched Alpine/OpenSSL
# userland underneath it. 24.x is the current in-support LTS line. (Deliberately NOT 26.)
# Bumping: pick a concrete minor from https://hub.docker.com/_/node tags — never `24-alpine`.
FROM public.ecr.aws/docker/library/node:24.18.0-alpine
# su-exec drops from root to `node` in the entrypoint after fixing volume ownership (see below).
RUN apk add --no-cache su-exec
WORKDIR /app
# Copy the lockfile too and install with `npm ci` so the COMMITTED ws version is exactly what
# ships. The old `COPY package.json` + `npm install` re-resolved ws@^8.17.0 fresh from the
# registry on every build, so the lockfile constrained nothing — a bad new release flowed
# straight to prod on the next push. (A8)
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=node:node server ./server
COPY --chown=node:node shared ./shared
COPY --chown=node:node public ./public
# A Railway volume mounts root-owned, which would leave a non-root process unable to write
# DATA_DIR (EACCES on the boot write-probe → refuse to start → healthcheck fail → restart loop).
# So we DON'T `USER node` here: the entrypoint starts as root ONLY to chown the mounted volume to
# `node`, then drops to `node` via su-exec and execs the server — the game process is never
# privileged (A8 preserved). See docker-entrypoint.sh.
COPY --chown=node:node docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh
EXPOSE 3000
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server/index.js"]
