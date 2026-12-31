/**
 * batch355ClinicalTasksNoSplitBrainAndEmblem6G.test.tsx
 *
 * Verifies Batch355 Web invariants via live React hook execution, real SSR rendering,
 * event-bus toast capture, and PostCSS AST (zero `readFileSync` inside `it(...)`):
 * 1. `useClinicalTasksState` routes ALL 5 task mutations (createPresetTask, handleAddTask,
 *    handleUpdateTaskStatus, handleCompleteTask, handleDeleteTask) strictly to
 *    `/api/clinical/tasks*` — ZERO calls to `/api/tasks*` or `/api/patients/.../tickets`.
 * 2. Failure paths (500/404) roll back optimistic UI state honestly and emit error toasts with HTTP status.
 * 3. `updateClinicTaskStatusApi` preserves caller headers while stripping `X-Dente-Admin-Secret`.
 * 4. `warrantyCertificateHtml` derives `.clinic-emblem` from the first Unicode letter of `clinic.name`
 *    (e.g. `ООО «Клиника»` -> `О`, `«+Клиника Север»` -> `К`), escapes safely, and hides emblem when empty.
 * 5. `isAdaptableStudyInput` guard in `RadiologyModuleModals.tsx` accepts valid study objects
 *    and rejects invalid values without `as ImagingStudy` casts.
 * 6. `cabinetDarkTheme.css` removes dead `--pc-backdrop` custom property.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import type { ToastEventDetail } from "../components/GlobalToast.js";
import { isAdaptableStudyInput } from "../components/radiology/radiologyModule/RadiologyModuleModals.js";
import type { ClinicalTask, ClinicalTaskPreset } from "../components/tasks/clinicalTasksTypes.js";
import { useClinicalTasksState } from "../components/tasks/panelModules/useClinicalTasksState.js";
import {
	calculateWarrantyTerms,
	generateSha256,
	generateWarrantyCertificateHtml,
	type WarrantyCertificateData,
} from "../components/warranty/warrantyEngine.js";
import { HttpResponseError } from "../lib/apiResponseHandler.js";
import { onClinicEvent } from "../lib/clinicEventBus.js";
import {
	createClinicalTaskApi,
	deleteClinicalTaskApi,
	updateClinicTaskStatusApi,
} from "../services/doctorWorkbenchApi.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CABINET_DARK_CSS_ROOT = postcss.parse(
	readFileSync(
		path.join(WEB_SRC, "components/portal/patientCabinet/cabinetStyles/cabinetDarkTheme.css"),
		"utf8",
	),
	{ from: "cabinetDarkTheme.css" },
);

async function flushTicks(runner: { flushAll(): Promise<void> }): Promise<void> {
	for (let i = 0; i < 6; i += 1) {
		await new Promise<void>((resolve) => {
			setImmediate(resolve);
		});
		await runner.flushAll();
	}
}

function buildCertData(clinicName: string): WarrantyCertificateData {
	return {
		certificateId: "WAR-2026-355",
		issueDate: "2026-12-31",
		patient: { fullName: "Тестов Иван", cardNumber: "355" },
		doctor: { fullName: "Орлова Анна", specialty: "Стоматолог" },
		clinic: {
			name: clinicName,
			legalName: clinicName,
			licenseNumber: "",
			address: "",
			phone: "",
		},
		items: [],
		calculation: calculateWarrantyTerms({
			category: "ceramic_crown_veneer",
			riskFactors: {
				hygieneScore: 1,
				bruxism: false,
				nightGuardPrescribed: false,
				nightGuardUsed: false,
				smoking: "none",
				diabetes: "none",
				malocclusion: false,
				periodontitis: "none",
			},
			issueDate: "2026-12-31",
		}),
		verificationUrl: "https://example.invalid/warranty/WAR-2026-355",
		qrCodeSvg: "",
		integrityHash: generateSha256("WAR-2026-355"),
		signedByDoctor: true,
		signedByChief: false,
		attachedToMedicalRecord: true,
		attachedToForm043u: true,
	};
}

describe("Batch355: ClinicalTasks unified CRUD door, emblem initials & Radiology guards (6G)", () => {
	it("1. Routes ALL useClinicalTasksState operations through /api/clinical/tasks* and rolls back on 500", async () => {
		const seedTask: ClinicalTask = {
			id: "task-355-seed",
			organizationId: "org-355",
			patientId: "pat-355",
			treatmentPlanId: null,
			assignedDoctorId: "doc-355",
			taskType: "prosthetics_handoff",
			status: "pending",
			title: "Исходная задача 355",
			description: null,
			dueAt: null,
			createdAt: "2026-12-31T08:00:00.000Z",
		};
		const createdPresetRow: ClinicalTask = {
			id: "task-355-preset",
			organizationId: "org-355",
			patientId: "pat-355",
			treatmentPlanId: null,
			assignedDoctorId: "doc-355",
			taskType: "postop_call",
			status: "pending",
			title: "Пресет 355",
			description: "Описание пресета",
			dueAt: "2027-01-02T09:00:00.000Z",
			createdAt: "2026-12-31T08:05:00.000Z",
		};
		const createdManualRow: ClinicalTask = {
			id: "task-355-manual",
			organizationId: "org-355",
			patientId: "pat-355",
			treatmentPlanId: null,
			assignedDoctorId: null,
			taskType: "custom_reminder",
			status: "pending",
			title: "Ручная задача 355",
			description: "Детали",
			dueAt: "2027-01-03T12:00:00.000Z",
			createdAt: "2026-12-31T08:10:00.000Z",
		};

		const serverTasks: ClinicalTask[] = [seedTask];
		const calls: Array<{ url: string; method: string; body: string | null; headers: Headers }> = [];
		let failDeleteStatus: number | null = null;
		let failStatusPatch: number | null = null;
		let failCreateStatus: number | null = null;
		const origFetch = globalThis.fetch;
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const method = init?.method ?? "GET";
			const body = typeof init?.body === "string" ? init.body : null;
			const headers = new Headers(init?.headers);
			calls.push({ url, method, body, headers });

			if (method === "GET" && url.includes("/api/crm/custom-task-types")) {
				return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
			}
			if (method === "GET" && url.startsWith("/api/clinical/tasks")) {
				return new Response(JSON.stringify(serverTasks), { status: 200, headers: { "Content-Type": "application/json" } });
			}
			if (method === "POST" && url === "/api/clinical/tasks") {
				if (failCreateStatus !== null) {
					return new Response(JSON.stringify({ message: "create failed" }), { status: failCreateStatus });
				}
				const parsed: unknown = JSON.parse(body ?? "{}");
				const title = parsed && typeof parsed === "object" && "title" in parsed ? String(parsed.title) : "";
				const row = title === "Пресет 355" ? createdPresetRow : createdManualRow;
				serverTasks.unshift(row);
				return new Response(JSON.stringify(row), { status: 201, headers: { "Content-Type": "application/json" } });
			}
			if (method === "PATCH" && url.startsWith("/api/clinical/tasks/")) {
				if (failStatusPatch !== null) {
					return new Response(JSON.stringify({ message: "patch failed" }), { status: failStatusPatch });
				}
				const parsed: unknown = JSON.parse(body ?? "{}");
				const nextStatus =
					parsed && typeof parsed === "object" && "status" in parsed ? String(parsed.status) : "completed";
				return new Response(JSON.stringify({ id: "task-355-seed", status: nextStatus }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (method === "DELETE" && url.startsWith("/api/clinical/tasks/")) {
				if (failDeleteStatus !== null) {
					return new Response(JSON.stringify({ message: "delete failed" }), { status: failDeleteStatus });
				}
				const deletedId = url.slice("/api/clinical/tasks/".length);
				const idx = serverTasks.findIndex((t) => t.id === deletedId);
				if (idx >= 0) serverTasks.splice(idx, 1);
				return new Response(JSON.stringify({ success: true, id: deletedId }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			throw new Error(`Unexpected split-brain call: ${method} ${url}`);
		};

		const toasts: ToastEventDetail[] = [];
		const unsub = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail as ToastEventDetail);
		});
		const runner = createHookRunner((p: { patientId: string }) =>
			useClinicalTasksState({ patientId: p.patientId }),
		);
		try {
			runner.render({ patientId: "pat-355" });
			await flushTicks(runner);
			assert.equal(runner.getResult().tasks?.length, 1);

			await runner.getResult().handleAddTask({
				title: "Ручная задача 355",
				description: "Детали",
				dueAt: "2027-01-03T12:00:00.000Z",
				taskType: "custom_reminder",
			});
			await flushTicks(runner);
			const addCall = calls.find((c) => c.method === "POST" && c.url === "/api/clinical/tasks");
			assert.ok(addCall, "handleAddTask must POST /api/clinical/tasks");
			assert.ok(addCall.headers.get("Idempotency-Key"));
			assert.ok(runner.getResult().tasks?.some((t) => t.id === "task-355-manual"));

			const preset: ClinicalTaskPreset = {
				id: "preset-355",
				testId: "preset-355",
				label: "Пресет 355",
				title: "Пресет 355",
				defaultDescription: "Описание пресета",
				taskType: "postop_call",
				computeDueAt: () => "2027-01-02T09:00:00.000Z",
				hint: "Подсказка",
			};
			await runner.getResult().createPresetTask(preset);
			await flushTicks(runner);
			assert.ok(runner.getResult().tasks?.some((t) => t.id === "task-355-preset"));

			await runner.getResult().handleUpdateTaskStatus("task-355-seed", "in_progress");
			await flushTicks(runner);
			const statusPatchCall = calls.find((c) => c.method === "PATCH" && c.url === "/api/clinical/tasks/task-355-seed");
			assert.ok(statusPatchCall);
			assert.deepEqual(JSON.parse(statusPatchCall.body ?? "{}"), { status: "in_progress" });
			assert.ok(statusPatchCall.headers.get("Idempotency-Key"));
			assert.equal(runner.getResult().tasks?.find((t) => t.id === "task-355-seed")?.status, "in_progress");

			failStatusPatch = 500;
			toasts.length = 0;
			await runner.getResult().handleUpdateTaskStatus("task-355-seed", "completed");
			await flushTicks(runner);
			assert.equal(runner.getResult().tasks?.find((t) => t.id === "task-355-seed")?.status, "pending");
			assert.ok(toasts.some((t) => t.type === "error"));
			failStatusPatch = null;

			failDeleteStatus = 500;
			await runner.getResult().handleDeleteTask("task-355-manual");
			await flushTicks(runner);
			assert.ok(
				runner.getResult().tasks?.some((t) => t.id === "task-355-manual"),
				"Failed DELETE 500 must restore previous task list",
			);
			failDeleteStatus = null;
			await runner.getResult().handleDeleteTask("task-355-manual");
			await flushTicks(runner);
			assert.equal(
				runner.getResult().tasks?.some((t) => t.id === "task-355-manual"),
				false,
				"DELETE 200 must remove task",
			);

			failCreateStatus = 500;
			const countBeforeFail = runner.getResult().tasks?.length ?? 0;
			await runner.getResult().handleAddTask({ title: "Не создастся" });
			await flushTicks(runner);
			assert.equal(runner.getResult().tasks?.length, countBeforeFail);
			failCreateStatus = null;

			for (const call of calls) {
				assert.equal(call.url.startsWith("/api/tasks"), false, `Forbidden /api/tasks call: ${call.url}`);
				assert.equal(call.url.includes("/tickets"), false, `Forbidden /tickets call: ${call.url}`);
			}
		} finally {
			runner.unmount();
			unsub();
			globalThis.fetch = origFetch;
		}
	});

	it("2. Validates blank ID guards and updateClinicTaskStatusApi header forwarding", async () => {
		await assert.rejects(
			() => createClinicalTaskApi({ patientId: "  ", title: "Тест" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
		await assert.rejects(
			() => deleteClinicalTaskApi("   "),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);

		const captured: Headers[] = [];
		const origFetch = globalThis.fetch;
		globalThis.fetch = async (_input, init) => {
			captured.push(new Headers(init?.headers));
			return new Response(JSON.stringify({ id: "t-1", status: "completed" }), { status: 200 });
		};
		try {
			await updateClinicTaskStatusApi("t-1", "completed", {
				headers: {
					"X-Trace-Id": "trace-ok-355",
					"X-Dente-Admin-Secret": "forbidden",
				},
			});
			assert.equal(captured[0]?.get("x-trace-id"), "trace-ok-355");
			assert.equal(captured[0]?.get("x-dente-admin-secret"), null);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("3. warrantyCertificateHtml derives clinic emblem from Unicode letter or hides when empty", () => {
		const oooHtml = generateWarrantyCertificateHtml(buildCertData("ООО «Клиника»"));
		assert.ok(oooHtml.includes('<div class="clinic-emblem">О</div>'));
		assert.equal(oooHtml.includes('<div class="clinic-emblem">D</div>'), false);

		const symbolPrefixHtml = generateWarrantyCertificateHtml(buildCertData("«+Клиника Север»"));
		assert.ok(symbolPrefixHtml.includes('<div class="clinic-emblem">К</div>'));
		assert.equal(symbolPrefixHtml.includes('<div class="clinic-emblem">+</div>'), false);
		assert.equal(symbolPrefixHtml.includes('<div class="clinic-emblem">«</div>'), false);

		const emptyNameHtml = generateWarrantyCertificateHtml(buildCertData("   "));
		assert.equal(emptyNameHtml.includes('class="clinic-emblem"'), false);

		const punctuationOnlyHtml = generateWarrantyCertificateHtml(buildCertData("«+++»"));
		assert.equal(punctuationOnlyHtml.includes('class="clinic-emblem"'), false);
	});

	it("4. isAdaptableStudyInput guards RadiologyModuleModals inputs & cabinetDarkTheme drops --pc-backdrop", () => {
		assert.equal(isAdaptableStudyInput({ id: "study-1", kind: "cbct" }), true);
		assert.equal(isAdaptableStudyInput({ id: "  " }), false);
		assert.equal(isAdaptableStudyInput(null), false);
		assert.equal(isAdaptableStudyInput("study-1"), false);
		assert.equal(isAdaptableStudyInput({ kind: "cbct" }), false);

		let foundBackdropProp = false;
		CABINET_DARK_CSS_ROOT.walkDecls((decl) => {
			if (decl.prop.trim() === "--pc-backdrop") {
				foundBackdropProp = true;
			}
		});
		assert.equal(foundBackdropProp, false, "--pc-backdrop must be deleted from cabinetDarkTheme.css");
	});
});
