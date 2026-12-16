-- no-transaction
-- 0348: снос дублирующих одноколонных btree-индексов baseline (S57/M7).
--
-- В 0000_canonical_baseline.sql каждая пара ниже строит ОДИН И ТОТ ЖЕ btree
-- по одной колонке на одной таблице (доказано сверкой DDL 2026-12-16):
--   patient_reclamations(organization_id):       idx_patient_reclamations_organization_id == "patient_reclamations_organizationId_idx"
--   recent_patient_history(organization_id):     idx_recent_patient_history_organization_id == recent_patient_history_organization_id_idx
--   recent_patient_history(patient_id):          idx_recent_patient_history_patient_id == recent_patient_history_patient_id_idx
--   uis_sms_chat_quotas(organization_id):        idx_uis_sms_chat_quotas_organization_id == "uis_sms_chat_quotas_organizationId_idx"
--
-- Каждый дубль — лишний Index Write на каждой вставке (кассовые/историйные
-- таблицы) без единого шанса, что планировщик выберет оба. Структуры
-- идентичны, заменой planner-эквивалентен: план не меняется, остаётся индекс
-- с camelCase-именем (drizzle-конвенция). SQL-хинтов на индексы в PG нет,
-- ссылки по имени в коде отсутствуют (проверено grep по src/).
--
-- CONCURRENTLY — без блокировки записи на живой клинике; поэтому файл
-- помечен `-- no-transaction` (требование раннера, см. drizzle/README.md).
-- IF EXISTS — идемпотентно для баз, где дубль уже снесён вручную.

DROP INDEX CONCURRENTLY IF EXISTS idx_patient_reclamations_organization_id;
DROP INDEX CONCURRENTLY IF EXISTS idx_recent_patient_history_organization_id;
DROP INDEX CONCURRENTLY IF EXISTS idx_recent_patient_history_patient_id;
DROP INDEX CONCURRENTLY IF EXISTS idx_uis_sms_chat_quotas_organization_id;
