import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../../testCssStub.mjs";
import {
	TelephonyStudioModal,
	TelephonyStudioHeader,
	TelephonySoftphoneDialpad,
	TelephonyStudioFooter,
} from "../components/telephony/TelephonyStudioModal";
import { TelephonyCallList } from "../components/telephony/TelephonyCallList";
import { TelephonyFilterTabs } from "../components/telephony/drawerModules/TelephonyFilterTabs";
import { HygieneStudioModal } from "../components/hygiene/HygieneStudioModal";
import { HygieneStudioFooter } from "../components/hygiene/HygieneStudioFooter";
import { HygieneStudioOhisSection } from "../components/hygiene/HygieneStudioOhisSection";
import {
	HygieneStudioProtocolSection,
	resolveHygieneProtocolPrice,
} from "../components/hygiene/HygieneStudioProtocolSection";
import { CLEANING_PROTOCOLS, UNMEASURED_OHI_S_STATE } from "../components/hygiene/hygieneCatalogData";
import { OrthodonticsStudioModal } from "../components/orthodontics/OrthodonticsStudioModal";
import { OrthodonticsTabsContent } from "../components/orthodontics/OrthodonticsTabsContent";
import { createDefaultOrthoProtocolState } from "../components/orthodontics/orthodonticsCatalogData";
import { formatOrthodonticPatientMemo } from "../components/orthodontics/orthodonticPatientMemo";
import { PatientRecallsHubModal } from "../components/recalls/PatientRecallsHubModal";
import { PatientRecallsTaskCallsTab } from "../components/recalls/PatientRecallsTaskCallsTab";
import { RECALL_CYCLE_PRESETS } from "../components/recalls/recallsCatalogData";
import { RecallPatientRowCard } from "../components/recalls/RecallPatientRowCard";
import { getSamplePhoneForCountry } from "../i18n";
import { setRuntimeDemoMode } from "../lib/demoMode";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext";
import { createI18nStore } from "../i18n/i18nStore";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webSrcDir = path.resolve(__dirname, "..");

function parseCss(relPath: string): postcss.Root {
	const full = path.join(webSrcDir, relPath);
	return postcss.parse(fs.readFileSync(full, "utf8"), { from: full });
}

describe("Batch559 — waveB_r4 VisualQA & Audit43 Layer-0 Verification", () => {
	it("1. telephonyStudio.css wraps rules inside @layer components and avoids unlayered display override of sm:hidden", () => {
		const root = parseCss("components/telephony/styles/telephonyStudio.css");
		let topLevelRules = 0;
		let primaryHasDisplay = false;
		let hasComponentsLayer = false;

		root.nodes?.forEach((node) => {
			if (node.type === "atrule" && node.name === "layer" && node.params.trim() === "components") {
				hasComponentsLayer = true;
			}
			if (node.type === "rule") {
				topLevelRules++;
			}
		});
		root.walkRules(".dnt-telephony-primary-cta", (rule) => {
			rule.walkDecls("display", () => {
				primaryHasDisplay = true;
			});
		});

		assert.equal(hasComponentsLayer, true, "telephonyStudio.css must wrap selectors in @layer components");
		assert.equal(topLevelRules, 0, "telephonyStudio.css must have 0 unlayered top-level rules");
		assert.equal(primaryHasDisplay, false, ".dnt-telephony-primary-cta must NOT hardcode display: inline-flex over sm:hidden");
	});

	it("2. TelephonyStudioModal honors isAtsConnected (not WS), uses getSamplePhoneForCountry, DenteSegmented mobile tabs, and guides disconnected empty state", () => {
		setRuntimeDemoMode(false);
		const kzStore = createI18nStore({ countryCode: "KZ", currencyCode: "KZT", staffUiLocale: "ru-RU" });
		const emptyHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: kzStore, syncDocumentDir: false },
				React.createElement(TelephonyStudioModal, { isOpen: true, onClose: () => {} }),
			),
		);
		const kzSample = getSamplePhoneForCountry("KZ");
		assert.equal(emptyHtml.includes('placeholder="Номер телефона"'), false);
		assert.equal(emptyHtml.includes("появятся здесь автоматически"), false);
		assert.ok(emptyHtml.includes("Подключите АТС, чтобы принимать звонки и звонить из карты пациента."));
		assert.ok(emptyHtml.includes("Набор из журнала и карты откроется сразу после подключения АТС."));
		assert.equal(emptyHtml.includes("появится здесь автоматически"), false);
		assert.ok(emptyHtml.includes("border-[var(--line-strong)]/70"), "Left call filter tablist must have visible border in Light theme");
		assert.ok(emptyHtml.includes("max-w-[760px]"), "Empty disconnected telephony modal must be compact lg size");
		assert.ok(emptyHtml.includes("items-center justify-center p-4 sm:p-6"), "Right ATS notice pane must center vertically without 500px bottom gap");
		assert.ok(emptyHtml.includes('data-testid="telephony-empty-connect-ats-btn"'));
		assert.ok(emptyHtml.includes('data-testid="telephony-dialpad-ats-notice"'));
		assert.equal(emptyHtml.includes('data-testid="dialpad-key-1"'), false, "Empty disconnected studio must collapse fake active dialpad");
		assert.equal(emptyHtml.includes('data-testid="telephony-mobile-connect-ats-btn"'), false);
		assert.equal(emptyHtml.includes('data-testid="telephony-secondary-book-btn"'), false);
		assert.equal(emptyHtml.includes('data-testid="telephony-mobile-primary-call-btn"'), false);
		assert.ok(emptyHtml.includes('data-testid="telephony-tab-journal"'));
		assert.ok(emptyHtml.includes('data-testid="telephony-tab-dialer"'));
		assert.ok(emptyHtml.includes("dente-segmented-bar"));

		const kzDialpadHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: kzStore, syncDocumentDir: false },
				React.createElement(TelephonySoftphoneDialpad, {
					dialedNumber: "",
					onDigitClick: () => {},
					onBackspace: () => {},
					onDialCall: () => {},
					isAtsConnected: true,
					hasCalls: true,
					onOpenAtsSettings: () => {},
				}),
			),
		);
		assert.ok(kzDialpadHtml.includes(`placeholder="${kzSample}"`), `Expected country sample placeholder ${kzSample}`);

		const wsOnlyHeader = renderToStaticMarkup(
			React.createElement(TelephonyStudioHeader, {
				activeLineId: "1",
				isWsConnected: true,
				activeMobileTab: "journal",
				onTabChange: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(wsOnlyHeader.includes("Линия 1: АТС не подключена"));
		assert.equal(wsOnlyHeader.includes("Онлайн"), false);

		const footerAtsOff = renderToStaticMarkup(
			React.createElement(TelephonyStudioFooter, {
				hasDialed: false,
				dialedNumber: "",
				isNoteSaved: false,
				hasSelectedCall: false,
				activeMobileTab: "journal",
				isAtsConnected: false,
				onOpenAtsSettings: () => {},
				onBookAction: () => {},
				onPrimaryAction: () => {},
			}),
		);
		assert.equal(footerAtsOff.includes('data-testid="telephony-mobile-connect-ats-btn"'), false);
		assert.equal(footerAtsOff.includes('data-testid="telephony-secondary-book-btn"'), false);
		assert.equal(footerAtsOff.includes('data-testid="telephony-mobile-primary-call-btn"'), false);

		const callListEmptyAtsOff = renderToStaticMarkup(
			React.createElement(TelephonyCallList, {
				calls: [],
				selectedCallId: "",
				onSelectCall: () => {},
				searchQuery: "",
				onSearchChange: () => {},
				activeFilter: "all",
				onFilterChange: () => {},
				activeMobileTab: "journal",
				isAtsConnected: false,
				onOpenAtsSettings: () => {},
			}),
		);
		assert.equal(callListEmptyAtsOff.includes("Открыть набор"), false);
		assert.equal(callListEmptyAtsOff.includes("автоматически"), false);
		assert.ok(callListEmptyAtsOff.includes("Подключить АТС"));

		const dialpadAtsOn = renderToStaticMarkup(
			React.createElement(TelephonySoftphoneDialpad, {
				dialedNumber: "",
				onDigitClick: () => {},
				onBackspace: () => {},
				onDialCall: () => {},
				isAtsConnected: true,
				onOpenAtsSettings: () => {},
			}),
		);
		assert.ok(dialpadAtsOn.includes('data-testid="telephony-dialpad-call-btn"'));

		const filterTabsHtml = renderToStaticMarkup(
			React.createElement(TelephonyFilterTabs, {
				totalCount: 0,
				missedCount: 0,
				recordedCount: 0,
				activeFilter: "all",
				onFilterChange: () => {},
			}),
		);
		assert.ok(filterTabsHtml.includes("grid-cols-1 gap-2"));
		assert.ok(filterTabsHtml.includes("sm:grid-cols-3"));
		assert.equal(filterTabsHtml.includes("font-mono"), false);
	});

	it("3. HygieneStudioModal unifies 2 tabs across PC/mobile, uses concise footer with Cancel, removes OHI-S duplicate, and resolves prices honestly from serviceCatalog", () => {
		const modalHtml = renderToStaticMarkup(
			React.createElement(HygieneStudioModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Тест Пациент",
			}),
		);
		assert.ok(modalHtml.includes("dente-segmented-bar"));
		assert.ok(modalHtml.includes("Процедуры у кресла"));
		assert.ok(modalHtml.includes("Памятка для пациента"));
		const segMatch = modalHtml.match(/<div[^>]*role="tablist"[^>]*>/);
		assert.ok(segMatch, "Hygiene DenteSegmented tablist must render");
		assert.equal(segMatch[0].includes("md:w-full"), false, "Hygiene DenteSegmented must NOT stretch full-width on desktop");
		assert.ok(segMatch[0].includes("md:w-auto"), "Hygiene DenteSegmented must shrink-wrap on desktop");
		assert.ok(segMatch[0].includes("md:w-fit"), "Hygiene DenteSegmented must apply md:w-fit");
		assert.equal(modalHtml.includes("Индекс OHI-S | Протокол"), false);
		assert.ok(modalHtml.includes("· Индекс OHI-S, чистка и домашний уход"));
		assert.equal(modalHtml.includes("• Индекс OHI-S"), false);
		assert.ok(modalHtml.includes("Цена из прайса при выборе") === false);
		assert.ok(modalHtml.includes("По прейскуранту"));
		assert.ok(modalHtml.includes("налёта"));
		assert.equal(modalHtml.includes("зубного налета"), false);
		assert.ok(modalHtml.includes("твёрдых тканей"));
		assert.equal(modalHtml.includes("твердых тканей"), false);
		assert.ok(modalHtml.includes("· не измерено"));
		assert.equal(modalHtml.includes("Из шаблона"), false);
		assert.equal(modalHtml.includes("5 500"), false, "Must NOT display hardcoded 5 500 ₽ when clinic serviceCatalog has no matching item");
		assert.equal(modalHtml.includes("6 200"), false);
		assert.ok(modalHtml.includes("Необязательно: выберите, чтобы добавить в счёт и списать материалы"));

		const liveMatch = resolveHygieneProtocolPrice(CLEANING_PROTOCOLS[0], [
			{
				id: "svc-1",
				code: "A16.07.051",
				title: "Профгигиена",
				category: "hygiene",
				basePriceKopecks: 790000,
				active: true,
			} as never,
		]);
		assert.deepEqual(liveMatch, { priceKopecks: 790000, source: "clinic_pricelist" });

		const unlinkedMatch = resolveHygieneProtocolPrice(CLEANING_PROTOCOLS[0], []);
		assert.deepEqual(unlinkedMatch, { priceKopecks: null, source: "template_unlinked" });

		const protocolHtmlWithLive = renderToStaticMarkup(
			React.createElement(HygieneStudioProtocolSection, {
				selectedProtocol: null,
				setSelectedProtocol: () => {},
				serviceCatalog: [
					{
						id: "svc-1",
						code: "A16.07.051",
						title: "Профгигиена",
						category: "hygiene",
						basePriceKopecks: 790000,
						active: true,
					} as never,
				],
			}),
		);
		assert.ok(protocolHtmlWithLive.includes("7") && protocolHtmlWithLive.includes("900"));
		assert.ok(protocolHtmlWithLive.includes("Не в прайсе"), "Unmatched protocols must clearly show 'Не в прайсе' when clinic catalog exists");

		const footerHtml = renderToStaticMarkup(
			React.createElement(HygieneStudioFooter, {
				onClose: () => {},
				handlePrint: () => {},
				handleCopyMemo: () => {},
				handleCommit: () => {},
				isSubmitting: false,
			}),
		);
		assert.ok(footerHtml.includes("Печать памятки"));
		assert.equal(footerHtml.includes("Распечатать памятку"), false);
		assert.ok(footerHtml.includes("Отмена"));
		assert.ok(footerHtml.includes("hidden sm:flex"), "Mobile sticky footer must stay 1 row without secondary print/copy buttons");
		assert.equal(
			footerHtml.split("max-md:px-2.5").length - 1,
			2,
			"Both print and copy buttons must apply clean max-md:px-2.5 over :where(data-size='md')",
		);
		assert.equal(
			footerHtml.split("max-md:text-xs").length - 1,
			2,
			"Both print and copy buttons must apply clean max-md:text-xs over :where(data-size='md')",
		);
		assert.equal(footerHtml.includes(".dente-ui-btn]:"), false, "Must not keep legacy [&.dente-ui-btn]: override hacks after :where() Layer-0 fix");

		const ohisHtml = renderToStaticMarkup(
			React.createElement(HygieneStudioOhisSection, {
				ohisTeeth: {},
				setOhisTeeth: () => {},
				selectedOhiS: UNMEASURED_OHI_S_STATE,
			}),
		);
		assert.ok(ohisHtml.includes(">Лёгкий<"));
		assert.ok(ohisHtml.includes("max-md:px-1.5"));
		assert.equal(ohisHtml.includes(".dente-ui-btn]:"), false);
		assert.equal(ohisHtml.includes(">Хорошая<"), false);
		assert.ok(ohisHtml.includes("bg-[var(--paper)]"));
	});

	it("4. OrthodonticsStudioModal clears phantom elastic size, restores mobile drag handle, uses compact jaw button & DenteSegmented, and removes ellipsis", () => {
		const cssRoot = parseCss("components/orthodontics/styles/orthodonticsStudio.css");
		let handleWrapperDisplay = "";
		cssRoot.walkRules(".ortho-drag-handle-wrapper", (rule) => {
			if (rule.parent?.type === "root") {
				rule.walkDecls("display", (decl) => {
					handleWrapperDisplay = decl.value;
				});
			}
		});
		assert.equal(handleWrapperDisplay, "flex", "Mobile ortho drag handle wrapper must be visible (display: flex)");

		const modalHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsStudioModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "pat-ortho-559",
				patientName: "Смирнова Екатерина Васильевна",
			}),
		);
		assert.equal(modalHtml.includes("3/16"), false, "Must NOT preselect 3/16\" (4.5 oz) or 3/16 Medium when no elastic scheme is chosen");
		assert.ok(modalHtml.includes("Не задан"));
		assert.ok(modalHtml.includes("Схема тяг не выбрана"));
		assert.ok(modalHtml.includes("Нет расчёта\u00A0ТРГ"));
		assert.ok(modalHtml.includes("Визит через 4\u00A0недели"));
		assert.equal(modalHtml.includes("·\u00A0Визит через"), false, "Leading dot must not be baked into text span where it wraps onto line 2");
		assert.ok(modalHtml.includes("before:content-[&#x27;·&#x27;]") || modalHtml.includes("before:content-['·']"));
		assert.ok(modalHtml.includes("overflow-x-clip"));
		assert.ok(modalHtml.includes("leading-5"));
		assert.equal(modalHtml.includes("визит через 4 нед."), false);
		assert.ok(modalHtml.includes("ortho-drag-handle"));
		assert.ok(modalHtml.includes("Скопировать на нижнюю"));
		assert.ok(modalHtml.includes("shadow-none"));
		assert.ok(modalHtml.includes("NiTi термоактивный"));
		assert.equal(modalHtml.includes("NiTi Термоактивный"), false);
		assert.ok(modalHtml.includes("Дуги: верхняя 0.014&quot; · нижняя 0.014&quot;") || modalHtml.includes('Дуги: верхняя 0.014" · нижняя 0.014"'));
		assert.equal(modalHtml.includes("Перенести на нижнюю челюсть"), false);
		assert.ok(modalHtml.includes('title="Входящие домашние фото от пациента"'));
		assert.ok(modalHtml.includes('title="Студийный фотопротокол и расчёт ТРГ"'));
		assert.equal(modalHtml.includes("ortho-jaw-tab-active"), false);
		assert.ok(modalHtml.includes("dente-segmented-bar"));

		const modalHtmlWithScheme = renderToStaticMarkup(
			React.createElement(OrthodonticsStudioModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "pat-ortho-559-b",
				patientName: "Смирнова Екатерина Васильевна",
				initialProtocol: {
					...createDefaultOrthoProtocolState(),
					selectedElasticId: "c2_fox",
				},
			}),
		);
		assert.equal(
			modalHtmlWithScheme.includes("3/16"),
			false,
			"Must NOT fabricate 3/16\" (4.5 oz) or 3/16 Medium from default React state when elastic scheme is provided without choosing a size",
		);
		assert.ok(modalHtmlWithScheme.includes("Не задан"));

		const tabsHtmlNoElastic = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, {
				activeTab: "brackets",
				protocol: createDefaultOrthoProtocolState(),
				setProtocol: () => {},
				selectedElasticSize: "3/16 Medium",
				setSelectedElasticSize: () => {},
				handleToggleAction: () => {},
				handleSyncUpperToLower: () => {},
				handleAdvanceAlignerStep: () => {},
				handleTogglePhotoSlot: () => {},
				handleCopyText: () => {},
				soapSummary: "",
				memoText: "",
				onOpenPhotoModal: () => {},
				onOpenCephModal: () => {},
			}),
		);
		assert.equal(tabsHtmlNoElastic.includes("3/16"), false, "Empty selectedElasticId must hide stale size value in select");
		assert.ok(tabsHtmlNoElastic.includes("Не задан"));

		const memoWithoutSize = formatOrthodonticPatientMemo({
			clinicName: "Клиника",
			doctorName: "Врач",
			patientName: "Пациент",
			bracketSystem: "Брекет-система",
			elasticScheme: "Класс II",
		});
		assert.equal(memoWithoutSize.includes('3/16" Medium'), false, "Memo must NOT fabricate 3/16\" Medium when elasticSize is absent");
	});

	it("5. PatientRecallsHubModal uses DenteSegmented tabs, keeps mobile subtitle counter & view toggle, eliminates duplicate hygiene tag, and adds scroll fade", () => {
		const presetCss = parseCss("components/recalls/styles/recallPresets.css");
		let borderDecl = "";
		let mobileFlexWrap = "";
		presetCss.walkRules(".recall-solo-presets", (rule) => {
			if (rule.parent?.type === "atrule" && rule.parent.name === "media") {
				rule.walkDecls("flex-wrap", (d) => {
					mobileFlexWrap = d.value;
				});
			} else {
				rule.walkDecls("border", (d) => {
					borderDecl = d.value;
				});
			}
		});
		assert.equal(borderDecl, "none", "Expected no border on .recall-solo-presets");
		assert.equal(mobileFlexWrap, "wrap", "Mobile .recall-solo-presets must wrap cleanly so all 5 presets stay readable");

		const modalsCss = parseCss("components/recalls/styles/recallModals.css");
		let mobileInsideBorder = "";
		modalsCss.walkRules(".recall-manager-container--inside-surface", (rule) => {
			if (rule.parent?.type === "atrule" && rule.parent.name === "media") {
				rule.walkDecls("border", (d) => {
					mobileInsideBorder = d.value;
				});
			}
		});
		assert.equal(mobileInsideBorder, "none", "Mobile inside-surface container must clear top border to avoid double horizontal line");

		const pediatricPreset = RECALL_CYCLE_PRESETS.find((p) => p.id === "pediatric_fluoridation");
		assert.equal(pediatricPreset?.labelShort, "Детский приём 3 мес.");

		const hubHtml = renderToStaticMarkup(
			React.createElement(PatientRecallsHubModal, {
				isOpen: true,
				initialCandidates: [
					{
						id: "rec-559",
						patientId: "pat-559",
						fullName: "Волкова Анна Сергеевна",
						phone: "+7 (916) 442-18-90",
						cycleType: "standard_prophylaxis",
						lastVisitDate: "2026-01-01",
						dueDate: "2026-07-01",
						daysOverdue: 0,
						urgencyStatus: "due_now",
						status: "due_now",
						attendingDoctorId: "doc-1",
						attendingDoctorName: "Соколов А. В.",
						historicalRevenueRub: 12000,
						visitsCount: 2,
						clinicalNotes: "Плановая гигиена",
					},
				],
			}),
		);
		assert.ok(hubHtml.includes("1 пациент в очереди"));
		assert.equal(hubHtml.includes("max-md:hidden"), false, "Subtitle counter must stay visible on mobile");
		const recallsSegMatch = hubHtml.match(/<div[^>]*aria-label="Разделы профосмотров"[^>]*>/);
		assert.ok(recallsSegMatch, "RecallHubTabSwitcher DenteSegmented must render");
		assert.equal(recallsSegMatch[0].includes("md:w-full"), false, "RecallHubTabSwitcher must not force equal-width truncation on desktop");
		assert.ok(recallsSegMatch[0].includes("md:w-auto"));
		assert.ok(recallsSegMatch[0].includes("md:w-fit"));
		assert.ok(recallsSegMatch[0].includes("ring-1"), "RecallHubTabSwitcher track must stay clearly separated on Light header");
		assert.ok(hubHtml.includes("Обзвон"));
		assert.ok(hubHtml.includes("Плановые осмотры"));
		assert.ok(hubHtml.includes('data-testid="recalls-mobile-view-toggle"'));

		const emptyHubHtml = renderToStaticMarkup(
			React.createElement(PatientRecallsHubModal, {
				isOpen: true,
				initialCandidates: [],
			}),
		);
		assert.ok(emptyHubHtml.includes("max-w-[760px]"), "Empty recalls modal must stay compact (size='lg') instead of 1360x780 hangar");
		assert.equal(emptyHubHtml.includes('data-testid="preset-all-urgent"'), false, "Empty recalls modal must hide filter preset strip");
		assert.ok(emptyHubHtml.includes("Приглашений на профосмотр пока нет"));
		assert.ok(emptyHubHtml.includes("recall-empty-title text-balance"));
		assert.ok(emptyHubHtml.includes('data-testid="recalls-empty-open-schedule-btn"'));
		assert.ok(emptyHubHtml.includes("Открыть расписание"));

		const emptyTaskCallsHtml = renderToStaticMarkup(
			React.createElement(PatientRecallsTaskCallsTab, {
				taskCallCandidates: [],
				searchQuery: "",
				onSearchQueryChange: () => {},
				selectedTaskCallType: "all",
				onSelectTaskCallType: () => {},
				activeTaskCallScriptType: null,
				onToggleTaskCallScriptType: () => {},
				onWhatsApp: () => {},
				onTelegram: () => {},
				onBook: () => {},
				onStatusUpdate: () => {},
				onOpenSchedule: () => {},
			}),
		);
		assert.ok(emptyTaskCallsHtml.includes("recall-empty-title text-balance"));
		assert.ok(emptyTaskCallsHtml.includes('data-testid="recalls-task-calls-open-schedule-btn"'));

		let emptyIconColor = "";
		modalsCss.walkRules(".recall-empty-icon", (rule) => {
			rule.walkDecls("color", (d) => {
				emptyIconColor = d.value;
			});
		});
		assert.equal(emptyIconColor, "var(--ink-muted)", "Empty recall icon must use calm var(--ink-muted) without unsafe var(--primary) foreground or dark neon");

		const hygieneCardHtml = renderToStaticMarkup(
			React.createElement(RecallPatientRowCard, {
				candidate: {
					id: "rec-h",
					patientId: "pat-h",
					fullName: "Тест",
					phone: "+7 (916) 000-00-00",
					cycleType: "standard_prophylaxis",
					lastVisitDate: "2026-01-01",
					dueDate: "2026-07-01",
					daysOverdue: 0,
					urgencyStatus: "due_now",
					status: "due_now",
					attendingDoctorId: "doc-1",
					attendingDoctorName: "Врач",
					historicalRevenueRub: 0,
					visitsCount: 1,
					clinicalNotes: "",
				},
				onBook: () => {},
				onToggleScript: () => {},
				onWhatsApp: () => {},
				onTelegram: () => {},
				onCopySms: () => {},
				onStatusUpdate: () => {},
			}),
		);
		assert.ok(hygieneCardHtml.includes("Плановая гигиена и осмотр (6 мес.)"));
		assert.equal(hygieneCardHtml.includes("recall-cycle-tag"), false, "Must avoid duplicate hygiene cycle tag for standard prophylaxis");
	});
});
