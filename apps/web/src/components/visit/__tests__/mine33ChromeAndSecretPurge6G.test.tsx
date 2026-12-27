/**
 * mine33ChromeAndSecretPurge6G.test.tsx — Поведенческие 6Г регресс-тесты PILOT-0:
 * 1. MINE-33 Visit Chrome: строго 1 Primary CTA, 0 склейки текста ("Завершить приём", "ЗТЛ", "Очередь"),
 *    VisitTabNav в спокойном segmented-стиле без variant="primary", компактный AmbientVisitBar inlineHeader.
 * 2. MINE-33 PatientCardModalHeader & PatientCardModal: 0 бейджа "0,00 ₽" при нулевом балансе,
 *    отображение долга/депозита при ненулевом балансе, 1 [X] закрытия, 1-рядный flex-nowrap tablist.
 * 3. Auth-заголовки: denteClinicalReadHeaders / denteClinicalMutationHeaders шлют Bearer staffToken
 *    и UUIDv7 Idempotency-Key, 0 утечек x-dente-admin-secret.
 * 4. CSS-анимации вместо framer-motion в SmartParsePreview.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";
import { fetchDoctorPreferencesFromApi, saveDoctorPreferencesToApi } from "../../../api/doctorPreferencesApi";
import { DEFAULT_DOCTOR_PREFERENCES } from "../../../store/doctorPreferencesStore";
import { AmbientVisitBar } from "../../copilot/AmbientVisitBar";
import { PatientCardModal } from "../../patients/PatientCardModal";
import { PatientCardModalHeader } from "../../patients/patientCardModalModules/PatientCardModalHeader";
import { VisitTabNav } from "../view/VisitTabNav";
import { VisitHeaderActionsToolbar } from "../view/visitHeaderModules/VisitHeaderActionsToolbar";
import { SmartParsePreview } from "../../../SmartParsePreview";
import { transitionLabOrderStatus } from "../../patients/labOrders/labOrderActions";

const originalFetch = globalThis.fetch;
const originalLocalStorage = Reflect.get(globalThis, "localStorage");

function extractButtonTextByTestId(html: string, testId: string): string {
	const re = new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>([\\s\\S]*?)<\\/button>`);
	const match = html.match(re);
	if (!match?.[1]) return "";
	return match[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

function countPrimaryButtons(html: string): number {
	const matches = html.match(/class="[^"]*bg-\[var\(--primary\)\](?![\w/])[^"]*"/g);
	return matches?.length ?? 0;
}

afterEach(() => {
	globalThis.fetch = originalFetch;
	Reflect.set(globalThis, "localStorage", originalLocalStorage);
});

describe("MINE-33 Visit/Patient Chrome, Auth Headers & CSS Motion Regression (6G)", () => {
	it("1. VisitTabNav + VisitHeaderActionsToolbar + inline AmbientVisitBar render strictly 1 Primary CTA and 0 glued labels", () => {
		const headerMoreMenuRef = { current: null };
		const toolbarHtml = renderToStaticMarkup(
			<VisitHeaderActionsToolbar
				activePatient={{ id: "pat-1", fullName: "Иванов Иван Иванович" }}
				patientAge="34 года"
				activePatientCriticalBadges={[]}
				consolidatedAllergyChip={null}
				activePeers={[]}
				summaryText={null}
				handleApplySomaticNormQuick={() => {}}
				handlePrintForm043uFast={() => {}}
				handlePrintCompletedActFast={() => {}}
				handlePrintEstimateFast={() => {}}
				handlePrintInformedConsentFast={() => {}}
				handleOpenLabOrder={() => {}}
				setIsEmergencyModalOpen={() => {}}
				handleFinishVisitAction={() => {}}
				setIsQueueCockpitForced={() => {}}
				isHeaderMoreMenuOpen={false}
				setIsHeaderMoreMenuOpen={() => {}}
				headerMoreMenuRef={headerMoreMenuRef}
				setIsDoctorShiftModalOpen={() => {}}
				setIsPriceValidatorModalOpen={() => {}}
				setIsStagePaymentModalOpen={() => {}}
			/>,
		);

		const tabNavHtml = renderToStaticMarkup(
			<VisitTabNav
				activeTab="odontogram"
				onTabChange={() => {}}
				trailingSlot={
					<AmbientVisitBar
						inlineHeader
						patientId="pat-1"
						visitId="01945000-0000-7000-8000-000000000010"
					/>
				}
			/>,
		);

		const combinedChromeHtml = `${toolbarHtml}\n${tabNavHtml}`;

		// Strictly 1 Primary CTA across the entire Visit header chrome
		assert.equal(countPrimaryButtons(toolbarHtml), 1, "Toolbar must have exactly 1 Primary CTA");
		assert.equal(countPrimaryButtons(tabNavHtml), 0, "VisitTabNav and idle inline AmbientVisitBar must have 0 Primary CTAs");
		assert.equal(countPrimaryButtons(combinedChromeHtml), 1, "Combined Visit chrome must have strictly 1 Primary CTA");

		// Zero glued DOM text on primary CTA and quick tools
		const completeLabel = extractButtonTextByTestId(toolbarHtml, "btn-complete-visit-header");
		assert.equal(completeLabel, "Завершить приём", "Primary CTA must not concatenate responsive spans");

		const labLabel = extractButtonTextByTestId(toolbarHtml, "btn-visit-lab-order-fast");
		assert.equal(labLabel, "ЗТЛ", "Lab quick tool must not concatenate responsive spans");

		const queueLabel = extractButtonTextByTestId(toolbarHtml, "btn-visit-switch-to-queue");
		assert.equal(queueLabel, "Очередь", "Queue quick tool must not concatenate responsive spans");

		// VisitTabNav uses accessible tablist/tab semantics
		assert.ok(tabNavHtml.includes('role="tablist"'));
		assert.ok(tabNavHtml.includes('role="tab"'));
		assert.ok(tabNavHtml.includes('aria-selected="true"'));

		// Inline AmbientVisitBar keeps voice button without duplicating Assistant button
		assert.ok(tabNavHtml.includes('data-testid="ambient-voice-toggle-btn"'));
		assert.equal(
			tabNavHtml.includes('data-testid="ambient-open-assistant-btn"'),
			false,
			"Inline AmbientVisitBar must not duplicate the header Assistant button",
		);
	});

	it("2. PatientCardModalHeader hides 0,00 ₽ norm badge, shows non-zero balance, keeps 1 [X] and 0 glued labels", () => {
		const baseProps = {
			isCreateMode: false,
			mode: "view" as const,
			isChildPatient: false,
			isAnySubModalOpen: false,
			onSetActiveMode: () => {},
			onOpenDiplomaModal: () => {},
			onOpenPhotoModal: () => {},
			onOpenTaxDeductionModal: () => {},
			onOpenMedicalRecordStudio: () => {},
			onPrintPatientCard: () => {},
			onClose: () => {},
		};

		// Zero balance (norm) -> 0px noise (no badge rendered)
		const zeroHtml = renderToStaticMarkup(
			<PatientCardModalHeader
				{...baseProps}
				patientData={{
					id: "pat-zero",
					fullName: "Петрова Анна Сергеевна",
					phone: "+7 (999) 123-45-67",
					balanceKopecks: 0,
					patientBalanceRub: 0,
				}}
			/>,
		);
		assert.equal(
			zeroHtml.includes('data-testid="patient-studio-balance"'),
			false,
			"Zero balance (0,00 ₽) badge must not render in PatientCardModalHeader",
		);
		assert.equal(zeroHtml.includes("0,00"), false, "0,00 ₽ noise must not appear in header");

		// Single [X] close button & unglued New Patient label
		const closeButtons = zeroHtml.match(/data-testid="btn-close-patient-card-modal"/g) ?? [];
		assert.equal(closeButtons.length, 1, "Header must contain strictly 1 [X] close button");
		assert.equal(extractButtonTextByTestId(zeroHtml, "patient-studio-new-btn"), "Новый пациент");

		// Debt balance (< 0) -> badge renders with formatted debt
		const debtHtml = renderToStaticMarkup(
			<PatientCardModalHeader
				{...baseProps}
				patientData={{
					id: "pat-debt",
					fullName: "Сидоров Олег Игоревич",
					balanceKopecks: -320000,
				}}
			/>,
		);
		assert.ok(debtHtml.includes('data-testid="patient-studio-balance"'));
		assert.ok(debtHtml.includes("3\u00a0200 ₽"));
		assert.equal(debtHtml.includes(",00"), false);
	});

	it("3. PatientCardModal renders single-row flex-nowrap primary tablist with overflow menu and zero wrapping/gradients", () => {
		const modalHtml = renderToStaticMarkup(
			<PatientCardModal
				isOpen={true}
				onClose={() => {}}
				initialMode="view"
				initialPatientId="pat-001"
			/>,
		);
		assert.ok(modalHtml.includes('data-testid="patient-card-tabs-bar"'));
		const tablistMatch = modalHtml.match(/<div[^>]*role="tablist"[^>]*>/);
		assert.ok(tablistMatch?.[0], "Modal must render role=tablist");
		assert.ok(tablistMatch[0].includes("flex-nowrap"), "Tablist must be single-row flex-nowrap");
		assert.equal(tablistMatch[0].includes("flex-wrap"), false, "Tablist must not wrap into 2 rows");
		assert.ok(
			modalHtml.includes('data-testid="patient-card-more-tabs-btn"'),
			"Overflow tabs must collapse into compact portal menu without horizontal clipping",
		);
		assert.ok(
			modalHtml.includes(">Разделы<"),
			"Overflow tabs button must use clear label 'Разделы' instead of duplicate 'Ещё'",
		);
		assert.equal(
			modalHtml.includes("bg-gradient-"),
			false,
			"PatientCardModal tabs bar must not use banned CSS gradients",
		);
		assert.equal(
			modalHtml.includes('data-measure-tab="general"'),
			true,
			"PatientCardModal must render measurement spans for ResizeObserver overflow collapse without mid-word clipping",
		);
	});

	it("4. Clinical API clients send Authorization Bearer staffToken + UUIDv7 Idempotency-Key and 0 x-dente-admin-secret", async () => {
		const store = new Map<string, string>([
			["dente_staff_token", "staff-jwt-123"],
			["dente_clinic_token", "clinic-jwt-999"],
		]);
		Reflect.set(globalThis, "localStorage", {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, val: string) => {
				store.set(key, val);
			},
			removeItem: (key: string) => {
				store.delete(key);
			},
		});

		const captured: Array<{ url: string; method: string; headers: Headers }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			captured.push({
				url: typeof input === "string" ? input : input.toString(),
				method: init?.method ?? "GET",
				headers: new Headers(init?.headers),
			});
			return new Response(
				JSON.stringify({ preferences: { specialty: "surgeon", autoMkb10: true } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const prefs = await fetchDoctorPreferencesFromApi();
		assert.equal(prefs?.specialty, "surgeon");
		assert.equal(prefs?.autoMkb10, true);

		const saved = await saveDoctorPreferencesToApi(DEFAULT_DOCTOR_PREFERENCES, "therapist");
		assert.equal(saved, true);

		let doneCalled = false;
		await transitionLabOrderStatus("order-1", "sent", () => {
			doneCalled = true;
		});
		assert.equal(doneCalled, true);

		assert.equal(captured.length, 3);
		for (const req of captured) {
			assert.equal(
				req.headers.get("Authorization"),
				"Bearer staff-jwt-123",
				`Expected staffToken priority in Authorization for ${req.url}`,
			);
			assert.equal(
				req.headers.get("x-dente-admin-secret"),
				null,
				`Must never leak x-dente-admin-secret on ${req.url}`,
			);
			if (req.method !== "GET") {
				const idem = req.headers.get("Idempotency-Key");
				assert.ok(idem && idem.length >= 32, `Mutation ${req.url} must include UUIDv7 Idempotency-Key`);
			}
		}
	});

	it("5. SmartParsePreview renders with CSS motion class dente-popover-enter and hides cleanly when not visible", () => {
		const visibleHtml = renderToStaticMarkup(
			<AppLogicProvider value={{}}>
				<SmartParsePreview
					isVisible={true}
					parsedData={{ patientName: "Петрова А.С.", timeStr: "14:30" }}
					rawText="Записать Петрову на 14:30"
					type="schedule"
					onApply={() => {}}
					onManual={() => {}}
					onClose={() => {}}
				/>
			</AppLogicProvider>,
		);
		assert.ok(visibleHtml.includes('data-testid="smart-parse-preview"'));
		assert.ok(visibleHtml.includes("dente-popover-enter"), "Must use CSS motion class from 02-motion.css");
		assert.ok(visibleHtml.includes("Петрова А.С."));

		const hiddenHtml = renderToStaticMarkup(
			<AppLogicProvider value={{}}>
				<SmartParsePreview
					isVisible={false}
					parsedData={null}
					rawText=""
					type="schedule"
					onApply={() => {}}
					onManual={() => {}}
					onClose={() => {}}
				/>
			</AppLogicProvider>,
		);
		assert.equal(hiddenHtml, "", "Hidden SmartParsePreview must render nothing");
	});
});
