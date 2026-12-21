/**
 * auditTrailEngine.ts — Канонический фасад движка аудита безопасности и доступа к ПДн (152-ФЗ РФ и Требования ФСТЭК России).
 * Декомпозирован в подсистему ./auditTrail/ с соблюдением строгой DAG Layering архитектуры.
 * Сохраняет 100% обратную совместимость публичного API.
 */

export * from "./auditTrail/index";
export type * from "./auditTrail/index";
