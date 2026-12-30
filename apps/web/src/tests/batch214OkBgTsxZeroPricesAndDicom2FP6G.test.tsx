/**
 * batch214OkBgTsxZeroPricesAndDicom2FP6G.test.tsx
 *
 * Batch214 6G behavioral & regression tests (zero any / ! / as unknown as):
 * 1. All 11 themes in 01-tokens.css define --ok-bg/--ok-fg/--warn-bg/--warn-fg/
 *    --bad-bg/--bad-fg/--info-bg/--info-fg and :root defines --ok-border/--warn-border/
 *    --success/--warning, while ghost token --bad-border is absent in 01-tokens.css.
 * 2. All 8 cleaned prod TSX components emit bare semantic tokens without var(--ok-bg, ...),
 *    var(--warn-bg, ...), var(--bad-bg, ...), var(--ok-border, ...), var(--bad-border, ...),
 *    var(--warn-border, ...), var(--success, ...), or var(--warning, ...).
 * 3. 2FP deletion of DicomImportHeader: file absent on disk & not re-exported by barrel.
 * 4. PriceImportModal & DeliveryEnqueueForm copy has zero "семантический" and zero "...".
 * 5. useDeliveryOutboxActions (cancel/retry/dispatch/reminders/saveSettings) and
 *    useDeliveryTemplateEditor (preview/create/update) emit specific RU failure toasts
 *    with zero generic "Ошибка выполнения операции".
 * 6. PatientRadiologyTab renders active "Загружаем снимки пациента" without "...", and
 *    usePatientRadiologyLogic sets actionable "Повторить" errors on HTTP and network faults.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { INVOICE_STATUS_CLASSES } from "../components/billing/InvoicesView";
import { DeliveryEnqueueForm } from "../components/communications/deliveryConsole/DeliveryEnqueueForm";
import { useDeliveryOutboxActions } from "../components/communications/deliveryConsole/useDeliveryOutboxActions";
import { useDeliveryTemplateEditor } from "../components/communications/deliveryConsole/useDeliveryTemplateEditor";
import * as dicomImportModal from "../components/imaging/dicomImportModal";
import { PatientNotificationCenter } from "../components/notifications/PatientNotificationCenter";
import { STAMP_ITEMS } from "../components/odontogram/OdontogramViewTypes";
import { TreatmentPlanCardItem } from "../components/patients/TreatmentPlanCardItem";
import { PatientMasterRow } from "../components/patients/masterListModules/PatientMasterRow";
import { PatientRadiologyTab } from "../components/patients/tabs/PatientRadiologyTab";
import { usePatientRadiologyLogic } from "../components/patients/tabs/radiology/usePatientRadiologyLogic";
import { DoctorRosterToolbar } from "../components/schedule/roster/rosterToolbar";
import { PriceImportModal } from "../components/settings/pricesTab/PriceImportModal";
import { ChairStatusQuickToggle } from "../components/shift/controlBarModules/ChairStatusQuickToggle";
import { DoctorShiftControlLeft } from "../components/shift/controlBarModules/DoctorShiftControlLeft";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import { parseTokensCss, resolveToken } from "./helpers/cssTokenContrast";
import { createHookRunner } from "./helpers/reactHookTestRunner";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_PATH = path.join(WEB_SRC, "styles/layers/01-tokens.css");
const TOKENS_CSS = readFileSync(TOKENS_PATH, "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS);

const ALL_11_THEMES = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
] as const;

const FORBIDDEN_FALLBACK_RE =
	/var\(--(?:ok-bg|warn-bg|bad-bg|info-bg|ok-border|bad-border|warn-border|success|warning)\s*,/;

describe("Batch214 — var(--ok-bg,) TSX zero, 2FP DicomImportHeader, PricesImport & Delivery/Radiology copy", () => {
	it("1. All 11 themes in 01-tokens.css resolve semantic bg/fg/border tokens and confirm --bad-border is absent", () => {
		const requiredTokens = [
			"--ok-bg",
			"--ok-fg",
			"--warn-bg",
			"--warn-fg",
			"--bad-bg",
			"--bad-fg",
			"--info-bg",
			"--info-fg",
			"--ok-border",
			"--warn-border",
			"--success",
			"--warning",
		] as const;

		for (const theme of ALL_11_THEMES) {
			for (const token of requiredTokens) {
				const resolved = resolveToken(PARSED_TOKENS, token, theme);
				assert.ok(
					resolved && resolved.value.trim().length > 0,
					`Missing token ${token} in theme ${theme}`,
				);
			}
			assert.equal(
				resolveToken(PARSED_TOKENS, "--bad-border", theme),
				null,
				`Expected ghost token --bad-border to remain absent in ${theme}`,
			);
		}
	});

	it("2. All 8 cleaned TSX components render bare semantic tokens with zero var(--...bg/border/success/warning, ...) fallbacks", () => {
		const noop = () => {};
		const renders: Array<readonly [string, string]> = [
			["INVOICE_STATUS_CLASSES.paid", INVOICE_STATUS_CLASSES.paid],
			["INVOICE_STATUS_CLASSES.pending", INVOICE_STATUS_CLASSES.pending],
			[
				"PatientNotificationCenter",
				renderToStaticMarkup(
					React.createElement(PatientNotificationCenter, {
						patientReplyAlerts: [],
						isSoloDoctor: true,
					}),
				),
			],
			[
				"STAMP_ITEMS.Healthy",
				STAMP_ITEMS.find((it) => it.state === "Healthy")?.badgeClass ?? "",
			],
			[
				"TreatmentPlanCardItem.completed",
				renderToStaticMarkup(
					React.createElement(TreatmentPlanCardItem, {
						item: {
							id: "tp-1",
							planId: "plan-1",
							status: "completed",
							snapshotServiceName: "Пломба",
							unitPriceRub: 4500,
						},
					}),
				),
			],
			[
				"TreatmentPlanCardItem.cancelled",
				renderToStaticMarkup(
					React.createElement(TreatmentPlanCardItem, {
						item: {
							id: "tp-2",
							planId: "plan-1",
							status: "cancelled",
							snapshotServiceName: "Удаление",
							unitPriceRub: 3500,
						},
					}),
				),
			],
			[
				"TreatmentPlanCardItem.planned",
				renderToStaticMarkup(
					React.createElement(TreatmentPlanCardItem, {
						item: {
							id: "tp-3",
							planId: "plan-1",
							status: "planned",
							snapshotServiceName: "Осмотр",
							unitPriceRub: 1500,
						},
					}),
				),
			],
			[
				"PatientMasterRow.archived+advance",
				renderToStaticMarkup(
					React.createElement(PatientMasterRow, {
						patient: {
							id: "pat-214",
							organizationId: "01960f00-1234-7000-8000-000000000214",
							fullName: "Тестова Елена",
							phone: "+79990002214",
							status: "archived",
							balanceRub: 2500,
						},
						isSelected: false,
						riskDistinguishes: false,
						nextActionDistinguishes: false,
						money: (rub) => `${rub} ₽`,
						isRowMenuOpen: false,
						rowMenuRef: { current: null },
						onToggleRowMenu: noop,
						onCloseRowMenu: noop,
						onSelectPatient: noop,
						onOpenVisit: noop,
						onBookAppointment: noop,
						onOpenPatientCard: noop,
					}),
				),
			],
			[
				"DoctorRosterToolbar.success",
				renderToStaticMarkup(
					React.createElement(DoctorRosterToolbar, {
						clinicName: "Клиника",
						kpis: {
							totalWeekShifts: 5,
							totalWeeklyHours: 33,
							assistantPairingPct: 100,
							conflictCount: 0,
							errorConflictCount: 0,
						},
						activeTab: "matrix",
						onSelectTab: noop,
						weekStartDateIso: "2026-12-28",
						weekEndDateIso: "2027-01-03",
						selectedYear: 2026,
						onPrevWeek: noop,
						onNextWeek: noop,
						onAutoFillDefault: noop,
						onApplyPreset: noop,
						onPrintSchedule: noop,
						onExportT13: noop,
						onSaveAll: noop,
						onClose: noop,
						notification: { type: "success", message: "График сохранён" },
					}),
				),
			],
			[
				"DoctorRosterToolbar.error+conflict",
				renderToStaticMarkup(
					React.createElement(DoctorRosterToolbar, {
						clinicName: "Клиника",
						kpis: {
							totalWeekShifts: 5,
							totalWeeklyHours: 33,
							assistantPairingPct: 80,
							conflictCount: 2,
							errorConflictCount: 1,
						},
						activeTab: "matrix",
						onSelectTab: noop,
						weekStartDateIso: "2026-12-28",
						weekEndDateIso: "2027-01-03",
						selectedYear: 2026,
						onPrevWeek: noop,
						onNextWeek: noop,
						onAutoFillDefault: noop,
						onApplyPreset: noop,
						onPrintSchedule: noop,
						onExportT13: noop,
						onSaveAll: noop,
						onClose: noop,
						notification: { type: "error", message: "Есть наложение" },
					}),
				),
			],
			[
				"ChairStatusQuickToggle.free",
				renderToStaticMarkup(
					React.createElement(ChairStatusQuickToggle, { currentStatus: "free" }),
				),
			],
			[
				"ChairStatusQuickToggle.disinfection",
				renderToStaticMarkup(
					React.createElement(ChairStatusQuickToggle, { currentStatus: "disinfection" }),
				),
			],
			[
				"DoctorShiftControlLeft.open",
				renderToStaticMarkup(
					React.createElement(DoctorShiftControlLeft, {
						isShiftOpen: true,
						cleanDocName: "Д-р Тестов",
						cabinetName: "Кабинет 1",
						shiftStats: {
							totalAppointments: 2,
							completedCount: 1,
							inProgressCount: 1,
							shiftDurationSeconds: 120,
						},
						isOffline: false,
					}),
				),
			],
			[
				"DoctorShiftControlLeft.closed",
				renderToStaticMarkup(
					React.createElement(DoctorShiftControlLeft, {
						isShiftOpen: false,
						cleanDocName: "Д-р Тестов",
						cabinetName: "Кабинет 1",
						shiftStats: {
							totalAppointments: 0,
							completedCount: 0,
							inProgressCount: 0,
							shiftDurationSeconds: 0,
						},
						isOffline: false,
					}),
				),
			],
		];

		for (const [label, html] of renders) {
			assert.ok(html.length > 0, `${label} produced empty output`);
			assert.equal(
				FORBIDDEN_FALLBACK_RE.test(html),
				false,
				`${label} leaked a forbidden CSS var fallback: ${html.slice(0, 260)}`,
			);
		}

		// Positive token assertions
		assert.equal(INVOICE_STATUS_CLASSES.paid, "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-fg)]/30");
		assert.equal(INVOICE_STATUS_CLASSES.pending, "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)]/30");
		const archivedRow = renders.find(([k]) => k === "PatientMasterRow.archived+advance")?.[1] ?? "";
		assert.ok(archivedRow.includes("color-mix(in srgb, var(--bad-fg) 30%, transparent)"));
		assert.ok(archivedRow.includes("background-color:var(--ok-bg)"));
		const cancelledTp = renders.find(([k]) => k === "TreatmentPlanCardItem.cancelled")?.[1] ?? "";
		assert.ok(cancelledTp.includes("border-[var(--bad-fg)]/30"));
		const plannedTp = renders.find(([k]) => k === "TreatmentPlanCardItem.planned")?.[1] ?? "";
		assert.ok(plannedTp.includes("border-[var(--warn-border)]"));
	});

	it("3. DicomImportHeader is removed from disk and not re-exported by dicomImportModal barrel", () => {
		const headerPath = path.join(
			WEB_SRC,
			"components/imaging/dicomImportModal/DicomImportHeader.tsx",
		);
		assert.equal(existsSync(headerPath), false, "DicomImportHeader.tsx must be deleted on disk");
		assert.equal(
			"DicomImportHeader" in dicomImportModal,
			false,
			"dicomImportModal barrel must not re-export DicomImportHeader",
		);
		assert.equal(typeof dicomImportModal.useDicomImportManager, "function");
	});

	it("4. PriceImportModal & DeliveryEnqueueForm render clean clinical copy without 'семантический' or '...'", () => {
		const priceHtml = renderToStaticMarkup(
			React.createElement(PriceImportModal, {
				isDropzoneOpen: true,
				onCloseDropzone: () => {},
				scannerMode: "file",
				setScannerMode: () => {},
				scannerDragOver: false,
				setScannerDragOver: () => {},
				scannerFile: null,
				scannerText: "",
				setScannerText: () => {},
				scannerCollisionStrategy: "update_existing",
				setScannerCollisionStrategy: () => {},
				isScanningPricelist: true,
				scannerError: null,
				nativeFileInputRef: { current: null },
				onProcessScannerFile: () => {},
				onRunScannerRequest: () => {},
				isMappingDiffOpen: false,
				onCloseMappingDiff: () => {},
				mappingDiffItems: [],
				setMappingDiffItems: () => {},
				handleCommitPricelistDiff: async () => {},
				isCommittingImport: false,
				existingCatalogReferences: [],
				onDirectFlatImport: () => {},
			}),
		);
		assert.ok(priceHtml.includes("Разбираем строки прайса и подбираем категории услуг"));
		assert.equal(priceHtml.toLowerCase().includes("семантическ"), false);
		assert.equal(priceHtml.includes("подбор категорий услуг..."), false);

		const enqueueHtml = renderToStaticMarkup(
			React.createElement(DeliveryEnqueueForm, {
				enqueueChannel: "sms",
				setEnqueueChannel: () => {},
				enqueueIntent: "appointment_reminder",
				setEnqueueIntent: () => {},
				enqueueScope: "service",
				setEnqueueScope: () => {},
				enqueueRecipient: "",
				setEnqueueRecipient: () => {},
				enqueueSubject: "",
				setEnqueueSubject: () => {},
				enqueueTemplateId: "",
				setEnqueueTemplateId: () => {},
				enqueueBody: "",
				setEnqueueBody: () => {},
				enqueueBusy: false,
				enqueueMessage: async () => {},
				enqueueTemplates: [],
				uisQuota: null,
			}),
		);
		assert.ok(enqueueHtml.includes('placeholder="Например: напоминаем о приёме завтра в 14:30"'));
		assert.equal(enqueueHtml.includes('placeholder="Текст сообщения..."'), false);
	});

	it("5. useDeliveryOutboxActions & useDeliveryTemplateEditor emit specific RU error toasts (zero 'Ошибка выполнения операции')", async (t) => {
		t.mock.timers.enable({ apis: ["setTimeout"] });
		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (payload) => {
			toasts.push(payload);
		});
		const fail = async (): Promise<Response> => {
			throw Object.assign(new Error("Gateway down"), { status: 503 });
		};
		try {
			const outboxRunner = createHookRunner(() =>
				useDeliveryOutboxActions(
					{
						outboxAction: fail,
						dispatchOutbox: fail,
						runReminders: fail,
						saveSettings: fail,
					},
					async () => {},
					() => {},
					() => {},
					() => {},
				),
			);
			const actions = outboxRunner.render(undefined);
			await actions.outboxAction("out-1", "cancel");
			await actions.outboxAction("out-1", "retry");
			await actions.runDispatch();
			await actions.runReminders();
			await actions.saveSettings({});
			outboxRunner.unmount();

			const tplRunner = createHookRunner(() =>
				useDeliveryTemplateEditor(
					{
						previewTemplate: fail,
						createTemplate: fail,
						updateTemplate: fail,
					},
					async () => {},
					() => {},
					false,
					() => {},
				),
			);
			let tpl = tplRunner.render(undefined);
			tpl.setDraftBody("Напоминаем о приёме");
			tpl = tplRunner.rerender();
			await tpl.saveTemplate();
			tpl.setEditingId("tpl-214");
			tpl = tplRunner.rerender();
			await tpl.saveTemplate();
			tplRunner.flushEffects();
			t.mock.timers.tick(400);
			await tplRunner.flushAll();
			tplRunner.unmount();

			const expectedSnippets = [
				"Не удалось отменить сообщение",
				"Не удалось вернуть сообщение в очередь",
				"Не удалось отправить сообщения из очереди",
				"Не удалось поставить напоминания",
				"Не удалось сохранить правила рассылки",
				"Не удалось создать шаблон",
				"Не удалось сохранить шаблон",
				"Не удалось обновить предпросмотр шаблона",
			];
			assert.equal(toasts.length, expectedSnippets.length);
			for (let i = 0; i < expectedSnippets.length; i += 1) {
				const toast = toasts[i];
				const snippet = expectedSnippets[i];
				assert.ok(toast && snippet, `Missing toast at index ${i}`);
				assert.equal(toast.text.includes("Ошибка выполнения операции"), false, `Generic error leaked at ${i}`);
				assert.ok(toast.text.includes(snippet), `Expected '${snippet}', got '${toast.text}'`);
			}
		} finally {
			unsub();
		}
	});

	it("6. PatientRadiologyTab renders active loading label and usePatientRadiologyLogic emits actionable Retry errors", async () => {
		const html = renderToStaticMarkup(
			React.createElement(PatientRadiologyTab, {
				patientId: "01960f00-1234-7000-8000-000000000214",
				patientName: "Тестова Анна",
			}),
		);
		assert.ok(html.includes("Загружаем снимки пациента"));
		assert.equal(html.includes("Загрузка снимков пациента..."), false);

		const prevFetch = globalThis.fetch;
		try {
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ message: "fail" }), { status: 500 })) as typeof fetch;
			const httpRunner = createHookRunner(() =>
				usePatientRadiologyLogic({
					patientId: "01960f00-1234-7000-8000-000000000214",
					patientName: "Тестова Анна",
				}),
			);
			httpRunner.render(undefined);
			await httpRunner.getResult().loadPatientStudies();
			const httpError = httpRunner.rerender().error;
			httpRunner.unmount();
			assert.ok(httpError !== null);
			assert.ok(httpError.includes("Повторить"), `HTTP error must mention Повторить: ${httpError}`);
			assert.ok(httpError.includes("Не удалось загрузить снимки с сервера"));

			globalThis.fetch = (async () => {
				throw new TypeError("fetch failed");
			}) as typeof fetch;
			const netRunner = createHookRunner(() =>
				usePatientRadiologyLogic({
					patientId: "01960f00-1234-7000-8000-000000000214",
					patientName: "Тестова Анна",
				}),
			);
			netRunner.render(undefined);
			await netRunner.getResult().loadPatientStudies();
			const netError = netRunner.rerender().error;
			netRunner.unmount();
			assert.ok(netError !== null);
			assert.ok(netError.includes("Повторить"), `Network error must mention Повторить: ${netError}`);
			assert.ok(netError.includes("Нет связи с архивом снимков"));
		} finally {
			globalThis.fetch = prevFetch;
		}
	});
});
