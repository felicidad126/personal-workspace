import type { ID, Transaction } from "@/core/types";
import type { DatabaseRecord } from "@/modules/databases/model/database-record";
import type {
  RecordRepository,
  ViewRepository,
} from "@/modules/databases/model/database-repository";
import type { DatabaseView } from "@/modules/databases/model/database-view";
import { IdbEntityRepository } from "./entity-repository";

const positionsOf = (databaseId: ID): IDBKeyRange =>
  IDBKeyRange.bound([databaseId, -Infinity], [databaseId, Infinity]);

export class IdbRecordRepository
  extends IdbEntityRepository<"databaseRecords">
  implements RecordRepository
{
  listByDatabase(databaseId: ID, tx?: Transaction): Promise<DatabaseRecord[]> {
    return this.listByIndex("byDatabasePosition", positionsOf(databaseId), tx);
  }

  async lastPosition(databaseId: ID, tx: Transaction): Promise<number | undefined> {
    const range = positionsOf(databaseId);
    return (await this.lastIndexKey("byDatabasePosition", range, tx))?.[1];
  }

  countByDatabase(databaseId: ID): Promise<number> {
    return this.countByIndex("byDatabase", databaseId);
  }

  deleteByDatabase(databaseId: ID, tx: Transaction): Promise<void> {
    return this.deleteByIndex("byDatabase", databaseId, tx);
  }
}

export class IdbViewRepository
  extends IdbEntityRepository<"databaseViews">
  implements ViewRepository
{
  listByDatabase(databaseId: ID, tx?: Transaction): Promise<DatabaseView[]> {
    return this.listByIndex("byDatabase", databaseId, tx);
  }

  deleteByDatabase(databaseId: ID, tx: Transaction): Promise<void> {
    return this.deleteByIndex("byDatabase", databaseId, tx);
  }
}
