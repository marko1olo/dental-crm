/**
 * naPopravkuRtaClientWebTruth6G.test.ts — Анти-зеркальные тесты реального протокола
 * НаПоправку RTA API поверх локального HTTP-сервера.
 *
 * Источники фикстур (1:1 из официального клиента и документации):
 * - Base URI & Envelope `{ result }`:
 *   https://github.com/napopravku/rta-api-service-client/blob/master/src/Remote/HttpClient.php
 * - Endpoints (`appointments`, `appointments/set-received`, `slots`):
 *   https://github.com/napopravku/rta-api-service-client/blob/master/src/RemoteRtaApiClient.php
 * - Appointment list query (`paging`, `sorting`, `mis_clinic_id`, `is_received`, `from`, `to`):
 *   https://github.com/napopravku/rta-api-service-client/blob/master/src/DTOs/Appointment/Request/AppointmentListDTO.php
 *   https://github.com/napopravku/rta-api-service-client/blob/master/src/DTOs/Common/PagingDTO.php
 *   https://github.com/napopravku/rta-api-service-client/blob/master/src/DTOs/Common/SortingDTO.php
 * - Appointment response fields:
 *   https://github.com/napopravku/rta-api-service-client/blob/master/src/DTOs/Appointment/Result/AppointmentResultDTO.php
 *   https://github.com/napopravku/rta-api-service-client/blob/master/src/DTOs/Common/ShortDTO.php
 *   https://github.com/napopravku/rta-api-service-client/blob/master/src/DTOs/Common/ListMetaDTO.php
 * - Receive payload (`appointment_uuid`, `message`, `success`):
 *   https://github.com/napopravku/rta-api-service-client/blob/master/src/DTOs/Appointment/Request/AppointmentReceiveDTO.php
 * - Slots payload (`from`, `to`, `duration`):
 *   https://github.com/napopravku/rta-api-service-client/blob/master/README.md
 *   https://github.com/napopravku/rta-api-service-client/blob/master/src/DTOs/Slot/Request/SlotListUpdateDTO.php
 */

import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, test } from "node:test";
import { AggregatorGatewayError } from "../aggregatorTransport.js";
import type { AggregatorResolvedConfig } from "../aggregatorTypes.js";
import { naPopravkuAdapter } from "../naPopravkuAdapter.js";
import * as naPopravkuRtaClient from "../naPopravkuRtaClient.js";
import {
	formatNaPopravkuPatientFullName,
	getAppointments,
	NaPopravkuRtaError,
	pushScheduleSlots,
	receiveAppointment,
	runNaPopravkuPollCycle,
} from "../naPopravkuRtaClient.js";
import { fixtureUuid } from "../../../../tests/support/fixtureOrganizations.js";

const TEST_ORG_ID = fixtureUuid("naPopravkuRtaClientWebTruth6G", 1);

interface RecordedRequest {
	readonly method: string;
	readonly url: string;
	readonly authorization: string | undefined;
	readonly accept: string | undefined;
	readonly contentType: string | undefined;
	readonly body: string;
}

type MockResponder = (req: RecordedRequest, res: http.ServerResponse) => void;

// Фикстура 1:1 по AppointmentResultDTO.php + ClinicShortResultDTO.php + DoctorShortResultDTO.php
function buildRtaAppointmentFixture(overrides: Partial<Record<string, unknown>> = {}) {
	return {
		uuid: "appt-uuid-1001",
		clinic: {
			id: 77,
			name: "Стоматология Север",
			comment: "Основной корпус",
			last_activity_at: "2026-12-26T10:00:00Z",
			mis_clinic_id: "clinic-ekb-1",
		},
		doctor: {
			id: 501,
			name: "Петров Алексей Игоревич",
			comment: null,
			last_activity_at: "2026-12-26T09:50:00Z",
			mis_doctor_id: "doc-501",
		},
		mis_service_id: "srv-consult",
		start_time: "2026-12-27T07:00:00Z",
		end_time: "2026-12-27T07:30:00Z",
		patient_surname: "Иванов",
		patient_firstname: "Иван",
		patient_father_name: "Петрович",
		patient_gender: "male",
		patient_phone: "+79990001122",
		patient_email: "ivan@example.invalid",
		patient_birthday: "1990-05-14",
		comment: "Первичный осмотр",
		source: "napopravku_web",
		is_received: false,
		is_cancelled: false,
		created_at: "2026-12-26T10:01:00Z",
		updated_at: "2026-12-26T10:01:00Z",
		cancelled_at: null,
		...overrides,
	};
}

describe("NaPopravku RTA API Client — WebTruth 6G Suite", () => {
	let server: http.Server;
	let baseUrl = "";
	let recorded: RecordedRequest[] = [];
	let activeResponder: MockResponder = (_req, res) => {
		res.writeHead(404, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ message: "Not configured" }));
	};

	const testToken = "synthetic-rta-bearer-token-2026";
	const baseConfig = () => ({
		token: testToken,
		baseUrl: `${baseUrl}/api/v1/`,
		transport: { allowTestLoopback: true, timeoutMs: 2_000 },
	});

	before(async () => {
		server = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (chunk: Buffer) => chunks.push(chunk));
			req.on("end", () => {
				const entry: RecordedRequest = {
					method: req.method ?? "GET",
					url: req.url ?? "/",
					authorization: req.headers.authorization,
					accept: req.headers.accept,
					contentType: req.headers["content-type"],
					body: Buffer.concat(chunks).toString("utf8"),
				};
				recorded.push(entry);
				activeResponder(entry, res);
			});
		});
		await new Promise<void>((resolve) => {
			server.listen(0, "127.0.0.1", () => {
				const addr = server.address();
				if (addr && typeof addr === "object") {
					baseUrl = `http://127.0.0.1:${addr.port}`;
				}
				resolve();
			});
		});
	});

	beforeEach(() => {
		recorded = [];
	});

	after(async () => {
		await new Promise<void>((resolve, reject) => {
			server.close((err) => (err ? reject(err) : resolve()));
		});
	});

	test("does not expose fabricated cancelAppointment or updateAppointmentStatus methods", () => {
		const exportsRecord = naPopravkuRtaClient as Record<string, unknown>;
		assert.equal("cancelAppointment" in exportsRecord, false);
		assert.equal("updateAppointmentStatus" in exportsRecord, false);
		assert.equal(
			naPopravkuRtaClient.NAPOPRAVKU_RTA_DEFAULT_BASE_URL,
			"https://rta-api.napopravku.ru/api/v1/",
		);
	});

	test("getAppointments sends Bearer header, Accept json, and Guzzle snake_case query params (is_received=0)", async () => {
		activeResponder = (_req, res) => {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(
				JSON.stringify({
					result: {
						items: [buildRtaAppointmentFixture()],
						meta: {
							total: 1,
							per_page: 100,
							page: 1,
							from: 1,
							to: 1,
							last_page: 1,
						},
					},
				}),
			);
		};

		const result = await getAppointments(baseConfig(), {
			isReceived: false,
			isCancelled: false,
			misClinicId: "clinic-ekb-1",
			from: "2026-12-26T00:00:00Z",
			to: "2026-12-28T00:00:00Z",
			uuids: ["appt-uuid-1001"],
			page: 1,
			perPage: 100,
			sortBy: "created_at",
			sortDir: "asc",
		});

		assert.equal(recorded.length, 1);
		const req = recorded[0];
		assert.ok(req);
		assert.equal(req.method, "GET");
		assert.equal(req.authorization, `Bearer ${testToken}`);
		assert.equal(req.accept, "application/json");

		const parsedUrl = new URL(req.url, baseUrl);
		assert.equal(parsedUrl.pathname, "/api/v1/appointments");
		assert.equal(parsedUrl.searchParams.get("is_received"), "0");
		assert.equal(parsedUrl.searchParams.get("is_cancelled"), "0");
		assert.equal(parsedUrl.searchParams.get("mis_clinic_id"), "clinic-ekb-1");
		assert.equal(parsedUrl.searchParams.get("from"), "2026-12-26T00:00:00Z");
		assert.equal(parsedUrl.searchParams.get("to"), "2026-12-28T00:00:00Z");
		assert.equal(parsedUrl.searchParams.get("uuids[0]"), "appt-uuid-1001");
		assert.equal(parsedUrl.searchParams.get("paging[page]"), "1");
		assert.equal(parsedUrl.searchParams.get("paging[per_page]"), "100");
		assert.equal(parsedUrl.searchParams.get("sorting[sort_by]"), "created_at");
		assert.equal(parsedUrl.searchParams.get("sorting[sort_dir]"), "asc");

		assert.equal(result.items.length, 1);
		const item = result.items[0];
		assert.ok(item);
		assert.equal(item.uuid, "appt-uuid-1001");
		assert.equal(item.clinic.misClinicId, "clinic-ekb-1");
		assert.equal(item.doctor.misDoctorId, "doc-501");
		assert.equal(item.isReceived, false);
		assert.equal(item.isCancelled, false);
		assert.equal(formatNaPopravkuPatientFullName(item), "Иванов Иван Петрович");
		assert.equal(result.meta.lastPage, 1);
	});

	test("receiveAppointment posts exact AppointmentReceiveDTO JSON and accepts empty 204 response", async () => {
		activeResponder = (_req, res) => {
			res.writeHead(204);
			res.end();
		};

		await receiveAppointment(baseConfig(), {
			appointmentUuid: "appt-uuid-1001",
			success: true,
			message: "Запись создана в расписании",
		});

		assert.equal(recorded.length, 1);
		const req = recorded[0];
		assert.ok(req);
		assert.equal(req.method, "POST");
		assert.equal(req.url, "/api/v1/appointments/set-received");
		assert.equal(req.authorization, `Bearer ${testToken}`);
		assert.equal(req.contentType, "application/json");
		assert.deepEqual(JSON.parse(req.body), {
			appointment_uuid: "appt-uuid-1001",
			message: "Запись создана в расписании",
			success: true,
		});
	});

	test("pushScheduleSlots posts SlotListUpdateDTO structure from README.md and rejects inverted intervals", async () => {
		activeResponder = (_req, res) => {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ result: null }));
		};

		// Пример интервала 16:00-17:00, duration=15 взят 1:1 из README.md:45-49
		await pushScheduleSlots(baseConfig(), {
			clinics: [
				{
					misClinicId: "clinic-ekb-1",
					doctors: [
						{
							misDoctorId: "doc-501",
							dates: [
								{
									date: "2026-12-27",
									slots: [{ from: "16:00", to: "17:00", duration: 15 }],
								},
							],
						},
					],
				},
			],
		});

		assert.equal(recorded.length, 1);
		const req = recorded[0];
		assert.ok(req);
		assert.equal(req.method, "POST");
		assert.equal(req.url, "/api/v1/slots");
		assert.deepEqual(JSON.parse(req.body), {
			clinics: [
				{
					mis_clinic_id: "clinic-ekb-1",
					doctors: [
						{
							mis_doctor_id: "doc-501",
							dates: [
								{
									date: "2026-12-27",
									slots: [{ from: "16:00", to: "17:00", duration: 15 }],
								},
							],
						},
					],
				},
			],
		});

		await assert.rejects(
			() =>
				pushScheduleSlots(baseConfig(), {
					clinics: [
						{
							misClinicId: "clinic-ekb-1",
							doctors: [
								{
									misDoctorId: "doc-501",
									dates: [
										{
											date: "2026-12-27",
											slots: [{ from: "17:00", to: "16:00", duration: 15 }],
										},
									],
								},
							],
						},
					],
				}),
			(err: unknown) =>
				err instanceof NaPopravkuRtaError && err.code === "NA_POPRAVKU_INVALID_REQUEST",
		);
		assert.equal(recorded.length, 1);
	});

	test("maps 401, 404, 422, 429, 500 per HttpClient.php without swallowing errors", async () => {
		const cases: Array<{
			readonly status: number;
			readonly body: unknown;
			readonly expectedCode: string;
			readonly expectedNeedsReauth: boolean;
			readonly expectedRetryable: boolean;
		}> = [
			{
				status: 401,
				body: { message: "Unauthenticated." },
				expectedCode: "NA_POPRAVKU_AUTH_ERROR",
				expectedNeedsReauth: true,
				expectedRetryable: false,
			},
			{
				status: 404,
				body: { message: "Appointment not found" },
				expectedCode: "NA_POPRAVKU_NOT_FOUND",
				expectedNeedsReauth: false,
				expectedRetryable: false,
			},
			{
				status: 422,
				body: {
					message: "Validation failed",
					errors: { appointment_uuid: ["The appointment uuid field is required."] },
				},
				expectedCode: "NA_POPRAVKU_VALIDATION_ERROR",
				expectedNeedsReauth: false,
				expectedRetryable: false,
			},
			{
				status: 429,
				body: { message: "Too Many Requests" },
				expectedCode: "NA_POPRAVKU_RATE_LIMITED",
				expectedNeedsReauth: false,
				expectedRetryable: true,
			},
			{
				status: 500,
				body: { message: "Server error" },
				expectedCode: "NA_POPRAVKU_REMOTE_ERROR",
				expectedNeedsReauth: false,
				expectedRetryable: true,
			},
		];

		for (const c of cases) {
			activeResponder = (_req, res) => {
				res.writeHead(c.status, { "Content-Type": "application/json" });
				res.end(JSON.stringify(c.body));
			};
			await assert.rejects(
				() => getAppointments(baseConfig(), { isReceived: false }),
				(err: unknown) => {
					assert.ok(err instanceof NaPopravkuRtaError);
					assert.equal(err.code, c.expectedCode);
					assert.equal(err.statusCode, c.status);
					assert.equal(err.needsReauth, c.expectedNeedsReauth);
					assert.equal(err.retryable, c.expectedRetryable);
					if (c.status === 422) {
						assert.deepEqual(err.validationErrors, {
							appointment_uuid: ["The appointment uuid field is required."],
						});
					}
					return true;
				},
			);
		}
	});

	test("throws NA_POPRAVKU_TIMEOUT when remote server exceeds transport timeoutMs", async () => {
		activeResponder = (_req, res) => {
			const slowTimer = setTimeout(() => {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ result: { items: [], meta: { total: 0, per_page: 10, page: 1, last_page: 1 } } }));
			}, 1_200);
			slowTimer.unref?.();
		};

		await assert.rejects(
			() =>
				getAppointments(
					{
						token: testToken,
						baseUrl: `${baseUrl}/api/v1/`,
						transport: { allowTestLoopback: true, timeoutMs: 500 },
					},
					{ isReceived: false },
				),
			(err: unknown) =>
				err instanceof NaPopravkuRtaError &&
				err.code === "NA_POPRAVKU_TIMEOUT" &&
				err.statusCode === 504 &&
				err.retryable === true,
		);
	});

	test("blocks SSRF addresses (metadata IP and loopback when allowTestLoopback=false) and missing token", async () => {
		await assert.rejects(
			() =>
				getAppointments(
					{ token: testToken, baseUrl: "http://169.254.169.254/latest/meta-data/" },
					{ isReceived: false },
				),
			(err: unknown) =>
				err instanceof AggregatorGatewayError &&
				err.code === "AGGREGATOR_SSRF_BLOCKED" &&
				err.statusCode === 403,
		);

		await assert.rejects(
			() =>
				getAppointments(
					{
						token: testToken,
						baseUrl: `${baseUrl}/api/v1/`,
						transport: { allowTestLoopback: false },
					},
					{ isReceived: false },
				),
			(err: unknown) =>
				err instanceof AggregatorGatewayError &&
				err.code === "AGGREGATOR_SSRF_BLOCKED",
		);

		await assert.rejects(
			() => getAppointments({ token: "   ", baseUrl: `${baseUrl}/api/v1/` }),
			(err: unknown) =>
				err instanceof NaPopravkuRtaError &&
				err.code === "NA_POPRAVKU_MISSING_TOKEN" &&
				err.needsReauth === true,
		);
		assert.equal(recorded.length, 0);
	});

	test("fails closed on malformed JSON, empty body, and schema-invalid responses (zero silent null)", async () => {
		const invalidBodies = [
			"<html>502 Bad Gateway</html>",
			"",
			JSON.stringify({ items: [] }),
			JSON.stringify({
				result: {
					items: [buildRtaAppointmentFixture({ is_received: "yes" })],
					meta: { total: 1, per_page: 10, page: 1, last_page: 1 },
				},
			}),
		];

		for (const body of invalidBodies) {
			activeResponder = (_req, res) => {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(body);
			};
			await assert.rejects(
				() => getAppointments(baseConfig(), { isReceived: false }),
				(err: unknown) =>
					err instanceof NaPopravkuRtaError &&
					err.code === "NA_POPRAVKU_INVALID_RESPONSE" &&
					err.statusCode === 502,
			);
		}

		activeResponder = (_req, res) => {
			res.writeHead(200, { "Content-Type": "text/html" });
			res.end("not-json");
		};
		await assert.rejects(
			() =>
				receiveAppointment(baseConfig(), {
					appointmentUuid: "appt-uuid-1001",
					success: true,
				}),
			(err: unknown) =>
				err instanceof NaPopravkuRtaError && err.code === "NA_POPRAVKU_INVALID_RESPONSE",
		);
	});

	test("runNaPopravkuPollCycle uses 2-phase paging (no offset drift), deduplicates idempotently, re-acks seen items, and isolates handler failures", async () => {
		const seenUuids = new Set<string>(["appt-already-saved"]);
		const handledUuids: string[] = [];
		const ackedPayloads: Array<Record<string, unknown>> = [];
		const requestSequence: string[] = [];

		activeResponder = (req, res) => {
			if (req.method === "GET") {
				const parsedUrl = new URL(req.url, baseUrl);
				const page = parsedUrl.searchParams.get("paging[page]");
				requestSequence.push(`GET:${page}`);
				if (page === "1") {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(
						JSON.stringify({
							result: {
								items: [
									buildRtaAppointmentFixture({ uuid: "appt-already-saved" }),
									buildRtaAppointmentFixture({ uuid: "appt-new-1" }),
									buildRtaAppointmentFixture({ uuid: "appt-new-1" }),
								],
								meta: { total: 4, per_page: 3, page: 1, from: 1, to: 3, last_page: 2 },
							},
						}),
					);
					return;
				}
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						result: {
							items: [
								buildRtaAppointmentFixture({ uuid: "appt-handler-fail" }),
								buildRtaAppointmentFixture({
									uuid: "appt-cancelled",
									is_cancelled: true,
									cancelled_at: "2026-12-26T10:05:00Z",
								}),
							],
							meta: { total: 4, per_page: 3, page: 2, from: 4, to: 4, last_page: 2 },
						},
					}),
				);
				return;
			}
			if (req.method === "POST" && req.url === "/api/v1/appointments/set-received") {
				const parsedBody = JSON.parse(req.body) as Record<string, unknown>;
				requestSequence.push(`POST:${String(parsedBody.appointment_uuid)}`);
				ackedPayloads.push(parsedBody);
				res.writeHead(204);
				res.end();
				return;
			}
			res.writeHead(404);
			res.end();
		};

		const summary = await runNaPopravkuPollCycle({
			config: baseConfig(),
			misClinicId: "clinic-ekb-1",
			perPage: 3,
			seenUuids,
			onAppointment: async (appt) => {
				handledUuids.push(appt.uuid);
				if (appt.uuid === "appt-handler-fail") {
					throw new Error("DB transient lock");
				}
				return {
					success: true,
					message: appt.isCancelled ? "Отмена учтена" : "Запись принята",
				};
			},
		});

		assert.deepEqual(requestSequence, [
			"GET:1",
			"GET:2",
			"POST:appt-already-saved",
			"POST:appt-new-1",
			"POST:appt-cancelled",
		]);
		assert.equal(summary.pagesFetched, 2);
		assert.equal(summary.hasMore, false);
		assert.equal(summary.fetchedCount, 5);
		assert.equal(summary.skippedDuplicateCount, 2);
		assert.equal(summary.cancelledCount, 1);
		assert.deepEqual(handledUuids, ["appt-new-1", "appt-handler-fail", "appt-cancelled"]);
		assert.deepEqual(summary.processedUuids, ["appt-new-1", "appt-cancelled"]);
		assert.equal(summary.receivedCount, 3);
		assert.equal(summary.failed.length, 1);
		assert.equal(summary.failed[0]?.uuid, "appt-handler-fail");
		assert.equal(summary.failed[0]?.stage, "handler");

		assert.deepEqual(
			ackedPayloads.map((p) => p.appointment_uuid),
			["appt-already-saved", "appt-new-1", "appt-cancelled"],
		);
	});

	test("runNaPopravkuPollCycle respects caller AbortSignal without issuing requests", async () => {
		const controller = new AbortController();
		controller.abort();

		await assert.rejects(
			() =>
				runNaPopravkuPollCycle({
					config: baseConfig(),
					signal: controller.signal,
					onAppointment: async () => undefined,
				}),
			(err: unknown) =>
				err instanceof NaPopravkuRtaError && err.code === "NA_POPRAVKU_ABORTED",
		);
		assert.equal(recorded.length, 0);
	});

	test("naPopravkuAdapter.healthProbe uses read-only getAppointments for /api/v1/ URLs and keeps fallback/SSRF/expiry guards", async () => {
		const buildConfig = (
			overrides: Partial<AggregatorResolvedConfig> = {},
		): AggregatorResolvedConfig => ({
			organizationId: TEST_ORG_ID,
			channel: "napopravku",
			isEnabled: true,
			clinicExternalId: "clinic-ekb-1",
			autoConfirmBookings: true,
			yandexBusinessPaidContract: false,
			commissionModel: "none",
			commissionKopecks: 0,
			commissionBps: 0,
			slotHorizonDays: 14,
			updatedAtIso: "2026-12-26T10:00:00Z",
			apiToken: testToken,
			webhookSecret: null,
			...overrides,
		});

		// 1. Локальный режим без URL — ноль сетевых запросов
		const localProbe = await naPopravkuAdapter.healthProbe(buildConfig());
		assert.equal(localProbe.ok, true);
		assert.equal(localProbe.connectionStatus, "connected");
		assert.equal(recorded.length, 0);

		// 2. Протухший токен — ноль сетевых запросов
		const expiredProbe = await naPopravkuAdapter.healthProbe(
			buildConfig({
				healthProbeUrl: `${baseUrl}/api/v1/`,
				tokenExpiresAt: "2020-01-01T00:00:00Z",
			}),
			undefined,
			{ allowTestLoopback: true },
		);
		assert.equal(expiredProbe.ok, false);
		assert.equal(expiredProbe.connectionStatus, "expired");
		assert.equal(expiredProbe.needsReauth, true);
		assert.equal(recorded.length, 0);

		// 3. Пустой токен при явном RTA /api/v1/ URL — честный reauth_required без запроса
		const missingTokenProbe = await naPopravkuAdapter.healthProbe(
			buildConfig({ apiToken: null, healthProbeUrl: `${baseUrl}/api/v1/` }),
			undefined,
			{ allowTestLoopback: true },
		);
		assert.equal(missingTokenProbe.ok, false);
		assert.equal(missingTokenProbe.connectionStatus, "reauth_required");
		assert.equal(missingTokenProbe.needsReauth, true);
		assert.equal(recorded.length, 0);

		// 4. SSRF блокируется (allowTestLoopback: false и metadata IP)
		await assert.rejects(
			() =>
				naPopravkuAdapter.healthProbe(
					buildConfig({ healthProbeUrl: `${baseUrl}/api/v1/` }),
					undefined,
					{ allowTestLoopback: false },
				),
			(err: unknown) =>
				err instanceof AggregatorGatewayError && err.code === "AGGREGATOR_SSRF_BLOCKED",
		);
		await assert.rejects(
			() =>
				naPopravkuAdapter.healthProbe(
					buildConfig(),
					"http://169.254.169.254/api/v1/",
					{ allowTestLoopback: true },
				),
			(err: unknown) =>
				err instanceof AggregatorGatewayError && err.code === "AGGREGATOR_SSRF_BLOCKED",
		);
		assert.equal(recorded.length, 0);

		// 5. Живой read-only RTA зонд: только GET appointments?paging[per_page]=1&is_received=0, 0 POST
		activeResponder = (_req, res) => {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(
				JSON.stringify({
					result: {
						items: [buildRtaAppointmentFixture()],
						meta: { total: 3, per_page: 1, page: 1, from: 1, to: 1, last_page: 3 },
					},
				}),
			);
		};
		const rtaOk = await naPopravkuAdapter.healthProbe(
			buildConfig({ healthProbeUrl: `${baseUrl}/api/v1/` }),
			undefined,
			{ allowTestLoopback: true },
		);
		assert.equal(rtaOk.ok, true);
		assert.equal(rtaOk.connectionStatus, "connected");
		assert.match(rtaOk.humanMessageRu, /новых записей: 3/);
		assert.equal(recorded.length, 1);
		assert.equal(recorded[0]?.method, "GET");
		const probeUrl = new URL(recorded[0]?.url ?? "/", baseUrl);
		assert.equal(probeUrl.pathname, "/api/v1/appointments");
		assert.equal(probeUrl.searchParams.get("paging[per_page]"), "1");
		assert.equal(probeUrl.searchParams.get("is_received"), "0");

		// 6. 401 от RTA -> reauth_required
		activeResponder = (_req, res) => {
			res.writeHead(401, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ message: "Unauthenticated." }));
		};
		const rta401 = await naPopravkuAdapter.healthProbe(
			buildConfig({ healthProbeUrl: `${baseUrl}/api/v1/` }),
			undefined,
			{ allowTestLoopback: true },
		);
		assert.equal(rta401.ok, false);
		assert.equal(rta401.connectionStatus, "reauth_required");
		assert.equal(rta401.needsReauth, true);
		assert.equal(rta401.errorCode, "NA_POPRAVKU_AUTH_ERROR");

		// 7. Кастомный health-check URL (не /api/v1/) сохраняет совместимость со стандартным GET-зондом
		activeResponder = (_req, res) => {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ ok: true }));
		};
		const customProbe = await naPopravkuAdapter.healthProbe(
			buildConfig({ healthProbeUrl: `${baseUrl}/health/napopravku` }),
			undefined,
			{ allowTestLoopback: true },
		);
		assert.equal(customProbe.ok, true);
		assert.equal(customProbe.connectionStatus, "connected");
		assert.equal(recorded.at(-1)?.url, "/health/napopravku");
	});
});
