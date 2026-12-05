import type { ComponentType } from "../generated/ogentic/harness/v1/graph_pb.ts";

export function componentTypeDeclaresContract(type: ComponentType): boolean {
  return type.contractDeclared === true ||
    type.inputPorts.length > 0 || type.outputPorts.length > 0 || type.capabilities.length > 0;
}
