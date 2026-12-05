import { readFile, readdir } from "node:fs/promises";
import postgres from "postgres";

type Reference = { schema: string; table: string; column: string };
type ColumnContract = {
  dataType: string;
  nullable: boolean;
  primaryKey: boolean;
  reference?: Reference;
};
type CatalogColumn = {
  column: string;
  data_type: string;
  nullable: boolean;
  primary_key: boolean;
};
type CatalogForeignKey = Reference & { local_column: string };
type PostgresMapping = {
  schema: string;
  table: string;
  columns: Record<string, string>;
  properties: Record<string, ColumnContract>;
};

const connectionUrl = process.env.ONTOLOGY_POSTGRES_URL;
if (!connectionUrl) throw new Error("Point ONTOLOGY_POSTGRES_URL at a database with the project migrations applied");

const mappings = await readMappings();
const sql = postgres(connectionUrl, { connect_timeout: 8, max: 1 });

try {
  const failures: string[] = [];
  for (const { entity, mapping } of mappings) {
    const problems = await checkMapping(sql, mapping);
    if (problems.length) {
      failures.push(`Postgres schema diverges from ${entity} (${mapping.schema}.${mapping.table})\n${problems.join("\n")}`);
    } else {
      console.log(`Verified ${Object.keys(mapping.properties).length} ${entity} columns in ${mapping.schema}.${mapping.table}`);
    }
  }
  failures.push(...await checkPlatformTableBindings(sql, mappings));
  if (failures.length) throw new Error(failures.join("\n\n"));
} finally {
  await sql.end();
}

type RowProperty = { type?: string; format?: string };

async function checkPlatformTableBindings(sql: ReturnType<typeof postgres>, mappings: Awaited<ReturnType<typeof readMappings>>) {
  const path = new URL("../harness/projects/ogentic-homepage/graph.json", import.meta.url);
  const graph: {
    tables: { id: string; schema: string; name: string; rowSchemaId: string }[];
    dataSchemas: { id: string; jsonSchema: { properties: Record<string, RowProperty>; required?: string[] } }[];
    nodes: { id: string; tableUses?: { tableId: string; operations: string[] }[] }[];
  } = JSON.parse(await readFile(path, "utf8"));
  const problems: string[] = [];
  const declaredSchemas = new Map(graph.dataSchemas.map(({ id, jsonSchema }) => [id, jsonSchema]));

  for (const table of graph.tables) {
    const name = `${table.schema}.${table.name}`;
    const expected = declaredSchemas.get(table.rowSchemaId);
    if (!expected) {
      problems.push(`Missing row projection for platform relation ${name}`);
      continue;
    }
    const columns = await sql<{ column: string; data_type: string; nullable: boolean }[]>`
      select column_name as column, data_type, is_nullable = 'YES' as nullable
      from information_schema.columns where table_schema = ${table.schema} and table_name = ${table.name}
    `;
    const actual = new Map(columns.map((column) => [column.column, column]));
    const mapping = mappings.find(({ mapping }) => mapping.schema === table.schema && mapping.table === table.name)?.mapping;

    for (const [property, definition] of Object.entries(expected.properties)) {
      const column = mapping?.columns[property] ?? property;
      const observed = actual.get(column);
      if (!observed || !projectionTypes(definition).includes(observed.data_type) ||
          expected.required?.includes(property) && observed.nullable) {
        problems.push(`Platform projection ${table.rowSchemaId} disagrees with ${name}.${column}`);
      }
    }

    const dataApiUses = graph.nodes.filter((node) => node.id === "data-reader" || node.id === "graph-reader")
      .flatMap(({ tableUses }) => tableUses ?? []).filter(({ tableId }) => tableId === table.id);
    for (const { operations } of dataApiUses) {
      for (const operation of operations) {
        const privilege = operation.replace(/^TABLE_OPERATION_/, "");
        const [access] = await sql<{ allowed: boolean }[]>`
          select coalesce(has_table_privilege('anon', to_regclass(${name}), ${privilege}), false) as allowed
        `;
        if (!access?.allowed) problems.push(`Public PostgREST binding ${table.id} lacks ${privilege} in migrated Postgres`);
      }
    }
  }
  return problems;
}

function projectionTypes(property: RowProperty): string[] {
  if (property.format === "date-time") return ["timestamp with time zone"];
  if (property.format === "uuid") return ["uuid"];
  switch (property.type) {
    case "string": return ["text", "character varying", "date"];
    case "integer": return ["integer", "smallint"];
    case "number": return ["double precision", "real", "numeric"];
    case "boolean": return ["boolean"];
    default: return [];
  }
}

async function readMappings(): Promise<{ entity: string; mapping: PostgresMapping }[]> {
  const directory = new URL("../ontology/projects/", import.meta.url);
  const projects = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const mappings: { entity: string; mapping: PostgresMapping }[] = [];

  for (const project of projects) {
    const source = new URL(`${encodeURIComponent(project)}/generated/types.ts`, directory);
    const generated: Record<string, unknown> = await import(source.href);
    for (const [name, value] of Object.entries(generated)) {
      if (!name.endsWith("Postgres") || !value || typeof value !== "object") continue;
      if (!("schema" in value) || typeof value.schema !== "string" ||
          !("table" in value) || typeof value.table !== "string" ||
          !("columns" in value) || !value.columns || typeof value.columns !== "object" ||
          !("properties" in value) || !value.properties || typeof value.properties !== "object") {
        throw new Error(`Invalid generated Postgres mapping ${name} in ontology project ${project}`);
      }
      const entity = name[0].toUpperCase() + name.slice(1, -"Postgres".length);
      mappings.push({ entity, mapping: value as PostgresMapping });
    }
  }
  return mappings;
}

async function checkMapping(sql: ReturnType<typeof postgres>, mapping: PostgresMapping): Promise<string[]> {
  const { schema, table, columns: columnNames, properties: contracts } = mapping;
  const columns = await sql<CatalogColumn[]>`
    select a.attname as column, pg_catalog.format_type(a.atttypid, a.atttypmod) as data_type,
           not a.attnotnull as nullable,
           exists (
             select 1 from pg_catalog.pg_index i
             where i.indrelid = c.oid and i.indisprimary and a.attnum = any (i.indkey)
           ) as primary_key
    from pg_catalog.pg_attribute a
    join pg_catalog.pg_class c on c.oid = a.attrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = ${table} and c.relkind in ('r', 'p')
      and a.attnum > 0 and not a.attisdropped
  `;
  const foreignKeys = await sql<CatalogForeignKey[]>`
    select a.attname as local_column, referenced_namespace.nspname as schema,
           referenced_table.relname as table, referenced_column.attname as column
    from pg_catalog.pg_constraint fk
    join pg_catalog.pg_class source_table on source_table.oid = fk.conrelid
    join pg_catalog.pg_namespace source_namespace on source_namespace.oid = source_table.relnamespace
    join pg_catalog.pg_class referenced_table on referenced_table.oid = fk.confrelid
    join pg_catalog.pg_namespace referenced_namespace on referenced_namespace.oid = referenced_table.relnamespace
    cross join lateral unnest(fk.conkey, fk.confkey) as keys(local_key, referenced_key)
    join pg_catalog.pg_attribute a on a.attrelid = fk.conrelid and a.attnum = keys.local_key
    join pg_catalog.pg_attribute referenced_column
      on referenced_column.attrelid = fk.confrelid and referenced_column.attnum = keys.referenced_key
    where fk.contype = 'f' and source_namespace.nspname = ${schema} and source_table.relname = ${table}
  `;
  const expectedTypes = [...new Set(Object.values(contracts).map(({ dataType }) => dataType))];
  const postgresTypes = await sql<{ requested: string; normalized: string | null }[]>`
    select requested, pg_catalog.format_type(pg_catalog.to_regtype(requested), null) as normalized
    from unnest(${expectedTypes}::text[]) as types(requested)
  `;
  const typesByName = new Map(postgresTypes.map(({ requested, normalized }) => [requested, normalized]));
  const columnsByName = new Map(columns.map((column) => [column.column, column]));
  const problems: string[] = [];

  for (const [field, expected] of Object.entries(contracts)) {
    const name = columnNames[field];
    const actual = columnsByName.get(name);
    if (!actual) {
      problems.push(`${schema}.${table}.${name} is missing`);
      continue;
    }
    if (actual.data_type !== typesByName.get(expected.dataType)) {
      problems.push(`${name} uses ${actual.data_type}, expected ${expected.dataType}`);
    }
    if (actual.nullable !== expected.nullable) {
      problems.push(`${name} must be ${expected.nullable ? "nullable" : "NOT NULL"}`);
    }
    if (actual.primary_key !== expected.primaryKey) {
      problems.push(`${name} has a different primary key constraint`);
    }

    const references = foreignKeys.filter((reference) => reference.local_column === name);
    const target = expected.reference;
    if (target ? references.length !== 1 || !references.some((reference) =>
      reference.schema === target.schema && reference.table === target.table && reference.column === target.column
    ) : references.length > 0) {
      problems.push(`${name} has a different foreign key constraint`);
    }
  }

  return problems;
}
