/**
 * batch20BundlesQuickBookingUuidv76G.test.tsx
 *
 * Verifies Batch 20 invariants via real SSR renders and pure SUT calls (zero source-grep, zero mocks on SUT):
 * 1. `tab-clinical-bundles` is visible on mobile (no `hidden md:block` / `max-md:hidden`, `max-md:min-h-[44px]`).
 * 2. `stripBundleTitlePrefix` / `formatBundleAddedNotice`, `CBCT_CLINICAL_BUNDLES`, `CLINICAL_BUNDLES`,
 *    and `StudioClinicalBundlesTab` never emit `Пакет «Пакет: ...»`, `Estelite`, `под ключ`, or broken grammar.
 * 3. `OmnichannelOperatorDeskView` wires live store `dashboard` (doctors/chairs) into `QuickBookingDrawer`.
 * 4. `actionConfirmDiff.humanizeArg` produces distinct trailing entropy codes for two UUIDv7 IDs in the same ms.
 * 5. `WhatsappChannelPanel` directs empty/local webhook configuration to «Параметры каналов».
 * 6. `shortDicomSeriesCode` and `DicomSeriesLabPanel` preserve full unique DICOM series UIDs with `title` (no `.slice(0, 18) + "..."`).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DicomSeriesPreviewGroup, DicomSeriesPreviewResponse } from "@dental/shared";
import { TreatmentPlanStudioModal } from "../TreatmentPlanStudioModal";
import {
	CBCT_CLINICAL_BUNDLES,
	CLINICAL_BUNDLES,
	formatBundleAddedNotice,
	stripBundleTitlePrefix,
} from "../bundlesEngine";
import { StudioClinicalBundlesTab } from "../studioTabs/StudioClinicalBundlesTab";
import { OmnichannelOperatorDeskView } from "../../chat/operatorDesk/OmnichannelOperatorDeskView";
import type { InboxConversation } from "../../chat/operatorDesk/types";
import type { UseOmnichannelOperatorDeskReturn } from "../../chat/operatorDesk/useOmnichannelOperatorDesk";
import { humanizeArg } from "../../copilot/actionConfirm/actionConfirmDiff";
import { WhatsappChannelPanel } from "../../../features/settings-onboarding/sections/integrations/WhatsappChannelPanel";
import { shortDicomSeriesCode } from "../../settings/helpers/dicomLabels";
import { DicomSeriesLabPanel } from "../../settings/sources/dicomCapability/DicomSeriesLabPanel";
import { useAppStore } from "../../../store/appStore";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";
import { createTestDashboard } from "../../schedule/__tests__/scheduleTestFixtures";

const noop = () => {};
const asyncNoop = async () => {};
const asyncFalse = async () => false;

function buildTestQueryClient(): QueryClient {
	return new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
}

function buildDicomSeriesFixture(id: string, seriesInstanceUid: string): DicomSeriesPreviewGroup {
	return {
		id,
		patientId: null,
		patientName: "Пациент Тестовый",
		kind: "cbct",
		modality: "CT",
		studyInstanceUid: "1.2.840.113619.2.55.3.900001",
		seriesInstanceUid,
		studyDescription: null,
		seriesDescription: null,
		imageRows: 512,
		imageColumns: 512,
		bitsAllocated: 16,
		samplesPerPixel: 1,
		estimatedPixelBytes: 524288,
		capturedAt: null,
		sourceKind: "dicom_file",
		sourceName: "test-source",
		status: "ready",
		warnings: [],
		fileCount: 240,
		firstFilePath: null,
		recommendedViewer: "cbct_mpr",
		mprReadiness: {
			warnings: [],
			volumeCandidate: true,
			canOpenMpr: true,
			canBuildPanoramic: true,
			recommendedLayout: "mpr_3up",
			minSliceCount: 64,
			projections: ["axial", "coronal", "sagittal"],
			tools: ["mpr_3up"],
			nextAction: "Открыть просмотр",
			resourcePolicy: {
				requiredTier: "standard",
				loadStrategy: "mpr_downsampled",
				estimatedMemoryMb: 256,
				maxClientSlices: 240,
				thumbnailFirst: true,
				downsampleRecommended: true,
				cacheMode: "bounded_disk",
				safetyCaps: [],
				nextAction: "Готово",
			},
			blockers: [],
		},
	};
}

function buildDeskStub(activeConv: InboxConversation): UseOmnichannelOperatorDeskReturn {
	return {
		conversations: [activeConv],
		setConversations: noop,
		isLoadingList: false,
		inboxError: null,
		unlinkedCount: 0,
		selectedKey: activeConv.key,
		setSelectedKey: noop,
		activeConv,
		filteredConversations: [activeConv],
		channelFilter: "all",
		setChannelFilter: noop,
		statusFilter: "all",
		setStatusFilter: noop,
		searchQuery: "",
		setSearchQuery: noop,
		messages: [],
		isLoadingMessages: false,
		inputText: "",
		setInputText: noop,
		isSending: false,
		operatorName: "Администратор",
		setOperatorName: noop,
		isMobileThreadOpen: true,
		setIsMobileThreadOpen: noop,
		messagesEndRef: { current: null },
		isQuickBookingOpen: true,
		setIsQuickBookingOpen: noop,
		bookingDate: "2026-12-30",
		bookingTime: "11:00",
		bookingReason: "Консультация",
		bookingDoctorId: "doc-omnichannel-1",
		bookingSendConfirmation: false,
		setBookingDate: noop,
		setBookingTime: noop,
		setBookingReason: noop,
		setBookingDoctorId: noop,
		setBookingSendConfirmation: noop,
		isBookingSubmitting: false,
		doctorsList: [{ id: "doc-omnichannel-1", fullName: "Белова Анна Сергеевна" }],
		isLinkPatientModalOpen: false,
		setIsLinkPatientModalOpen: noop,
		newPatientFullName: "",
		setNewPatientFullName: noop,
		newPatientPhone: "",
		setNewPatientPhone: noop,
		isLinkingSubmitting: false,
		fetchConversations: asyncNoop,
		fetchMessages: asyncNoop,
		handleTakeover: asyncNoop,
		handleRelease: asyncNoop,
		handleSendMessage: asyncNoop,
		handleQuickBookingSubmit: async () => {},
		handleLinkExistingPatient: asyncFalse,
		handleLinkPatientSubmit: async () => {},
		handleOpenQuickBooking: noop,
		handleOpenLinkPatient: noop,
	};
}

describe("Batch 20 — mobile bundles, copy, QuickBooking wiring, UUIDv7 short codes, WA hint, DICOM UID", () => {
	const previousDashboard = useAppStore.getState().dashboard;

	afterEach(() => {
		useAppStore.getState().setDashboard(previousDashboard);
	});

	it("1. renders tab-clinical-bundles visible on mobile in both express and expert modes", () => {
		for (const depthMode of ["express", "expert"] as const) {
			const html = renderToStaticMarkup(
				React.createElement(TreatmentPlanStudioModal, {
					isOpen: true,
					onClose: noop,
					patientId: "01948c7a-9b10-7000-8000-0000000000aa",
					patientName: "Тестова Анна",
					initialDepthMode: depthMode,
				}),
			);

			const tabMatch = html.match(/<button[^>]*data-testid="tab-clinical-bundles"[^>]*>[\s\S]*?<\/button>/);
			assert.ok(tabMatch, `tab-clinical-bundles button must render in ${depthMode} mode`);
			const buttonHtml = tabMatch[0];
			const classMatch = buttonHtml.match(/class="([^"]*)"/);
			const classValue = classMatch?.[1] ?? "";

			assert.equal(/\bhidden\b/.test(classValue), false, `tab-clinical-bundles must not carry hidden in ${depthMode}`);
			assert.equal(/max-md:hidden|sm:hidden/.test(classValue), false, `tab-clinical-bundles must stay visible at 390px in ${depthMode}`);
			assert.equal(/\bdisabled(?:=|[\s>])/.test(buttonHtml), false, `tab-clinical-bundles must not be disabled in ${depthMode}`);
			assert.ok(classValue.includes("whitespace-nowrap"), `tab-clinical-bundles must not wrap to 2 lines in ${depthMode}`);
			assert.ok(classValue.includes("shrink-0"), `tab-clinical-bundles must not collapse in ${depthMode}`);
			assert.ok(classValue.includes("max-md:min-h-[44px]"), `tab-clinical-bundles must preserve >=44px mobile touch height`);
			assert.ok(buttonHtml.includes("Пакеты"), `tab-clinical-bundles label must be visible`);
			assert.equal(buttonHtml.includes("..."), false, `tab-clinical-bundles must not truncate with ellipsis`);
		}

		const expertHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanStudioModal, {
				isOpen: true,
				onClose: noop,
				patientId: "01948c7a-9b10-7000-8000-0000000000aa",
				patientName: "Тестова Анна",
				initialDepthMode: "expert",
			}),
		);
		assert.ok(expertHtml.includes("overflow-x-auto"), "Expert tabs strip must allow horizontal scrolling");
		assert.ok(expertHtml.includes("scroll-px-3"), "Expert tabs strip must keep edge padding when scrolling active tab into view");
		assert.ok(expertHtml.includes("w-max min-w-full"), "Expert tabs strip must preserve intrinsic width without squeezing labels");
	});

	it("2. strips repeated 'Пакет:' prefixes, avoids 'Пакет «Пакет:', bans Estelite and broken grammar", () => {
		assert.equal(stripBundleTitlePrefix("Пакет: Кариес"), "Кариес");
		assert.equal(stripBundleTitlePrefix("  пакет : Пакет: Синус-лифтинг  "), "Синус-лифтинг");
		assert.equal(stripBundleTitlePrefix("Лечение кариеса"), "Лечение кариеса");
		assert.equal(stripBundleTitlePrefix("Пакет:   "), "");

		assert.equal(
			formatBundleAddedNotice("Пакет: Кариес"),
			"Пакет «Кариес» добавлен в план лечения.",
		);
		assert.equal(
			formatBundleAddedNotice("Пакет: Пакет: Открытый синус-лифтинг"),
			"Пакет «Открытый синус-лифтинг» добавлен в план лечения.",
		);
		assert.equal(
			formatBundleAddedNotice("Пакет:   "),
			"Пакет добавлен в план лечения.",
		);

		const allBundles = [...CLINICAL_BUNDLES, ...CBCT_CLINICAL_BUNDLES];
		assert.ok(allBundles.length >= 13);
		for (const bundle of allBundles) {
			assert.equal(/^Пакет\s*:/i.test(bundle.title), false, `${bundle.id} title must not start with 'Пакет:'`);
			assert.equal(bundle.title.toLowerCase().includes("под ключ"), false, `${bundle.id} title must not use cliché 'под ключ'`);
			assert.equal(formatBundleAddedNotice(bundle.title).includes("Пакет «Пакет:"), false, `${bundle.id} toast must not double-prefix`);
			assert.equal(bundle.title.toLowerCase().includes("estelite"), false, `${bundle.id} title must not contain Estelite`);
			assert.equal(bundle.description.toLowerCase().includes("estelite"), false, `${bundle.id} description must not contain Estelite`);
			assert.equal(
				bundle.description.toLowerCase().includes("реставрация светоотверждаемый нанокомпозит"),
				false,
				`${bundle.id} description must use correct Russian case`,
			);
			for (const item of bundle.items) {
				assert.equal(item.name.toLowerCase().includes("estelite"), false, `${bundle.id}/${item.id} name must not contain Estelite`);
				assert.equal(item.materials.toLowerCase().includes("estelite"), false, `${bundle.id}/${item.id} materials must not contain Estelite`);
			}
		}

		const bundlesHtml = renderToStaticMarkup(
			React.createElement(StudioClinicalBundlesTab, {
				onAddBundleToStages: noop,
				selectedToothNumber: 16,
			}),
		);
		assert.equal(bundlesHtml.includes("Estelite"), false);
		assert.equal(bundlesHtml.includes("Пакет «Пакет:"), false);
		assert.equal(/Пакет:\s*/i.test(bundlesHtml), false);
	});

	it("3. OmnichannelOperatorDeskView passes live store dashboard data into QuickBookingDrawer", () => {
		const fixtureDashboard = createTestDashboard({
			clinicSettings: {
				profile: {
					clinicName: "Клиника Северная",
					timezone: "Europe/Moscow",
				},
				staff: [
					{
						id: "doc-omnichannel-1",
						fullName: "Белова Анна Сергеевна",
						role: "doctor",
						specialties: ["therapist"],
						active: true,
					},
				],
				chairs: [
					{
						id: "chair-omnichannel-7",
						name: "Кабинет Омниканальный 7",
						room: "7",
						color: "#0d9488",
						defaultDoctorId: "doc-omnichannel-1",
						active: true,
					},
				],
			},
			patients: [
				{
					id: "pat-omnichannel-1",
					fullName: "Петров Сергей Иванович",
					phone: "+7 999 555-44-33",
					status: "active",
					balance: 0,
					gender: "male",
				},
			],
		});
		useAppStore.getState().setDashboard(fixtureDashboard);
		assert.equal(
			useAppStore.getState().dashboard?.clinicSettings?.chairs?.[0]?.name,
			"Кабинет Омниканальный 7",
			"Precondition: AppStore dashboard must hold fixture chair",
		);

		const activeConv: InboxConversation = {
			key: "telegram:79995554433",
			channel: "telegram",
			senderId: "79995554433",
			senderName: "Сергей",
			patientId: "pat-omnichannel-1",
			patientName: "Петров Сергей Иванович",
			phone: "+7 999 555-44-33",
			lastMessage: "Запишите на завтра",
			lastMessageAt: "2026-12-29T10:00:00.000Z",
			lastMessageDirection: "inbound",
			unreadCount: 1,
			isIntercepted: true,
			interceptedBy: "Администратор",
			leadId: null,
			leadStatus: null,
		};

		const html = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: buildTestQueryClient() },
				React.createElement(
					AppLogicProvider,
					{ value: { dashboard: fixtureDashboard } },
					React.createElement(OmnichannelOperatorDeskView, {
						desk: buildDeskStub(activeConv),
					}),
				),
			),
		);

		assert.ok(html.includes('data-testid="quick-booking-drawer"'));
		assert.ok(
			html.includes('data-testid="select-booking-chair"'),
			"QuickBookingDrawer chair selector must render",
		);
		const chairAnchor = html.indexOf('data-testid="select-booking-chair"');
		const doctorAnchor = html.indexOf('data-testid="select-booking-doctor"');
		const chairButtonSlice = html.slice(chairAnchor, chairAnchor + 900);
		const doctorButtonSlice = html.slice(doctorAnchor, doctorAnchor + 900);
		assert.ok(
			chairButtonSlice.includes("Кабинет Омниканальный 7"),
			`QuickBookingDrawer must display selected chair from dashboard. got=${chairButtonSlice}`,
		);
		assert.ok(
			doctorButtonSlice.includes("Белова Анна Сергеевна"),
			`QuickBookingDrawer must display selected doctor from dashboard. got=${doctorButtonSlice}`,
		);
		assert.equal(
			html.includes("Выберите врача"),
			false,
			"QuickBookingDrawer must not fall back to empty doctor state when dashboard has staff",
		);
	});

	it("4. actionConfirmDiff.humanizeArg distinguishes two UUIDv7 patient IDs created in the same ms", () => {
		const uuidV7First = "01948c7a-9b10-7000-8000-a1b2c3d4e501";
		const uuidV7Second = "01948c7a-9b10-7000-8000-a1b2c3d4e502";

		const first = humanizeArg("patient_id", uuidV7First, {});
		const second = humanizeArg("patient_id", uuidV7Second, {});

		assert.notEqual(first.text, second.text, "Same-millisecond UUIDv7 IDs must not collide");
		assert.notEqual(first.text, "01948C7A", "Must not slice timestamp prefix of UUIDv7");
		assert.equal(first.text, "C3D4E501");
		assert.equal(second.text, "C3D4E502");
		assert.equal(first.text.includes("..."), false);

		const cached = humanizeArg("patient_id", uuidV7First, { [uuidV7First]: "Иванов Пётр" });
		assert.equal(cached.text, "Иванов Пётр");
	});

	it("5. WhatsappChannelPanel points empty and localhost webhook hints to «Параметры каналов»", () => {
		for (const baseUrl of ["", "http://127.0.0.1:4100"]) {
			const html = renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: buildTestQueryClient() },
					React.createElement(WhatsappChannelPanel, {
						publicWebhookBaseUrl: baseUrl,
					}),
				),
			);
			assert.ok(html.includes('data-testid="whatsapp-webhook-missing"'));
			assert.ok(html.includes("на вкладке «Параметры каналов»"));
			assert.equal(html.includes("в разделе настроек связи"), false);
		}

		const validHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: buildTestQueryClient() },
				React.createElement(WhatsappChannelPanel, {
					publicWebhookBaseUrl: "https://clinic.example.ru",
				}),
			),
		);
		assert.ok(validHtml.includes('data-testid="whatsapp-webhook-url"'));
		assert.equal(validHtml.includes('data-testid="whatsapp-webhook-missing"'), false);
	});

	it("6. shortDicomSeriesCode and DicomSeriesLabPanel keep full unique DICOM UIDs with title and no ellipsis", () => {
		const uidA = "1.2.840.113619.2.55.3.100001";
		const uidB = "1.2.840.113619.2.55.3.100002";

		const codeA = shortDicomSeriesCode(uidA);
		const codeB = shortDicomSeriesCode(uidB);
		assert.notEqual(codeA, codeB, "Two DICOM series with same 18-char OID prefix must differ");
		assert.equal(codeA, `код серии ${uidA}`);
		assert.equal(codeB, `код серии ${uidB}`);
		assert.equal(codeA.includes("..."), false);

		assert.equal(shortDicomSeriesCode(null), "код серии не указан");
		assert.equal(shortDicomSeriesCode(undefined), "код серии не указан");
		assert.equal(shortDicomSeriesCode("   "), "код серии не указан");

		const seriesList = [
			buildDicomSeriesFixture("series-a", uidA),
			buildDicomSeriesFixture("series-b", uidB),
		];
		const preview: DicomSeriesPreviewResponse = {
			sourceKind: "dicom_file",
			sourceName: "test-source",
			totalRows: 480,
			totalSeries: 2,
			readySeries: 2,
			warningSeries: 0,
			blockedSeries: 0,
			rows: [],
			series: seriesList,
			parserNotes: [],
		};

		const panelHtml = renderToStaticMarkup(
			React.createElement(DicomSeriesLabPanel, {
				previewDicomSeries: asyncNoop,
				isDicomSeriesPreviewLoading: false,
				dicomSeriesPreview: preview,
				seriesList,
				parserNotes: [],
				imagingKindLabels: { cbct: "КЛКТ" },
				dicomSeriesViewerLabels: { cbct_mpr: "3D-срезы" },
				mprLoadStrategyLabels: { mpr_downsampled: "Адаптивная загрузка" },
				mprResourceTierLabels: { standard: "Стандарт" },
			}),
		);

		assert.ok(panelHtml.includes(`title="${uidA}"`), "Series A must expose full UID via title");
		assert.ok(panelHtml.includes(`title="${uidB}"`), "Series B must expose full UID via title");
		assert.ok(panelHtml.includes(uidA), "Series A full UID must be visible");
		assert.ok(panelHtml.includes(uidB), "Series B full UID must be visible");
		assert.equal(panelHtml.includes("..."), false, "Series UID display must not append '...'");
	});
});
