# syntax=docker/dockerfile:1
# 22.23.4-alpine
FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS build

ARG APP_ENV=prod
ARG RELEASE_VERSION
ARG APP_VERSION
ARG POSTHOG_PROJECT_ID
ARG POSTHOG_HOST
ARG GITHUB_ACTIONS
ARG GITHUB_SHA
ARG GITHUB_REF_NAME
ARG GITHUB_REPOSITORY
ARG GITHUB_SERVER_URL
ENV VITE_MODE=$APP_ENV \
  RELEASE_VERSION=$RELEASE_VERSION \
  APP_VERSION=$APP_VERSION \
  POSTHOG_PROJECT_ID=$POSTHOG_PROJECT_ID \
  POSTHOG_HOST=$POSTHOG_HOST \
  GITHUB_ACTIONS=$GITHUB_ACTIONS \
  GITHUB_SHA=$GITHUB_SHA \
  GITHUB_REF_NAME=$GITHUB_REF_NAME \
  GITHUB_REPOSITORY=$GITHUB_REPOSITORY \
  GITHUB_SERVER_URL=$GITHUB_SERVER_URL

WORKDIR /opt/plumber
COPY . ./
RUN npm install -g pnpm@12.11.2
# The token lives only in this RUN's environment, so no layer or config file stores it.
RUN --mount=type=secret,id=NPM_TASKFORCESH_TOKEN \
  pnpm_config__auth="{\"https://npm.taskforce.sh\":{\"@taskforcesh\":{\"authToken\":\"$(cat /run/secrets/NPM_TASKFORCESH_TOKEN)\"}}}" \
  pnpm install --frozen-lockfile
# The PostHog API key is mounted only for the build that uploads source maps.
# Builds without a key skip the upload; maps are always removed before the
# frontend artifact is copied into the runtime image.
RUN --mount=type=secret,id=POSTHOG_API_KEY,env=POSTHOG_API_KEY \
  pnpm run build && \
  find packages/frontend/dist -name '*.map' -delete
# `pnpm deploy` materializes a self-contained node_modules for one workspace
# package (resolving symlinks and workspace:* deps into real files), unlike
# npm's flat hoisting where backend's deps lived in the root node_modules.
# `dist/` is gitignored, so `pnpm deploy` won't carry it — copied separately below.
# IMPORTANT: needs pnpm >= 12.2. Older versions re-resolve from the registry instead of using the lockfile.
# deploy can refetch @taskforcesh packages, and the install step's credentials are gone by now.
RUN --mount=type=secret,id=NPM_TASKFORCESH_TOKEN \
  pnpm_config__auth="{\"https://npm.taskforce.sh\":{\"@taskforcesh\":{\"authToken\":\"$(cat /run/secrets/NPM_TASKFORCESH_TOKEN)\"}}}" \
  pnpm --filter backend deploy --prod ./deploy/backend

# 22.23.4-alpine
FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS main

# The backend reads APP_VERSION at runtime. Build args do not carry across stages.
ARG APP_VERSION
# IMPORTANT: Datadog Deployment Tracking detects deploys from DD_VERSION changes.
ENV APP_VERSION=$APP_VERSION \
  DD_VERSION=$APP_VERSION

WORKDIR /opt/plumber

COPY --from=build /opt/plumber/packages/backend/dist ./packages/backend/dist
COPY --from=build /opt/plumber/deploy/backend/package.json ./packages/backend/package.json
COPY --from=build /opt/plumber/deploy/backend/node_modules ./packages/backend/node_modules
COPY --from=build /opt/plumber/packages/frontend/dist ./packages/frontend/dist

EXPOSE 8080
CMD ["node", "packages/backend/dist/server.js"]
