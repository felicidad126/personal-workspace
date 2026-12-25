import type { DomainEvent, EventBus } from "@/core/events";
import { InputError, NotFoundError } from "@/core/errors";
import type { ID, Transaction, TransactionRunner } from "@/core/types";
import type {
  DatabaseRepository,
  RecordRepository,
  ViewRepository,
} from "../model/database-repository";
import type { WorkspaceDatabase } from "../model/workspace-database";

export interface DatabaseDeps {
  workspaceId: ID;
  transactions: TransactionRunner;
  databases: DatabaseRepository;
  records: RecordRepository;
  views: ViewRepository;
  events: EventBus<DomainEvent>;
}

export async function requireDatabase(
  { databases }: Pick<DatabaseDeps, "databases">,
  id: ID,
  tx?: Transaction,
): Promise<WorkspaceDatabase> {
  const database = await databases.get(id, tx);
  if (!database) throw new NotFoundError("databases", id);
  return database;
}

const NAME_LIMIT = 200;

/** Mengembalikan pesan bila `name` belum dapat dipakai sebagai nama database. */
export function validateDatabaseName(name: string): string | undefined {
  const { length } = name.trim();
  if (length === 0) return "Isi nama database.";
  return length > NAME_LIMIT
    ? `Nama database paling panjang ${NAME_LIMIT} karakter.`
    : undefined;
}

export function acceptDatabaseName(name: string): string {
  const problem = validateDatabaseName(name);
  if (problem) throw new InputError(problem);
  return name.trim();
}
