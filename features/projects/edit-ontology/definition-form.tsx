import { useForm } from "@tanstack/react-form";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { definitionPath, type OntologyDefinition } from "./definition-source";

type TextField = "name" | "packageName" | "ontologyIri";

export function DefinitionForm({ defaults, paths, onConfirm, onCancel }: {
  defaults: Pick<OntologyDefinition, "packageName" | "ontologyIri">;
  paths: readonly string[];
  onConfirm: (definition: OntologyDefinition) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const form = useForm({
    defaultValues: { name: "", kind: "ENTITY", ...defaults } as OntologyDefinition,
    onSubmit: ({ value }) => onConfirm(value),
  });
  const fields: Array<{ key: TextField; label: string; placeholder: string; validate: (text: string) => string | undefined }> = [
    { key: "name", label: "Definition name", placeholder: "Customer", validate: (name) => {
      if (!/^[A-Z][A-Za-z0-9]{0,79}$/.test(name)) return "Start with an uppercase letter and use letters and digits.";
      if (paths.includes(definitionPath(name))) return "This name would create a file that already exists.";
    } },
    { key: "packageName", label: "Protobuf package", placeholder: "ogentic.customers.v1", validate: (name) => {
      if (!/^[a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)*$/.test(name)) return "Enter a Protobuf package such as ogentic.customers.v1.";
    } },
    { key: "ontologyIri", label: "Ontology IRI", placeholder: "https://example.com/ontology/customers", validate: (iri) => {
      if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:[^\s<>"{}|\\^`]+$/.test(iri)) return "Enter an absolute IRI.";
    } },
  ];

  return (
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void form.handleSubmit(); }}>
      <h3 className="font-medium">Add ontology definition</h3>
      <form.Field name="kind">
        {(field) => <div className="space-y-2">
          <label htmlFor={`${id}-kind`} className="block text-sm font-medium">Kind</label>
          <select id={`${id}-kind`} value={field.state.value}
            className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-ring"
            onChange={(event) => field.handleChange(event.target.value as OntologyDefinition["kind"])}>
            <option value="ENTITY">Entity</option>
            <option value="INTERFACE">Interface</option>
            <option value="VALUE">Value</option>
          </select>
        </div>}
      </form.Field>
      {fields.map(({ key, label, placeholder, validate }) => (
        <form.Field key={key} name={key} validators={{ onSubmit: ({ value }) => validate(value) }}>
          {(field) => <div className="space-y-2">
            <label htmlFor={`${id}-${key}`} className="block text-sm font-medium">{label}</label>
            <Input id={`${id}-${key}`} required placeholder={placeholder} value={field.state.value} spellCheck={false}
              autoCapitalize="off" onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur}
              aria-invalid={!!field.state.meta.errors.length} aria-describedby={field.state.meta.errors.length ? `${id}-${key}-error` : undefined} />
            {!!field.state.meta.errors.length && <p role="alert" id={`${id}-${key}-error`} className="text-xs text-destructive">{field.state.meta.errors[0]}</p>}
          </div>}
        </form.Field>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit">Create definition</Button>
        <Button size="sm" variant="ghost" type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
