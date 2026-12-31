import assert from "node:assert";
import test, { afterEach, beforeEach, describe } from "node:test";
import { db as apiDb, type TenantDb } from "../../db/client.js";
import {
	createPatientInDb,
	getPatientsFromDb,
	rowToPatient,
	updatePatientAdministrativeProfileInDb,
	updatePatientInDb,
} from "../../db/patientsQuery.js";

function wrapMockTx(overrides: Record<string, unknown>): TenantDb {
	return new Proxy(apiDb, {
		get(target, prop, receiver) {
			if (typeof prop === "string" && prop in overrides) {
				return overrides[prop];
			}
			return Reflect.get(target, prop, receiver);
		},
	});
}

/**
 * Сбой базы не должен выглядеть как успешная работа.
 *
 * Раньше все четыре функции ловили любую ошибку и молча возвращали данные
 * из массива-образца в оперативной памяти. Наблюдаемые последствия,
 * замеренные на живом API:
 *   создание пациента при неудачной вставке -> HTTP 201 и идентификатор,
 *     которому в таблице patients соответствует ноль строк;
 *   обновление при неудачной записи -> HTTP 200, в базе без изменений;
 *   чтение списка при сбое -> отдавался глобальный образец, не
 *     отфильтрованный по организации.
 *
 * Тесты фиксируют обратное поведение: ошибка базы доходит до вызывающего
 * кода, чтобы маршрут ответил честно.
 */

const ORG = "4a3420d1-6ffb-4459-bd8f-7f7087f5e191";
const PATIENT = "5755a8aa-73e3-40ce-9faf-e7bebe399cd4";
const DB_DOWN = new Error("сбой соединения с базой");

// Функции уходят в память при DENTAL_STATE_PERSISTENCE=off, поэтому для
// этих тестов режим без базы должен быть выключен.
let savedPersistence: string | undefined;

describe("patientsQuery: сбой базы не подменяется памятью", () => {
	beforeEach(() => {
		savedPersistence = process.env.DENTAL_STATE_PERSISTENCE;
		process.env.DENTAL_STATE_PERSISTENCE = "on";
		test.mock.restoreAll();
	});

	afterEach(() => {
		test.mock.restoreAll();
		if (savedPersistence === undefined)
			delete process.env.DENTAL_STATE_PERSISTENCE;
		else process.env.DENTAL_STATE_PERSISTENCE = savedPersistence;
	});

	test("getPatientsFromDb передаёт ошибку наружу, а не отдаёт массив-образец", async () => {
		const failingQuery = {
			orderBy: () => failingQuery,
			limit: () => failingQuery,
			then: (
				_onFulfilled: unknown,
				onRejected?: (reason: unknown) => unknown,
			) => Promise.reject(DB_DOWN).then(undefined, onRejected),
		};
		const mockTx = wrapMockTx({
			select: () => ({
				from: () => ({
					where: () => ({
						$dynamic: () => failingQuery,
					}),
				}),
			}),
		});

		await assert.rejects(
			() => getPatientsFromDb(ORG, {}, mockTx),
			/сбой соединения с базой/,
		);
	});

	test("createPatientInDb передаёт ошибку наружу, а не выдаёт несуществующий идентификатор", async () => {
		const mockTx = wrapMockTx({
			insert: () => ({
				values: () => ({
					returning: async () => {
						throw DB_DOWN;
					},
				}),
			}),
		});

		await assert.rejects(
			() => createPatientInDb(ORG, { fullName: "Проба Проверочная" } as never, mockTx),
			/сбой соединения с базой/,
		);
	});

	test("updatePatientInDb передаёт ошибку наружу, а не отвечает успехом", async () => {
		const mockTx = wrapMockTx({
			update: () => ({
				set: () => ({
					where: () => ({
						returning: async () => {
							throw DB_DOWN;
						},
					}),
				}),
			}),
		});

		await assert.rejects(
			() =>
				updatePatientInDb(ORG, PATIENT, {
					fullName: "Проба Проверочная",
				} as never, mockTx),
			/сбой соединения с базой/,
		);
	});

	test("updatePatientAdministrativeProfileInDb передаёт ошибку наружу", async () => {
		const mockTx = wrapMockTx({
			select: () => ({
				from: () => ({
					where: () => ({
						limit: async () => [{ administrativeProfile: null }],
					}),
				}),
			}),
			update: () => ({
				set: () => ({
					where: () => ({
						returning: async () => {
							throw DB_DOWN;
						},
					}),
				}),
			}),
		});

		await assert.rejects(
			() =>
				updatePatientAdministrativeProfileInDb(ORG, PATIENT, {
					vipStatus: true,
				} as never, mockTx),
			/сбой соединения с базой/,
		);
	});

	test("контроль: при исправной базе список пациентов возвращается как есть", async () => {
		const rows = [
			{
				id: PATIENT,
				organizationId: ORG,
				fullName: "Иванов Иван Иванович",
				birthDate: null,
				phone: null,
				email: null,
				notes: null,
				administrativeProfile: null,
				status: "active",
				createdAt: new Date("2026-01-01T00:00:00.000Z"),
				updatedAt: new Date("2026-01-02T00:00:00.000Z"),
			},
		];
		let selectCall = 0;
		const okQuery = {
			orderBy: () => okQuery,
			limit: () => okQuery,
			then: (onFulfilled: (value: typeof rows) => unknown) =>
				Promise.resolve(rows).then(onFulfilled),
		};
		const mockTx = wrapMockTx({
			select: () => {
				const idx = selectCall++;
				return {
					from: () => ({
						where: () =>
							idx === 0 ? { $dynamic: () => okQuery } : Promise.resolve([]),
					}),
				};
			},
		});

		const patients = await getPatientsFromDb(ORG, {}, mockTx);
		assert.equal(patients.length, 1);
		assert.equal(patients[0]?.fullName, "Иванов Иван Иванович");
		assert.equal(patients[0]?.id, PATIENT);
	});

	test("контроль: обновление возвращает изменённую строку, когда база отвечает", async () => {
		const mockTx = wrapMockTx({
			select: () => ({
				from: () => ({
					where: async () => [],
				}),
			}),
			update: () => ({
				set: () => ({
					where: () => ({
						returning: async () => [
							{
								id: PATIENT,
								organizationId: ORG,
								fullName: "Петров Пётр Петрович",
								birthDate: null,
								phone: null,
								email: null,
								notes: null,
								administrativeProfile: null,
								status: "active",
								createdAt: new Date("2026-01-01T00:00:00.000Z"),
								updatedAt: new Date("2026-01-02T00:00:00.000Z"),
							},
						],
					}),
				}),
			}),
		});

		const patient = await updatePatientInDb(ORG, PATIENT, {
			fullName: "Петров Пётр Петрович",
		} as never, mockTx);
		assert.equal(patient?.fullName, "Петров Пётр Петрович");
	});

	test("обновление чужой карточки возвращает null: строка не найдена в своей организации", async () => {
		// Условие WHERE теперь содержит organizationId, поэтому чужая строка
		// не попадает под обновление и returning() пуст.
		const mockTx = wrapMockTx({
			update: () => ({
				set: () => ({
					where: () => ({
						returning: async () => [],
					}),
				}),
			}),
		});

		const patient = await updatePatientInDb(ORG, PATIENT, {
			fullName: "Чужой",
		} as never, mockTx);
		assert.equal(patient, null);
	});
});

test("строка без отметок времени называет пациента и поле, а не роняет map", () => {
	// БЫЛО: `p.createdAt.toISOString()` на строке без этого поля давало
	// «Cannot read properties of undefined (reading 'toISOString')» изнутри
	// Array.map — по такому сообщению не понять ни пациента, ни поле.
	const brokenRow = {
		id: "123e4567-e89b-12d3-a456-426614174000",
		organizationId: "123e4567-e89b-12d3-a456-4266141740ff",
		status: "active",
		fullName: "Тестов Тест",
		birthDate: null,
		phone: null,
		email: null,
		notes: null,
		administrativeProfile: null,
		familyGroupId: null,
		isSynced: false,
		version: 1,
		updatedAt: new Date("2026-01-02T00:00:00.000Z"),
		/*
		 * Строка НАМЕРЕННО нарушает тип: весь смысл проверки — отсутствующий
		 * createdAt, которого объявление параметра не допускает, поэтому обойтись
		 * без приведения нельзя. Приведение указывает на сам нарушаемый
		 * контракт, а не на безымянный Record<string, unknown>, который до этого
		 * к параметру всё равно не приводился.
		 */
	} as unknown as Parameters<typeof rowToPatient>[0];

	assert.throws(
		() => rowToPatient(brokenRow),
		(error: unknown) =>
			error instanceof Error &&
			error.message.includes("123e4567-e89b-12d3-a456-426614174000") &&
			error.message.includes("created_at"),
	);
});

test("отметку времени принимает и строкой, и объектом Date", () => {
	// Драйвер отдаёт timestamptz по-разному в зависимости от пути:
	// RETURNING, обмен JSON между процессами.
	const asDate = rowToPatient({
		id: "123e4567-e89b-12d3-a456-426614174001",
		organizationId: "123e4567-e89b-12d3-a456-4266141740ff",
		status: "active",
		fullName: "Тестов Тест",
		birthDate: null,
		phone: null,
		email: null,
		notes: null,
		administrativeProfile: null,
		createdAt: new Date("2026-01-01T00:00:00.000Z"),
		updatedAt: new Date("2026-01-02T00:00:00.000Z"),
	} as never);
	assert.equal(asDate.createdAt, "2026-01-01T00:00:00.000Z");

	const asString = rowToPatient({
		id: "123e4567-e89b-12d3-a456-426614174002",
		organizationId: "123e4567-e89b-12d3-a456-4266141740ff",
		status: "active",
		fullName: "Тестов Тест",
		birthDate: null,
		phone: null,
		email: null,
		notes: null,
		administrativeProfile: null,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-02T00:00:00.000Z",
	} as never);
	assert.equal(asString.updatedAt, "2026-01-02T00:00:00.000Z");
});
