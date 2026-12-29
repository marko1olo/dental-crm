/**
 * trainingTourHeaderAndTracks.test.tsx — Поведенческие тесты B.5:
 * 1. TrainingTourTooltipHeader (канонический tooltip/TrainingTourTooltipHeader) использует <DenteSelect>
 *    со всеми 14 треками без обрезаемой ленты табов overflow-x-auto и без слепых кастов.
 * 2. Статьи Базы знаний (вкл. "schedule") ведут на релевантные треки с верным стартовым viewTarget.
 * 3. Все 14 треков в CLINICAL_QUEST_TRACKS свободны от тех-таймингов ("50 миллисекунд", "0 мс") и дев-жаргона.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CLINICAL_QUEST_TRACKS } from "../trainingTourModules/questCatalogTracks";
import { getDefaultQuestProgress } from "../trainingTourModules/questProgressStateMachine";
import { TrainingTourTooltipHeader } from "../trainingTourModules/tooltip/TrainingTourTooltipHeader";
import { TrainingTourStepTooltip } from "../trainingTourModules/TrainingTourStepTooltip";
import { DoctorClinicalTrainingTour } from "../DoctorClinicalTrainingTour";
import { ILLUSTRATED_KB_ARTICLES, getKnowledgeArticleById } from "../../help/knowledgeArticlesData";
import { CLINICAL_GUIDES } from "../../help/clinicalHelpCatalog";
import type { QuestTrackId } from "../trainingTourModules/trainingTourTypes";

const FORBIDDEN_TOUR_JARGON =
	/миллисекунд|\b\d+\s*мс\b|\b\d+\s*ms\b|1\s*клик|один\s*клик|\b403\b|\bWCAG\b|slate-950|\bUUID\b|\bAPI\b|\bLLM\b|\bRAG\b|\bSOAP\b|043\/у|804н|54-ФЗ|257\/у|ФФД\s*1\.2|\bПСО\b|P&L|\bROI\b|целых\s+копейках|точностью\s+до\s+копейки/i;

describe("B.5 TrainingTourTooltipHeader, Knowledge Base track links & Tour Copy Purity", () => {
	it("1. TrainingTourTooltipHeader & TrainingTourStepTooltip render DenteSelect for all 14 tracks without clipped horizontal tab strip", () => {
		const progress = {
			...getDefaultQuestProgress(),
			activeTrackId: "senior_admin" as const,
		};
		const activeTrack = CLINICAL_QUEST_TRACKS.find((t) => t.id === "senior_admin");
		assert.ok(activeTrack && activeTrack.steps[0]);

		const tooltipHtml = renderToStaticMarkup(
			React.createElement(TrainingTourStepTooltip, {
				cardRef: { current: null },
				cardPositionStyle: { position: "fixed", top: 20, left: 20, zIndex: 190 },
				activeTrack,
				currentStep: activeTrack.steps[0],
				currentStepIndex: 0,
				progress,
				progressPercentage: 33,
				isTrackCompleted: false,
				nextTrack: null,
				onClose: () => {},
				onTrackChange: () => {},
				onResetTrack: () => {},
				onFocusTarget: () => {},
				onNeverShowAgain: () => {},
				onPrev: () => {},
				onSkip: () => {},
				onStepAccomplished: () => {},
			}),
		);

		assert.ok(
			tooltipHtml.includes('data-testid="training-tour-track-select"'),
			"Tooltip header must render DenteSelect track selector",
		);
		assert.ok(
			tooltipHtml.includes("Старший администратор"),
			"Active track full title must be shown cleanly without 'Ст. а...' clipping",
		);
		assert.equal(
			tooltipHtml.includes("overflow-x-auto no-scrollbar"),
			false,
			"Old clipped horizontal 14-button tab strip must not be rendered",
		);
		assert.equal(
			tooltipHtml.includes("font-medium truncate"),
			false,
			"Shortcut badge must wrap cleanly without truncate/ellipsis clipping",
		);
	});

	it("1b. Mobile BottomSheet tour renders DenteSelect track selector with all 14 tracks and >=44px touch height", () => {
		const mobileHtml = renderToStaticMarkup(
			React.createElement(DoctorClinicalTrainingTour, {
				forceOpen: true,
				forceMobileBottomSheet: true,
			}),
		);
		assert.ok(mobileHtml.includes('data-testid="training-tour-mobile-bottom-sheet"'));
		assert.ok(mobileHtml.includes('data-testid="training-tour-track-select"'));
		assert.ok(mobileHtml.includes("max-md:min-h-[44px]"));
		assert.ok(mobileHtml.includes("Соло-врач") || mobileHtml.includes("Врач"));
	});

	it("2. TrainingTourTooltipHeader passes all 14 options to DenteSelect and guards onTrackChange against unknown track IDs", () => {
		const selected: QuestTrackId[] = [];
		const progress = {
			...getDefaultQuestProgress(),
			activeTrackId: "solo_doctor" as const,
			tracksProgress: {
				...getDefaultQuestProgress().tracksProgress,
				doctor: {
					completed: true,
					completedStepIds: ["doctor_my_shift"],
					lastStepIndex: 2,
				},
			},
		};

		const tree = TrainingTourTooltipHeader({
			progress,
			progressPercentage: 25,
			onTrackChange: (id) => selected.push(id),
			onClose: () => {},
		});

		const headerRow = tree.props.children[0];
		const selectWrap = headerRow.props.children[0];
		const selectEl = selectWrap.props.children;
		const options: ReadonlyArray<{ value: string; label: string }> = selectEl.props.options;

		assert.equal(options.length, 14, "DenteSelect must expose all 14 clinical role tracks");
		assert.deepEqual(
			options.map((o) => o.value),
			CLINICAL_QUEST_TRACKS.map((t) => t.id),
		);
		assert.ok(
			options.find((o) => o.value === "doctor")?.label.startsWith("✓ "),
			"Completed tracks must show completion checkmark",
		);

		selectEl.props.onChange("imaging_diagnostics");
		selectEl.props.onChange("non_existent_track_id");
		assert.deepEqual(selected, ["imaging_diagnostics"], "Invalid track values must be ignored safely");
	});

	it("3. KB article 'schedule' and domain articles map to valid tracks whose first step matches targetView", () => {
		const trackById = new Map<string, (typeof CLINICAL_QUEST_TRACKS)[number]>(
			CLINICAL_QUEST_TRACKS.map((t) => [t.id, t]),
		);

		for (const article of ILLUSTRATED_KB_ARTICLES) {
			const track = trackById.get(article.tourTrack);
			assert.ok(
				track,
				`KB article "${article.id}" references missing tourTrack "${article.tourTrack}"`,
			);
		}

		const scheduleArticle = getKnowledgeArticleById("schedule");
		const scheduleTrack = trackById.get(scheduleArticle.tourTrack);
		assert.ok(scheduleTrack);
		assert.equal(
			scheduleTrack.steps[0]?.viewTarget,
			"schedule",
			"Schedule KB article tour must start on #schedule, not #patients",
		);

		const directScreenPairs: ReadonlyArray<{ articleId: string; expectedFirstView: string }> = [
			{ articleId: "schedule", expectedFirstView: "schedule" },
			{ articleId: "imaging_cbct", expectedFirstView: "imaging" },
			{ articleId: "cashbox", expectedFirstView: "finance" },
			{ articleId: "warehouse_sanpin", expectedFirstView: "inventory" },
			{ articleId: "dental_lab", expectedFirstView: "lab" },
			{ articleId: "lan_backup", expectedFirstView: "settings" },
		];
		for (const pair of directScreenPairs) {
			const art = getKnowledgeArticleById(pair.articleId);
			const track = trackById.get(art.tourTrack);
			assert.ok(track);
			assert.equal(
				track.steps[0]?.viewTarget,
				pair.expectedFirstView,
				`KB article "${pair.articleId}" track "${art.tourTrack}" must open on #${pair.expectedFirstView}`,
			);
		}

		const legacyScheduleGuide = CLINICAL_GUIDES.find((g) => g.id === "schedule");
		assert.ok(legacyScheduleGuide);
		assert.equal(
			trackById.get(legacyScheduleGuide.tourTrack ?? "")?.steps[0]?.viewTarget,
			"schedule",
		);
	});

	it("4. All 14 clinical quest tracks have 0 tech timings ('50 миллисекунд', '0 мс') and 0 forbidden dev jargon", () => {
		for (const track of CLINICAL_QUEST_TRACKS) {
			const trackText = `${track.title} ${track.shortTitle} ${track.description} ${track.roleBadge}`;
			assert.equal(
				FORBIDDEN_TOUR_JARGON.test(trackText),
				false,
				`Track "${track.id}" metadata contains forbidden jargon: ${trackText}`,
			);

			for (const step of track.steps) {
				const stepText = [
					step.title,
					step.badge,
					step.description,
					step.clinicalTip,
					step.shortcutBadge,
					step.actionLabel,
					step.rewardBadge,
				].join(" | ");
				assert.equal(
					FORBIDDEN_TOUR_JARGON.test(stepText),
					false,
					`Track "${track.id}" step "${step.id}" contains forbidden jargon/timing: ${stepText}`,
				);
			}
		}
	});
});
