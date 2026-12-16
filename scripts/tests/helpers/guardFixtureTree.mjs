/**
 * scripts/tests/helpers/guardFixtureTree.mjs
 *
 * Общий канон фикстурных деревьев для самотестов машинных гейтов (находка S10/F-05).
 *
 * ПОЧЕМУ os.tmpdir(), А НЕ node_modules/.cache. Каталог node_modules бывает
 * недоступен на запись (root-owned install, read-only контейнеры CI-кэша) —
 * тогда mkdir падает EACCES ещё до ассертов, и падения выглядят как «проблемы
 * кода». dice-audit.test.mjs уже канонично использует mkdtempSync(os.tmpdir()).
 *
 * ПОЧЕМУ ВНУТРИ ДЕРЕВА ПОЯВЛЯЕТСЯ JUNCTION node_modules. Скопированный гард
 * подключает пакет typescript, а Node ищет пакеты, поднимаясь по каталогам от
 * файла, который их подключает: копия в системном tmp без junction падала бы
 * с ERR_MODULE_NOT_FOUND. Junction ведёт в настоящий node_modules репо и на
 * Windows создаётся без прав администратора (fs.symlinkSync тип "junction").
 *
 * Требование к запуску прежнее: дерево с установленными зависимостями.
 */

import { mkdtempSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const repoNodeModules = join(repoRoot, "node_modules");

/**
 * Создаёт изолированное фикстурное дерево в os.tmpdir() и прокидывает в его
 * корень junction на node_modules репо (для разрешения typescript и прочих
 * пакетов скопированными гардами). Возвращает путь корня — удаляет вызывающий
 * код в finally, как прежде.
 */
export function createGuardFixtureTree(prefix) {
	const root = mkdtempSync(join(tmpdir(), prefix));
	symlinkSync(repoNodeModules, join(root, "node_modules"), "junction");
	return root;
}
