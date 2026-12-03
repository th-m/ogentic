# syntax=docker/dockerfile:1
FROM nginx:1.28-alpine@sha256:a8b39bd9cf0f83869a2162827a0caf6137ddf759d50a171451b335cecc87d236 AS gateway
COPY --chmod=0644 gateway.conf /etc/nginx/nginx.conf
USER 101:101
ENTRYPOINT ["nginx", "-g", "daemon off;"]

FROM node:24-bookworm-slim AS extension
ARG TARGETARCH
WORKDIR /opt/extension
COPY extension/package*.json ./
# tree-sitter-json 0.24.8 ships an x86-64 binary in its Linux ARM64 prebuild.
RUN npm ci --omit=dev --ignore-scripts \
    && if [ "$TARGETARCH" = arm64 ]; then \
        apt-get update \
        && apt-get install -y --no-install-recommends g++ make python3 \
        && rm -rf /var/lib/apt/lists/* \
        && rm node_modules/tree-sitter-json/prebuilds/linux-arm64/tree-sitter-json.node \
        && npm_package_config_node_gyp_nodedir=/usr/local npm rebuild tree-sitter-json; \
    fi \
    && node -e "require('tree-sitter-json')"
COPY extension/extension.cjs ./

FROM codercom/code-server:4.146.0@sha256:fc708b18f6c613b5a9d00f1d1801e58376d3df9c5b5de77f5c02d67b711f99c9 AS workbench
ARG TARGETARCH
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/cfn-lint \
    && /opt/cfn-lint/bin/pip install --no-cache-dir cfn-lint==1.61.0
RUN set -eu; \
    case "$TARGETARCH" in \
      amd64) arch=x86_64; sha=5be26bbd2a6be7459e698baad25a0a1bf81359383387be4658a97cce64d1be2e ;; \
      arm64) arch=aarch64; sha=9bb19685ab66fb7bb11ec67c6eeb63f10813693662c757eaf38f1e8f1d7579a3 ;; \
      *) exit 1 ;; \
    esac; \
    asset="cfn-guard-v3-${arch}-linux-latest"; \
    curl --fail --silent --show-error --location --retry 3 "https://github.com/aws-cloudformation/cloudformation-guard/releases/download/3.4.0/${asset}.tar.gz" -o /tmp/cfn-guard.tar.gz; \
    echo "$sha  /tmp/cfn-guard.tar.gz" | sha256sum -c; \
    tar -xzf /tmp/cfn-guard.tar.gz --strip-components=1 -C /usr/local/bin "$asset/cfn-guard"; \
    rm /tmp/cfn-guard.tar.gz; \
    install -d -o 1000 -g 1000 -m 0755 /ide-socket; \
    touch /ide-socket/.keep
RUN curl --fail --silent --show-error --location --retry 3 \
      https://schema.cloudformation.us-east-1.amazonaws.com/CloudformationSchema.zip -o /tmp/cloudformation-schemas.zip \
    && python3 -m zipfile -e /tmp/cloudformation-schemas.zip /opt/cloudformation-schemas \
    && rm /tmp/cloudformation-schemas.zip

COPY --chown=1000:1000 --from=extension /opt/extension /opt/extensions/ogentic.ogentic-cloudformation
COPY --chmod=0755 start.sh /opt/ogentic/start.sh
COPY --chown=1000:1000 samples /opt/ogentic/samples

ENV HOME=/home/coder PATH="/opt/cfn-lint/bin:${PATH}" AWS_EC2_METADATA_DISABLED=true
USER 1000:1000
WORKDIR /home/coder
ENTRYPOINT ["/opt/ogentic/start.sh"]
