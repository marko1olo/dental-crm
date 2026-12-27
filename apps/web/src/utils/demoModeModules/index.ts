/**
 * index.ts
 *
 * Layer 5: Demo Mode Coordinator, SSOT Runtime Predicates and Complete Exports
 *
 * Единый источник правды (SSOT) для строгого разграничения боевого (Production)
 * и демонстрационного (Demo / Showcase / Test-Drive) режимов.
 *
 * КЛИНИЧЕСКИЙ ИНВАРИАНТ (МАНДАТ 8c & МАНДАТ 8f & МАНДАТ 8y):
 * 1. Боевой режим (Production, isDemoMode === false):
 *    - Полная изоляция от синтетических данных.
 *    - Запрет автоматической подгрузки тестовых пациентов, фейковых расписаний,
 *      образцовых КТ (Захаров) и вымышленных услуг/сумм в договорах и чеках.
 *    - Честный EmptyState и Fail-Closed при ошибках сети или пустых таблицах.
 * 2. Демонстрационный режим (Showcase / Demo, isDemoMode === true):
 *    - Системная подгрузка эталонных клинических данных для тест-драйва и обучения.
 *    - Плотная сетка расписания с непрерывными блоками (1-3ч), эталонная картотека,
 *      полноценная 3D КЛКТ модель и сбалансированная финансовая аналитика.
 */

// Canonical SSOT predicates (single _runtimeDemoOverride instance)
export * from "./predicates.js";

// Complete re-exports of modular builders, constants and clinical suites
export * from "./types.js";
export * from "./demoScheduleAndStaffBuilder.js";
export * from "./demoClinicalCasesBuilder.js";
export * from "./demoFinanceAndWarehouseBuilder.js";
export * from "./demoClinicLegalRequisites.js";
export * from "../demo/demoConstants.js";
export * from "../demo/demoClinicalCases.js";
export * from "../demo/demoInteractiveSimulation.js";
