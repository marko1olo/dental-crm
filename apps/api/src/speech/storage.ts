/**
 * Канонический фасад Speech Audio Storage Service (Layer 5)
 * Тонкий фасад над модульным пакетом audioStorage/
 */

export * from "./audioStorage/index.js";

// ВАЖНО: намеренно НЕ вызываем ensureSpeechTranscriptionChunksRestored() при импорте модуля.
// Побочный эффект на верхнем уровне запускал forEachActiveOrganization() по всем организациям БД
// при любом импорте routes/speech.ts (включая scanFastifyRoutes в тестах). Восстановление вызывается
// лениво в recordSpeechTranscriptionChunk() или явно через container.infra.storageDriver.ensureRestored().
