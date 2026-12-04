# App API components

Create `apps/<app>/<surface>/app-spec.ts` and export `appSpec` with `satisfies AppSpec` from the [shared contract](../contracts/domains/projects/api-components.ts). Give the app a unique ID. Declare resources under `resources` and use their IDs for connections under `apis`. The inspector displays the declarations. Provider configuration governs access and deployment.

## Supabase PostgREST Data API

Declare a `supabase-project` and its tables and functions. Each `postgrest` API selects the project and binds tables, RPCs, or both. Table bindings list operations such as `select` or `insert`. RPC bindings reference database functions by ID, and an optional `authId` links the API to its project's Auth configuration. Keep the bindings aligned with the app's real Data API exposure, grants, and row-level security. [Supabase Data API access](https://supabase.com/docs/guides/api/securing-your-api)

The [homepage app specification](../apps/ogentic/web/app-spec.ts) describes the tables used by its content and graph readers. The [Supabase component guide](./supabase-components.md) covers bindings and the other Supabase resources an app can declare.

## AWS API Gateway HTTP API

Declare an `api-gateway` component with its AWS account, region, and routes. Each route has an HTTP method, path, and integration with a target resource ID. Use the [AWS Storybook example](../apps/ogentic/web/stories/fixtures/aws-api-app-spec.ts) as an authoring reference.

| Integration kind | Target resource kind |
| --- | --- |
| `lambda-proxy` | `lambda-function` |
| `sqs-send-message` | `sqs-queue` |
| `eventbridge-put-events` | `eventbridge-bus` |
| `step-functions-start-execution` | `step-functions-state-machine` |
| `private-http-proxy` | `alb-listener`, `nlb-listener`, or `cloud-map-service` |

A private HTTP proxy also references a `vpc-link` resource through `vpcLinkId`. Declare the account and region on the private target and VPC link so validation can match them to the gateway. [HTTP API service integrations](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-integrations-aws-services-reference.html) · [Private integrations](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-integrations-private.html)

Run `npm run check:app-specs` to validate the checked-in definitions. Select the app node on the homepage and expand **Homepage Data API** to see its connections. The design system's **Features / API Connections** stories show both flavors. **Features / Supabase Components** shows a project with a mixed Data API and additional resources.
