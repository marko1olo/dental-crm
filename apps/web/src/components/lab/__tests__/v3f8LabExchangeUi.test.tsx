/**
 * v3f8LabExchangeUi.test.tsx — Поведенческие тесты цифровой биржи и студии ЗТЛ.
 */

import assert from "node:assert/strict";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, it } from "vitest";
import type { Appointment, AppointmentLabStatusInfo, LabSlaAlertDto, Patient } from "@dental/shared";
import { scrubStlHeader } from "../cad/stlHeaderScrubber.js";
import { VitaShadePicker } from "../VitaShadePicker.js";
import { AppointmentProcedureBadge, resolveScheduleLabBadgeDisplay } from "../../schedule/appointmentCardModules/AppointmentProcedureBadge.js";
import { ScheduleMobileTimelineRow } from "../../schedule/mobile/ScheduleMobileTimelineRow.js";
import { DentalLabCreateOrderSection } from "../DentalLabCreateOrderSection.js";
import { DentalLabStudioHeader } from "../studio/DentalLabStudioHeader.js";
import { DentalLabRegistryOrderCard } from "../ordersView/DentalLabRegistryOrderCard.js";
import { LabExchangeCadRevisionsPanel } from "../LabExchangeCadRevisionsPanel.js";
import { LabSettlementActsPanel } from "../LabSettlementActsPanel.js";
import { GuestLabPortalHeader } from "../guestPortal/GuestLabPortalHeader.js";
import { maskFioForTechnician152Fz } from "../guestPortal/useGuestLabPortalState.js";
import { toDentalLabOrderData } from "../ordersView/hooks/useLabOrdersData.js";
import { SEED_LAB_ORDERS, type DentalLabStage } from "../dentalLabCatalogData.js";
import {
	clickNode,
	findNodeByTestId,
	setupMockDom,
	type MockDomNode,
} from "./helpers/dentalLabTestDomHelper.js";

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

function collectNodeText(node: MockDomNode | null): string {
	if (!node) return "";
	const own = node.textContent ?? "";
	const kids = Array.isArray(node.children)
		? node.children.map((c) => collectNodeText(c)).join("")
		: "";
	return own + kids;
}

function findButtonByText(root: MockDomNode, textPart: string): MockDomNode | null {
	if (root.tagName === "BUTTON" && collectNodeText(root).includes(textPart)) {
		return root;
	}
	for (const child of root.children ?? []) {
		const hit = findButtonByText(child, textPart);
		if (hit) return hit;
	}
	return null;
}

function findOptionByText(root: MockDomNode, textPart: string): MockDomNode | null {
	if (
		typeof root.getAttribute === "function" &&
		root.getAttribute("role") === "option" &&
		collectNodeText(root).includes(textPart)
	) {
		return root;
	}
	for (const child of root.children ?? []) {
		const hit = findOptionByText(child, textPart);
		if (hit) return hit;
	}
	return null;
}

function attachDomQueryMethods(doc: ReturnType<typeof setupMockDom>["doc"]) {
	const origCreateElement = doc.createElement;
	const patchNode = (node: MockDomNode): MockDomNode => {
		const mutNode = node as MockDomNode & {
			closest?: (selector: string) => MockDomNode | null;
			contains?: (other: unknown) => boolean;
			scrollIntoView?: () => void;
		};
		mutNode.closest = (selector: string) => {
			if (
				selector.includes("role='dialog'") &&
				typeof mutNode.getAttribute === "function" &&
				mutNode.getAttribute("role") === "dialog"
			) {
				return mutNode;
			}
			return mutNode.parentNode ? (mutNode.parentNode as typeof mutNode).closest?.(selector) ?? null : null;
		};
		mutNode.getBoundingClientRect = () => ({
			top: 100,
			left: 100,
			right: 320,
			bottom: 136,
			width: 220,
			height: 36,
		});
		mutNode.contains = (other: unknown) => {
			if (other === mutNode) return true;
			return (mutNode.children ?? []).some((c) => (c as typeof mutNode).contains?.(other));
		};
		mutNode.scrollIntoView = () => {};
		return mutNode;
	};
	patchNode(doc.documentElement);
	patchNode(doc.body);
	doc.createElement = (tag?: string) => patchNode(origCreateElement(tag));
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

	it("DentalLabCreateOrderSection сворачивает сетку зубов и заметки по умолчанию, показывает 5 ходовых оттенков и sticky CTA", async () => {
		const { doc } = setupMockDom();
		const root: Root = createRoot(doc.body as unknown as HTMLElement);

		try {
			await act(async () => {
				root.render(
					<DentalLabCreateOrderSection
						activeMainTab="new_order"
						patientInput="Воронова Елена"
						setPatientInput={() => {}}
						availablePatients={[]}
						selectedTeeth={[16]}
						setSelectedTeeth={() => {}}
						toggleTooth={() => {}}
						selectedMaterialId="zirconia_multilayer"
						setSelectedMaterialId={() => {}}
						selectedShade="A2"
						setSelectedShade={() => {}}
						selectedLab="Лаборатория"
						setSelectedLab={() => {}}
						allLaboratories={["Лаборатория"]}
						customLabs={[]}
						setCustomLabs={() => {}}
						effectiveDueDate="2026-12-10"
						setCustomDueDate={() => {}}
						isUrgent={false}
						setIsUrgent={() => {}}
						notes=""
						setNotes={() => {}}
						teethCount={1}
						totalLabCostKopecks={750000}
						totalPatientPriceKopecks={2400000}
						netClinicRevenueKopecks={1650000}
						handleCreateOrder={() => {}}
						handlePrintA5Blank={() => {}}
						handleCourierBlank={() => {}}
					/>,
				);
			});

			// 1. По умолчанию показан чип зубов (сетка 11-48 свёрнута) и спойлер заметок свёрнут
			assert.ok(findNodeByTestId(doc.body, "lab-teeth-summary-chip") !== null);
			assert.equal(findNodeByTestId(doc.body, "tooth-chip-16"), null);
			assert.equal(findNodeByTestId(doc.body, "lab-order-extras-content"), null);

			// 2. Показаны ровно 5 ходовых оттенков, без дубля второго пикера
			for (const shade of ["A1", "A2", "A3", "B1", "BL2"]) {
				assert.ok(findNodeByTestId(doc.body, `shade-chip-${shade}`) !== null);
			}
			assert.equal(findNodeByTestId(doc.body, "shade-chip-C4"), null);

			// 3. Прибитый sticky-футер с главной CTA
			const stickyFooter = findNodeByTestId(doc.body, "lab-create-order-sticky-footer");
			assert.ok(stickyFooter !== null);
			assert.ok((stickyFooter.getAttribute("class") ?? "").includes("sticky bottom-0"));
			const submitBtn = findNodeByTestId(doc.body, "submit-lab-order-button");
			assert.ok(submitBtn !== null);
			assert.equal(submitBtn.getAttribute("disabled"), null);

			// 4. Раскрытие сетки зубов по клику «Изменить»
			const toggleTeethBtn = findNodeByTestId(doc.body, "toggle-teeth-grid-btn");
			assert.ok(toggleTeethBtn !== null);
			await clickNode(toggleTeethBtn);
			assert.ok(findNodeByTestId(doc.body, "tooth-chip-16") !== null);

			// 5. Раскрытие полного селектора оттенков — рендерит ТОЛЬКО VitaShadePicker
			const toggleShadeBtn = findNodeByTestId(doc.body, "toggle-full-shade-palette-btn");
			assert.ok(toggleShadeBtn !== null);
			await clickNode(toggleShadeBtn);
			assert.ok(findNodeByTestId(doc.body, "vita-shade-picker") !== null);

			// 6. Раскрытие дополнительных параметров (срок, заметки, финансы)
			const toggleExtrasBtn = findNodeByTestId(doc.body, "toggle-lab-order-extras-btn");
			assert.ok(toggleExtrasBtn !== null);
			await clickNode(toggleExtrasBtn);
			assert.ok(findNodeByTestId(doc.body, "lab-order-extras-content") !== null);
		} finally {
			await act(async () => {
				root.unmount();
			});
		}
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
		const { doc } = setupMockDom();
		attachDomQueryMethods(doc);
		const root: Root = createRoot(doc.body as unknown as HTMLElement);
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const prevFetch = globalThis.fetch;
		const requests: Array<{ url: string; method: string; body?: string }> = [];

		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			requests.push({
				url,
				method,
				...(typeof init?.body === "string" ? { body: init.body } : {}),
			});
			if (url.includes("/api/lab-exchange/partners")) {
				return new Response(
					JSON.stringify({
						data: {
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
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/assign")) {
				return new Response(
					JSON.stringify({
						data: {
							orderId: "ord-1",
							labPartnerId: "22222222-2222-4222-8222-222222222222",
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ data: { revisions: [] } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		try {
			await act(async () => {
				root.render(
					<QueryClientProvider client={queryClient}>
						<LabExchangeCadRevisionsPanel
							orderId="ord-1"
							orderNumber="ЗТЛ-101"
							currentPartnerId="11111111-1111-4111-8111-111111111111"
							onPreviewCadObjectUrl={() => {}}
						/>
					</QueryClientProvider>,
				);
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, 30));
			});

			// 1. Нет кнопки «Назначить партнёра», блок доработки скрыт по умолчанию
			assert.equal(findButtonByText(doc.body, "Назначить партнёра"), null);
			assert.equal(findNodeByTestId(doc.body, "lab-rework-form"), null);

			// 2. Смена партнёра в DenteSelect автоматически вызывает PATCH .../assign
			const selectTrigger = findNodeByTestId(doc.body, "lab-exchange-partner-auto-select");
			assert.ok(selectTrigger !== null);
			await clickNode(selectTrigger);
			const secondPartnerOption = findOptionByText(doc.body, "Лаб 2");
			assert.ok(secondPartnerOption !== null, "Вторая лаборатория должна быть в выпадающем списке");
			await clickNode(secondPartnerOption);
			await act(async () => {
				await new Promise((r) => setTimeout(r, 30));
			});
			assert.ok(
				requests.some(
					(r) =>
						r.method === "PATCH" &&
						r.url.includes("/api/lab-exchange/orders/ord-1/assign") &&
						(r.body ?? "").includes("22222222-2222-4222-8222-222222222222"),
				),
				"Смена партнёра должна автоматически сохраняться без отдельной кнопки подтверждения",
			);

			// 3. Клик по «На доработку» открывает форму комментария/причины
			const reworkToggle = findNodeByTestId(doc.body, "btn-toggle-rework-form");
			assert.ok(reworkToggle !== null);
			await clickNode(reworkToggle);
			assert.ok(findNodeByTestId(doc.body, "lab-rework-form") !== null);
		} finally {
			globalThis.fetch = prevFetch;
			queryClient.clear();
			await act(async () => {
				root.unmount();
			});
		}
	});

	it("LabSettlementActsPanel скрывает нулевые акты 0 ₽ по умолчанию и проводит черновик в оплату за 1 клик", async () => {
		const { doc } = setupMockDom();
		const root: Root = createRoot(doc.body as unknown as HTMLElement);
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const prevFetch = globalThis.fetch;
		const calls: Array<{ url: string; method: string }> = [];

		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			calls.push({ url, method });
			if (url.includes("/api/lab-exchange/partners")) {
				return new Response(
					JSON.stringify({
						data: {
							partners: [
								{
									id: "11111111-1111-4111-8111-111111111111",
									name: "CAD Центр",
									anonymizePatientFio: true,
									status: "active",
									defaultSlaDays: 5,
								},
							],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/lab-exchange/acts") && method === "GET") {
				return new Response(
					JSON.stringify({
						data: {
							acts: [
								{
									id: "act-zero",
									actNumber: "ZTL-ZERO-1",
									labPartnerId: "11111111-1111-4111-8111-111111111111",
									periodYm: "2026-12",
									status: "draft",
									grossCostKopecks: 0,
									warrantyDeductionKopecks: 0,
									netPayableKopecks: 0,
								},
								{
									id: "act-real",
									actNumber: "ZTL-REAL-2",
									labPartnerId: "11111111-1111-4111-8111-111111111111",
									periodYm: "2026-12",
									status: "draft",
									grossCostKopecks: 1500000,
									warrantyDeductionKopecks: 0,
									netPayableKopecks: 1500000,
								},
							],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/approve") || url.includes("/reconcile-payment")) {
				return new Response(
					JSON.stringify({
						data: {
							act: {
								id: "act-real",
								actNumber: "ZTL-REAL-2",
								labPartnerId: "11111111-1111-4111-8111-111111111111",
								periodYm: "2026-12",
								status: url.includes("/reconcile-payment") ? "paid" : "approved",
								grossCostKopecks: 1500000,
								warrantyDeductionKopecks: 0,
								netPayableKopecks: 1500000,
							},
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ data: {} }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		try {
			await act(async () => {
				root.render(
					<QueryClientProvider client={queryClient}>
						<LabSettlementActsPanel />
					</QueryClientProvider>,
				);
			});
			await act(async () => {
				await new Promise((r) => setTimeout(r, 30));
			});

			const text = collectNodeText(doc.body);
			assert.ok(text.includes("ZTL-REAL-2"));
			assert.ok(text.includes("CAD Центр"), "Название лаборатории должно отображаться в карточке сверки");
			assert.equal(text.includes("ZTL-ZERO-1"), false, "Нулевой акт 0 ₽ скрыт по умолчанию");
			assert.ok(findNodeByTestId(doc.body, "toggle-zero-acts-btn") !== null);

			const generateActBtn = findNodeByTestId(doc.body, "btn-generate-lab-act");
			assert.ok(generateActBtn !== null);
			assert.ok(
				(generateActBtn.getAttribute("class") ?? "").includes("bg-[var(--primary)]"),
				"Кнопка «Сформировать акт» должна быть Primary CTA (#0d9488)",
			);

			// Клик по одной кнопке «Провести оплату» должен последовательно вызвать approve + reconcile-payment
			const payBtn = findNodeByTestId(doc.body, "btn-quick-pay-act-act-real");
			assert.ok(payBtn !== null);
			await clickNode(payBtn);
			await act(async () => {
				await new Promise((r) => setTimeout(r, 40));
			});

			const approveIdx = calls.findIndex((c) => c.url.includes("/acts/act-real/approve"));
			const reconcileIdx = calls.findIndex((c) => c.url.includes("/acts/act-real/reconcile-payment"));
			assert.ok(approveIdx >= 0, "Должен быть вызван /approve");
			assert.ok(reconcileIdx > approveIdx, "После /approve сразу должен вызываться /reconcile-payment");

			// Клик по переключателю показывает пустой акт 0 ₽
			const toggleZeroBtn = findNodeByTestId(doc.body, "toggle-zero-acts-btn");
			assert.ok(toggleZeroBtn !== null);
			await clickNode(toggleZeroBtn);
			assert.ok(collectNodeText(doc.body).includes("ZTL-ZERO-1"));
		} finally {
			globalThis.fetch = prevFetch;
			queryClient.clear();
			await act(async () => {
				root.unmount();
			});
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
		assert.ok(alertHtml.includes("bg-rose-500/15"));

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
