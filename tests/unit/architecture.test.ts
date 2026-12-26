import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const eslint = new ESLint();

/** File yang sudah ada dipakai sebagai lokasi, karena lint bertipe butuh file di tsconfig. */
const COMPONENT = "src/modules/settings/components/settings-page.ts";
const SERVICE = "src/modules/settings/services/settings-service.ts";
const MODEL = "src/modules/settings/model/settings.ts";
const CORE = "src/core/utilities/clock.ts";
const INFRASTRUCTURE = "src/infrastructure/database/db.ts";

const CLI = "cli/src/engine/engine.ts";

const BOUNDARY_RULES = ["boundaries/dependencies", "no-restricted-imports"];

async function boundaryViolations(filePath: string, source: string): Promise<number> {
  const [result] = await eslint.lintText(`import * as x from "${source}";\nvoid x;\n`, {
    filePath,
  });
  if (!result) throw new Error(`Tidak ada hasil lint untuk ${filePath}`);
  const fatal = result.messages.find((message) => message.fatal);
  if (fatal) throw new Error(fatal.message);
  return result.messages.filter((message) =>
    BOUNDARY_RULES.includes(message.ruleId ?? ""),
  ).length;
}

// Pemuatan pertama ESLint beserta informasi tipenya jauh lebih lama daripada setiap test.
beforeAll(async () => {
  await boundaryViolations(COMPONENT, "@/shared/view");
  // CLI memakai tsconfig sendiri, yang juga baru dibaca saat pertama dipakai.
  await boundaryViolations(CLI, "@/core/errors");
}, 30_000);

describe("batas antar-layer", () => {
  it.each([
    [COMPONENT, "@/infrastructure/database/db"],
    [COMPONENT, "../../../infrastructure/database/db"],
    [COMPONENT, "idb"],
    [COMPONENT, "@/modules/tasks/model/task"],
    [SERVICE, "@/infrastructure/database/db"],
    [SERVICE, "lit-html"],
    [SERVICE, "../components/settings-page"],
    [MODEL, "../services/settings-service"],
    [CORE, "@/shared/view"],
    [INFRASTRUCTURE, "@/modules/settings/services/settings-service"],
    [INFRASTRUCTURE, "@/modules/settings"],
    [SERVICE, "../../../../cli/src/engine/engine"],
    [CLI, "@/modules/tasks/components/task-row"],
    [CLI, "lit-html"],
    [CLI, "idb"],
  ])("%s tidak boleh mengimpor %s", async (filePath, source) => {
    expect(await boundaryViolations(filePath, source)).toBeGreaterThan(0);
  });

  it.each([
    [COMPONENT, "../services/settings-service"],
    [COMPONENT, "@/shared/view"],
    [COMPONENT, "lit-html"],
    [SERVICE, "../model/settings"],
    [SERVICE, "@/modules/settings"],
    [INFRASTRUCTURE, "@/modules/settings/model/settings"],
    [INFRASTRUCTURE, "idb"],
    [CLI, "@/app/data-services"],
    [CLI, "@/modules/databases/services/record-service"],
  ])("%s boleh mengimpor %s", async (filePath, source) => {
    expect(await boundaryViolations(filePath, source)).toBe(0);
  });
});
