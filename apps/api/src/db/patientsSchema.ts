/**
 * Таблицы, относящиеся к разбору дублей пациентов (миграция 0128).
 *
 * ПОЧЕМУ ОТДЕЛЬНЫЙ ФАЙЛ, А НЕ db/schema.ts
 * schema.ts — файл на две с лишним тысячи строк, который правят одновременно
 * несколько работ; каждая правка в нём рискует захватить чужое. Drizzle не
 * требует держать все таблицы в одном модуле.
 *
 * ПОЧЕМУ НЕ ИСПОЛЬЗУЕТСЯ patient_duplicate_merge_queues
 * В живой базе та таблица собрана из двух поколений колонок одновременно:
 * primary_patient_name / duplicate_patient_name / match_confidence_percent /
 * merge_status (их читает виджет) и source_patient_id / target_patient_id /
 * match_score / status (их объявляет ORM). Маршрута между ними нет вовсе —
 * /api/crm/patient-duplicate-merge-queues отвечает 404. Дописывать третье
 * поколение в ту же таблицу значит закрепить путаницу.
 */

export { patientDuplicateDecisions } from "./schema.js";
