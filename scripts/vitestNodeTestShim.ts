/**
 * Честный re-export node:test для Vitest-алиаса в vitest.config.ts
 * (`"node:test" -> scripts/vitestNodeTestShim.ts`).
 *
 * ПОЧЕМУ ФАЙЛ СУЩЕСТВУЕТ: алиас указывает сюда, и при его отсутствии Vitest
 * падал на любом тесте, импортирующем `node:test` (а таких в дереве
 * десятки: `apps/api/src/**/*.test.ts`, control-plane и др.). Шим НЕ подменяет
 * поведение node:test — он просто пробрасывает все экспорты настоящего
 * встроенного модуля, чтобы резолв модуля в Vitest был честным:
 * suite/test/describe/it и хуки остаются родными для `node:assert`-стиля
 * тестов, Vitest выполняет их через свой раннер.
 */
export * from "node:test";

// Дефолтного экспорта у node:test нет, но явный ре-экспорт не ломает типы и
// защищает от будущих `import nodeTest from "node:test"`.
import * as nodeTest from "node:test";
export default nodeTest;
