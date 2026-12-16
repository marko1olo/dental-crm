-- F15 / R22 (Факт-Досье art_mDIttGTZ, CHECK-CONSTRAINTS) + LG-1: ядро наличных
-- не имело ни одного CHECK: из 121 numeric/bigint денежной колонки baseline
-- CHECK имела ровно 1. Отрицательный остаток кассы persistировался приложением
-- (expenses.ts: balanceAfter = balanceBefore - expense), БД молча принимала.
--
-- ЗНАКОВАЯ СЕМАНТИКА (проверена по коду перед выбором ограничений):
-- cash_operations.amount_kopecks ХРАНИТСЯ СТРОГО ПОЛОЖИТЕЛЬНЫМ — направление
-- движения несёт operation_type ("income"|"expense"|"introduction"|"withdrawal"|
-- "transfer"); расход пишется положительной суммой (expenses.ts:352,
-- zod .int().positive() :65), возврат тоже (expenses.ts:588). Поэтому на amount
-- ставим >= 0 (не-sign-смешанный), а не флип знака.
-- balance_before/balance_after — снапшоты остатка кассы; канон — неотрицательные
-- наличные (мягкий овердрафт канонизирован ТОЛЬКО для склада, не для кассы).
--
-- СТРАТЕГИЯ БЕЗОПАСНОГО НАКАТА (выбор обоснован в PR):
-- 1) Все CHECK добавляются NOT VALID — на проде с уже существующими
--    отрицательными строками миграция НЕ ПАДАЕТ и не сканирует таблицу с
--    лёгкой блокировкой; при этом с момента наката ЛЮБАЯ новая/обновлённая
--    строка с отрицательным значением отвергается БД (бэкстоп LG-1 работает
--    немедленно).
-- 2) Параллельно в эту же миграцию эскалируются существующие нарушители в
--    репорт-таблицу money_check_violations_0348 (id нарушающей строки, колонка,
--    значение) — данные НЕ вычищаются молча: финансовые строки правит оператор.
-- 3) После чистки строк из репорта оператор VALIDATE-ит констрейнты:
--      ALTER TABLE "cash_boxes"        VALIDATE CONSTRAINT "chk_cash_boxes_balance_nonneg";
--      ... (полный список имён — в комментарии ниже и в PR)
--    VALIDATE вне этой миграции, потому что строгая монотонная очередь требует
--    ровно одного файла 0348, а чистка финансовых данных — шаг человека.
--
-- Констрейнты (14, все >= 0):
--   cash_boxes:              chk_cash_boxes_balance_nonneg
--   cash_operations:         chk_cash_operations_amount_nonneg,
--                            chk_cash_operations_balance_before_nonneg,
--                            chk_cash_operations_balance_after_nonneg
--   cash_box_shifts:         chk_cash_box_shifts_start_balance_nonneg,
--                            chk_cash_box_shifts_closing_balance_nonneg,
--                            chk_cash_box_shifts_income_total_nonneg,
--                            chk_cash_box_shifts_expense_total_nonneg
--   patient_bonus_balances:  chk_patient_bonus_balances_active_points_nonneg,
--                            chk_patient_bonus_balances_pending_points_nonneg,
--                            chk_patient_bonus_balances_lifetime_earned_points_nonneg,
--                            chk_patient_bonus_balances_lifetime_spent_points_nonneg,
--                            chk_patient_bonus_balances_lifetime_expired_points_nonneg
--   installment_contracts:   chk_installment_contracts_total_amount_nonneg,
--                            chk_installment_contracts_down_payment_nonneg,
--                            chk_installment_contracts_paid_amount_nonneg,
--                            chk_installment_contracts_remaining_amount_nonneg
-- Инвариант remaining = total - paid НЕ добавлен осознанно: многошаговые
-- UPDATE'ы (сначала paid, потом remaining) легальны, а эквивалентность
-- держит сервисный слой; снапшот-колонка не должна блокировать легальный
-- порядок записи. Складские qty-CHECK не добавлены — осознанный мягкий
-- овердрафт склада (R17, DATABASE.md), вне скоупа этой миграции.

CREATE TABLE IF NOT EXISTS "money_check_violations_0348" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"table_name" text NOT NULL,
	"constraint_name" text NOT NULL,
	"row_id" uuid NOT NULL,
	"column_name" text NOT NULL,
	"violating_value" text NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "money_check_violations_0348_id_pk" PRIMARY KEY ("id")
);

ALTER TABLE "money_check_violations_0348"
	ADD CONSTRAINT "money_check_violations_0348_organization_id_organizations_id_fk"
	FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE RESTRICT;

-- Эскалационные SELECT'ы обязаны видеть ВСЕХ тенантов. Таблицы целевые FORCE RLS
-- (relforcerowsecurity), а runner накатывает файлы ролью-владельцем `dental` без
-- тенант-GUC: политика tenant_isolation молча отфильтровала бы каждую строку и
-- репорт-таблица осталась бы ПУСТОЙ (проверено на локальном PG17-реплее). Поэтому
-- на время транзакции миграции включаем канонический admin-обход ЭТОЙ ЖЕ политики
-- (тот же механизм, что чекает USING в baseline:10053). SET LOCAL живёт ровно
-- до COMMIT транзакции файла (migrate.ts оборачивает каждый файл в BEGIN/COMMIT).
SET LOCAL "app.superuser_bypass" = 'on';

-- ─── Эскалация существующих нарушителей (идемпотентно: повторный прогон
-- файла вне ledger-а не задублирует строки) ───────────────────────────────

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'cash_boxes', 'chk_cash_boxes_balance_nonneg', o."id", 'balance_kopecks', o."balance_kopecks"::text
FROM "cash_boxes" o WHERE o."balance_kopecks" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'cash_operations', 'chk_cash_operations_amount_nonneg', o."id", 'amount_kopecks', o."amount_kopecks"::text
FROM "cash_operations" o WHERE o."amount_kopecks" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'cash_operations', 'chk_cash_operations_balance_before_nonneg', o."id", 'balance_before_kopecks', o."balance_before_kopecks"::text
FROM "cash_operations" o WHERE o."balance_before_kopecks" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'cash_operations', 'chk_cash_operations_balance_after_nonneg', o."id", 'balance_after_kopecks', o."balance_after_kopecks"::text
FROM "cash_operations" o WHERE o."balance_after_kopecks" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'cash_box_shifts', 'chk_cash_box_shifts_start_balance_nonneg', o."id", 'start_balance_kopecks', o."start_balance_kopecks"::text
FROM "cash_box_shifts" o WHERE o."start_balance_kopecks" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'cash_box_shifts', 'chk_cash_box_shifts_closing_balance_nonneg', o."id", 'closing_balance_kopecks', o."closing_balance_kopecks"::text
FROM "cash_box_shifts" o WHERE o."closing_balance_kopecks" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'cash_box_shifts', 'chk_cash_box_shifts_income_total_nonneg', o."id", 'income_total_kopecks', o."income_total_kopecks"::text
FROM "cash_box_shifts" o WHERE o."income_total_kopecks" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'cash_box_shifts', 'chk_cash_box_shifts_expense_total_nonneg', o."id", 'expense_total_kopecks', o."expense_total_kopecks"::text
FROM "cash_box_shifts" o WHERE o."expense_total_kopecks" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'patient_bonus_balances', 'chk_patient_bonus_balances_active_points_nonneg', o."id", 'active_points', o."active_points"::text
FROM "patient_bonus_balances" o WHERE o."active_points" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'patient_bonus_balances', 'chk_patient_bonus_balances_pending_points_nonneg', o."id", 'pending_points', o."pending_points"::text
FROM "patient_bonus_balances" o WHERE o."pending_points" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'patient_bonus_balances', 'chk_patient_bonus_balances_lifetime_earned_points_nonneg', o."id", 'lifetime_earned_points', o."lifetime_earned_points"::text
FROM "patient_bonus_balances" o WHERE o."lifetime_earned_points" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'patient_bonus_balances', 'chk_patient_bonus_balances_lifetime_spent_points_nonneg', o."id", 'lifetime_spent_points', o."lifetime_spent_points"::text
FROM "patient_bonus_balances" o WHERE o."lifetime_spent_points" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'patient_bonus_balances', 'chk_patient_bonus_balances_lifetime_expired_points_nonneg', o."id", 'lifetime_expired_points', o."lifetime_expired_points"::text
FROM "patient_bonus_balances" o WHERE o."lifetime_expired_points" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'installment_contracts', 'chk_installment_contracts_total_amount_nonneg', o."id", 'total_amount_kopecks', o."total_amount_kopecks"::text
FROM "installment_contracts" o WHERE o."total_amount_kopecks" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'installment_contracts', 'chk_installment_contracts_down_payment_nonneg', o."id", 'down_payment_kopecks', o."down_payment_kopecks"::text
FROM "installment_contracts" o WHERE o."down_payment_kopecks" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'installment_contracts', 'chk_installment_contracts_paid_amount_nonneg', o."id", 'paid_amount_kopecks', o."paid_amount_kopecks"::text
FROM "installment_contracts" o WHERE o."paid_amount_kopecks" < 0;

INSERT INTO "money_check_violations_0348"
	("organization_id", "table_name", "constraint_name", "row_id", "column_name", "violating_value")
SELECT o."organization_id", 'installment_contracts', 'chk_installment_contracts_remaining_amount_nonneg', o."id", 'remaining_amount_kopecks', o."remaining_amount_kopecks"::text
FROM "installment_contracts" o WHERE o."remaining_amount_kopecks" < 0;

-- ─── Сами бэкстопы. NOT VALID: существующие строки не проверяются,
-- новые/обновляемые — проверяются всегда. ─────────────────────────────────

ALTER TABLE "cash_boxes"
	ADD CONSTRAINT "chk_cash_boxes_balance_nonneg" CHECK ("balance_kopecks" >= 0) NOT VALID;

ALTER TABLE "cash_operations"
	ADD CONSTRAINT "chk_cash_operations_amount_nonneg" CHECK ("amount_kopecks" >= 0) NOT VALID;

ALTER TABLE "cash_operations"
	ADD CONSTRAINT "chk_cash_operations_balance_before_nonneg" CHECK ("balance_before_kopecks" >= 0) NOT VALID;

ALTER TABLE "cash_operations"
	ADD CONSTRAINT "chk_cash_operations_balance_after_nonneg" CHECK ("balance_after_kopecks" >= 0) NOT VALID;

ALTER TABLE "cash_box_shifts"
	ADD CONSTRAINT "chk_cash_box_shifts_start_balance_nonneg" CHECK ("start_balance_kopecks" >= 0) NOT VALID;

ALTER TABLE "cash_box_shifts"
	ADD CONSTRAINT "chk_cash_box_shifts_closing_balance_nonneg" CHECK ("closing_balance_kopecks" >= 0) NOT VALID;

ALTER TABLE "cash_box_shifts"
	ADD CONSTRAINT "chk_cash_box_shifts_income_total_nonneg" CHECK ("income_total_kopecks" >= 0) NOT VALID;

ALTER TABLE "cash_box_shifts"
	ADD CONSTRAINT "chk_cash_box_shifts_expense_total_nonneg" CHECK ("expense_total_kopecks" >= 0) NOT VALID;

ALTER TABLE "patient_bonus_balances"
	ADD CONSTRAINT "chk_patient_bonus_balances_active_points_nonneg" CHECK ("active_points" >= 0) NOT VALID;

ALTER TABLE "patient_bonus_balances"
	ADD CONSTRAINT "chk_patient_bonus_balances_pending_points_nonneg" CHECK ("pending_points" >= 0) NOT VALID;

ALTER TABLE "patient_bonus_balances"
	ADD CONSTRAINT "chk_patient_bonus_balances_lifetime_earned_points_nonneg" CHECK ("lifetime_earned_points" >= 0) NOT VALID;

ALTER TABLE "patient_bonus_balances"
	ADD CONSTRAINT "chk_patient_bonus_balances_lifetime_spent_points_nonneg" CHECK ("lifetime_spent_points" >= 0) NOT VALID;

ALTER TABLE "patient_bonus_balances"
	ADD CONSTRAINT "chk_patient_bonus_balances_lifetime_expired_points_nonneg" CHECK ("lifetime_expired_points" >= 0) NOT VALID;

ALTER TABLE "installment_contracts"
	ADD CONSTRAINT "chk_installment_contracts_total_amount_nonneg" CHECK ("total_amount_kopecks" >= 0) NOT VALID;

ALTER TABLE "installment_contracts"
	ADD CONSTRAINT "chk_installment_contracts_down_payment_nonneg" CHECK ("down_payment_kopecks" >= 0) NOT VALID;

ALTER TABLE "installment_contracts"
	ADD CONSTRAINT "chk_installment_contracts_paid_amount_nonneg" CHECK ("paid_amount_kopecks" >= 0) NOT VALID;

ALTER TABLE "installment_contracts"
	ADD CONSTRAINT "chk_installment_contracts_remaining_amount_nonneg" CHECK ("remaining_amount_kopecks" >= 0) NOT VALID;
