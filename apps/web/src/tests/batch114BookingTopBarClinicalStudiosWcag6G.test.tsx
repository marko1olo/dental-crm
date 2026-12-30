import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";
import { BookingAnyDoctorCard } from "../components/booking/BookingAnyDoctorCard";
import { BookingCalendarExport } from "../components/booking/BookingCalendarExport";
import { BookingCategoryCard } from "../components/booking/BookingCategoryCard";
import { BookingConfirmationView } from "../components/booking/BookingConfirmationView";
import { BookingContactsSection } from "../components/booking/BookingContactsSection";
import { BookingDoctorCard } from "../components/booking/BookingDoctorCard";
import { BookingDoctorsSection } from "../components/booking/BookingDoctorsSection";
import { BookingElectronicTicket } from "../components/booking/BookingElectronicTicket";
import { BookingPrivacyRow } from "../components/booking/BookingPrivacyRow";
import { BookingSlotGrid } from "../components/booking/BookingSlotGrid";
import { BookingSlotsErrorFallback } from "../components/booking/BookingSlotsErrorFallback";
import { BookingSmsBlock } from "../components/booking/BookingSmsBlock";
import { BookingSmsCodeInput } from "../components/booking/BookingSmsCodeInput";
import { BookingSmsFallbackNotice } from "../components/booking/BookingSmsFallbackNotice";
import { BookingTelegram1Tap } from "../components/booking/BookingTelegram1Tap";
import { BookingPatientFormStep } from "../components/booking/publicWidget/BookingPatientFormStep";
import { generateEmbedSnippet } from "../components/booking/engine/bookingCalendarExportUtils";
import { TopBarClinicSelector } from "../components/appLayout/topBarModules/TopBarClinicSelector";
import { TopBarContinuitySection } from "../components/appLayout/topBarModules/TopBarContinuitySection";
import { TopBarUserProfile } from "../components/appLayout/topBarModules/TopBarUserProfile";
import { UserProfileMenuItems } from "../components/appLayout/topBarModules/UserProfileMenuItems";
import { HelpDrawer } from "../components/common/HelpDrawer";
import { DoctorPieceRateWalletView } from "../components/doctor/DoctorPieceRateWalletView";
import { Dsd2StudioModal } from "../components/dsd/Dsd2StudioModal";
import { EgiszBackgroundQueueTable } from "../components/egisz/EgiszBackgroundQueueTable";
import { MedicalRecordExtractDrawer } from "../components/egisz/MedicalRecordExtractDrawer";
import { EgiszRemdModalFooter } from "../components/egisz/modal/EgiszRemdModalFooter";
import { EgiszXmlPreviewTab } from "../components/egisz/tabs/EgiszXmlPreviewTab";
import { JournalReceiptCard } from "../components/egisz/tabs/journal/JournalReceiptCard";
import { JournalRecordsTable } from "../components/egisz/tabs/journal/JournalRecordsTable";
import { JournalTableRow } from "../components/egisz/tabs/journal/JournalTableRow";
import { getStatusBadge } from "../components/egisz/tabs/journal/journalTypes";
import { SigningAuxActions } from "../components/egisz/tabs/signing/SigningAuxActions";
import { EmrVerificationStatusBadge } from "../components/emr/record/EmrVerificationStatusBadge";
import { EmrCatalogPickerPanel } from "../components/emr/record/tabs/EmrCatalogPickerPanel";
import { RecordDiariesTab } from "../components/emr/record/tabs/RecordDiariesTab";
import { RecordNewDiaryInlineForm } from "../components/emr/record/tabs/RecordNewDiaryInlineForm";
import { RecordPassportTab } from "../components/emr/record/tabs/RecordPassportTab";
import { ChairsideCanalRow } from "../components/endo/ChairsideCanalRow";
import { ChairsideEndoQuickBar, QUICK_LENGTH_CHIPS, QUICK_MAF_OPTIONS } from "../components/endo/ChairsideEndoQuickBar";
import { EndodonticStudioModal } from "../components/endo/EndodonticStudioModal";
import { EndoCanalsTableSection } from "../components/endo/studioModules/EndoCanalsTableSection";
import { EndoStudioToolbar } from "../components/endo/studioModules/EndoStudioToolbar";
import { GnathoTmjStudioModal } from "../components/gnathology/GnathoTmjStudioModal";
import { GuidanceCheatSheet } from "../components/guidance/GuidanceCheatSheet";
import { ClinicalHelpHotkeyBadge } from "../components/help/helpCatalog/ClinicalHelpHotkeyBadge";
import { AnnotatedScreenIllustration } from "../components/help/illustrations/AnnotatedScreenIllustration";
import {
	buildHygieneHomeCareMemoHtml,
	computeCanonicalOhiS,
	createIdealOhiSTeethScores,
	HOME_CARE_PLANS,
	OHI_S_PRESETS,
} from "../components/hygiene/hygieneCatalogData";
import { HygieneExpressPresetsStrip } from "../components/hygiene/HygieneExpressPresetsStrip";
import { HygieneOhisTab } from "../components/hygiene/HygieneOhisTab";
import { HygienePanelPresetsFooter } from "../components/hygiene/HygienePanelPresetsFooter";
import { HygieneFedorovTab } from "../components/hygiene/HygienePediatricAndPmaTabs";
import { HygieneStudioFooter } from "../components/hygiene/HygieneStudioFooter";
import { HygieneStudioHomeCareSection } from "../components/hygiene/HygieneStudioHomeCareSection";
import { HygieneStudioOhisSection } from "../components/hygiene/HygieneStudioOhisSection";
import { DmsRegistryExportTab } from "../components/insurance/studio/DmsRegistryExportTab";
import { DmsSplitBillingTab } from "../components/insurance/studio/DmsSplitBillingTab";
import type { MedicalRecordData } from "../components/emr/types/recordDataTypes";
import { setRuntimeDemoMode } from "../utils/demoModeModules/predicates";

const WEB_SRC_ROOT = path.resolve(import.meta.dirname, "..");
const TOKENS_CSS_PATH = path.join(WEB_SRC_ROOT, "styles/layers/01-tokens.css");
const BOOKING_STYLES_DIR = path.join(WEB_SRC_ROOT, "components/booking/styles");

const ALL_11_THEMES_PLUS_OLED = [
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

const noop = () => {};

function alphaOverRgb(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function assertCleanRenderedMarkup(label: string, html: string, opts?: { allowPrintSlate?: boolean }) {
	assert.equal(html.includes("text-[var(--primary)]"), false, `[${label}] must not render raw text-[var(--primary)]`);
	assert.equal(html.includes("text-[var(--teal)]"), false, `[${label}] must not render raw text-[var(--teal)]`);
	assert.equal(html.includes("text-[var(--teal,#0d9488)]"), false, `[${label}] must not render raw --teal/#0d9488 text`);
	assert.equal(/(?:hover:)?bg-\[var\(--primary\)\]\/[\d.]+/.test(html), false, `[${label}] must not render translucent bg-[var(--primary)]/* tint`);
	assert.equal(/(?:hover:)?bg-\[var\(--teal\)\]\/[\d.]+/.test(html), false, `[${label}] must not render translucent bg-[var(--teal)]/* tint`);
	assert.equal(/(?:dark:|hover:|focus:)?(?:bg|text|border)-teal-\d+/.test(html), false, `[${label}] must not render Tailwind teal-* utility`);
	assert.equal(/#2dd4bf/i.test(html), false, `[${label}] must not render raw #2dd4bf`);
	assert.equal(/#0d9488/i.test(html), false, `[${label}] must not render raw #0d9488`);
	assert.equal(/bg-\[#229ED9\]|text-\[#229ED9\]/i.test(html), false, `[${label}] must not render low-contrast #229ED9 fill/text`);
	if (opts?.allowPrintSlate) {
		const nonPrint = html.replace(/print:(?:bg|text|border)-slate-\d+/g, "");
		assert.equal(/(?:dark:|hover:|focus:)?(?:bg|text|border)-slate-\d+/.test(nonPrint), false, `[${label}] must not render non-print slate-* utility`);
	} else {
		assert.equal(/(?:dark:|hover:|focus:)?(?:bg|text|border)-slate-\d+/.test(html), false, `[${label}] must not render slate-* utility`);
	}
}

const SAMPLE_RECORD: MedicalRecordData = {
	passport: {
		medicalCardNumber: "MK-114",
		cardOpenedDate: "2026-12-30",
		patientFullName: "Тестов Павел Сергеевич",
		patientSex: "male",
		patientBirthDate: "1990-05-10",
		patientIdentityDocument: "Паспорт РФ",
		patientSnils: "000-000-000 00",
		patientPhone: "+7 999 000-00-01",
		patientAddressRegistration: "г. Москва",
		patientAddressResidence: "г. Москва",
		primaryDiagnosisText: "Кариес дентина",
		primaryDiagnosisIcd10: "K02.1",
		attendingDoctorFullName: "Д-р Морозова Е.И.",
		attendingDoctorSpecialty: "Терапевт",
	},
	anamnesis: {
		complaints: "Жалоб нет",
		historyOfDisease: "",
		lifeHistory: "",
		allergies: "",
		chronicDiseases: "",
		currentMedications: "",
	},
	odontogram: {},
	visitDiaries: [
		{
			id: "diary-114",
			entryDate: "2026-12-30",
			entryTime: "10:00",
			toothNumber: "16",
			doctorFullName: "Д-р Морозова Е.И.",
			doctorSpecialty: "Терапевт",
			subjectiveComplaints: "Плановый осмотр",
			objectiveStatusLocalis: "Без патологии",
			assessmentDiagnosisText: "Норма",
			assessmentIcd10Code: "Z01.2",
			procedureProtocol: "Осмотр выполнен",
		},
	],
	epicrisis: {
		summary: "",
		recommendations: "",
	},
};

describe("Batch114 — Booking, TopBar, Help, Wallet, DSD, EGISZ, EMR, Endo, Gnatho, Hygiene, DMS WCAG AA (6G)", () => {
	it("1. 01-tokens.css passes WCAG 2.1 AA (>=4.5:1) across all 11 themes + oled and proves legacy tint & raw --primary failures", () => {
		const parsed = parseTokensCss(fs.readFileSync(TOKENS_CSS_PATH, "utf8"));
		for (const theme of ALL_11_THEMES_PLUS_OLED) {
			const failures = collectWcagFailures(parsed, theme);
			assert.deepEqual(failures, [], `Theme ${theme} has WCAG AA token failures:\n${failures.join("\n")}`);
		}

		// Negative proof: raw --primary as foreground on dark --paper fails AA (<4.5:1)
		for (const darkTheme of ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const) {
			const paper = parseColor(resolveToken(parsed, "--paper", darkTheme)!.value);
			const primary = parseColor(resolveToken(parsed, "--primary", darkTheme)!.value);
			const ratio = contrastRatio(primary, paper);
			assert.ok(ratio < 4.5, `[${darkTheme}] Expected raw --primary on --paper to fail AA (<4.5), got ${ratio.toFixed(2)}:1`);
		}

		// Negative proof: bg-[var(--primary)]/15 fails AA in light/calm_teal (4.43:1); /20 fails in light/calm_teal/sakura (4.12/4.12/4.29:1)
		for (const lightTheme of ["light", "calm_teal"] as const) {
			const paper = parseColor(resolveToken(parsed, "--paper", lightTheme)!.value);
			const primary = parseColor(resolveToken(parsed, "--primary", lightTheme)!.value);
			const primaryText = parseColor(resolveToken(parsed, "--primary-text", lightTheme)!.value);
			const alphaBg = alphaOverRgb([primary[0], primary[1], primary[2], 0.15], paper);
			const tintRatio = contrastRatio(primaryText, alphaBg);
			assert.ok(tintRatio < 4.5, `[${lightTheme}] Expected 15% --primary tint + --primary-text to fail AA (<4.5:1), got ${tintRatio.toFixed(2)}:1`);
		}
		for (const lightTheme of ["light", "calm_teal", "sakura"] as const) {
			const paper = parseColor(resolveToken(parsed, "--paper", lightTheme)!.value);
			const primary = parseColor(resolveToken(parsed, "--primary", lightTheme)!.value);
			const primaryText = parseColor(resolveToken(parsed, "--primary-text", lightTheme)!.value);
			const alphaBg = alphaOverRgb([primary[0], primary[1], primary[2], 0.2], paper);
			const tintRatio = contrastRatio(primaryText, alphaBg);
			assert.ok(tintRatio < 4.5, `[${lightTheme}] Expected 20% --primary tint + --primary-text to fail AA (<4.5:1), got ${tintRatio.toFixed(2)}:1`);
		}

		// Negative proof: #2dd4bf button fill with white text fails catastrophically
		const neonRatio = contrastRatio(parseColor("#ffffff"), parseColor("#2dd4bf"));
		assert.ok(neonRatio < 2.5, `Expected white on #2dd4bf to fail (<2.5:1), got ${neonRatio.toFixed(2)}:1`);
	});

	it("2. PostCSS AST verifies booking/styles/*.css map --dbw-primary to solid --primary and foreground color declarations to --primary-text", () => {
		const themeCssPath = path.join(BOOKING_STYLES_DIR, "bookingThemes.css");
		const themeRoot = postcss.parse(fs.readFileSync(themeCssPath, "utf8"), { from: themeCssPath });
		const alwaysForbiddenHexes = new Set(["#2dd4bf", "#1e293b", "#334155"]);
		const rootOnlyFallbackHexes = new Set(["#0f172a", "#0d9488"]);

		const extractLowercaseHexTokens = (cssValue: string): string[] => {
			const tokens: string[] = [];
			let idx = 0;
			while (idx < cssValue.length) {
				if (cssValue[idx] === "#") {
					let end = idx + 1;
					while (end < cssValue.length) {
						const ch = cssValue[end] ?? "";
						const isHex = (ch >= "0" && ch <= "9") || (ch >= "a" && ch <= "f") || (ch >= "A" && ch <= "F");
						if (!isHex) break;
						end++;
					}
					const len = end - idx - 1;
					if (len === 3 || len === 6) {
						tokens.push(cssValue.slice(idx, end).toLowerCase());
					}
					idx = end;
				} else {
					idx++;
				}
			}
			return tokens;
		};

		const dbwPrimaryDecls: Array<{ selector: string; value: string }> = [];
		themeRoot.walkRules((rule) => {
			rule.walkDecls((decl) => {
				for (const hex of extractLowercaseHexTokens(decl.value)) {
					assert.equal(alwaysForbiddenHexes.has(hex) || rootOnlyFallbackHexes.has(hex), false, `Forbidden hex ${hex} in bookingThemes.css ${rule.selector} ${decl.prop}`);
				}
				if (decl.prop === "--dbw-primary") {
					dbwPrimaryDecls.push({ selector: rule.selector, value: decl.value.trim() });
				}
			});
		});
		assert.ok(dbwPrimaryDecls.length >= 4, "Expected theme overrides for --dbw-primary");
		for (const item of dbwPrimaryDecls) {
			assert.equal(item.value, "var(--primary)", `Theme ${item.selector} must bind --dbw-primary to solid var(--primary) for white-fg buttons`);
		}

		// Every CSS file in booking/styles must not use bare `color: var(--dbw-primary)` for foreground text
		const cssFiles = fs.readdirSync(BOOKING_STYLES_DIR).filter((f) => f.endsWith(".css"));
		assert.ok(cssFiles.length >= 10);
		for (const file of cssFiles) {
			const full = path.join(BOOKING_STYLES_DIR, file);
			const root = postcss.parse(fs.readFileSync(full, "utf8"), { from: full });
			root.walkDecls((decl) => {
				if (decl.prop === "color") {
					assert.notEqual(
						decl.value.trim(),
						"var(--dbw-primary)",
						`${file}: foreground color must use var(--primary-text, ...) instead of bare var(--dbw-primary)`,
					);
				}
				for (const hex of extractLowercaseHexTokens(decl.value)) {
					assert.equal(alwaysForbiddenHexes.has(hex), false, `${file} ${decl.prop}: forbidden hex ${hex}`);
					if (file !== "bookingRoot.css" && file !== "bookingThemes.css") {
						assert.equal(rootOnlyFallbackHexes.has(hex), false, `${file} ${decl.prop}: forbidden hex ${hex}`);
					}
				}
			});
		}
	});

	it("3. Booking components render clean semantic tokens across all states (print:* preserved on ticket)", () => {
		const snippet = generateEmbedSnippet({ clinicId: "c1" });
		assert.ok(snippet.includes('data-primary-color="#0f766e"'), "Embed snippet default must use AA #0f766e");
		assert.equal(snippet.includes("#0d9488"), false);

		const bookingHtml = renderToStaticMarkup(
			<div>
				<BookingAnyDoctorCard isSelected={true} onSelect={noop} />
				<BookingCalendarExport
					doctorFullName="Морозова Е.И."
					patientDisplayName="Павел"
					reference="DNT-114"
					branchAddress="ул. Тестовая, 1"
					branchPhone="+79990000001"
					dateStr="2026-12-30"
					timeStr="10:00"
					startsAt="2026-12-30T07:00:00Z"
					endsAt="2026-12-30T07:30:00Z"
				/>
				<BookingCategoryCard
					category={{ id: "therapy", title: "Осмотр", subtitle: "Первичный", durationMinutes: 30, priceLabel: "1 500 ₽", iconName: "Stethoscope" }}
					isSelected={false}
					onSelect={noop}
				/>
				<BookingConfirmationView
					confirmationData={{ referenceNumber: "DNT-114", status: "unconfirmed", date: "2026-12-30", time: "10:00", patientPhone: "+79990000001" }}
					onReset={noop}
				/>
				<BookingContactsSection
					isTelegramContext={true}
					patientName="Павел"
					setPatientName={noop}
					patientPhone="+79990000001"
					handlePhoneChange={noop}
					patientComment=""
					setPatientComment={noop}
					hasAgreedToPrivacy={false}
					setHasAgreedToPrivacy={noop}
					showSmsVerification={true}
					smsCodeSent={false}
					enteredSmsCode=""
					setEnteredSmsCode={noop}
					isSmsVerified={false}
					isSmsFallbackActive={false}
					onEnableSmsFallback={noop}
					smsResendCountdown={0}
					smsError={null}
					handleSendSmsCode={noop}
					handleVerifySmsCode={noop}
					handleTelegramShareContact={noop}
					submitError={null}
					setSubmitError={noop}
					isSubmitting={false}
					onSubmit={noop}
				/>
				<BookingDoctorCard
					doctor={{ id: "d1", fullName: "Морозова Е.И.", specialties: ["Терапевт"], experienceYears: 8, rating: 4.9, reviewsCount: 12, bio: "Осмотр", categoryIds: ["therapy"], nextAvailableSlot: "10:00" }}
					isSelected={true}
					onSelect={noop}
				/>
				<BookingDoctorsSection
					isSoloDoctor={true}
					selectedDoctor={{ id: "d1", fullName: "Морозова Е.И.", specialties: ["Терапевт"], experienceYears: 8, rating: 4.9, reviewsCount: 12, bio: "", categoryIds: ["therapy"] }}
					activeDoctors={[{ id: "d1", fullName: "Морозова Е.И.", specialties: ["Терапевт"], experienceYears: 8, rating: 4.9, reviewsCount: 12, bio: "", categoryIds: ["therapy"] }]}
					selectedDoctorId="d1"
					onSelectDoctorId={noop}
					clinicPhone="+79990000001"
				/>
				<BookingDoctorsSection
					isSoloDoctor={false}
					selectedDoctor={null}
					activeDoctors={[]}
					selectedDoctorId={null}
					onSelectDoctorId={noop}
					doctorsError="Ошибка"
					onRetryDoctors={noop}
					clinicPhone="+79990000001"
				/>
				<BookingPrivacyRow hasAgreedToPrivacy={false} onAgreedChange={noop} />
				<BookingSlotGrid
					slotsLoading={true}
					filteredSlots={[]}
					activePeriodFilter="all"
					morningSlots={[]}
					afternoonSlots={[]}
					eveningSlots={[]}
					selectedSlot={null}
					onSelectSlot={noop}
				/>
				<BookingSlotsErrorFallback slotError="Нет связи" clinicPhone="+79990000001" onRetry={noop} />
				<BookingSmsBlock
					patientPhone="+79990000001"
					smsCodeSent={false}
					enteredSmsCode=""
					isSmsVerified={false}
					isSmsFallbackActive={true}
					smsResendCountdown={0}
					smsError={null}
					onSendSmsCode={noop}
					onVerifySmsCode={noop}
					onCodeChange={noop}
					onEnableSmsFallback={noop}
				/>
				<BookingSmsCodeInput
					patientPhone="+79990000001"
					enteredSmsCode=""
					onCodeChange={noop}
					onVerifySmsCode={noop}
					smsResendCountdown={15}
					onSendSmsCode={noop}
				/>
				<BookingSmsFallbackNotice
					patientPhone="+79990000001"
					isSmsFallbackActive={false}
					isSmsVerified={false}
					smsError="err"
					onEnableSmsFallback={noop}
				/>
				<BookingTelegram1Tap patientName="Павел" onShareContact={noop} />
				<BookingPatientFormStep
					isTelegramContext={false}
					patientName="Павел"
					setPatientName={noop}
					patientPhone="+79990000001"
					handlePhoneChange={noop}
					patientComment=""
					setPatientComment={noop}
					hasAgreedToPrivacy={true}
					setHasAgreedToPrivacy={noop}
					showSmsVerification={true}
					smsCodeSent={false}
					enteredSmsCode=""
					setEnteredSmsCode={noop}
					isSmsVerified={true}
					isSmsFallbackActive={false}
					handleEnableSmsFallback={noop}
					smsResendCountdown={0}
					smsError={null}
					handleSendSmsCode={noop}
					handleVerifySmsCode={noop}
					handleTelegramShareContact={noop}
					submitError={null}
					setSubmitError={noop}
					isSubmitting={false}
					onSubmit={noop}
				/>
				<BookingElectronicTicket
					reference="DNT-114"
					isUnconfirmed={true}
					dateStr="2026-12-30"
					timeStr="10:00"
					cabinet="Каб. 1"
					doctorFullName="Морозова Е.И."
					branchName="Клиника"
					branchAddress="ул. Тестовая, 1"
					patientDisplayName="Павел"
				/>
			</div>,
		);
		assertCleanRenderedMarkup("BookingSuite", bookingHtml, { allowPrintSlate: true });
		assert.ok(bookingHtml.includes("bg-black/20 text-white"), "Ticket badge must use high-contrast dark scrim on solid primary header");
		assert.ok(bookingHtml.includes("print:text-slate-900"), "Ticket print stylesheet classes must stay preserved");
	});

	it("4. TopBar, HelpDrawer, DoctorPieceRateWalletView, Guidance, Help, DSD render AA tokens with zero ellipsis/ЗТЛ jargon", () => {
		const topBarHtml = renderToStaticMarkup(
			<div>
				<TopBarClinicSelector
					clinicName="Клиника Тест"
					cabinetName="Каб. 1"
					selectedWorkspaceRole="doctor"
					staffRoleLabels={{
						owner: "Владелец",
						director: "Директор",
						admin: "Администратор",
						senior_admin: "Старший администратор",
						registrar: "Регистратор",
						head_doctor: "Главный врач",
						doctor: "Врач",
						curator: "Куратор",
						accountant: "Бухгалтер",
						assistant: "Ассистент",
						senior_nurse: "Старшая медсестра",
						call_center: "Колл-центр",
						marketer: "Маркетолог",
						manager: "Менеджер",
						dental_technician: "Зубной техник",
					}}
					availableRoles={["doctor"]}
					onRoleChange={noop}
				/>
				<TopBarContinuitySection isOnline={true} pendingMutationCount={2} />
				<TopBarUserProfile selectedWorkspaceRole="doctor" onOpenDoctorShiftCockpit={noop} onOpenLanQr={noop} />
				<UserProfileMenuItems selectedWorkspaceRole="doctor" onOpenDoctorShiftCockpit={noop} onOpenLanQr={noop} onClose={noop} />
			</div>,
		);
		assertCleanRenderedMarkup("TopBarModules", topBarHtml);

		const helpHtml = renderToStaticMarkup(
			<div>
				<HelpDrawer isOpen={true} onClose={noop} initialTab="schedule" />
				<GuidanceCheatSheet defaultExpanded={true} onOpenFullModal={noop} />
				<ClinicalHelpHotkeyBadge hotkey="Shift+N" onClick={noop} />
				<AnnotatedScreenIllustration
					screenId="schedule"
					alt="Расписание"
					callouts={[{ number: 1, xPct: 20, yPct: 30, label: "Слоты" }]}
					activeStepNumber={2}
				/>
			</div>,
		);
		assertCleanRenderedMarkup("HelpAndGuidance", helpHtml);

		const walletHtml = renderToStaticMarkup(
			<DoctorPieceRateWalletView doctorId="doc-114" doctorName="Морозова Е.И." />,
		);
		assertCleanRenderedMarkup("DoctorPieceRateWalletView", walletHtml);
		assert.equal(walletHtml.includes("ЗТЛ..."), false, "Wallet loader must not leak ЗТЛ or ellipsis");

		const dsdHtml = renderToStaticMarkup(
			<Dsd2StudioModal isOpen={true} onClose={noop} patientId="demo-patient" patientName="Павел" />,
		);
		assertCleanRenderedMarkup("Dsd2StudioModal", dsdHtml);
		assert.ok(dsdHtml.includes('stroke="var(--palette-teal-300)"'), "DSD dark canvas guide must use --palette-teal-300");
		assert.equal(dsdHtml.includes("Точка 1..."), false);
		assert.equal(dsdHtml.includes("Точка 2..."), false);
	});

	it("5. EGISZ, EMR Record, Endo, Gnathology, Hygiene, and DMS render clean WCAG AA tokens and preserve print protection", () => {
		assert.equal(getStatusBadge("signed").color, "var(--info-fg)");
		assert.equal(getStatusBadge("sent").color, "var(--primary-text)");
		assert.equal(getStatusBadge("sent").bg, "var(--teal-soft)");

		const egiszHtml = renderToStaticMarkup(
			<div>
				<EgiszBackgroundQueueTable records={[]} />
				<MedicalRecordExtractDrawer patientName="Павел" />
				<EgiszRemdModalFooter
					activeDocType="105"
					isSending={false}
					onPrint={noop}
					onValidateCdaXml={noop}
					onQueueDeferred={noop}
					onClose={noop}
					onSendToRegistry={noop}
				/>
				<EgiszXmlPreviewTab
					generatedXml="<xml/>"
					xmlValidation={{ tagCount: 1 }}
					onValidateCdaXml={noop}
					onDownloadXml={noop}
					onExportCurrentPackageZip={noop}
					onSendToRegistry={noop}
					onCopyXml={noop}
					isSending={false}
					semdDocCode="105"
					clinic={{ clinicName: "Клиника", clinicOgrn: "123", clinicAddress: "" }}
					doctor={{ doctorFullName: "Морозова", doctorPosition: "Врач", doctorSnils: "" }}
					patient={{ patientFullName: "Павел", patientSnils: "" }}
					diagnoses={[]}
					procedures={[]}
				/>
				<JournalReceiptCard receipt={null} isLoading={true} onClose={noop} />
				<JournalRecordsTable
					records={[]}
					journalFilter="all"
					selectedJournalId=""
					onSelectJournalId={noop}
					onSingleZipExport={noop}
					onSwitchToSignatureTab={noop}
					isLoading={true}
				/>
				<JournalTableRow
					rec={{
						id: "r1",
						docTypeCode: "105",
						docTypeName: "Медкарта",
						status: "sent",
						encounterDate: "2026-12-30",
						patient: { fullName: "Павел", snils: "" },
						doctor: { fullName: "Морозова", position: "Врач" },
					}}
					isSelected={true}
					onSelectJournalId={noop}
					onSingleZipExport={noop}
					onSwitchToSignatureTab={noop}
				/>
				<SigningAuxActions
					onPrint={noop}
					onDownloadXml={noop}
					onValidateCdaXml={noop}
					onUploadDetachedSig={noop}
					onUploadDetachedMoSig={noop}
				/>
			</div>,
		);
		assertCleanRenderedMarkup("EGISZ", egiszHtml);
		assert.equal(egiszHtml.includes("Загрузка очереди РЭМД..."), false);

		const emrHtml = renderToStaticMarkup(
			<div>
				<EmrVerificationStatusBadge visitId="11111111-1111-4111-8111-111111111111" patientId="22222222-2222-4222-8222-222222222222" />
				<EmrCatalogPickerPanel onSelectMkb={noop} onSelectDefect={noop} />
				<RecordDiariesTab formData={SAMPLE_RECORD} onOpenInternalProtocolGenerator={noop} />
				<RecordNewDiaryInlineForm
					selectedTooth="16"
					setSelectedTooth={noop}
					commonTeeth={[16, 26]}
					subjective=""
					setSubjective={noop}
					objective=""
					setObjective={noop}
					diagnosisText=""
					setDiagnosisText={noop}
					icd10Code=""
					setIcd10Code={noop}
					protocol=""
					setProtocol={noop}
					onApplyNorm={noop}
					onClear={noop}
					onSave={noop}
				/>
				<RecordPassportTab formData={SAMPLE_RECORD} ageText="36 лет" />
			</div>,
		);
		assertCleanRenderedMarkup("EMRRecord", emrHtml);

		const endoHtml = renderToStaticMarkup(
			<div>
				<ChairsideCanalRow
					canal={{ id: "c1", name: "MB1", workingLengthMm: 21, masterApicalFile: "#25", taper: ".04", obturationType: "gutta_sealer", sealer: "Эпоксидный" }}
					activeTooth={16}
					canalsCount={2}
					quickLengthChips={QUICK_LENGTH_CHIPS}
					quickMafOptions={QUICK_MAF_OPTIONS}
					onUpdate={noop}
					onAdjustLength={noop}
					onRemove={noop}
				/>
				<ChairsideEndoQuickBar activeTooth={16} />
				<EndodonticStudioModal isOpen={true} onClose={noop} toothNumber={16} />
				<EndoCanalsTableSection
					activeTooth={16}
					canals={[{ id: "c1", canalName: "MB1", referencePoint: "Бугор", workingLengthMm: 21, masterApicalFile: "#25.04", taper: ".04", obturationTechnique: "Латеральная" }]}
					onApplyAllCanalsApex00={noop}
					onUpdateCanal={noop}
					onToggleObliteration={noop}
					onAdjustLength={noop}
					onUpdateCanalLength={noop}
					onRemoveCanal={noop}
				/>
				<EndoStudioToolbar
					activeTooth={16}
					activeProtocolId="pulpitis_1visit"
					onApplyOneClickObturationNorm={noop}
					onApplyCanonicalProtocol={noop}
					onApplyAnatomicalNorm={noop}
					onAddCanal={noop}
				/>
			</div>,
		);
		assertCleanRenderedMarkup("Endo", endoHtml);

		setRuntimeDemoMode(true);
		let gnathoHtml = "";
		try {
			gnathoHtml = renderToStaticMarkup(
				<GnathoTmjStudioModal
					isOpen={true}
					onClose={noop}
					patientId="demo-patient"
					clinicMode="small_clinic"
					staffRole="head_doctor"
				/>,
			);
		} finally {
			setRuntimeDemoMode(null);
		}
		assertCleanRenderedMarkup("GnathoTmjStudioModal", gnathoHtml);
		assert.ok(gnathoHtml.includes("max-md:min-h-[44px] max-md:min-w-[44px]"));

		const idealScores = createIdealOhiSTeethScores();
		const idealOhis = computeCanonicalOhiS(idealScores);
		assert.equal(idealOhis.colorHex, "#0f766e");
		assert.ok(idealOhis.badgeClass.includes("bg-[var(--teal-soft)] text-[var(--primary-text)]"));
		for (const p of OHI_S_PRESETS) {
			assert.notEqual(p.colorHex.toLowerCase(), "#0d9488");
			assert.equal(/(?:bg|text|border)-teal-\d+/.test(p.badgeClass), false);
		}
		const memoHtml = buildHygieneHomeCareMemoHtml({
			patientName: "Павел",
			doctorName: "Морозова Е.И.",
			carePlan: HOME_CARE_PLANS[0],
			ohiS: idealOhis,
		});
		assert.equal(memoHtml.includes("#0d9488"), false);
		assert.ok(memoHtml.includes("#115e59"));

		const hygieneHtml = renderToStaticMarkup(
			<div>
				<HygieneExpressPresetsStrip
					onPresetPeriodontalNorm={noop}
					onPresetCatarrhalGingivitis={noop}
					onPresetMildPeriodontitis={noop}
					onPresetModeratePeriodontitis={noop}
					onPresetSeverePeriodontitis={noop}
					onPresetProHygieneDone={noop}
					onPresetDeepFluoridation={noop}
					onPresetPerioAntiseptic={noop}
				/>
				<HygieneOhisTab ohisTeeth={idealScores} ohisResult={idealOhis} onSetIdealOhis={noop} onUpdateTooth={noop} />
				<HygienePanelPresetsFooter
					onSetIdealOhis={noop}
					onSetGingivitisPreset={noop}
					onSetMildPeriodontitisPreset={noop}
					onSetPeriodontitisPreset={noop}
					onSetProHygienePreset={noop}
					onInsertToProtocol={noop}
				/>
				<HygieneFedorovTab
					fedorovScores={{ 43: 1, 42: 1, 41: 1, 31: 1, 32: 1, 33: 1 }}
					fedorovResult={{ score: 1, ratingText: "Хорошая" }}
					onSetIdealFedorov={noop}
					onUpdateTooth={noop}
				/>
				<HygieneStudioFooter onClose={noop} handlePrint={noop} handleCopyMemo={noop} handleCommit={noop} isSubmitting={false} />
				<HygieneStudioHomeCareSection selectedCarePlan={HOME_CARE_PLANS[0]} setSelectedCarePlan={noop} />
				<HygieneStudioOhisSection ohisTeeth={idealScores} setOhisTeeth={noop} selectedOhiS={idealOhis} />
			</div>,
		);
		assertCleanRenderedMarkup("Hygiene", hygieneHtml);

		const dmsHtml = renderToStaticMarkup(
			<div>
				<DmsRegistryExportTab
					registryRecords={[
						{
							id: "dms-1",
							visitDate: "2026-12-30",
							patientFullName: "Павел",
							serviceName: "Осмотр",
							totalPriceRub: 2000,
							dmsCoveredRub: 1600,
							patientPaidRub: 400,
						},
					]}
					onExportCsv={noop}
					onPrintAct={noop}
					formatDisplayRub={(v) => `${v} ₽`}
				/>
				<DmsSplitBillingTab
					availableInsurers={[{ id: "i1", shortNameRu: "СОГАЗ" }]}
					selectedInsurerId="i1"
					onSelectInsurerId={noop}
					letterRemainingLimitRub={50000}
					franchisePercent={20}
					onSelectFranchisePercent={noop}
					effectiveBillItems={[]}
					lineItems={[
						{
							serviceId: "s1",
							serviceName: "Осмотр",
							toothNumber: "16",
							quantity: 1,
							totalPriceRub: 2000,
							dmsCoveredRub: 1600,
							patientCoPayRub: 400,
							splitReason: "Франшиза 20%",
						},
					]}
					totalDmsCoveredRub={1600}
					totalPatientCoPayRub={400}
					paymentMethod="card"
					onSelectPaymentMethod={noop}
					mixedCashRubInput=""
					onChangeMixedCashRubInput={noop}
					mixedCardRub={0}
					patientDueRub={400}
					selectedInsurerTitle="СОГАЗ"
					formatDisplayRub={(v) => `${v} ₽`}
				/>
			</div>,
		);
		assertCleanRenderedMarkup("DMS", dmsHtml);
	});
});
