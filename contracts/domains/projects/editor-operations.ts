import {
  decodeEditorDraftState,
  decodeEditorResourceState,
  type EditorDraftState,
  type EditorResourceState,
} from "../../../ontology/projects/ogentic-projects/generated/types.ts";
import type * as Generated from "../../../ontology/projects/ogentic-projects/generated/types.ts";
import { draftEtag, readDraftEtag } from "./aip.ts";

export {
  decodeEditorOpenPullRequestRequest,
  decodeEditorOperationReadRequest,
  decodeEditorOperationResult,
  decodeEditorOperationState,
  decodeEditorReadRequest,
  decodeEditorSaveRequest,
  decodeEditorVerifyRequest,
} from "../../../ontology/projects/ogentic-projects/generated/types.ts";
export type { ComponentEditorConfig, OntologyEditorConfig } from "../../../ontology/projects/ogentic-projects/generated/types.ts";

type GeneratedEditorCompatibility = {
  componentEditorConfig: Generated.ComponentEditorConfigCompatibilityVersion;
  componentGraphApiConfig: Generated.ComponentGraphApiConfigCompatibilityVersion;
  ontologyApiConfig: Generated.OntologyApiConfigCompatibilityVersion;
  ontologyEditorConfig: Generated.OntologyEditorConfigCompatibilityVersion;
  draftState: Generated.EditorDraftStateCompatibilityVersion;
  openPullRequest: Generated.EditorOpenPullRequestRequestCompatibilityVersion;
  operationRead: Generated.EditorOperationReadRequestCompatibilityVersion;
  operationResult: Generated.EditorOperationResultCompatibilityVersion;
  operationState: Generated.EditorOperationStateCompatibilityVersion;
  read: Generated.EditorReadRequestCompatibilityVersion;
  resourceState: Generated.EditorResourceStateCompatibilityVersion;
  save: Generated.EditorSaveRequestCompatibilityVersion;
  verify: Generated.EditorVerifyRequestCompatibilityVersion;
};

type ReviewEditorCompatibility<Accepted extends GeneratedEditorCompatibility> = Accepted;

// Check each editor contract in the application build, including changes that preserve its TypeScript shape.
export type AcceptedEditorCompatibility = ReviewEditorCompatibility<{
  componentEditorConfig: "7069536e431d6a845eecfabcd36e8b1ec28c30d81c3a68e65a140c9bdfc1b97a";
  componentGraphApiConfig: "c6d651909b94d732f00d625f2ae32c763514d737fb5838b60b1f77a9fc5999f7";
  ontologyApiConfig: "7489c10f94ef32b3858b84992098d4809c85fe6b70d38f4d8131bc02c87168d0";
  ontologyEditorConfig: "19c030e209fa15f5092c04549043a4f00b7f5caae0946c781a948c114d842ab1";
  draftState: "c07e5587ac6cd401bbb761a1336d200bd616f7beb2e08a15eaa2e81b79ce85af";
  openPullRequest: "0eed64657e3a4b0e202ea525506f9f9dc9694f8824f723f9e3553ae94215664f";
  operationRead: "cd2ec52accf156676d0ca3f3f58c01f54cd4d9805e44e504412406d15339a3db";
  operationResult: "a7f2abedb20a1bf45e0fac20cde89a39dcdf3f0b51c6293e06538970d75c83f0";
  operationState: "93090021a6908bd17e78497180f297b63f28f19d6ae5837c53d7021d9606a2a1";
  read: "40242249dfedbc8ea48ba8128057bd8533356e870e185be87de74e7c6adb2f05";
  resourceState: "879dc47560fc8f09199f1184d975eaaae35c71e7672d5eadedde9a2ecb0a4ad8";
  save: "cfac8f161840fa248b98b67cd5b626d0cdaf174707759a90aa02893e69a8fbe8";
  verify: "311e8181e69f44fb7d2b7f5bef27d4bc0919e9191e9cfd17156575f7eb70de4f";
}>;

type DraftProjection = { name: unknown; etag: unknown; version: unknown; updated_at?: unknown };

export function editorDraftState({ name, etag, version, updated_at }: DraftProjection): EditorDraftState {
  const draft = decodeEditorDraftState({ name, etag, version, ...(updated_at != null && { updated_at }) });
  if (readDraftEtag(draft.etag) !== draft.version) throw new TypeError("Draft version and etag do not match.");
  return draft;
}

export function namedEditorDraft<Draft extends { version: number; updated_at: string | null }>(name: string, draft: Draft) {
  const state = editorDraftState({ ...draft, name: `${name}/draft`, etag: draftEtag(draft.version) });
  return { ...draft, ...state, updated_at: state.updated_at ?? null };
}

export function editorResourceState(name: unknown, projectId: unknown, role: unknown, draft: EditorDraftState): EditorResourceState {
  return decodeEditorResourceState({ name, projectId, role, draft });
}
