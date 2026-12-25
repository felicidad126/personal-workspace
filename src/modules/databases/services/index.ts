import type { DatabaseDeps } from "./database-deps";
import { DatabaseService } from "./database-service";
import { RecordService } from "./record-service";
import { SchemaService } from "./schema-service";
import { ViewService } from "./view-service";

export interface DatabaseServices {
  databases: DatabaseService;
  schema: SchemaService;
  records: RecordService;
  views: ViewService;
}

export const createDatabaseServices = (deps: DatabaseDeps): DatabaseServices => ({
  databases: new DatabaseService(deps),
  schema: new SchemaService(deps),
  records: new RecordService(deps),
  views: new ViewService(deps),
});
