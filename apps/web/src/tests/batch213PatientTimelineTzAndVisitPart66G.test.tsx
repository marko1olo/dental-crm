/**
 * Batch213 — Honest 6G Regression Suite:
 * 1) patientTimeline (`formatStudyDateKey`, `parseStudyTimestampMs`, `filterTimelineStudies`,
 *    `groupStudiesByDate`, `PatientTimelineStudyCard`, `PatientTimelineZoomBar`, `PatientTimeline`)
 *    across Europe/Moscow (+3), Europe/Samara (+4), and Asia/Vladivostok (+10).
 *    - Year boundary: 2026-12-31T15:30:00Z -> MSK 31.12.2026 18:30 | SAM 31.12.2026 19:30 | VVO 01.01.2027 01:30
 *    - Month boundary: 2026-06-30T20:30:00Z -> MSK 30.06.2026 23:30 | SAM 01.07.2026 00:30 | VVO 01.07.2026 06:30
 *    - RU dates (`DD.MM.YYYY`, `DD.MM.YYYY HH:mm[:ss]`), ISO date-only (`YYYY-MM-DD`), invalid/empty/null.
 * 2) visit/ Part 6: `EmkAutosaveStatusBadge`, `IntakeQueueListColumn` (`formatQueueTime`),
 *    `CryptoProLockedBanner`, `VisitSummaryRadiologyGallery` — live SSR render in distinct timezones.
 * 3) `DicomImportManagerModal` (`formatLastScanAtLabel` + active progress copy without ellipsis).
 * 4) `useShiftEmergencyVisit` (`formatShiftDateShortLabel` + real hook inside component render).
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DEFAULT_CLINIC_TIMEZONE,
	type Dashboard,
	type ImagingStudy,
} from "@dental/shared";
import { clinicQueryKeys } from "../lib/query/clinicQueryKeys.js";
import { denteQueryClient } from "../lib/queryClient.js";
import { useAppStore } from "../store/appStore.js";
import { createOfflineFallbackDashboard } from "../services/offline/offlineStorage.js";
import {
	formatStudyDateKey,
	parseStudyTimestampMs,
} from "../components/patients/patientTimeline/types.js";
import {
	filterTimelineStudies,
	groupStudiesByDate,
} from "../components/patients/patientTimeline/timelineFilterUtils.js";
import { PatientTimelineStudyCard } from "../components/patients/patientTimeline/PatientTimelineStudyCard.js";
import { PatientTimelineZoomBar } from "../components/patients/patientTimeline/PatientTimelineZoomBar.js";
import { PatientTimeline } from "../components/patients/PatientTimeline.js";
import {
	EmkAutosaveStatusBadge,
	formatAutosaveTimeLabel,
} from "../components/visit/emkControlBoard/EmkAutosaveStatusBadge.js";
import {
	IntakeQueueListColumn,
	formatQueueTime,
} from "../components/visit/intakeCockpitModules/IntakeQueueListColumn.js";
import { CryptoProLockedBanner } from "../components/visit/cryptoProModules/CryptoProLockedBanner.js";
import { VisitSummaryRadiologyGallery } from "../components/visit/VisitSummaryRadiologyGallery.js";
import {
	DicomImportManagerModal,
	formatLastScanAtLabel,
} from "../components/imaging/DicomImportManagerModal.js";
import {
	formatShiftDateShortLabel,
	useShiftEmergencyVisit,
} from "../components/doctor-portal/mobileShiftModal/logic/useShiftEmergencyVisit.js";

const ORG_ID = "01960f00-1234-7000-8000-000000000213";
const BRANCH_VLAD_ID = "01960f00-1234-7000-8000-00000000b213";
const PAT_ID = "01960f00-1234-7000-8000-00000000a213";

const NY_INSTANT_ISO = "2026-12-31T15:30:00.000Z";
const NY_INSTANT = new Date(NY_INSTANT_ISO);
const MONTH_INSTANT_ISO = "2026-06-30T20:30:00.000Z";
const MONTH_INSTANT = new Date(MONTH_INSTANT_ISO);

const initialStoreState = useAppStore.getState();

function buildDashboard(timezone: string, organizationId = ORG_ID): Dashboard {
	const base = createOfflineFallbackDashboard();
	const currentSettings = base.clinicSettings;
	const currentProfile = currentSettings?.profile;
	const { todayIso: _ignoredTodayIso, ...baseWithoutTodayIso } = base;
	return {
		...baseWithoutTodayIso,
		patients: [],
		appointments: [],
		clinicSettings: {
			...currentSettings,
			profile: {
				...currentProfile,
				organizationId,
				clinicName: "Клиника Тест 213",
				timezone,
			},
		},
	};
}

function makeStudy(overrides: Partial<ImagingStudy>): ImagingStudy {
	return {
		id: "study-b213-1",
		organizationId: ORG_ID,
		patientId: PAT_ID,
		patientFullName: "Тестов Павел Олегович",
		dicomPatientName: "Testov P.",
		dicomPatientId: "DICOM-213",
		dicomBirthDate: "1985-01-01",
		kind: "periapical",
		title: "Прицельный снимок зуба 16",
		modality: "IO",
		seriesDescription: "RVG",
		studyDate: null,
		capturedAt: NY_INSTANT_ISO,
		sliceCount: 1,
		dimensions: "1200x900",
		voxelSpacing: "0.05mm",
		fileSizeBytes: 1200000,
		bindingStatus: "auto_bound",
		bindingConfidence: 100,
		sourceKind: "twain_wia",
		sourceName: "RVG",
		status: "available",
		visitId: null,
		toothCode: "16",
		region: "molar",
		aiSummary: null,
		previewUrl: null,
		viewerUrl: null,
		...overrides,
	};
}

function seedVladBranch(qc: QueryClient = denteQueryClient): void {
	qc.setQueryData(clinicQueryKeys.network.branches(ORG_ID), [
		{ id: BRANCH_VLAD_ID, name: "Владивосток", timezone: "Asia/Vladivostok" },
	]);
}

describe("Batch213 — patientTimeline TZ, visit/ Part 6, DicomImportManagerModal & useShiftEmergencyVisit (6G)", () => {
	beforeEach(() => {
		denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(ORG_ID) });
		useAppStore.setState({
			activeClinicId: null,
			dashboard: null,
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: DEFAULT_CLINIC_TIMEZONE,
			},
		});
	});

	afterEach(() => {
		denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(ORG_ID) });
		useAppStore.setState(initialStoreState, true);
	});

	it("1. formatStudyDateKey handles year/month boundaries across Moscow, Samara, and Vladivostok plus RU/ISO date-only and invalid inputs", () => {
		const msk = formatStudyDateKey(NY_INSTANT_ISO, "Europe/Moscow");
		assert.equal(msk.dateKey, "2026-12-31");
		assert.equal(msk.formattedDate, "31.12.2026");
		assert.equal(msk.timeStr, "18:30:00");
		assert.equal(msk.timestampMs, NY_INSTANT.getTime());

		const sam = formatStudyDateKey(NY_INSTANT_ISO, "Europe/Samara");
		assert.equal(sam.dateKey, "2026-12-31");
		assert.equal(sam.formattedDate, "31.12.2026");
		assert.equal(sam.timeStr, "19:30:00");

		const vvo = formatStudyDateKey(NY_INSTANT_ISO, "Asia/Vladivostok");
		assert.equal(vvo.dateKey, "2027-01-01");
		assert.equal(vvo.formattedDate, "01.01.2027");
		assert.equal(vvo.timeStr, "01:30:00");

		// Month boundary: 2026-06-30T20:30:00Z -> MSK 30.06, SAM 01.07 00:30, VVO 01.07 06:30
		assert.equal(formatStudyDateKey(MONTH_INSTANT_ISO, "Europe/Moscow").formattedDate, "30.06.2026");
		assert.equal(formatStudyDateKey(MONTH_INSTANT_ISO, "Europe/Moscow").timeStr, "23:30:00");
		assert.equal(formatStudyDateKey(MONTH_INSTANT_ISO, "Europe/Samara").formattedDate, "01.07.2026");
		assert.equal(formatStudyDateKey(MONTH_INSTANT_ISO, "Europe/Samara").timeStr, "00:30:00");
		assert.equal(formatStudyDateKey(MONTH_INSTANT_ISO, "Asia/Vladivostok").formattedDate, "01.07.2026");
		assert.equal(formatStudyDateKey(MONTH_INSTANT_ISO, "Asia/Vladivostok").timeStr, "06:30:00");

		// RU date-only and RU date-time use clinic timezone wall clock, not browser local midnight
		const ruMsk = formatStudyDateKey("31.12.2026", "Europe/Moscow");
		assert.equal(ruMsk.dateKey, "2026-12-31");
		assert.equal(ruMsk.formattedDate, "31.12.2026");
		assert.equal(ruMsk.timeStr, "");
		assert.equal(ruMsk.timestampMs, Date.parse("2026-12-30T21:00:00.000Z"));

		const ruVvo = formatStudyDateKey("31.12.2026 10:15:30", "Asia/Vladivostok");
		assert.equal(ruVvo.dateKey, "2026-12-31");
		assert.equal(ruVvo.timeStr, "10:15:30");
		assert.equal(ruVvo.timestampMs, Date.parse("2026-12-31T00:15:30.000Z"));
		assert.notEqual(ruMsk.timestampMs, ruVvo.timestampMs);

		// Invalid date-only calendar date and non-date strings stay safe without throwing
		assert.deepEqual(formatStudyDateKey(null, "Asia/Vladivostok"), {
			dateKey: "undated",
			formattedDate: "Без даты",
			timeStr: "",
			timestampMs: 0,
		});
		assert.deepEqual(formatStudyDateKey("   ", "Asia/Vladivostok"), {
			dateKey: "undated",
			formattedDate: "Без даты",
			timeStr: "",
			timestampMs: 0,
		});
		const impossibleRu = formatStudyDateKey("31.02.2026", "Europe/Moscow");
		assert.equal(impossibleRu.formattedDate, "31.02.2026");
		assert.equal(impossibleRu.timestampMs, 0);
		const garbage = formatStudyDateKey("not-a-date", "Europe/Moscow");
		assert.equal(garbage.formattedDate, "not-a-date");
		assert.equal(garbage.timestampMs, 0);

		// Store priority fallback when explicitTimezone is invalid
		seedVladBranch();
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
		});
		assert.equal(formatStudyDateKey(NY_INSTANT_ISO, "Invalid/Zone").formattedDate, "01.01.2027");
	});

	it("2. timelineFilterUtils & PatientTimeline group, sort, filter, and render dates consistently in clinicTimezone", () => {
		const nyStudy = makeStudy({ id: "ny-1", capturedAt: NY_INSTANT_ISO, studyDate: null });
		const ruStudyEarly = makeStudy({
			id: "ru-early",
			capturedAt: "31.12.2026 09:00:00",
			studyDate: "31.12.2026",
			title: "Снимок утро",
		});
		const ruStudyLate = makeStudy({
			id: "ru-late",
			capturedAt: "31.12.2026 14:30:00",
			studyDate: "31.12.2026",
			title: "Снимок день",
		});
		const studies = [nyStudy, ruStudyEarly, ruStudyLate];

		// In MSK: nyStudy is 31.12.2026 18:30 -> same group as ruStudy*, sorted newest first
		const mskGroups = groupStudiesByDate(studies, "Europe/Moscow");
		assert.equal(mskGroups.length, 1);
		assert.equal(mskGroups[0]?.dateKey, "2026-12-31");
		assert.deepEqual(
			mskGroups[0]?.items.map((s) => s.id),
			["ny-1", "ru-late", "ru-early"],
		);

		// In VVO: nyStudy moves to 01.01.2027 01:30 -> separate newer group
		const vvoGroups = groupStudiesByDate(studies, "Asia/Vladivostok");
		assert.equal(vvoGroups.length, 2);
		assert.equal(vvoGroups[0]?.dateKey, "2027-01-01");
		assert.equal(vvoGroups[0]?.items[0]?.id, "ny-1");
		assert.equal(vvoGroups[1]?.dateKey, "2026-12-31");
		assert.deepEqual(
			vvoGroups[1]?.items.map((s) => s.id),
			["ru-late", "ru-early"],
		);

		// Filter by formatted date & "today" preset
		const filteredMskDate = filterTimelineStudies([nyStudy], {
			modality: "all",
			date: "31.12.2026",
			datePreset: "today",
			tooth: "all",
			clinicTimezone: "Europe/Moscow",
			referenceDate: NY_INSTANT,
		});
		assert.equal(filteredMskDate.length, 1);

		const filteredVvoOldDate = filterTimelineStudies([nyStudy], {
			modality: "all",
			date: "31.12.2026",
			datePreset: "all",
			tooth: "all",
			clinicTimezone: "Asia/Vladivostok",
			referenceDate: NY_INSTANT,
		});
		assert.equal(filteredVvoOldDate.length, 0);

		const filteredVvoToday = filterTimelineStudies([nyStudy], {
			modality: "all",
			date: "01.01.2027",
			datePreset: "today",
			tooth: "all",
			clinicTimezone: "Asia/Vladivostok",
			referenceDate: NY_INSTANT,
		});
		assert.equal(filteredVvoToday.length, 1);

		// parseStudyTimestampMs handles RU date-time and impossible dates deterministically
		assert.equal(
			parseStudyTimestampMs("31.12.2026 14:30:00", "Europe/Moscow") >
				parseStudyTimestampMs("31.12.2026 09:00:00", "Europe/Moscow"),
			true,
		);
		assert.equal(parseStudyTimestampMs("31.02.2026", "Europe/Moscow"), 0);

		// Direct component renders reflect clinicTimezone
		const cardVvo = renderToStaticMarkup(
			React.createElement(PatientTimelineStudyCard, {
				study: nyStudy,
				isSelected: true,
				cardWidth: 140,
				onCardClick: () => {},
				onCardDoubleClick: () => {},
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(cardVvo.includes("01:30:00"));
		assert.equal(cardVvo.includes("18:30:00"), false);

		const zoomMsk = renderToStaticMarkup(
			React.createElement(PatientTimelineZoomBar, {
				activeStudy: nyStudy,
				cardWidth: 140,
				onCardWidthChange: () => {},
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.ok(zoomMsk.includes("(31.12.2026)"));

		const timelineVvo = renderToStaticMarkup(
			React.createElement(PatientTimeline, {
				studies: [nyStudy],
				activeStudyId: nyStudy.id,
				clinicTimezone: "Asia/Vladivostok",
				referenceDate: NY_INSTANT,
			}),
		);
		assert.ok(timelineVvo.includes('data-testid="timeline-date-group-2027-01-01"'));
		assert.ok(timelineVvo.includes("01.01.2027"));
		assert.ok(timelineVvo.includes("01:30:00"));
	});

	it("3. EmkAutosaveStatusBadge, IntakeQueueListColumn, CryptoProLockedBanner & VisitSummaryRadiologyGallery format times strictly in clinicTimezone", () => {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false, staleTime: Infinity } },
		});
		seedVladBranch(qc);
		seedVladBranch();
		useAppStore.setState({
			activeClinicId: BRANCH_VLAD_ID,
			dashboard: buildDashboard("Europe/Moscow"),
		});

		// EmkAutosaveStatusBadge: active branch Vladivostok (+10) -> 01:30; explicit Samara -> 19:30; clean copy (zero IDB / ...)
		assert.equal(formatAutosaveTimeLabel(NY_INSTANT_ISO, "Europe/Moscow"), "18:30");
		assert.equal(formatAutosaveTimeLabel(NY_INSTANT_ISO, "Asia/Vladivostok"), "01:30");
		assert.equal(formatAutosaveTimeLabel("invalid-iso", "Europe/Moscow"), "");

		const savedVladHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(EmkAutosaveStatusBadge, {
					status: "saved",
					lastSavedAtIso: NY_INSTANT_ISO,
				}),
			),
		);
		assert.ok(savedVladHtml.includes("(01:30)"));

		const savedSamHtml = renderToStaticMarkup(
			React.createElement(EmkAutosaveStatusBadge, {
				status: "saved",
				lastSavedAtIso: NY_INSTANT_ISO,
				clinicTimezone: "Europe/Samara",
			}),
		);
		assert.ok(savedSamHtml.includes("(19:30)"));

		const savingHtml = renderToStaticMarkup(
			React.createElement(EmkAutosaveStatusBadge, { status: "saving" }),
		);
		assert.ok(savingHtml.includes("Сохраняем черновик"));
		assert.equal(savingHtml.includes("..."), false);

		const offlineHtml = renderToStaticMarkup(
			React.createElement(EmkAutosaveStatusBadge, { status: "offline_queued" }),
		);
		assert.ok(offlineHtml.includes("Сохранено офлайн"));
		assert.equal(offlineHtml.includes("IDB"), false);

		// IntakeQueueListColumn / formatQueueTime
		assert.equal(formatQueueTime(NY_INSTANT_ISO, "Europe/Moscow"), "18:30");
		assert.equal(formatQueueTime(NY_INSTANT_ISO, "Europe/Samara"), "19:30");
		assert.equal(formatQueueTime(NY_INSTANT_ISO, "Asia/Vladivostok"), "01:30");
		assert.equal(formatQueueTime("not-a-date", "Asia/Vladivostok"), "—:—");
		assert.equal(formatQueueTime(null, "Asia/Vladivostok"), "—:—");

		const queueHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(IntakeQueueListColumn, {
					todayQueue: [
						{
							apt: {
								id: "apt-b213-1",
								organizationId: ORG_ID,
								patientId: PAT_ID,
								doctorUserId: "doc-1",
								assistantUserId: null,
								chairId: "chair-1",
								startsAt: NY_INSTANT_ISO,
								endsAt: "2026-12-31T16:00:00.000Z",
								status: "confirmed",
								reason: "Осмотр",
								comment: null,
							},
							patient: {
								id: PAT_ID,
								fullName: "Тестов Павел Олегович",
								phone: "+7 999 000-11-22",
							},
							statusMeta: {
								label: "Подтверждён",
								badgeClass: "bg-[var(--teal-surface)]",
								dotColor: "var(--primary)",
								priority: 3,
							},
						},
					],
					queueFilter: "all",
					setQueueFilter: () => {},
					onSelectPatient: () => {},
				}),
			),
		);
		assert.ok(queueHtml.includes("01:30"));
		assert.equal(queueHtml.includes("18:30"), false);

		// CryptoProLockedBanner
		const lockedMsk = renderToStaticMarkup(
			React.createElement(CryptoProLockedBanner, {
				lockedAt: NY_INSTANT_ISO,
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.ok(lockedMsk.includes("31.12.2026 18:30"));

		const lockedVvo = renderToStaticMarkup(
			React.createElement(CryptoProLockedBanner, {
				lockedAt: NY_INSTANT_ISO,
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(lockedVvo.includes("01.01.2027 01:30"));

		// VisitSummaryRadiologyGallery
		const gallerySam = renderToStaticMarkup(
			React.createElement(VisitSummaryRadiologyGallery, {
				radiologySnapshots: [
					{
						id: "snap-1",
						imageDataUri: "data:image/png;base64,AAAA",
						toothCode: "16",
						capturedAt: MONTH_INSTANT_ISO,
					},
				],
				clinicTimezone: "Europe/Samara",
				onZoomImage: () => {},
			}),
		);
		assert.ok(gallerySam.includes("01.07.2026 00:30"));
		assert.equal(gallerySam.includes("30.06.2026"), false);
		qc.clear();
	});

	it("4. DicomImportManagerModal and useShiftEmergencyVisit format dates in clinicTimezone without ellipsis", () => {
		assert.equal(formatLastScanAtLabel(NY_INSTANT_ISO, "Europe/Moscow"), "31.12.2026 18:30");
		assert.equal(formatLastScanAtLabel(NY_INSTANT_ISO, "Europe/Samara"), "31.12.2026 19:30");
		assert.equal(formatLastScanAtLabel(NY_INSTANT_ISO, "Asia/Vladivostok"), "01.01.2027 01:30");
		assert.equal(formatLastScanAtLabel("bad-date", "Asia/Vladivostok"), "Не проводилось");
		assert.equal(formatLastScanAtLabel(null, "Asia/Vladivostok"), "Не проводилось");

		const dicomHtml = renderToStaticMarkup(
			React.createElement(DicomImportManagerModal, {
				isOpen: true,
				onClose: () => {},
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(dicomHtml.includes("Загружаем очередь КТ"));
		assert.equal(dicomHtml.includes("Загрузка очереди КТ..."), false);

		// useShiftEmergencyVisit pure formatter + live hook invocation
		assert.equal(formatShiftDateShortLabel(NY_INSTANT_ISO, "Europe/Moscow"), "31 дек.");
		assert.equal(formatShiftDateShortLabel(NY_INSTANT_ISO, "Asia/Vladivostok"), "1 янв.");
		assert.equal(formatShiftDateShortLabel(MONTH_INSTANT_ISO, "Europe/Moscow"), "30 июн.");
		assert.equal(formatShiftDateShortLabel(MONTH_INSTANT_ISO, "Europe/Samara"), "1 июл.");
		assert.equal(formatShiftDateShortLabel("2027-01-01", "Europe/Moscow"), "1 янв.");
		assert.equal(formatShiftDateShortLabel("2026-02-31", "Europe/Moscow"), "2026-02-31");
		assert.equal(formatShiftDateShortLabel("", "Asia/Vladivostok", NY_INSTANT), "1 янв.");
		assert.equal(formatShiftDateShortLabel("", "Europe/Moscow", NY_INSTANT), "31 дек.");

		let capturedDate = "";
		const Probe: React.FC<{ readonly clinicTimezone: string }> = ({ clinicTimezone }) => {
			const res = useShiftEmergencyVisit({
				initialDoctorId: "doc-1",
				initialDoctorName: "Д-р Тестов И.И.",
				initialShiftDateIso: NY_INSTANT_ISO,
				clinicTimezone,
				appointments: [],
				setAppointments: () => {},
				onClose: () => {},
			});
			capturedDate = res.formattedShiftDate;
			return React.createElement("span", null, res.formattedShiftDate);
		};
		const mskOut = renderToStaticMarkup(
			React.createElement(Probe, { clinicTimezone: "Europe/Moscow" }),
		);
		assert.equal(capturedDate, "31 дек.");
		assert.ok(mskOut.includes("31 дек."));

		const vvoOut = renderToStaticMarkup(
			React.createElement(Probe, { clinicTimezone: "Asia/Vladivostok" }),
		);
		assert.equal(capturedDate, "1 янв.");
		assert.ok(vvoOut.includes("1 янв."));
	});
});
