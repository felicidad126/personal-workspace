import "./styles/tokens.css";
import "./styles/global.css";
import "./styles/components.css";
import "./styles/shell.css";
import "./styles/notes.css";
import "./styles/pages.css";
import "./styles/tasks.css";
import "./styles/projects.css";
import "./styles/databases.css";
import "./styles/search.css";
import "./styles/editor.css";
import "./styles/dashboard.css";
import "./styles/backup.css";
import "./styles/settings.css";
import "./styles/sync.css";
import { bootstrap } from "./app/bootstrap";

const root = document.querySelector<HTMLElement>("#app");
if (!root) throw new Error("Elemen #app tidak ada di index.html");

void bootstrap(root);
