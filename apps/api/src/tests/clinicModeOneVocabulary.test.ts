/**
 * Режим клиники — один словарь на всю программу.
 *
 * ЧТО ЭТОТ ТЕСТ ДЕРЖИТ. Модульность (§5: малая практика не видит лишнего) держится
 * на одной колонке — `organizations.clinic_mode`. На неё в проекте было ТРИ
 * несовпадающих словаря, и ни один не пересекался с остальными:
 *
 *   packages/shared/src/index.ts:797   solo_doctor | one_chair | small_clinic | network_clinic
 *   apps/api/src/db/schema.ts:228      DEFAULT 'demo', в комментарии «demo, single, network»
 *   routes/workspaceProfile.ts:684     мастер первого запуска писал 'single' / 'network'
 *
 * Расхождение не всплывало, потому что чтение молча подменяло непрошедшее значение
 * (`clinicModeSchema.catch("one_chair")`, db/domainStateHydration.ts:350). Замер на
 * живой базе: 2 организации из 2, то есть ВСЕ, лежали со значением 'demo' — вне
 * перечисления, причём по УМОЛЧАНИЮ КОЛОНКИ, а не из старых данных.
 *
 * ПОЧЕМУ ТЕСТ ЖИВЁТ В apps/api И ИМПОРТИРУЕТ МОДУЛЬ ИЗ apps/web. Проверяемое
 * свойство — «словарь один» — по своей природе лежит на границе двух пакетов:
 * пишет значение сервер, а решает по нему состав разделов интерфейс. Тест,
 * проверяющий только одну сторону, пропустил бы ровно тот дефект, который тут был.
 * Сторона выбрана apps/api, потому что зеркальный тест в apps/web затянул бы в его
 * программу схему drizzle и типы node, которых у веба в `types: ["vite/client"]`
 * нет, и уронил бы веб-гейт. `lib/clinicCapabilities.ts` не тянет ни React, ни
 * CSS — только `@dental/shared`.
 *
 * ЗДЕСЬ РАНЬШЕ СТОЯЛО ДРУГОЕ ОБОСНОВАНИЕ, и оно опиралось на дефект: «сторона
 * выбрана apps/api, потому что apps/api/tsconfig.json исключает тесты из
 * компиляции». Исключение действительно было, и из-за него ни один из 129 тестовых
 * файлов apps/api не проходил проверку типов. Дыра закрыта: тесты проверяет
 * `apps/api/tsconfig.tests.json` (`npm run typecheck:tests -w @dental/api`), и этот
 * файл вместе с импортированным модулем apps/web входит в её программу. Опираться
 * на отсутствие проверки при выборе места для теста больше нельзя.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { sql } from "drizzle-orm";

import { clinicModeSchema } from "@dental/shared";
/*
 * Таблица «режим → набор возможностей». Единственный модуль, отвечающий на вопрос
 * «что видно при этом режиме», и он же — потребитель словаря на стороне веба.
 */
import {
	clinicCapabilities,
	clinicModes,
} from "../../../web/src/lib/clinicCapabilities.js";
import { dbRaw } from "../db/client.js";
import { DEFAULT_CLINIC_MODE, organizations } from "../db/schema.js";
import { fixtureUuid } from "./support/fixtureOrganizations.js";

/** Словарь-эталон. Всё остальное в программе обязано лежать внутри него. */
const VOCABULARY: readonly string[] = clinicModeSchema.options;
const PROBE_ORG_ID = fixtureUuid("clinicModeOneVocabulary", 1);

test("умолчание колонки clinic_mode лежит внутри перечисления режимов", () => {
	/*
	 * Проверяется не константа, а МЕТАДАННЫЕ КОЛОНКИ drizzle — то самое значение,
	 * которое уедет в CREATE TABLE и которым база заполнит поле новой организации.
	 * Сверка с константой доказывала бы только то, что константа равна себе; здесь
	 * же ломается ровно тот случай, который был: `.default("demo")` мимо словаря.
	 */
	const columnDefault = organizations.clinicMode.default;

	assert.equal(
		typeof columnDefault,
		"string",
		"у колонки clinic_mode пропало значение по умолчанию — организация родится с пустым режимом",
	);
	if (typeof columnDefault !== "string") return;
	assert.ok(
		VOCABULARY.includes(columnDefault),
		`умолчание колонки «${columnDefault}» вне словаря режимов [${VOCABULARY.join(", ")}] — ` +
			"каждая новая клиника рождается вне контракта, ровно как со значением 'demo'",
	);
	assert.equal(
		columnDefault,
		DEFAULT_CLINIC_MODE,
		"умолчание колонки разошлось с DEFAULT_CLINIC_MODE",
	);

	/* Разбор проходит без подмены: `.parse`, а не `.catch(...).parse`. */
	assert.equal(clinicModeSchema.parse(columnDefault), DEFAULT_CLINIC_MODE);
});

test("ограничение PG18 (миграция 0140) запрещает базе хранить что-либо вне словаря", async () => {
	// 1. Проверяем реальный CHECK-констрейнт и DEFAULT в системном каталоге PostgreSQL 18
	const constraintRows = await dbRaw.execute<{
		conname: string;
		definition: string;
	}>(sql`
		SELECT conname, pg_get_constraintdef(oid) AS definition
		FROM pg_constraint
		WHERE conrelid = 'organizations'::regclass
		  AND conname = 'organizations_clinic_mode_known'
		LIMIT 1
	`);
	const constraint = constraintRows.rows[0];
	assert.ok(
		constraint,
		"в живой БД PG18 отсутствует CHECK-ограничение organizations_clinic_mode_known",
	);
	const constrainedValues = [...constraint.definition.matchAll(/'([^']+)'/g)]
		.map((m) => m[1])
		.filter((v): v is string => typeof v === "string" && v.length > 0);
	assert.deepEqual(
		[...constrainedValues].sort(),
		[...VOCABULARY].sort(),
		"список допустимых значений clinic_mode в PG18 разошёлся со словарём clinicModeSchema",
	);

	const defaultRows = await dbRaw.execute<{ column_default: string | null }>(sql`
		SELECT column_default
		FROM information_schema.columns
		WHERE table_schema = 'public'
		  AND table_name = 'organizations'
		  AND column_name = 'clinic_mode'
		LIMIT 1
	`);
	const pgDefault = defaultRows.rows[0]?.column_default ?? "";
	assert.ok(
		pgDefault.includes(`'${DEFAULT_CLINIC_MODE}'`),
		`DEFAULT колонки clinic_mode в PG18 («${pgDefault}») разошёлся с '${DEFAULT_CLINIC_MODE}'`,
	);

	// 2. Проверяем в откатываемой транзакции, что PG18 физически отклоняет невалидные режимы (23514)
	//    и принимает каждый канонический режим из VOCABULARY.
	const ROLLBACK_SENTINEL = "__VOCAB_PROBE_ROLLBACK__";
	try {
		await dbRaw.transaction(async (tx) => {
			await tx.execute(
				sql`SELECT set_config('app.current_tenant', ${PROBE_ORG_ID}, true)`,
			);

			for (const invalidMode of ["demo", "single", "network"]) {
				await tx.execute(sql`SAVEPOINT vocab_invalid_probe`);
				let rejectedWithCheck = false;
				try {
					await tx.execute(sql`
						INSERT INTO organizations (id, name, clinic_mode)
						VALUES (${PROBE_ORG_ID}::uuid, 'Vocab Probe', ${invalidMode})
					`);
				} catch (err) {
					const pgCode =
						typeof err === "object" && err !== null && "code" in err
							? String((err as { code: unknown }).code)
							: "";
					const causeCode =
						typeof err === "object" &&
						err !== null &&
						"cause" in err &&
						typeof (err as { cause: unknown }).cause === "object" &&
						(err as { cause: unknown }).cause !== null &&
						"code" in ((err as { cause: Record<string, unknown> }).cause)
							? String((err as { cause: { code: unknown } }).cause.code)
							: "";
					assert.ok(
						pgCode === "23514" || causeCode === "23514",
						`ожидался SQLSTATE 23514 (CHECK violation) для режима '${invalidMode}', получено: ${String(err)}`,
					);
					rejectedWithCheck = true;
				}
				await tx.execute(sql`ROLLBACK TO SAVEPOINT vocab_invalid_probe`);
				await tx.execute(sql`RELEASE SAVEPOINT vocab_invalid_probe`);
				assert.equal(
					rejectedWithCheck,
					true,
					`PG18 пропустила недопустимый режим '${invalidMode}'`,
				);
			}

			for (const validMode of VOCABULARY) {
				await tx.execute(sql`SAVEPOINT vocab_valid_probe`);
				await tx.execute(sql`
					INSERT INTO organizations (id, name, clinic_mode)
					VALUES (${PROBE_ORG_ID}::uuid, 'Vocab Probe', ${validMode})
					ON CONFLICT (id) DO UPDATE SET clinic_mode = EXCLUDED.clinic_mode
				`);
				await tx.execute(sql`ROLLBACK TO SAVEPOINT vocab_valid_probe`);
				await tx.execute(sql`RELEASE SAVEPOINT vocab_valid_probe`);
			}

			throw new Error(ROLLBACK_SENTINEL);
		});
	} catch (err) {
		if (!(err instanceof Error && err.message === ROLLBACK_SENTINEL)) {
			throw err;
		}
	}
});

test("состав разделов сужается от сети к отдельному врачу, а не наоборот", () => {
	const solo = clinicCapabilities("solo_doctor");
	const network = clinicCapabilities("network_clinic");

	/*
	 * ОБА СПИСКА ПЕЧАТАЮТСЯ — они и есть доказательство того, что режим наконец
	 * что-то значит. До правки любая организация читалась как один и тот же режим,
	 * поэтому разница между этими списками не наступала ни у кого.
	 */
	console.log("    Отдельный врач видит  :", solo.join(", "));
	console.log("    Сеть клиник видит     :", network.join(", "));
	console.log(
		"    Скрыто у одного врача :",
		network.filter((capability) => !solo.includes(capability)).join(", "),
	);

	const networkSet = new Set(network);
	for (const capability of solo) {
		assert.ok(
			networkSet.has(capability),
			`у отдельного врача есть «${capability}», которого нет у сети — режимы не упорядочены`,
		);
	}
	assert.ok(
		solo.length < network.length,
		"отдельный врач видит столько же разделов, сколько сеть — режим ничего не скрывает",
	);

	/* Каждый режим обязан быть описан: неизвестный режим не должен появиться. */
	for (const mode of clinicModes) {
		assert.ok(
			VOCABULARY.includes(mode),
			`в таблице возможностей режим «${mode}» вне словаря`,
		);
		assert.ok(
			clinicCapabilities(mode).length > 0,
			`режим «${mode}» не показывает ни одного раздела`,
		);
	}

	/*
	 * Умолчание колонки — не самый узкий режим, и это условие продуктовое, а не
	 * стилистическое: его получает клиника, про которую ещё ничего не известно
	 * (мастер не пройден, миграция не смогла отличить кабинет от клиники). Отнять
	 * разделы по ОТСУТСТВИЮ данных значит заставить человека искать пропавшее меню.
	 */
	assert.ok(
		clinicCapabilities(DEFAULT_CLINIC_MODE).length > solo.length,
		`умолчание «${DEFAULT_CLINIC_MODE}» скрывает не меньше, чем самый узкий режим — новая клиника лишится разделов молча`,
	);
});
