/**
 * batch367TicketsAndTasksRouteCallers6G.test.tsx
 *
 * Behavioral verification for Batch367 (closing all 4 check-route-callers gaps
 * exposed after Batch355 removed Split-Brain):
 * 1. `POST /api/patients/:patientId/tickets` via live `PatientCardTicketsSection`:
 *    - inline creation form with real staff list (`GET /api/staff/extended`)
 *    - excludes inactive staff, uses Russian role labels, no phantom defaults
 *    - validates blank title & missing assignee without sending `POST`
 *    - retries failed staff load (`500`), preserves draft on `POST 500`, resets draft on cancel
 *    - submits exact `.strict()` payload + `Idempotency-Key` UUIDv7, strips admin secret
 *    - hydrates list immediately, formats timestamps in clinic timezone, quiet `normal` priority
 * 2. `PatientCardTicketsSection` toggle (`PUT`), delete (`DELETE`), and `403` error retry.
 * 3. `GET /api/tasks`, `POST /api/tasks`, `PATCH /api/tasks/:id`, `DELETE /api/tasks/:id`
 *    via live `CtPlanningTaskBoardPanel`:
 *    - honest Empty / Error / Retry states
 *    - `POST /api/tasks` sends `.strict()` `{ patientId, title, description, priority, taskType }`
 *      (zero `dueDate`, zero `category`, zero phantom `localStorage.dental_patient_tickets`)
 *    - blocks `POST` cleanly when `patientId` is missing
 *    - `updateClinicTaskStatusApi` optimistic toggle + rollback on `500`
 *    - `deleteClinicTaskApi` inline confirm + surgical rollback on `500` + removal on `200`
 * 4. `CtPlanningToolsPanel` forwards `patientId` into `CtPlanningTaskBoardPanel`.
 *
 * Zero `readFileSync` inside `it(...)`. Zero `as` casts or `!` assertions.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React, { type ReactElement } from "react";
import { PatientCardTicketsSection } from "../components/patients/tabs/PatientCardTicketsSection.js";
import { buildCtPlanningTaskSnapshot } from "../ctPlanningState.js";
import { CtPlanningTaskBoardPanel } from "../ctPlanningTaskBoardPanel.js";
import { CtPlanningToolsPanel } from "../ctPlanningTools.js";
import { HttpResponseError } from "../lib/apiResponseHandler.js";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../lib/safeLocalStorage.js";
import {
	createClinicTaskTicketApi,
	deleteClinicTaskApi,
	fetchClinicTasksApi,
} from "../services/doctorWorkbenchApi.js";
import { createPatientTicketApi } from "../services/patientsApi.js";
import { useAppStore } from "../store/appStore.js";
import { createComponentRunner, type ComponentRunnerHandle } from "./helpers/reactHookTestRunner.js";

const PATIENT_A = "01950000-0000-7000-8000-000000000367";
const STAFF_ACTIVE_1 = "01950000-0000-7000-8000-000000000101";
const STAFF_ACTIVE_2 = "01950000-0000-7000-8000-000000000102";
const STAFF_INACTIVE = "01950000-0000-7000-8000-000000000199";
const TICKET_1 = "01950000-0000-7000-8000-000000000201";
const TICKET_2 = "01950000-0000-7000-8000-000000000202";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface CapturedCall {
	readonly url: string;
	readonly method: string;
	readonly headers: Headers;
	readonly body: string | null;
}

function createMemoryStorage(initial: Record<string, string> = {}) {
	const store = new Map<string, string>(Object.entries(initial));
	return {
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, val: string) => {
			store.set(key, val);
		},
		removeItem: (key: string) => {
			store.delete(key);
		},
		clear: () => {
			store.clear();
		},
		key: (idx: number) => Array.from(store.keys())[idx] ?? null,
		get length() {
			return store.size;
		},
	};
}

function makeStaffRow(id: string, fullName: string, role: string, active: boolean) {
	return {
		id,
		organizationId: "01950000-0000-7000-8000-000000000900",
		fullName,
		role,
		specialties: [],
		phone: null,
		email: null,
		active,
		baseSalaryRub: 0,
		baseSalaryKopecks: "0",
		commissionPct: 0,
		canSignMedicalRecords: role === "doctor",
		canManageMoney: role === "registrar",
		hasPinCode: true,
		hasPassword: true,
		isSessionActive: active,
		createdAt: "2026-12-01T08:00:00.000Z",
		updatedAt: "2026-12-01T08:00:00.000Z",
	};
}

async function flushRunner(runner: { flushAll(): Promise<void> }): Promise<void> {
	for (let i = 0; i < 4; i += 1) {
		await new Promise<void>((resolve) => {
			setImmediate(resolve);
		});
		await runner.flushAll();
	}
}

function requireTestId<P>(
	runner: ComponentRunnerHandle<P>,
	testId: string,
): ReactElement<Record<string, unknown>> {
	const el = runner.findByTestId(testId);
	assert.ok(el, `Expected element with data-testid="${testId}"`);
	return el;
}

function attachFakeRectRef(el: ReactElement<Record<string, unknown>>, left: number): void {
	const refObj = el.props.ref;
	if (typeof refObj === "object" && refObj !== null && "current" in refObj) {
		Reflect.set(refObj, "current", {
			getBoundingClientRect: () => ({
				top: 100,
				left,
				right: left + 240,
				bottom: 136,
				width: 240,
				height: 36,
			}),
			closest: () => null,
			contains: () => false,
			focus: () => {},
		});
	}
}

async function submitFormByTestId<P>(
	runner: ComponentRunnerHandle<P>,
	testId: string,
): Promise<void> {
	const formEl = requireTestId(runner, testId);
	const onSubmit = formEl.props.onSubmit;
	assert.equal(typeof onSubmit, "function", `Expected onSubmit function on ${testId}`);
	if (typeof onSubmit === "function") {
		await Reflect.apply(onSubmit, undefined, [{ preventDefault: () => {} }]);
	}
	await flushRunner(runner);
}

function readInputUrl(input: Parameters<typeof fetch>[0]): string {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.toString();
	return input.url;
}

function restoreGlobalProp(name: "window" | "document" | "localStorage", orig: unknown): void {
	if (orig === undefined) {
		Reflect.deleteProperty(globalThis, name);
	} else {
		Object.defineProperty(globalThis, name, {
			value: orig,
			configurable: true,
			writable: true,
		});
	}
}

describe("Batch367: PatientCardTicketsSection & CtPlanningTaskBoardPanel closed-circuit API wiring (6G)", () => {
	const origFetch = globalThis.fetch;
	const origWindow = globalThis.window;
	const origDocument = globalThis.document;
	const origLocalStorage = globalThis.localStorage;
	const origClinicProfileDraft = useAppStore.getState().clinicProfileDraft;
	const origDashboard = useAppStore.getState().dashboard;
	let storageData: ReturnType<typeof createMemoryStorage>;

	function installBrowserEnv(initialStorage: Record<string, string>) {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		storageData = createMemoryStorage(initialStorage);
		Object.defineProperty(globalThis, "localStorage", {
			value: storageData,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "document", {
			value: {
				addEventListener: () => {},
				removeEventListener: () => {},
				body: { nodeType: 1 },
			},
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: storageData,
				location: { origin: "http://127.0.0.1:5173", protocol: "http:", hostname: "127.0.0.1" },
				addEventListener: () => {},
				removeEventListener: () => {},
				requestAnimationFrame: (cb: () => void) => {
					cb();
					return 0;
				},
			},
			configurable: true,
			writable: true,
		});
	}

	beforeEach(() => {
		installBrowserEnv({
			[DENTE_CLINIC_TOKEN_KEY]: "clinic-tok",
			[DENTE_STAFF_TOKEN_KEY]: "staff-tok",
			dente_admin_secret: "must-never-leak",
		});
		useAppStore.setState({
			dashboard: null,
			clinicProfileDraft: {
				...origClinicProfileDraft,
				timezone: "Asia/Vladivostok",
			},
		});
	});

	afterEach(() => {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		globalThis.fetch = origFetch;
		useAppStore.setState({
			dashboard: origDashboard,
			clinicProfileDraft: origClinicProfileDraft,
		});
		restoreGlobalProp("window", origWindow);
		restoreGlobalProp("document", origDocument);
		restoreGlobalProp("localStorage", origLocalStorage);
	});

	it("1. PatientCardTicketsSection creates tickets via POST /api/patients/:id/tickets with real staff, validation, 500 draft preservation, and clinic TZ", async () => {
		const calls: CapturedCall[] = [];
		let staffFailOnce = true;
		let postFailOnce = true;

		globalThis.fetch = async (input, init) => {
			const url = readInputUrl(input);
			const method = init?.method ?? "GET";
			const headers = new Headers(init?.headers);
			const body = typeof init?.body === "string" ? init.body : null;
			calls.push({ url, method, headers, body });

			if (method === "GET" && url === `/api/patients/${PATIENT_A}/tickets`) {
				return new Response(
					JSON.stringify([
						{
							id: TICKET_1,
							patientId: PATIENT_A,
							assignedToId: STAFF_ACTIVE_1,
							title: "Обычное поручение",
							description: null,
							status: "pending",
							priority: "normal",
							createdAt: "2026-12-30T22:15:00.000Z",
						},
					]),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (method === "GET" && url === "/api/staff/extended") {
				if (staffFailOnce) {
					staffFailOnce = false;
					return new Response(JSON.stringify({ message: "Сервер сотрудников недоступен" }), { status: 500 });
				}
				return new Response(
					JSON.stringify([
						makeStaffRow(STAFF_ACTIVE_1, "Соколова Анна", "registrar", true),
						makeStaffRow(STAFF_ACTIVE_2, "Орлов Игорь", "doctor", true),
						makeStaffRow(STAFF_INACTIVE, "Уволенный Сотрудник", "doctor", false),
					]),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (method === "POST" && url === `/api/patients/${PATIENT_A}/tickets`) {
				if (postFailOnce) {
					postFailOnce = false;
					return new Response(JSON.stringify({ message: "Сбой сохранения поручения" }), { status: 500 });
				}
				const parsed: unknown = JSON.parse(body ?? "{}");
				assert.ok(parsed && typeof parsed === "object");
				const title = "title" in parsed ? String(parsed.title) : "";
				const description = "description" in parsed ? (parsed.description === null ? null : String(parsed.description)) : null;
				const assignedToId = "assignedToId" in parsed ? String(parsed.assignedToId) : null;
				const priority = "priority" in parsed ? String(parsed.priority) : "normal";
				return new Response(
					JSON.stringify({
						id: TICKET_2,
						patientId: PATIENT_A,
						assignedToId,
						title,
						description,
						status: "pending",
						priority,
						createdAt: "2026-12-30T22:30:00.000Z",
					}),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				);
			}
			throw new Error(`Unexpected call: ${method} ${url}`);
		};

		const runner = createComponentRunner(() =>
			React.createElement(PatientCardTicketsSection, { patientId: PATIENT_A }),
		);
		try {
			runner.render({});
			await flushRunner(runner);

			// Existing ticket renders in Asia/Vladivostok (+10: 22:15 UTC -> 31.12.2026 08:15) and hides "Обычный" badge
			const initialText = runner.getText();
			assert.ok(initialText.includes("Обычное поручение"));
			assert.ok(initialText.includes("31.12.2026 08:15"));
			assert.equal(initialText.includes("Обычный"), false);

			// Open inline creation form -> staff fetch returns 500 honestly
			await runner.click(requireTestId(runner, "btn-open-create-patient-ticket"));
			await flushRunner(runner);
			assert.ok(runner.findByTestId("patient-ticket-staff-error"));

			// Retry staff load -> active staff loaded, inactive excluded, Russian labels used
			await runner.click(requireTestId(runner, "btn-retry-ticket-staff"));
			await flushRunner(runner);
			assert.equal(runner.findByTestId("patient-ticket-staff-error"), null);

			const assigneeSelect = requireTestId(runner, "patient-ticket-assignee-select");
			attachFakeRectRef(assigneeSelect, 20);
			await runner.click(assigneeSelect);
			const openOptionsText = runner.getText();
			assert.ok(openOptionsText.includes("Соколова Анна — Регистратор"));
			assert.ok(openOptionsText.includes("Орлов Игорь — Врач"));
			assert.equal(openOptionsText.includes("Уволенный Сотрудник"), false);

			// Close menu before validation test
			await runner.click(requireTestId(runner, "patient-ticket-assignee-select"));

			// Empty title validation prevents POST
			await submitFormByTestId(runner, "patient-ticket-create-form");
			assert.ok(runner.findByTestId("patient-ticket-form-error")?.props.children);
			assert.equal(calls.filter((c) => c.method === "POST").length, 0);

			// Fill title without assignee -> blocked with honest error
			await runner.change(requireTestId(runner, "patient-ticket-title-input"), "Перезвонить после операции");
			await runner.change(requireTestId(runner, "patient-ticket-description-input"), "Уточнить самочувствие");
			await submitFormByTestId(runner, "patient-ticket-create-form");
			assert.equal(calls.filter((c) => c.method === "POST").length, 0);
			assert.ok(runner.getText().includes("Выберите ответственного сотрудника"));

			// Select assignee & priority high
			await runner.click(requireTestId(runner, "patient-ticket-assignee-select"));
			const doctorOption = runner.findAll(
				(el) => el.type === "button" && el.props.role === "option" && JSON.stringify(el.props.children).includes("Орлов Игорь"),
			)[0];
			assert.ok(doctorOption);
			await runner.click(doctorOption);

			const prioritySelect = requireTestId(runner, "patient-ticket-priority-select");
			attachFakeRectRef(prioritySelect, 280);
			await runner.click(prioritySelect);
			const highOption = runner.findAll(
				(el) => el.type === "button" && el.props.role === "option" && JSON.stringify(el.props.children).includes("Высокий"),
			)[0];
			assert.ok(highOption);
			await runner.click(highOption);

			// First POST fails 500 -> draft MUST remain intact!
			await submitFormByTestId(runner, "patient-ticket-create-form");
			assert.ok(runner.findByTestId("patient-ticket-form-error"));
			assert.equal(runner.findByTestId("patient-ticket-title-input")?.props.value, "Перезвонить после операции");
			assert.equal(runner.findByTestId("patient-ticket-description-input")?.props.value, "Уточнить самочувствие");

			// Second POST succeeds 201 -> strict payload, auth/idempotency headers, immediate hydration, draft reset
			await submitFormByTestId(runner, "patient-ticket-create-form");
			assert.equal(runner.findByTestId("patient-ticket-create-form"), null);

			const postCalls = calls.filter((c) => c.method === "POST");
			assert.equal(postCalls.length, 2);
			const lastPost = postCalls[1];
			assert.ok(lastPost);
			assert.equal(lastPost.url, `/api/patients/${PATIENT_A}/tickets`);
			assert.equal(lastPost.headers.get("authorization"), "Bearer staff-tok");
			assert.equal(lastPost.headers.get("x-dente-admin-secret"), null);
			assert.match(lastPost.headers.get("idempotency-key") ?? "", UUID_RE);
			assert.deepEqual(JSON.parse(lastPost.body ?? "{}"), {
				title: "Перезвонить после операции",
				description: "Уточнить самочувствие",
				assignedToId: STAFF_ACTIVE_2,
				priority: "high",
			});

			const afterText = runner.getText();
			assert.ok(afterText.includes("Перезвонить после операции"));
			assert.ok(afterText.includes("Высокий"));
			assert.ok(afterText.includes("31.12.2026 08:30"));

			// Cancel resets draft cleanly
			await runner.click(requireTestId(runner, "btn-open-create-patient-ticket"));
			await runner.change(requireTestId(runner, "patient-ticket-title-input"), "Черновик к сбросу");
			await runner.click(requireTestId(runner, "btn-cancel-patient-ticket"));
			await runner.click(requireTestId(runner, "btn-open-create-patient-ticket"));
			assert.equal(runner.findByTestId("patient-ticket-title-input")?.props.value, "");
		} finally {
			runner.unmount();
		}
	});

	it("2. PatientCardTicketsSection handles 403 retry, PUT toggle, DELETE inline confirm, and client guards", async () => {
		await assert.rejects(
			() => createPatientTicketApi(" ", { title: "Задача", assignedToId: STAFF_ACTIVE_1 }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
		await assert.rejects(
			() => createPatientTicketApi(PATIENT_A, { title: "  ", assignedToId: STAFF_ACTIVE_1 }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
		await assert.rejects(
			() => createPatientTicketApi(PATIENT_A, { title: "Задача", assignedToId: "  " }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);

		let failGetOnce = true;
		let failDeleteOnce = true;
		const calls: CapturedCall[] = [];
		globalThis.fetch = async (input, init) => {
			const url = readInputUrl(input);
			const method = init?.method ?? "GET";
			calls.push({ url, method, headers: new Headers(init?.headers), body: typeof init?.body === "string" ? init.body : null });
			if (method === "GET") {
				if (failGetOnce) {
					failGetOnce = false;
					return new Response(JSON.stringify({ message: "Нет доступа к поручениям" }), { status: 403 });
				}
				return new Response(
					JSON.stringify([
						{
							id: TICKET_1,
							patientId: PATIENT_A,
							assignedToId: STAFF_ACTIVE_1,
							title: "Согласовать дату",
							description: null,
							status: "pending",
							priority: "urgent",
							createdAt: "2026-12-30T10:00:00.000Z",
						},
					]),
					{ status: 200 },
				);
			}
			if (method === "PUT") {
				return new Response(JSON.stringify({ id: TICKET_1, status: "completed" }), { status: 200 });
			}
			if (method === "DELETE") {
				if (failDeleteOnce) {
					failDeleteOnce = false;
					return new Response(JSON.stringify({ message: "Не удалось удалить" }), { status: 500 });
				}
				return new Response(JSON.stringify({ success: true }), { status: 200 });
			}
			throw new Error(`Unexpected call: ${method} ${url}`);
		};

		const runner = createComponentRunner(() =>
			React.createElement(PatientCardTicketsSection, { patientId: PATIENT_A }),
		);
		try {
			runner.render({});
			await flushRunner(runner);
			assert.ok(runner.findByTestId("btn-retry-patient-tickets"));

			await runner.click(requireTestId(runner, "btn-retry-patient-tickets"));
			await flushRunner(runner);
			assert.ok(runner.getText().includes("Согласовать дату"));
			assert.ok(runner.getText().includes("Срочный"));

			await runner.click(requireTestId(runner, `btn-toggle-ticket-status-${TICKET_1}`));
			await flushRunner(runner);
			assert.ok(runner.getText().includes("Вернуть в работу"));

			await runner.click(requireTestId(runner, `btn-delete-ticket-${TICKET_1}`));
			await runner.click(requireTestId(runner, `btn-confirm-delete-ticket-${TICKET_1}`));
			await flushRunner(runner);
			assert.ok(runner.findByTestId(`patient-ticket-row-${TICKET_1}`), "Failed DELETE 500 must keep ticket row");

			await runner.click(requireTestId(runner, `btn-confirm-delete-ticket-${TICKET_1}`));
			await flushRunner(runner);
			assert.equal(runner.findByTestId(`patient-ticket-row-${TICKET_1}`), null);
		} finally {
			runner.unmount();
		}
	});

	it("3. CtPlanningTaskBoardPanel wires GET/POST/PATCH/DELETE /api/tasks with strict payload, zero localStorage phantoms, and surgical rollback", async () => {
		const snapshot = buildCtPlanningTaskSnapshot({
			canPlan: true,
			activeTool: null,
			selectedImplantId: null,
			toolStateBundle: null,
		});
		const calls: CapturedCall[] = [];
		let failGetOnce = true;
		let failPatchOnce = true;
		let failDeleteOnce = true;

		globalThis.fetch = async (input, init) => {
			const url = readInputUrl(input);
			const method = init?.method ?? "GET";
			const body = typeof init?.body === "string" ? init.body : null;
			calls.push({ url, method, headers: new Headers(init?.headers), body });

			if (method === "GET" && url === `/api/tasks?patientId=${PATIENT_A}`) {
				if (failGetOnce) {
					failGetOnce = false;
					return new Response(JSON.stringify({ message: "Ошибка чтения задач" }), { status: 500 });
				}
				return new Response(JSON.stringify([]), { status: 200 });
			}
			if (method === "POST" && url === "/api/tasks") {
				const parsed: unknown = JSON.parse(body ?? "{}");
				assert.ok(parsed && typeof parsed === "object");
				assert.equal("dueDate" in parsed, false, "POST /api/tasks must not send invalid dueDate");
				assert.equal("category" in parsed, false, "POST /api/tasks must not send invalid category");
				assert.equal("patientId" in parsed ? parsed.patientId : null, PATIENT_A);
				assert.equal("taskType" in parsed ? parsed.taskType : null, "ct_planning");
				assert.equal("priority" in parsed ? parsed.priority : null, "urgent");
				return new Response(
					JSON.stringify({
						id: TICKET_2,
						patientId: PATIENT_A,
						assignedToId: STAFF_ACTIVE_2,
						title: "title" in parsed ? String(parsed.title) : "",
						description: "description" in parsed ? String(parsed.description) : null,
						status: "pending",
						priority: "urgent",
						createdAt: "2026-12-30T22:45:00.000Z",
					}),
					{ status: 201 },
				);
			}
			if (method === "PATCH" && url === `/api/tasks/${TICKET_2}`) {
				if (failPatchOnce) {
					failPatchOnce = false;
					return new Response(JSON.stringify({ message: "Сбой смены статуса" }), { status: 500 });
				}
				return new Response(JSON.stringify({ id: TICKET_2, status: "completed" }), { status: 200 });
			}
			if (method === "DELETE" && url === `/api/tasks/${TICKET_2}`) {
				if (failDeleteOnce) {
					failDeleteOnce = false;
					return new Response(JSON.stringify({ message: "Сбой удаления" }), { status: 500 });
				}
				return new Response(JSON.stringify({ success: true, id: TICKET_2 }), { status: 200 });
			}
			throw new Error(`Unexpected call: ${method} ${url}`);
		};

		const runner = createComponentRunner(() =>
			React.createElement(CtPlanningTaskBoardPanel, {
				planningSnapshot: snapshot,
				patientId: PATIENT_A,
			}),
		);
		try {
			runner.render({});
			await flushRunner(runner);
			assert.ok(runner.findByTestId("ct-crm-tasks-error"));

			// Retry GET -> honest empty state
			await runner.click(requireTestId(runner, "ct-crm-tasks-retry-btn"));
			await flushRunner(runner);
			assert.ok(runner.findByTestId("ct-crm-tasks-empty"));

			// Create CT task via POST /api/tasks -> zero phantom localStorage write
			await runner.click(requireTestId(runner, "ct-planning-create-crm-task-btn"));
			await flushRunner(runner);
			assert.equal(storageData.getItem("dental_patient_tickets"), null);
			assert.ok(runner.findByTestId(`ct-crm-task-row-${TICKET_2}`));
			assert.ok(runner.getText().includes("31.12.2026 08:45"));

			// PATCH 500 rolls back honestly to "В работе"
			await runner.click(requireTestId(runner, `ct-crm-task-toggle-${TICKET_2}`));
			await flushRunner(runner);
			assert.ok(runner.findByTestId("ct-planning-action-error"));
			assert.ok(runner.getText().includes("Завершить задачу"));

			// PATCH 200 succeeds
			await runner.click(requireTestId(runner, `ct-crm-task-toggle-${TICKET_2}`));
			await flushRunner(runner);
			assert.ok(runner.getText().includes("Вернуть в работу"));

			// DELETE 500 rolls back row cleanly
			await runner.click(requireTestId(runner, `ct-crm-task-delete-${TICKET_2}`));
			await runner.click(requireTestId(runner, `ct-crm-task-confirm-delete-${TICKET_2}`));
			await flushRunner(runner);
			assert.ok(runner.findByTestId(`ct-crm-task-row-${TICKET_2}`));
			assert.ok(runner.findByTestId("ct-planning-action-error"));

			// DELETE 200 removes row and restores empty state
			await runner.click(requireTestId(runner, `ct-crm-task-confirm-delete-${TICKET_2}`));
			await flushRunner(runner);
			assert.equal(runner.findByTestId(`ct-crm-task-row-${TICKET_2}`), null);
			assert.ok(runner.findByTestId("ct-crm-tasks-empty"));
		} finally {
			runner.unmount();
		}
	});

	it("4. Blocks POST /api/tasks without patientId, validates API helpers, and forwards patientId from CtPlanningToolsPanel", async () => {
		const snapshot = buildCtPlanningTaskSnapshot({
			canPlan: false,
			activeTool: null,
			selectedImplantId: null,
			toolStateBundle: null,
		});
		const calls: CapturedCall[] = [];
		globalThis.fetch = async (input, init) => {
			const url = readInputUrl(input);
			calls.push({ url, method: init?.method ?? "GET", headers: new Headers(init?.headers), body: null });
			return new Response(JSON.stringify([]), { status: 200 });
		};

		const noPatientRunner = createComponentRunner(() =>
			React.createElement(CtPlanningTaskBoardPanel, { planningSnapshot: snapshot }),
		);
		try {
			noPatientRunner.render({});
			await flushRunner(noPatientRunner);
			await noPatientRunner.click(requireTestId(noPatientRunner, "ct-planning-create-crm-task-btn"));
			await flushRunner(noPatientRunner);
			assert.ok(noPatientRunner.findByTestId("ct-planning-action-error"));
			assert.equal(calls.filter((c) => c.method === "POST").length, 0);
		} finally {
			noPatientRunner.unmount();
		}

		calls.length = 0;
		const toolsRunner = createComponentRunner(() =>
			React.createElement(CtPlanningToolsPanel, { canPlan: false, patientId: PATIENT_A }),
		);
		try {
			toolsRunner.render({});
			await flushRunner(toolsRunner);
			assert.ok(
				calls.some((c) => c.method === "GET" && c.url === `/api/tasks?patientId=${PATIENT_A}`),
				"CtPlanningToolsPanel must forward patientId into CtPlanningTaskBoardPanel",
			);
		} finally {
			toolsRunner.unmount();
		}

		calls.length = 0;
		await fetchClinicTasksApi({ patientId: PATIENT_A, status: "pending", assignedToId: STAFF_ACTIVE_1 });
		assert.equal(
			calls[0]?.url,
			`/api/tasks?patientId=${PATIENT_A}&status=pending&assignedToId=${STAFF_ACTIVE_1}`,
		);
		await deleteClinicTaskApi(TICKET_1, {
			headers: { "X-Trace-Id": "trace-367", "X-Dente-Admin-Secret": "forbidden" },
		});
		assert.equal(calls[1]?.headers.get("x-trace-id"), "trace-367");
		assert.equal(calls[1]?.headers.get("x-dente-admin-secret"), null);
		assert.match(calls[1]?.headers.get("idempotency-key") ?? "", UUID_RE);

		await assert.rejects(
			() => createClinicTaskTicketApi({ patientId: " ", title: "КТ" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
	});
});
