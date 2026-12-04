import { useForm } from "@tanstack/react-form";
import { useId } from "react";
import { isOntologySourcePath } from "@contracts/domains/projects/ontology";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function FileNameForm({ currentName, names, onConfirm, onCancel }: {
  currentName: string | null;
  names: readonly string[];
  onConfirm: (name: string) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const form = useForm({
    defaultValues: { path: currentName ?? "" },
    onSubmit: ({ value }) => onConfirm(value.path),
  });

  return (
    <form className="space-y-2 rounded-md border p-3" onSubmit={(event) => {
      event.preventDefault();
      void form.handleSubmit();
    }}>
      <form.Field name="path" validators={{ onSubmit: ({ value }) => {
        if (!isOntologySourcePath(value)) return "Enter a relative .proto path, fixtures.json, or ontology.lock.";
        if (value !== currentName && names.includes(value)) return "A file already uses that path.";
      } }}>
        {(field) => (
          <div className="space-y-2">
            <label htmlFor={id} className="text-sm font-medium">File path</label>
            <Input id={id} autoFocus required value={field.state.value} placeholder="customer.proto" spellCheck={false}
              onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur}
              aria-invalid={!!field.state.meta.errors.length} aria-describedby={field.state.meta.errors.length ? `${id}-error` : undefined} />
            {!!field.state.meta.errors.length && <p id={`${id}-error`} role="alert" className="text-xs text-destructive">{field.state.meta.errors[0]}</p>}
          </div>
        )}
      </form.Field>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit">{currentName ? "Rename file" : "Add file"}</Button>
        <Button size="sm" type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
