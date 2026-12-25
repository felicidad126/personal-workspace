import type { EntityRepository, ID, Transaction } from "@/core/types";
import type { DatabaseRecord } from "./database-record";
import type { DatabaseView } from "./database-view";
import type { WorkspaceDatabase } from "./workspace-database";

export type DatabaseRepository = EntityRepository<WorkspaceDatabase>;

export interface RecordRepository extends EntityRepository<DatabaseRecord> {
  /** Terurut menurut `position`. */
  listByDatabase(databaseId: ID, tx?: Transaction): Promise<DatabaseRecord[]>;
  /** `undefined` bila belum ada record. */
  lastPosition(databaseId: ID, tx: Transaction): Promise<number | undefined>;
  countByDatabase(databaseId: ID): Promise<number>;
  /** Termasuk record yang tidak lolos skema. */
  deleteByDatabase(databaseId: ID, tx: Transaction): Promise<void>;
}

export interface ViewRepository extends EntityRepository<DatabaseView> {
  listByDatabase(databaseId: ID, tx?: Transaction): Promise<DatabaseView[]>;
  deleteByDatabase(databaseId: ID, tx: Transaction): Promise<void>;
}
