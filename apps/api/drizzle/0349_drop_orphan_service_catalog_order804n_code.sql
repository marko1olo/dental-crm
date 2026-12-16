-- 0349: снос колонки-сироты order804n_code в service_catalog_items (S76/PRICE).
--
-- В таблице ДВА столбца для кода 804н (baseline 0000, строки 3918 и 3923):
--   "order804n_code"  text  — сирота: добавлена архивной 0179
--                             (_archive/0179_service_catalog_items_columns.sql),
--   "order_804n_code" text  — рабочая: ORM-свойство order804nCode мапится
--                             сюда [treatmentPlanItemsTable.ts:58
--                             order804nCode: text("order_804n_code")].
--
-- Проверено grep по apps/api/src и packages/shared (2026-12-16): НИ ОДНОГО
-- чтения или записи колонки "order804n_code" — данные в ней недостижимы ни
-- из одного потребителя. Сирота молча расходует место и провоцирует
-- расщепление читателей (S55 P2-11, S76/PRICE).
--
-- Карантин (доктрина после 0342, см. drizzle/README.md): непустые значения
-- сироты сохраняются в таблицу-карантин с organization_id и id строки, чтобы
-- при расхождении данных их можно было сверить и восстановить вручную.
-- Содержимое живой БД в песочнице не вердиктировалось — поэтому снос идёт
-- строго через карантин, а не DROP COLUMN вслепую.

CREATE TABLE IF NOT EXISTS _dente_quarantine_service_catalog_items_order804n_code AS
SELECT id, organization_id, "order804n_code" AS orphan_code, now() AS quarantined_at
FROM public.service_catalog_items
WHERE "order804n_code" IS NOT NULL
  AND false;

DO $$
DECLARE
	quarantined int;
BEGIN
	INSERT INTO _dente_quarantine_service_catalog_items_order804n_code
		(id, organization_id, orphan_code, quarantined_at)
	SELECT id, organization_id, "order804n_code", now()
	FROM public.service_catalog_items
	WHERE "order804n_code" IS NOT NULL;

	GET DIAGNOSTICS quarantined = ROW_COUNT;

	ALTER TABLE public.service_catalog_items DROP COLUMN "order804n_code";

	RAISE NOTICE '[0349] order804n_code: карантинизировано % строк(а), колонка удалена', quarantined;
END $$;
