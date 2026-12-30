/**
 * batch228WarnBadBgTsxZeroAndAlertLabels6G.test.tsx
 *
 * Batch228 6G behavioral tests (zero any / ! / as unknown as / source-grep / readdirSync):
 * 1. All 8 cleaned prod TSX components emit bare semantic tokens without var(--warn-bg, ...),
 *    var(--bad-bg, ...), var(--warn-fg, ...), var(--bad-fg, ...), var(--bad-border, ...),
 *    var(--bad-line, ...), var(--amber-fg, ...), or var(--danger, ...).
 * 2. UrgentScheduleRequestsWidget emits specific RU failure toast with data-safety note
 *    on resolve error (HTTP 500 & network fault), keeps request in list, and omits
 *    generic "Ошибка выполнения операции" and ghost --bad-border.
 * 3. StaffSecurityPasswordSection generated-unsaved hint, DicomServerConfigPanel error
 *    status, and ClinicalStenographerBar listening state render bare tokens and clean copy.
 * 4. PROACTIVE_ALERT_DOMAIN_LABELS_RU & formatAlertDomainRu map duplicate_payment_conflict,
 *    unmatched_imaging, and all active API alert domains to calm Russian without fallback.
 * 5. PatientPhotosTab renders active "Загружаем снимки пациента" without "..." while loading
 *    and correct spelling in empty state.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { StaffProfileExtended, UrgentScheduleRequest } from "@dental/shared";
import { DocumentVoidChecklistSection } from "../components/documents/tabs/voidConfirmation/DocumentVoidChecklistSection";
import { PnlActionFooter } from "../components/finance/pnl/dashboardModules/PnlActionFooter";
import {
	buildUrgentPatientReplyEntriesNotice,
	formatAlertDomainRu,
	PROACTIVE_ALERT_DOMAIN_LABELS_RU,
} from "../components/notifications/patientReplyAlerts";
import { PatientPhotosTab } from "../components/patients/tabs/PatientPhotosTab";
import { UrgentScheduleRequestsWidget } from "../components/schedule/UrgentScheduleRequestsWidget";
import { DicomServerConfigPanel } from "../components/settings/sources/dicomCapability/DicomServerConfigPanel";
import { StaffOffboardingSummaryBanner } from "../components/settings/staff/security/StaffOffboardingSummaryBanner";
import { StaffSecurityPasswordSection } from "../components/settings/staff/security/StaffSecurityPasswordSection";
import { ShiftCallout } from "../components/shift/ShiftCallout";
import { ClinicalStenographerBar } from "../components/visit/emk/ClinicalStenographerBar";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import {
	createComponentRunner,
	extractReactTreeText,
} from "./helpers/reactHookTestRunner";

const FORBIDDEN_TOKEN_FALLBACK_RE =
	/var\(--(?:warn-bg|bad-bg|warn-fg|bad-fg|bad-border|bad-line|amber-fg|danger)\s*,/;

const SAMPLE_STAFF: StaffProfileExtended = {
	id: "01960f00-1234-7000-8000-000000000228",
	organizationId: "01960f00-1234-7000-8000-0000000000aa",
	fullName: "Тестова Мария Ивановна",
	role: "doctor",
	email: "doctor228@example.invalid",
	phone: null,
	specialty: "Терапевт",
	isActive: true,
	createdAt: "2026-12-01T08:00:00.000Z",
	updatedAt: "2026-12-01T08:00:00.000Z",
};

const SAMPLE_URGENT: UrgentScheduleRequest = {
	id: "01960f00-1234-7000-8000-000000000331",
	organizationId: "01960f00-1234-7000-8000-0000000000aa",
	patientName: "Соколов Дмитрий Андреевич",
	requestType: "Острая боль",
	urgencyLevel: "Высокий",
	doctorName: "Тестова Мария",
	preferredSlotTime: "14:00",
	isResolved: false,
	createdAt: "2026-12-30T10:00:00.000Z",
};

const API_ALERT_DOMAINS = [
	"backup_restore_drill",
	"call_complaint_escalation",
	"conversion_drop",
	"duplicate_payment_conflict",
	"emr_savior",
	"fleet_health",
	"implant_osseointegration",
	"lost_handoff_sla",
	"no_show_spike",
	"nps_shield",
	"patient_reply_complaint",
	"patient_reply_followup",
	"patient_reply_opt_out",
	"patient_reply_opt_out_review",
	"patient_reply_urgent_pain",
	"post_op_care",
	"refund_spike",
	"sanpin_inventory",
	"unmatched_imaging",
	"vip_call_lost",
	"weekly_retention",
	"ztl_lookahead",
] as const;

describe("Batch228 — warn/bad-bg TSX zero, --bad-border removal, alert labels, and photos copy", () => {
	it("1. Renders StaffOffboardingSummaryBanner, ShiftCallout, DocumentVoidChecklistSection, PnlActionFooter, and ClinicalStenographerBar with bare semantic tokens", () => {
		const noop = () => {};
		const samples: Array<readonly [string, string]> = [
			[
				"StaffOffboardingSummaryBanner",
				renderToStaticMarkup(
					React.createElement(StaffOffboardingSummaryBanner, {
						summary: {
							staffId: SAMPLE_STAFF.id,
							sessionsRevokedCount: 2,
							telegramUnlinkedCount: 1,
							futureAppointmentsCount: 3,
							activeTreatmentPlansCount: 0,
							unpaidSalaryKopecks: 0,
							pendingLabOrdersCount: 0,
							openTasksCount: 0,
						},
						loading: false,
						error: null,
						onRetry: noop,
						reassignCandidates: [],
						isReassigning: false,
						conflictingAppointmentsCount: 1,
						onReassign: noop,
					}),
				),
			],
			[
				"ShiftCallout",
				renderToStaticMarkup(
					React.createElement(
						ShiftCallout,
						{ role: "status" },
						"Проверьте свободное окно в расписании",
					),
				),
			],
			[
				"DocumentVoidChecklistSection",
				renderToStaticMarkup(
					React.createElement(DocumentVoidChecklistSection, {
						replacementRequired: false,
						setReplacementRequired: noop,
						patientNotified: false,
						setPatientNotified: noop,
						archivePreserved: true,
						setArchivePreserved: noop,
						statusReviewed: true,
						setStatusReviewed: noop,
						ready: false,
						missingSteps: ["Уведомить пациента"],
						guidanceId: "void-guide-228",
					}),
				),
			],
			[
				"PnlActionFooter",
				renderToStaticMarkup(
					React.createElement(PnlActionFooter, {
						report: null,
						onOpenQuickExpense: noop,
						clinicTimezone: "Europe/Moscow",
						initialIntegrityReport: {
							ok: false,
							checkedAt: "2026-12-30T10:00:00.000Z",
							discrepancies: [
								{
									code: "CLOSED_SHIFT_MUTATED_AFTER_CLOSE",
									entityId: "shift-228",
									expectedKopecks: 150000,
									actualKopecks: 120000,
									deltaKopecks: -30000,
									message: "Расхождение закрытой смены",
									details: {
										shiftNumber: 7,
										openedAt: "2026-12-29T06:00:00.000Z",
										cashBoxName: "Основная касса",
									},
								},
							],
						},
					}),
				),
			],
			[
				"ClinicalStenographerBar",
				renderToStaticMarkup(
					React.createElement(ClinicalStenographerBar, {
						snippets: [],
						onSelectSnippet: noop,
						isListening: true,
						interimSpeechText: "",
						onToggleVoice: noop,
						onCancelVoice: noop,
					}),
				),
			],
		];

		for (const [label, html] of samples) {
			assert.ok(html.length > 0, `${label} produced empty markup`);
			assert.equal(
				FORBIDDEN_TOKEN_FALLBACK_RE.test(html),
				false,
				`${label} leaked forbidden token fallback`,
			);
		}

		const offboarding = samples[0]?.[1] ?? "";
		assert.ok(offboarding.includes("bg-[var(--warn-bg)]"));
		assert.ok(offboarding.includes("text-[var(--warn-fg)]"));

		const callout = samples[1]?.[1] ?? "";
		assert.ok(callout.includes("bg-[var(--warn-bg)]"));
		assert.ok(callout.includes("text-[var(--warn-fg)]"));
		assert.ok(callout.includes("border-[var(--warn-border)]"));
		assert.equal(callout.includes("dark:bg-amber-950/40"), false);
		assert.equal(callout.includes("dark:text-amber-200"), false);

		const voidChecklist = samples[2]?.[1] ?? "";
		assert.ok(voidChecklist.includes("text-[var(--bad-fg)]"));
		assert.ok(voidChecklist.includes("bg-[var(--bad-bg)]"));
		assert.ok(voidChecklist.includes("border-[var(--bad-fg)]/30"));

		const pnlFooter = samples[3]?.[1] ?? "";
		assert.ok(pnlFooter.includes('data-testid="pnl-reconciliation-banner"'));
		assert.ok(pnlFooter.includes("border-[var(--bad-fg)]/30"));
		assert.ok(pnlFooter.includes("bg-[var(--bad-bg)]"));
		assert.ok(pnlFooter.includes("text-[var(--bad-fg)]"));

		const steno = samples[4]?.[1] ?? "";
		assert.ok(steno.includes("bg-[var(--bad-fg)]"));
		assert.ok(steno.includes("hover:bg-[var(--bad-bg)]"));
		assert.ok(steno.includes("hover:text-[var(--bad-fg)]"));
		assert.ok(steno.includes("Слушаю врача у кресла"));
		assert.ok(steno.includes("Говорите у кресла: номера зубов, диагнозы, протокол"));
		assert.ok(steno.includes("Говорите формулу зуба, диагноз или протокол лечения"));
		assert.equal(steno.includes("..."), false);
	});

	it("2. StaffSecurityPasswordSection generated-unsaved hint uses bare --warn-fg/--warn-bg with zero --amber-fg", async () => {
		const runner = createComponentRunner(() =>
			React.createElement(StaffSecurityPasswordSection, {
				staffMember: SAMPLE_STAFF,
			}),
		);
		try {
			runner.render(undefined);
			const genBtn = runner.findByTestId("btn-staff-security-generate-password");
			assert.ok(genBtn, "Generate password button must exist");
			await runner.click(genBtn);
			const hint = runner.findByTestId("staff-security-generated-unsaved-hint");
			assert.ok(hint, "Unsaved generated password hint must appear");
			const className = typeof hint.props.className === "string" ? hint.props.className : "";
			assert.ok(className.includes("text-[var(--warn-fg)]"));
			assert.ok(className.includes("bg-[var(--warn-bg)]"));
			assert.equal(className.includes("--amber-fg"), false);
			assert.equal(FORBIDDEN_TOKEN_FALLBACK_RE.test(className), false);
		} finally {
			runner.unmount();
		}
	});

	it("3. UrgentScheduleRequestsWidget removes --bad-border and emits specific RU error toast on resolve failure", async () => {
		const html = renderToStaticMarkup(
			React.createElement(UrgentScheduleRequestsWidget, {
				initialRequests: [SAMPLE_URGENT],
			}),
		);
		assert.equal(FORBIDDEN_TOKEN_FALLBACK_RE.test(html), false);
		assert.equal(html.includes("--bad-border"), false);
		assert.ok(html.includes("color-mix(in srgb, var(--bad-fg) 30%, transparent)"));
		assert.ok(html.includes("background:var(--bad-bg)"));
		assert.ok(html.includes("color:var(--bad-fg)"));
		assert.ok(html.includes("Отметить обращение решённым"));

		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (payload) => {
			toasts.push(payload);
		});
		const prevFetch = globalThis.fetch;
		const runner = createComponentRunner(() =>
			React.createElement(UrgentScheduleRequestsWidget, {
				initialRequests: [SAMPLE_URGENT],
			}),
		);
		try {
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ message: "boom" }), { status: 500 })) as typeof fetch;
			runner.render(undefined);
			const resolveBtn = runner.findByTestId(`urgent-request-resolve-btn-${SAMPLE_URGENT.id}`);
			assert.ok(resolveBtn, "Resolve button must render");
			await runner.click(resolveBtn);

			globalThis.fetch = (async () => {
				throw new TypeError("fetch failed");
			}) as typeof fetch;
			await runner.click(resolveBtn);

			assert.equal(toasts.length, 2);
			for (const toast of toasts) {
				assert.equal(toast.type, "error");
				assert.equal(toast.text.includes("Ошибка выполнения операции"), false);
				assert.equal(toast.text.includes("Ошибка отметки обращения"), false);
				assert.ok(
					toast.text.includes("Не удалось закрыть обращение — оно осталось в списке"),
					`Unexpected toast: ${toast.text}`,
				);
			}
			// Request must stay visible after failed resolve
			assert.ok(runner.findByTestId(`urgent-request-card-${SAMPLE_URGENT.id}`));
		} finally {
			runner.unmount();
			unsub();
			globalThis.fetch = prevFetch;
		}
	});

	it("4. DicomServerConfigPanel error status uses bare --bad-fg/--bad-bg tokens without fallbacks", async () => {
		const prevFetch = globalThis.fetch;
		const runner = createComponentRunner(() =>
			React.createElement(DicomServerConfigPanel, {
				initialEndpointUrl: "http://pacs.clinic.local:8042/dicom-web",
				initialAeTitle: "CLINIC_PACS",
			}),
		);
		try {
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ ok: false, status: "unreachable" }), {
					status: 503,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			runner.render(undefined);
			const pingBtn = runner.findButtonByText("Проверить связь");
			assert.ok(pingBtn, "Ping button must exist");
			await runner.click(pingBtn);

			const badge = runner.findByTestId("dicom-pacs-status-badge");
			assert.ok(badge);
			assert.equal(badge.props["data-pacs-status"], "error");
			const badgeStyle = JSON.stringify(badge.props.style ?? {});
			assert.ok(badgeStyle.includes("var(--bad-fg)"));
			assert.equal(FORBIDDEN_TOKEN_FALLBACK_RE.test(badgeStyle), false);

			const msgBox = runner.findByTestId("dicom-pacs-ping-message");
			assert.ok(msgBox);
			assert.equal(msgBox.props["data-pacs-status"], "error");
			const msgClass = typeof msgBox.props.className === "string" ? msgBox.props.className : "";
			assert.ok(msgClass.includes("border-[var(--bad-fg)]/30"));
			assert.ok(msgClass.includes("bg-[var(--bad-bg)]"));
			assert.ok(msgClass.includes("text-[var(--bad-fg)]"));
			assert.equal(FORBIDDEN_TOKEN_FALLBACK_RE.test(msgClass), false);
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
		}
	});

	it("5. PROACTIVE_ALERT_DOMAIN_LABELS_RU maps duplicate_payment_conflict, unmatched_imaging, and all API alert domains", () => {
		assert.equal(
			PROACTIVE_ALERT_DOMAIN_LABELS_RU.duplicate_payment_conflict,
			"Повторная оплата по счёту",
		);
		assert.equal(
			PROACTIVE_ALERT_DOMAIN_LABELS_RU.unmatched_imaging,
			"Непривязанные снимки КТ и рентгена",
		);

		for (const domain of API_ALERT_DOMAINS) {
			const label = formatAlertDomainRu(domain);
			assert.notEqual(
				label,
				"Оперативное оповещение",
				`Domain ${domain} fell back to generic label`,
			);
			assert.equal(label.includes("_"), false, `Domain ${domain} leaked snake_case: ${label}`);
			assert.ok(label.length >= 6, `Domain ${domain} label too short: ${label}`);
		}

		const notice = buildUrgentPatientReplyEntriesNotice([
			"duplicate_payment_conflict",
			"unmatched_imaging",
			"unmatched_imaging",
		]);
		assert.deepEqual(notice, [
			{ domain: "duplicate_payment_conflict", label: "Повторная оплата по счёту" },
			{ domain: "unmatched_imaging", label: "Непривязанные снимки КТ и рентгена" },
		]);
	});

	it("6. PatientPhotosTab shows active 'Загружаем снимки пациента' without '...' while loading and clean spelling when empty", async () => {
		const prevFetch = globalThis.fetch;
		let releaseFetch: ((res: Response) => void) | null = null;
		const runner = createComponentRunner(() =>
			React.createElement(PatientPhotosTab, {
				patientId: "01960f00-1234-7000-8000-000000000228",
				patientName: "Тестова Анна",
				onOpenPhotoStudio: () => {},
			}),
		);
		try {
			globalThis.fetch = (async () =>
				new Promise<Response>((resolve) => {
					releaseFetch = resolve;
				})) as typeof fetch;
			runner.render(undefined);
			await runner.flushAll();
			const loadingText = extractReactTreeText(runner.getTree());
			assert.ok(
				loadingText.includes("Загружаем снимки пациента"),
				`Expected active loading copy, got: ${loadingText}`,
			);
			assert.equal(loadingText.includes("Загрузка снимков пациента..."), false);

			assert.ok(releaseFetch !== null, "Pending fetch must have been initiated");
			releaseFetch(
				new Response(JSON.stringify({ protocol: null, photos: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			);
			await runner.flushAll();
			const emptyText = extractReactTreeText(runner.getTree());
			assert.ok(emptyText.includes("сохранённых дентальных снимков"));
			assert.equal(emptyText.includes("сохраненных"), false);
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
		}
	});
});
