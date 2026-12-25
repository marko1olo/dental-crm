import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { archivePatientWithPreconditionsApi } from "../lib/patientArchiveApi.js";
import { mapPrimaryModalToSurface } from "../app/modalOrchestratorHelpers.js";
import { ORCHESTRATED_PRIMARY_MODAL_IDS } from "../store/modalOrchestratorStore.js";
import { ArchiveConfirmModal } from "../components/patients/patientArchive/ArchiveConfirmModal.js";
import { PatientDuplicateComparisonCard } from "../components/crm/patientDuplicates/PatientDuplicateComparisonCard.js";
import { PatientDuplicateMergeQueuesWidget } from "../components/crm/PatientDuplicateMergeQueuesWidget.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";

async function withMockFetch(
	handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
	fn: () => Promise<void>,
): Promise<void> {
	const originalFetch = globalThis.fetch;
	globalThis.fetch = handler;
	try {
		await fn();
	} finally {
		globalThis.fetch = originalFetch;
	}
}

describe("08X Зона #4 — Web 6G: Archive 409 Preconditions, ModalOrchestrator duplicate_merge, UI", () => {
	test("archivePatientWithPreconditionsApi различает 409 precondition_blocked, forceArchive:true 200 и 500 error", async () => {
		const patientId = "00000000-0000-4000-8000-000000000409";
		let capturedBody = "";
		let capturedIdemp = "";

		await withMockFetch(
			async (_input, init) => {
				capturedBody = typeof init?.body === "string" ? init.body : "";
				capturedIdemp = new Headers(init?.headers).get("Idempotency-Key") ?? "";
				return new Response(
					JSON.stringify({
						error: "PatientArchivePreconditionBlocked",
						message: "У пациента есть 1 предстоящая запись и долг 10 000 ₽.",
						canForceArchive: true,
						blockers: {
							activeUpcomingAppointmentsCount: 1,
							nextAppointmentAt: "2026-12-28T10:00:00.000Z",
							accountBalanceKopecks: -1_000_000,
							unpaidDebtKopecks: 1_000_000,
							depositKopecks: 0,
							familyWalletKopecks: 0,
							hasBlockers: true,
						},
					}),
					{ status: 409, headers: { "content-type": "application/json" } },
				);
			},
			async () => {
				const res = await archivePatientWithPreconditionsApi(
					patientId,
					{ archiveReason: "Переезд" },
					{ Authorization: "Bearer staff-token" },
					"0194f000-0000-7000-8000-000000000409",
				);
				assert.equal(res.ok, false);
				assert.equal(res.status, 409);
				if (!res.ok && res.kind === "precondition_blocked") {
					assert.equal(res.blockers.activeUpcomingAppointmentsCount, 1);
					assert.equal(res.blockers.unpaidDebtKopecks, 1_000_000);
					assert.equal(res.canForceArchive, true);
				} else {
					assert.fail("Expected precondition_blocked result");
				}
				assert.equal(capturedIdemp, "0194f000-0000-7000-8000-000000000409");
				assert.deepEqual(JSON.parse(capturedBody), { archiveReason: "Переезд" });
			},
		);

		await withMockFetch(
			async (_input, init) => {
				capturedBody = typeof init?.body === "string" ? init.body : "";
				return new Response(
					JSON.stringify({
						success: true,
						isBookingBlocked: true,
						legalBasis: "323-ФЗ",
						reasonName: "Переезд",
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			},
			async () => {
				const res = await archivePatientWithPreconditionsApi(
					patientId,
					{ archiveReason: "Переезд", forceArchive: true },
					{ Authorization: "Bearer staff-token" },
				);
				assert.equal(res.ok, true);
				assert.deepEqual(JSON.parse(capturedBody), {
					archiveReason: "Переезд",
					forceArchive: true,
				});
			},
		);

		await withMockFetch(
			async () => new Response("<html>500</html>", { status: 500 }),
			async () => {
				const res = await archivePatientWithPreconditionsApi(
					patientId,
					{ archiveReason: "Переезд" },
					{},
				);
				assert.equal(res.ok, false);
				if (!res.ok) {
					assert.equal(res.kind, "error");
					assert.equal(res.status, 500);
				}
			},
		);
	});

	test("ModalOrchestrator маршрутизирует primaryModal duplicate_merge в поверхность duplicate_merge", () => {
		assert.equal(ORCHESTRATED_PRIMARY_MODAL_IDS.has("duplicate_merge"), true);
		const surface = mapPrimaryModalToSurface({
			id: "duplicate_merge",
			payload: { patientId: "pat-merge-123" },
		});
		assert.deepEqual(surface, {
			kind: "duplicate_merge",
			patientId: "pat-merge-123",
		});
	});

	test("ArchiveConfirmModal рендерит предупреждение 409 и кнопку принудительной архивации с Отмена слева", () => {
		const html = renderToStaticMarkup(
			React.createElement(ArchiveConfirmModal, {
				isBlacklisted: false,
				patientName: "Иванов Иван",
				archiveReason: "Переезд",
				setArchiveReason: () => undefined,
				modalIsBlacklisted: false,
				setModalIsBlacklisted: () => undefined,
				blacklistReason: "",
				setBlacklistReason: () => undefined,
				archiveBlockers: {
					activeUpcomingAppointmentsCount: 2,
					nextAppointmentAt: "2026-12-29T09:00:00.000Z",
					accountBalanceKopecks: -1_250_000,
					unpaidDebtKopecks: 1_250_000,
					depositKopecks: 0,
					familyWalletKopecks: 0,
					hasBlockers: true,
				},
				archiveBlockersMessage: "У пациента есть 2 предстоящие записи и долг.",
				isApplying: false,
				onConfirm: () => undefined,
				onCancel: () => undefined,
			}),
		);
		assert.ok(html.includes('data-testid="archive-precondition-warning"'));
		assert.ok(html.includes("Предстоящих записей: 2"));
		assert.ok(html.includes("Всё равно отправить в архив"));
		assert.ok(html.indexOf("Отмена") < html.indexOf("Всё равно отправить в архив"));
	});

	test("PatientDuplicateComparisonCard рендерит 2-колоночное сравнение «Архивируется → Остаётся», кнопку смены сторон, реальные метрики и 1 Primary CTA", () => {
		const html = renderToStaticMarkup(
			React.createElement(PatientDuplicateComparisonCard, {
				candidate: {
					leftPatientId: "pat-1",
					leftName: "Морозова Ольга Викторовна",
					left: {
						patientId: "pat-1",
						fullName: "Морозова Ольга Викторовна",
						phone: "+7 (903) 555-66-77",
						birthDate: "1984-09-20",
						email: "morozova@example.ru",
						visitsCount: 4,
						balanceKopecks: -1_250_000,
						bonusPoints: 300,
					},
					rightPatientId: "pat-2",
					rightName: "Морозова Ольга",
					right: {
						patientId: "pat-2",
						fullName: "Морозова Ольга",
						phone: "89035556677",
						birthDate: "1984-09-20",
						email: null,
						visitsCount: 1,
						balanceKopecks: 500_000,
						bonusPoints: 150,
					},
					reason: "same_name_and_birth_date",
					confidence: 0.95,
					explanation: "Совпали ФИО и дата рождения.",
					caution: null,
				},
				keepLeft: true,
				isBusy: false,
				onSwapSides: () => undefined,
				onCancel: () => undefined,
				onMerge: () => undefined,
				onDismiss: () => undefined,
			}),
		);
		assert.ok(html.includes('data-testid="duplicate-side-archive"'));
		assert.ok(html.includes('data-testid="duplicate-side-keep"'));
		assert.ok(html.includes("Архивируется"));
		assert.ok(html.includes("Остаётся"));
		assert.ok(html.includes("Поменять местами"));
		assert.ok(html.includes("20.09.1984"));
		assert.ok(html.includes("Объединить карточки"));
		assert.ok(html.indexOf("Отмена") < html.indexOf("Объединить карточки"));
		assert.equal(html.includes("…"), false);
		assert.equal(html.includes("..."), false);
	});

	test("PatientDuplicateMergeQueuesWidget рендерится без дев-жаргона и канцелярита", () => {
		const html = renderToStaticMarkup(
			React.createElement(AppLogicProvider, {
				value: {},
				children: React.createElement(PatientDuplicateMergeQueuesWidget, {
					patientId: "pat-dup-1",
				}),
			}),
		);
		assert.ok(html.includes('data-testid="patient-duplicate-merge-queues-widget"'));
		assert.ok(html.includes("Дубли карточек пациентов"));
		assert.equal(html.includes("Список дублей пуст"), false);
	});
});
