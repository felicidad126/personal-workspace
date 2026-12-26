import type { DataContext } from "../engine/context";
import { databaseCommands } from "./databases";
import type { Commands } from "./definition";
import { noteCommands } from "./notes";
import { projectCommands } from "./projects";
import { taskCommands } from "./tasks";
import { workspaceCommands } from "./workspace";

/** Semua perintah yang membaca atau mengubah isi workspace. */
export const DATA_COMMANDS: Commands<DataContext> = {
  ...workspaceCommands,
  ...taskCommands,
  ...noteCommands,
  ...projectCommands,
  ...databaseCommands,
};
