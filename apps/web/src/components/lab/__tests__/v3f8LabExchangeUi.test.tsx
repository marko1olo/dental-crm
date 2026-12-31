/**
 * v3f8LabExchangeUi.test.tsx — Поведенческие тесты цифровой биржи и студии ЗТЛ.
 */

import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, it } from "node:test";
import { findButtonTags, hasDisabledAttrOnTag } from "../../../tests/helpers/htmlButtonAssertions.js";
import type { Appointment, AppointmentLabStatusInfo, LabSlaAlertDto, Patient } from "@dental/shared";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
} from "../../../lib/query/clinicQueryKeys.js";
import { scrubStlHeader } from "../cad/stlHeaderScrubber.js";
import { VitaShadePicker } from "../VitaShadePicker.js";
import { AppointmentProcedureBadge, resolveScheduleLabBadgeDisplay } from "../../schedule/appointmentCardModules/AppointmentProcedureBadge.js";
import { ScheduleMobileTimelineRow } from "../../schedule/mobile/ScheduleMobileTimelineRow.js";
import { DentalLabCreateOrderSection } from "../DentalLabCreateOrderSection.js";
import { DentalLabStudioHeader } from "../studio/DentalLabStudioHeader.js";
import { DentalLabRegistryOrderCard } from "../ordersView/DentalLabRegistryOrderCard.js";
import {
	assignLabPartnerSelection,
	LabExchangeCadRevisionsPanel,
} from "../LabExchangeCadRevisionsPanel.js";
import {
	currentPeriodYm,
	executeQuickPayLabAct,
	filterVisibleSettlementActs,
	LabSettlementActsPanel,
} from "../LabSettlementActsPanel.js";
import { GuestLabPortalHeader } from "../guestPortal/GuestLabPortalHeader.js";
import { maskFioForTechnician152Fz } from "../guestPortal/useGuestLabPortalState.js";
import { toDentalLabOrderData } from "../ordersView/hooks/useLabOrdersData.js";
import { SEED_LAB_ORDERS, type DentalLabStage } from "../dentalLabCatalogData.js";

function buildBinaryStlWithHeader(headerText: string, triangleCount: number): Uint8Array {
	const totalLen = 84 + triangleCount * 50;
	const bytes = new Uint8Array(totalLen);
	for (let i = 0; i < headerText.length && i < 80; i += 1) {
		bytes[i] = headerText.charCodeAt(i) & 0xff;
	}
	const view = new DataView(bytes.buffer);
	view.setUint32(80, triangleCount, true);
	for (let offset = 84; offset < totalLen; offset += 1) {
		bytes[offset] = (offset * 17) & 0xff;
	}
	return bytes;
}

const BASE_APPT: Appointment = {
	id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
	organizationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
	patientId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
	doctorUserId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
	chairId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
	status: "confirmed",
	startsAt: "2026-12-07T09:00:00Z",
	endsAt: "2026-12-07T09:45:00Z",
	reason: "Фиксация коронки",
	comment: null,
};

describe("Цифровая биржа ЗТЛ: Обезличивание STL, VITA 3-зонный селектор, SLA и UX ленивого врача", () => {
	it("stlHeaderScrubber удаляет ПДн из 80-байтного заголовка бинарного STL и сохраняет геометрию треугольников байт-в-байт", () => {
		const raw = buildBinaryStlWithHeader("PATIENT: Ivanov Petr +79991234567 Clinic Alpha", 3);
		const result = scrubStlHeader(raw, "jaw-scan.stl");

		assert.equal(result.wasScrubbed, true);
		assert.equal(result.format, "stl_binary");
		assert.equal(result.buffer.byteLength, raw.byteLength);

		const out = new Uint8Array(result.buffer);
		const headerAscii = new TextDecoder("ascii").decode(out.slice(0, 80));
		assert.ok(headerAscii.startsWith("DENTE-LAB-STL-ANONYMIZED"));
		assert.ok(!headerAscii.includes("Ivanov"));
		assert.ok(!headerAscii.includes("7999"));

		for (let i = 80; i < raw.length; i += 1) {
			assert.equal(out[i], raw[i], `Байт геометрии #${i} не должен меняться`);
		}
	});

	it("stlHeaderScrubber очищает заголовок ASCII STL от ФИО пациента", () => {
		const asciiStl = [
			"solid Patient_Sidorova_Maria_1988",
			"  facet normal 0 0 1",
			"    outer loop",
			"      vertex 0 0 0",
			"      vertex 1 0 0",
			"      vertex 0 1 0",
			"    endloop",
			"  endfacet",
			"endsolid Patient_Sidorova_Maria_1988",
		].join("\n");
		const encoded = new TextEncoder().encode(asciiStl);
		const result = scrubStlHeader(encoded, "upper.stl");

		assert.equal(result.wasScrubbed, true);
		assert.equal(result.format, "stl_ascii");

		const outText = new TextDecoder("utf-8").decode(result.buffer);
		assert.ok(!outText.includes("Sidorova"));
		assert.ok(outText.includes("solid DENTE-LAB-STL-ANONYMIZED"));
		assert.ok(outText.includes("endsolid DENTE-LAB-STL-ANONYMIZED"));
		assert.ok(outText.includes("vertex 1 0 0"));
	});

	it("VitaShadePicker рендерит 3 анатомические зоны, палитры A1-D4/Bleach и прозрачность без текстовых инпутов", () => {
		const html = renderToStaticMarkup(
			<VitaShadePicker
				selectedShade="A2"
				cervicalShade="A3"
				incisalShade="A1"
				translucency="STML"
				onSelectShade={() => {}}
			/>,
		);

		assert.ok(html.includes("vita-shade-picker"));
		assert.ok(html.includes("Шейка: A3"));
		assert.ok(html.includes("Тело: A2"));
		assert.ok(html.includes("Край: A1"));
		assert.ok(html.includes("shade-chip-A1"));
		assert.ok(html.includes("shade-chip-D4"));
		assert.ok(html.includes("shade-chip-BL1"));
		assert.ok(html.includes("vita-translucency-STML"));
		assert.ok(!html.includes("<input"), "Оттенки выбираются визуально без текстового ввода");
	});

	it("DentalLabCreateOrderSection сворачивает сетку зубов и заметки по умолчанию, показывает 5 ходовых оттенков и sticky CTA", () => {
		const baseProps = {
			activeMainTab: "new_order",
			patientInput: "Воронова Елена",
			setPatientInput: () => {},
			availablePatients: [],
			selectedTeeth: [16],
			setSelectedTeeth: () => {},
			toggleTooth: () => {},
			selectedMaterialId: "zirconia_multilayer",
			setSelectedMaterialId: () => {},
			selectedShade: "A2",
			setSelectedShade: () => {},
			selectedLab: "Лаборатория",
			setSelectedLab: () => {},
			allLaboratories: ["Лаборатория"],
			customLabs: [],
			setCustomLabs: () => {},
			effectiveDueDate: "2026-12-10",
			setCustomDueDate: () => {},
			isUrgent: false,
			setIsUrgent: () => {},
			notes: "",
			setNotes: () => {},
			teethCount: 1,
			totalLabCostKopecks: 750000,
			totalPatientPriceKopecks: 2400000,
			netClinicRevenueKopecks: 1650000,
			handleCreateOrder: () => {},
			handlePrintA5Blank: () => {},
			handleCourierBlank: () => {},
		};

		const collapsedHtml = renderToStaticMarkup(<DentalLabCreateOrderSection {...baseProps} />);

		// 1. По умолчанию показан чип зубов (сетка 11-48 свёрнута) и спойлер заметок свёрнут
		assert.ok(collapsedHtml.includes('data-testid="lab-teeth-summary-chip"'));
		assert.equal(collapsedHtml.includes('data-testid="tooth-chip-16"'), false);
		assert.equal(collapsedHtml.includes('data-testid="lab-order-extras-content"'), false);

		// 2. Показаны ровно 5 ходовых оттенков, без дубля второго пикера
		for (const shade of ["A1", "A2", "A3", "B1", "BL2"]) {
			assert.ok(collapsedHtml.includes(`data-testid="shade-chip-${shade}"`));
		}
		assert.equal(collapsedHtml.includes('data-testid="shade-chip-C4"'), false);

		// 3. Прибитый sticky-футер с главной CTA
		assert.ok(collapsedHtml.includes('data-testid="lab-create-order-sticky-footer"'));
		assert.ok(collapsedHtml.includes("sticky bottom-0"));
		assert.ok(collapsedHtml.includes('data-testid="submit-lab-order-button"'));
		const submitTag =
			findButtonTags(collapsedHtml).find((tag) => tag.includes('data-testid="submit-lab-order-button"')) ?? "";
		assert.ok(submitTag.length > 0, "Submit lab order button tag must exist");
		assert.equal(hasDisabledAttrOnTag(submitTag), false, "Submit lab order button must not be disabled");

		// 4. Раскрытие сетки зубов по клику «Изменить»
		assert.ok(collapsedHtml.includes('data-testid="toggle-teeth-grid-btn"'));
		const teethExpandedHtml = renderToStaticMarkup(
			<DentalLabCreateOrderSection {...baseProps} initialShowTeethGrid={true} />,
		);
		assert.ok(teethExpandedHtml.includes('data-testid="tooth-chip-16"'));

		// 5. Раскрытие полного селектора оттенков — рендерит ТОЛЬКО VitaShadePicker
		assert.ok(collapsedHtml.includes('data-testid="toggle-full-shade-palette-btn"'));
		const paletteExpandedHtml = renderToStaticMarkup(
			<DentalLabCreateOrderSection {...baseProps} initialShowFullPalette={true} />,
		);
		assert.ok(paletteExpandedHtml.includes('data-testid="vita-shade-picker"'));

		// 6. Раскрытие дополнительных параметров (срок, заметки, финансы)
		assert.ok(collapsedHtml.includes('data-testid="toggle-lab-order-extras-btn"'));
		const extrasExpandedHtml = renderToStaticMarkup(
			<DentalLabCreateOrderSection {...baseProps} initialShowExtras={true} />,
		);
		assert.ok(extrasExpandedHtml.includes('data-testid="lab-order-extras-content"'));
	});

	it("DentalLabRegistryOrderCard рендерит 1 умную кнопку следующего шага по стадии + компактное меню ···", () => {
		const baseOrder = SEED_LAB_ORDERS[0];
		assert.ok(baseOrder);

		const calledStages: Array<{ id: string; stage?: DentalLabStage | undefined }> = [];
		let markInClinicCalled = 0;

		const inProdHtml = renderToStaticMarkup(
			<DentalLabRegistryOrderCard
				ord={{ ...baseOrder, stage: "in_production" }}
				onMarkInClinic={() => {
					markInClinicCalled += 1;
				}}
				onCallPatient={() => {}}
				onPrintOrder={() => {}}
				onAdvanceStage={(id, stage) => calledStages.push({ id, stage })}
			/>,
		);
		assert.ok(inProdHtml.includes("Пришло в клинику"));
		assert.ok(inProdHtml.includes(`order-more-menu-btn-${baseOrder.id}`));
		assert.equal(inProdHtml.includes(`mark-ready-btn-${baseOrder.id}`), false);
		assert.equal(inProdHtml.includes("Следующий этап"), false);
		assert.equal(markInClinicCalled, 0);

		const inClinicHtml = renderToStaticMarkup(
			<DentalLabRegistryOrderCard
				ord={{ ...baseOrder, stage: "in_clinic" }}
				onMarkInClinic={() => {}}
				onCallPatient={() => {}}
				onPrintOrder={() => {}}
				onAdvanceStage={() => {}}
			/>,
		);
		assert.ok(inClinicHtml.includes("На примерку"));

		const fittingHtml = renderToStaticMarkup(
			<DentalLabRegistryOrderCard
				ord={{ ...baseOrder, stage: "fitting_ready" }}
				onMarkInClinic={() => {}}
				onCallPatient={() => {}}
				onPrintOrder={() => {}}
				onAdvanceStage={() => {}}
			/>,
		);
		assert.ok(fittingHtml.includes("Сдать пациенту"));

		const seatedHtml = renderToStaticMarkup(
			<DentalLabRegistryOrderCard
				ord={{ ...baseOrder, stage: "seated" }}
				onMarkInClinic={() => {}}
				onCallPatient={() => {}}
				onPrintOrder={() => {}}
				onAdvanceStage={() => {}}
			/>,
		);
		assert.equal(seatedHtml.includes(`order-next-action-btn-${baseOrder.id}`), false);
		assert.ok(!inProdHtml.includes("2026-11-07"), "Дата срока должна отображаться в RU формате, а не ISO");
		assert.ok(inProdHtml.includes("07.11.2026"), "Дата срока должна форматироваться как ДД.ММ.ГГГГ");

		const headerHtml = renderToStaticMarkup(
			<DentalLabStudioHeader
				currentPatientName="Воронова Е. П."
				effectiveDoctorName="Орлов А. В."
				isInstalled={false}
				targetOrder={null}
				onOpenPassport={() => {}}
				onClose={() => {}}
				activeMainTab="new_order"
				onChangeTab={() => {}}
				feedbackToast={null}
				onDismissToast={() => {}}
			/>,
		);
		const navCloseIdx = headerHtml.indexOf("</nav>");
		const closeBtnIdx = headerHtml.indexOf("lab-modal-close-button");
		assert.ok(navCloseIdx > 0 && closeBtnIdx > navCloseIdx, "Кнопка [X] должна идти в DOM после сегмента вкладок (правый угол)");
	});

	it("LabExchangeCadRevisionsPanel автосохраняет партнёра без кнопки подтверждения и скрывает поля доработки до клика", async () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const orgId = resolveActiveClinicQueryOrgId();
		queryClient.setQueryData(clinicQueryKeys.labExchange.partners(orgId, "active"), {
			partners: [
				{
					id: "11111111-1111-4111-8111-111111111111",
					name: "Лаб 1",
					anonymizePatientFio: true,
					status: "active",
					defaultSlaDays: 5,
				},
				{
					id: "22222222-2222-4222-8222-222222222222",
					name: "Лаб 2",
					anonymizePatientFio: false,
					status: "active",
					defaultSlaDays: 4,
				},
			],
		});
		queryClient.setQueryData(clinicQueryKeys.labExchange.revisions(orgId, "ord-1"), {
			revisions: [],
		});

		try {
			const defaultHtml = renderToStaticMarkup(
				<QueryClientProvider client={queryClient}>
					<LabExchangeCadRevisionsPanel
						orderId="ord-1"
						orderNumber="ЗТЛ-101"
						currentPartnerId="11111111-1111-4111-8111-111111111111"
						onPreviewCadObjectUrl={() => {}}
					/>
				</QueryClientProvider>,
			);

			// 1. Нет кнопки «Назначить партнёра», блок доработки скрыт по умолчанию
			assert.equal(defaultHtml.includes("Назначить партнёра"), false);
			assert.equal(defaultHtml.includes('data-testid="lab-rework-form"'), false);
			assert.ok(defaultHtml.includes('data-testid="lab-exchange-partner-auto-select"'));
			assert.ok(defaultHtml.includes('data-testid="btn-toggle-rework-form"'));

			// 2. Смена партнёра автоматически вызывает мутацию без отдельной кнопки подтверждения
			const assignCalls: Array<{ orderId: string; labPartnerId: string }> = [];
			const sameSkipped = await assignLabPartnerSelection({
				orderId: "ord-1",
				nextPartnerId: "11111111-1111-4111-8111-111111111111",
				currentPartnerId: "11111111-1111-4111-8111-111111111111",
				assignPartner: async (input) => {
					assignCalls.push(input);
					return {};
				},
			});
			assert.equal(sameSkipped, false);
			assert.equal(assignCalls.length, 0);

			const changed = await assignLabPartnerSelection({
				orderId: "ord-1",
				nextPartnerId: "22222222-2222-4222-8222-222222222222",
				currentPartnerId: "11111111-1111-4111-8111-111111111111",
				assignPartner: async (input) => {
					assignCalls.push(input);
					return {};
				},
			});
			assert.equal(changed, true);
			assert.deepEqual(assignCalls, [
				{
					orderId: "ord-1",
					labPartnerId: "22222222-2222-4222-8222-222222222222",
				},
			]);

			// 3. Раскрытая форма «На доработку» рендерит lab-rework-form
			const reworkOpenHtml = renderToStaticMarkup(
				<QueryClientProvider client={queryClient}>
					<LabExchangeCadRevisionsPanel
						orderId="ord-1"
						orderNumber="ЗТЛ-101"
						currentPartnerId="11111111-1111-4111-8111-111111111111"
						onPreviewCadObjectUrl={() => {}}
						initialReworkOpen={true}
					/>
				</QueryClientProvider>,
			);
			assert.ok(reworkOpenHtml.includes('data-testid="lab-rework-form"'));
		} finally {
			queryClient.clear();
		}
	});

	it("LabSettlementActsPanel скрывает нулевые акты 0 ₽ по умолчанию и проводит черновик в оплату за 1 клик", async () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const orgId = resolveActiveClinicQueryOrgId();
		const periodYm = currentPeriodYm();
		const zeroAct = {
			id: "act-zero",
			actNumber: "ZTL-ZERO-1",
			labPartnerId: "11111111-1111-4111-8111-111111111111",
			periodYm,
			status: "draft" as const,
			grossCostKopecks: 0,
			warrantyDeductionKopecks: 0,
			netPayableKopecks: 0,
		};
		const realAct = {
			id: "act-real",
			actNumber: "ZTL-REAL-2",
			labPartnerId: "11111111-1111-4111-8111-111111111111",
			periodYm,
			status: "draft" as const,
			grossCostKopecks: 1500000,
			warrantyDeductionKopecks: 0,
			netPayableKopecks: 1500000,
		};
		queryClient.setQueryData(clinicQueryKeys.labExchange.partners(orgId, undefined), {
			partners: [
				{
					id: "11111111-1111-4111-8111-111111111111",
					name: "CAD Центр",
					anonymizePatientFio: true,
					status: "active",
					defaultSlaDays: 5,
				},
			],
		});
		queryClient.setQueryData(
			clinicQueryKeys.labExchange.acts(orgId, {
				labPartnerId: undefined,
				periodYm,
				status: "all",
			}),
			{ acts: [zeroAct, realAct] },
		);

		try {
			assert.deepEqual(
				filterVisibleSettlementActs([zeroAct, realAct], false).map((a) => a.id),
				["act-real"],
			);
			assert.deepEqual(
				filterVisibleSettlementActs([zeroAct, realAct], true).map((a) => a.id),
				["act-zero", "act-real"],
			);

			const defaultHtml = renderToStaticMarkup(
				<QueryClientProvider client={queryClient}>
					<LabSettlementActsPanel />
				</QueryClientProvider>,
			);

			assert.ok(defaultHtml.includes("ZTL-REAL-2"));
			assert.ok(defaultHtml.includes("CAD Центр"), "Название лаборатории должно отображаться в карточке сверки");
			assert.equal(defaultHtml.includes("ZTL-ZERO-1"), false, "Нулевой акт 0 ₽ скрыт по умолчанию");
			assert.ok(defaultHtml.includes('data-testid="toggle-zero-acts-btn"'));
			assert.ok(defaultHtml.includes('data-testid="btn-generate-lab-act"'));
			assert.ok(
				defaultHtml.includes("bg-[var(--primary)]"),
				"Кнопка «Сформировать акт» должна быть Primary CTA (#0d9488)",
			);
			assert.ok(defaultHtml.includes('data-testid="btn-quick-pay-act-act-real"'));

			// Быстрая оплата черновика последовательно вызывает approve -> reconcile-payment
			const steps: Array<{ step: string; actId: string; txId?: string }> = [];
			await executeQuickPayLabAct({
				row: realAct,
				approveAct: async ({ actId }) => {
					steps.push({ step: "approve", actId });
					return {};
				},
				reconcileAct: async ({ actId, bankStatementTxId }) => {
					steps.push({ step: "reconcile-payment", actId, txId: bankStatementTxId });
					return {};
				},
				generateTxId: () => "01950000-0000-7000-8000-000000000001",
			});
			assert.deepEqual(steps, [
				{ step: "approve", actId: "act-real" },
				{ step: "reconcile-payment", actId: "act-real", txId: "01950000-0000-7000-8000-000000000001" },
			]);

			// Включение переключателя показывает пустой акт 0 ₽
			const allVisibleHtml = renderToStaticMarkup(
				<QueryClientProvider client={queryClient}>
					<LabSettlementActsPanel initialShowZeroActs={true} />
				</QueryClientProvider>,
			);
			assert.ok(allVisibleHtml.includes("ZTL-ZERO-1"));
		} finally {
			queryClient.clear();
		}
	});

	it("AppointmentProcedureBadge рендерит 0px бейджа без наряда и точные SLA-статусы (Коронка в клинике / В работе / Задержка < 24ч)", () => {
		const noOrderHtml = renderToStaticMarkup(
			<AppointmentProcedureBadge
				appointment={BASE_APPT}
				procedureLabel="Консультация"
				teethList={[]}
				docTheme={null}
				durationMin={30}
				labStatusInfo={null}
				labSlaAlert={null}
			/>,
		);
		assert.ok(!noOrderHtml.includes("appointment-lab-badge-"));

		const readyInfo: AppointmentLabStatusInfo = {
			state: "ready_in_clinic",
			labelRu: "В клинике",
			shortLabelRu: "В клинике",
			isOverdue: false,
			daysOverdue: 0,
			badgeClass: "bg-emerald-500/15 text-emerald-700 border-emerald-500/35",
			orderId: "ord-1",
			orderNumber: "ЗТЛ-101",
			workTypeRu: "Коронка ZrO2",
		};
		const readyHtml = renderToStaticMarkup(
			<AppointmentProcedureBadge
				appointment={BASE_APPT}
				procedureLabel="Фиксация"
				teethList={["16"]}
				docTheme={null}
				durationMin={45}
				labStatusInfo={readyInfo}
			/>,
		);
		assert.ok(readyHtml.includes("Коронка в клинике"));

		const inLabInfo: AppointmentLabStatusInfo = {
			...readyInfo,
			state: "in_lab",
			labelRu: "В работе",
			shortLabelRu: "В работе",
			badgeClass: "bg-amber-500/15 text-amber-800 border-amber-500/35",
		};
		const inLabHtml = renderToStaticMarkup(
			<AppointmentProcedureBadge
				appointment={BASE_APPT}
				procedureLabel="Фиксация"
				teethList={["16"]}
				docTheme={null}
				durationMin={45}
				labStatusInfo={inLabInfo}
			/>,
		);
		assert.ok(inLabHtml.includes("В работе (ЗТЛ)"));

		const slaAlert: LabSlaAlertDto = {
			labOrderId: "ord-1",
			orderNumber: "ЗТЛ-101",
			labPartnerId: "lab-1",
			labPartnerName: "CAD Центр",
			appointmentId: BASE_APPT.id,
			appointmentStartsAt: BASE_APPT.startsAt,
			hoursUntilAppointment: 5,
			orderStatus: "in_progress",
			toothFdi: "16",
			severity: "critical",
			title: "Срочный контроль ЗТЛ",
			message: "До приёма 5 ч, заказ ещё в лаборатории",
		};
		const alertHtml = renderToStaticMarkup(
			<AppointmentProcedureBadge
				appointment={BASE_APPT}
				procedureLabel="Фиксация"
				teethList={["16"]}
				docTheme={null}
				durationMin={45}
				labStatusInfo={inLabInfo}
				labSlaAlert={slaAlert}
			/>,
		);
		assert.ok(alertHtml.includes("Задержка ЗТЛ (&lt; 24ч)") || alertHtml.includes("Задержка ЗТЛ (< 24ч)"));
		assert.ok(alertHtml.includes("bg-[var(--bad-bg)]"));

		const overdueInfo: AppointmentLabStatusInfo = {
			...inLabInfo,
			isOverdue: true,
			daysOverdue: 1,
			badgeClass: "bg-rose-500/15 text-rose-700 border-rose-500/40",
		};
		const desktopOverdueHtml = renderToStaticMarkup(
			<AppointmentProcedureBadge
				appointment={BASE_APPT}
				procedureLabel="Фиксация коронки ZrO2 (16)"
				teethList={["16"]}
				docTheme={null}
				durationMin={45}
				labStatusInfo={overdueInfo}
			/>,
		);
		const overduePatient: Patient = {
			id: BASE_APPT.patientId ?? "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
			organizationId: BASE_APPT.organizationId,
			fullName: "Воронова Елена Павловна",
			phone: "+79164421890",
			birthDate: "1989-05-14",
			balanceKopecks: 0,
			allergies: null,
			notes: null,
		};
		const mobileOverdueHtml = renderToStaticMarkup(
			<QueryClientProvider client={new QueryClient()}>
				<ScheduleMobileTimelineRow
					item={{
						type: "appointment",
						appointment: BASE_APPT,
						startsAtLocal: "09:30",
						endsAtLocal: "10:15",
					}}
					effectiveDateKey="2026-12-07"
					selectedDoctorId={null}
					selectedChairId={null}
					dashboard={{
						patients: [overduePatient],
						labOrders: [
							{
								id: "ord-1",
								orderNumber: "ЗТЛ-101",
								appointmentId: BASE_APPT.id,
								patientId: BASE_APPT.patientId,
								status: "in_progress",
								dueDate: "2026-12-06",
								toothFdi: "16",
								workType: "Коронка ZrO2",
							},
						],
						clinicSettings: { staff: [], chairs: [] },
					}}
					patientName={() => "Воронова Елена Павловна"}
					appointmentLabels={{
						planned: "Запланирован",
						confirmed: "Подтверждён",
						in_clinic: "В клинике",
						in_treatment: "На приёме",
						completed: "Завершён",
						cancelled: "Отменён",
						no_show: "Неявка",
					}}
					onSelectMobileAppt={() => {}}
				/>
			</QueryClientProvider>,
		);
		const badgeDisplay = resolveScheduleLabBadgeDisplay(overdueInfo, null);
		assert.equal(badgeDisplay?.label, "Задержка ЗТЛ: +1 дн");
		assert.ok(desktopOverdueHtml.includes("Задержка ЗТЛ: +1 дн"));
		assert.ok(mobileOverdueHtml.includes("Задержка ЗТЛ: +1 дн"), "Мобильная карточка должна показывать тот же статус просрочки ЗТЛ, что и десктоп");
	});

	it("Портал техника обезличивает ФИО пациента по 152-ФЗ и не выводит полное ФИО", () => {
		assert.equal(maskFioForTechnician152Fz("Воронова Елена Павловна"), "Воронова Е. П.");
		assert.equal(maskFioForTechnician152Fz("Воронова Е. П."), "Воронова Е. П.");

		const portalHtml = renderToStaticMarkup(
			<GuestLabPortalHeader
				order={{
					id: "019a0000-0000-7000-8000-000000000001",
					orderNumber: "ЗТЛ-2612-01",
					patientInitials: maskFioForTechnician152Fz("Воронова Елена Павловна"),
					patientFullName: maskFioForTechnician152Fz("Воронова Елена Павловна"),
					toothFdi: "16",
					material: "zirconia_multilayer",
					colorVita: "A2",
					status: "in_progress",
				}}
			/>,
		);
		assert.ok(portalHtml.includes("Воронова Е. П."));
		assert.ok(!portalHtml.includes("Воронова Елена Павловна"), "На портале техника запрещено выводить полное ФИО");
		assert.ok(portalHtml.includes("Данные пациента обезличены"));
		assert.ok(portalHtml.includes("Наряд ЗТЛ-2612-01"));
		assert.ok(!portalHtml.includes("152-ФЗ"), "В UI запрещён шифр 152-ФЗ");
	});

	it("toDentalLabOrderData корректно парсит реальный ответ PG18 из GET /api/lab/orders со строковыми priceRub и null-полями", () => {
		const realApiRow = {
			id: "019a0000-0000-7000-8000-000000000001",
			orderNumber: "ЗТЛ-2612-01",
			patientId: "019a0000-0000-7000-8000-000000000002",
			patientName: "Воронова Елена Павловна",
			treatmentPlanId: null,
			appointmentId: "019a0000-0000-7000-8000-000000000003",
			doctorId: "019a0000-0000-7000-8000-000000000004",
			doctorName: "Орлов Алексей",
			laboratoryName: "Цифровой CAD/CAM Центр",
			secureToken: "tok-abc",
			toothFdi: "16",
			material: "Коронка ZrO2",
			colorVita: "A2",
			status: "in_progress",
			stage: "in_production",
			dueDate: "2026-12-10",
			clinicalNotes: null,
			labComments: null,
			attachedImageUrl: null,
			priceKopecks: 1850000,
			labCostKopecks: 750000,
			isWarranty: false,
			parentLabOrderId: null,
			warrantyLiabilityType: null,
			remakeReason: null,
			fittingAppointmentId: null,
			laboratoryId: null,
			paidFromCashOperationId: null,
			isLockedInstalled: false,
			createdAt: "2026-12-06T12:00:00.000Z",
			updatedAt: "2026-12-06T12:00:00.000Z",
			priceRub: "18500.00",
			labCostRub: "7500.00",
		};
		const parsed = toDentalLabOrderData(realApiRow);
		assert.ok(parsed !== null, "Реальный ответ БД не должен отбрасываться схемой");
		assert.equal(parsed.orderNumber, "ЗТЛ-2612-01");
		assert.equal(parsed.labName, "Цифровой CAD/CAM Центр");
		assert.equal(parsed.priceRub, 18500);
		assert.equal(parsed.labCostRub, 7500);
	});
});
