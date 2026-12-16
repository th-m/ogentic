# syntax=docker/dockerfile:1
FROM node:24.22.3-bookworm-slim AS generator
WORKDIR /build
COPY ontology/worker/generator/package.json ontology/worker/generator/package-lock.json ./
RUN --mount=type=secret,id=build_ca --mount=type=cache,target=/root/.npm \
    if [ -f /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    npm ci --ignore-scripts --omit=optional --no-audit --no-fund

FROM rust:1.95.0-slim-bookworm AS compiler
WORKDIR /build
COPY ontology/ ./ontology/
RUN --mount=type=secret,id=build_ca --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/build/ontology/target \
    set -eu; \
    if [ -f /run/secrets/build_ca ]; then export CARGO_HTTP_SSL_CAINFO=/run/secrets/build_ca; fi; \
    cargo build --locked --release --manifest-path ontology/Cargo.toml -p ogentic-ontology-worker; \
    install -m 0755 /build/ontology/target/release/ogentic-ontology-worker /build/ogentic-ontology-worker; \
    case "$(uname -m)" in x86_64) arch=x86_64 ;; aarch64) arch=aarch_64 ;; *) exit 1 ;; esac; \
    vendored="$(find /usr/local/cargo/registry/src -maxdepth 2 -type d -name "protoc-bin-vendored-linux-$arch-*" -print -quit)"; \
    test -n "$vendored"; \
    mkdir -p /build/protoc; \
    cp -R "$vendored/bin" "$vendored/include" /build/protoc/; \
    chmod -R a+rX /build/protoc

FROM oven/bun:1.4.3-debian@sha256:923bedb355f7746666659f71e724998159a5c8c54bd1cb1030e1975a0698415b
WORKDIR /
ENV OGENTIC_PROTOC=/opt/ogentic/protoc/bin/protoc \
    OGENTIC_PROTOC_INCLUDE=/opt/ogentic/protoc/include \
    OGENTIC_PROTOC_GEN_ES=/opt/ogentic/protoc-gen-es
COPY --from=generator /build/node_modules /opt/ogentic/node_modules
COPY --chown=bun:bun contracts/generated/ /opt/ogentic/contracts/generated/
COPY --chown=bun:bun contracts/harness/ /opt/ogentic/contracts/harness/
COPY --from=compiler /build/protoc /opt/ogentic/protoc
COPY --from=compiler /build/ogentic-ontology-worker /usr/local/bin/ogentic-ontology-worker
COPY --chmod=0755 <<'EOF' /opt/ogentic/protoc-gen-es
#!/bin/sh
exec bun --no-env-file --no-install /opt/ogentic/node_modules/@bufbuild/protoc-gen-es/bin/protoc-gen-es "$@"
EOF
USER bun
ENTRYPOINT ["ogentic-ontology-worker"]
