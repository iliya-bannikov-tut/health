FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build
WORKDIR /hub
COPY . .
RUN --mount=type=secret,id=ca,target=/run/ca.pem export NODE_USE_SYSTEM_CA=1 && if test -f /run/ca.pem; then export NODE_EXTRA_CA_CERTS=/run/ca.pem; fi && npm ci --ignore-scripts && npm run build && npm prune --omit=dev --ignore-scripts \
    && cp -r packages/storage/migrations dist/packages/storage/ \
    && cp package.json dist/ && chmod -R a+rX dist && mv node_modules dist/

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
COPY --from=build /hub/dist /hub
WORKDIR /hub
USER node
