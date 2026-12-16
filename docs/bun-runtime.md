# Bun runtime and AWS preview

npm and `package-lock.json` control JavaScript installs. Bun runs the local web server, JavaScript build tools, and TypeScript checks. The ontology worker and compiler run in Rust. The worker uses Bun for the TypeScript graph verifier, and its image uses Bun for Protobuf-ES generation.

## Verify the local runtime

Install the Bun version from [`.bun-version`](../.bun-version) before running these checks.

```sh
npm ci --include=dev
npm run check:tanstack-skills
npm run build
npm run test:app-specs
npm run test:harness-graph
npm run test:web
npm run test:packaged-auth:bun
```

The browser smoke uses Docker, OpenSSL, a local Chromium executable, and disposable Supabase services. `npm run amplify:bundle` followed by `npm run test:packaged-auth` checks the Amplify Node artifact used for rollback.

## Build and verify the AWS image

Build from an exact, committed Git tree. The build checks that the compiled projection matches the source graph and embeds the commit, graph digest, and export status in `dist/ogentic-component-release.json`. The runtime layer contains Bun, the server and static output, and the production npm dependencies.

```sh
revision=$(git rev-parse HEAD)
git archive "$revision" | docker build --platform linux/arm64 \
  --build-arg "OGENTIC_PLATFORM_RELEASE_COMMIT=$revision" \
  -f apps/ogentic/web/Dockerfile -t "ogentic-web:$revision" -
docker run --rm -p 127.0.0.1:4173:4173 "ogentic-web:$revision"
```

From another terminal, `curl -fsS http://127.0.0.1:4173/healthz` checks readiness and reports the runtime. The web app, `/v1/*`, `/auth/confirm`, and static assets share the same origin.

Exercise sign-in and the static bundle on the exact local image with `OGENTIC_TEST_WEB_IMAGE="ogentic-web:$revision" npm run test:packaged-auth:bun`.

## Run an isolated ECS preview

The [preview template](../infra/ogentic-bun-preview.yaml) references an immutable ARM64 image digest in private ECR. It uses ECS Express Mode to provide HTTPS and forwards traffic to the Bun container on port 4173. Supply an ECS task execution role and an ECS Express infrastructure role. The template uses the account’s default VPC, which needs two public subnets in separate Availability Zones with at least eight free IP addresses each. [ECS Express networking](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/express-service-work.html#express-service-work-networking)

For sign-in checks, use an isolated Supabase fixture, pass the ARN of its Secrets Manager configuration, and allowlist the preview origin plus `/auth/confirm` in the fixture. The task execution role needs `secretsmanager:GetSecretValue` for that secret.

Pass `Image`, `ExecutionRoleArn`, and `InfrastructureRoleArn` to the template. Set `FixtureSecretArn` and `WebOrigin` after the HTTPS preview hostname and fixture are ready. The stack outputs the active service ARN and preview endpoint. Confirm Bun readiness, sign-in and cookie attributes, authenticated and anonymous API behavior, and static assets against that endpoint.

## Production promotion

Production uses the same verified image digest that passed preview. Preserve the graph release eligibility check and publisher lock during cutover, and record activation once the target is serving traffic. Verify the canonical origin and auth callback, the active task image, and the serving traffic target. Retain the last verified deployment and its fingerprinted assets for rollback and open tabs. A seed image can verify the AWS preview mechanics. Promotion requires a reviewed graph export that declares the Bun runtime and ECS deployment, plus the release record for the exact commit.
