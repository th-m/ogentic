import type { S3Resource } from "@contracts/domains/projects/supabase/spec";

export const s3Resources = [
  {
    id: "example-s3-wrapper",
    name: "External document catalog",
    kind: "supabase-s3-wrapper",
    projectId: "example-supabase",
    bucket: "example-document-import",
    region: "us-east-1",
    objectKey: "imports/documents.csv",
    format: "csv",
    foreignTable: { schema: "external", name: "documents" },
    credentialRefs: {
      accessKeyId: "documents_s3_access_key_id",
      secretAccessKey: "documents_s3_secret_access_key",
    },
    operations: ["select"],
  },
] as const satisfies readonly S3Resource[];
