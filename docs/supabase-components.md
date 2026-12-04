# Supabase app components

In your app's `app-spec.ts`, declare a `supabase-project` and reference its ID from resources in that project. Give each resource a stable ID. Ogentic validates these declarations during the build and displays their relationships in the graph inspector. Manage the deployed resources, grants, and secrets in Supabase.

## Declare resources and connections

| Resource | What to declare |
| --- | --- |
| `supabase-table` and `supabase-function` | Set `projectId` and `schema`. Use the database object's actual name. Give functions an `arguments` array of Postgres types in signature order. Use an empty array for a function with zero arguments. |
| `postgrest` API and `supabase-auth` | Put the API in `apis`, its tables and functions in `resources`, and link them through `tables` and `rpcs`. Set `authId` to link an Auth resource whose `signInMethods` describe the project. The inspector shows table requests at `/rest/v1/<table>` and RPC requests at `/rest/v1/rpc/<function>`. |
| `supabase-edge-function` and `supabase-cron` | Use the deployed function name. Give the Cron job a five-field `schedule` and a `targetId` pointing to a database function or Edge Function in the same project. |
| `supabase-queue` | Set `producerIds`, `consumerIds`, and `visibilityTimeoutSeconds`. Link database or Edge Functions in the same project. Process messages server-side and allow for redelivery after the visibility timeout. |
| `supabase-s3-wrapper` | Set `bucket`, `region`, `objectKey`, `format`, and the `foreignTable` schema and name. Store credentials in Vault and declare reference names through `credentialRefs.accessKeyId` and `credentialRefs.secretAccessKey`. Use `SELECT` from Postgres. |
| `supabase-vector-column` | Link a table with `tableId` and declare its `column`, `dimensions`, and `distance`. Set `index` to `hnsw` or `ivfflat` when the database uses that index type. |
| `supabase-vector-bucket` | Declare a Storage Vector Bucket with `indexes` that each have a name, dimensions, and distance metric. Verify hosted availability on the target Supabase project. |
| `supabase-database-compute` and `supabase-read-replica` | Declare the hosted primary's `region` and `size`. Give each replica a `region` and a `primaryId` in the same project. The inspector shows replicas as read-only. |
| `postgres-age-graph` | Declare a `graph` name and a `targetId` for a `postgres-database` or `supabase-project`. The inspector reports the required `age` extension as unverified. Check installation on the chosen Postgres target before using the graph. |

Use the [composed fixture](../apps/ogentic/web/stories/fixtures/supabase-app-spec.ts) as an example. The external S3 Wrapper queries object data through a foreign table. A Vector Bucket stores and searches vectors using its own Storage API. [Supabase S3 Wrapper](https://supabase.com/docs/guides/database/extensions/wrappers/s3) · [Vector Buckets](https://supabase.com/docs/guides/storage/vector/introduction)

## Verify the app

1. Run `npm run check:app-specs` and `npm run test:app-specs` for declaration and contract checks.
2. Run `npm run test:supabase-integrations` with Docker to exercise disposable provider services. The runner uses a pinned Supabase CLI and allocates a fresh local project. Pass `-- data-api`, `-- automation`, `-- s3`, `-- vectors`, or `-- compute` to run one workstream.
3. Open **Features / Supabase Components / Composed Project** in Storybook. Expand the Data API and resource cards to inspect their declared paths, targets, and capability requirements.
4. Verify access on the target project. Check Data API exposure, table grants, RLS, and function `EXECUTE` grants. Review compute sizing, replica state, Vector Bucket availability, and AGE installation separately for that target. [Securing the Data API](https://supabase.com/docs/guides/api/securing-your-api) · [Supabase local testing](https://supabase.com/docs/guides/local-development/testing/overview)
