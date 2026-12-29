// RootResolver — the narrow port storage adapters consume to resolve
// configured roots (M2 dependency inversion). R2StorageService and
// AgentStorageService depend on this interface instead of the concrete
// RootService so the adapter→service edge only sees the methods it
// actually needs. RootService implements it.
import type { Root } from "../types";

export interface RootResolver {
  findById(id: string, organizationId?: string): Promise<Root | null>;
  findRootForPath(organizationId: string, targetPath: string): Promise<Root | null>;
}
