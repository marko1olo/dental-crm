import React from "react";
import { hydrateRoot } from "react-dom/client";
import type { HeroScenarioId } from "./WheelerHeroIsland";
import type { VoiceScenarioId } from "./VoiceDiaryDemoIsland";
import type { TcoCompetitorSlug } from "../data/competitorPricingAtlas";
import type { TariffCode } from "../data/tariffsConfig";

function parseJsonProps(raw: string | null): Record<string, unknown> {
	if (!raw) return {};
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
			const out: Record<string, unknown> = {};
			for (const [k, v] of Object.entries(parsed)) {
				out[k] = v;
			}
			return out;
		}
		return {};
	} catch (err) {
		console.warn("[DENTE Website] Invalid island props JSON:", err);
		return {};
	}
}

function isHeroScenario(val: unknown): val is HeroScenarioId {
	return val === "norma" || val === "implant_36" || val === "three_tier";
}

function isTariffCode(val: unknown): val is TariffCode {
	return val === "start_free" || val === "solo_1_3" || val === "clinic_pro" || val === "network_enterprise";
}

function isVoiceScenario(val: unknown): val is VoiceScenarioId {
	return val === "acute_pain" || val === "implant_consult" || val === "ortho_crown";
}

function isTcoVendor(val: unknown): val is TcoCompetitorSlug {
	return (
		val === "ident" ||
		val === "dentalpro" ||
		val === "renovatio" ||
		val === "stomx" ||
		val === "1c"
	);
}

async function mountIsland(el: Element): Promise<void> {
	if (el.getAttribute("data-hydrated") === "true") return;
	const name = el.getAttribute("data-island");
	if (!name) return;

	el.setAttribute("data-hydrated", "true");
	const props = parseJsonProps(el.getAttribute("data-props"));

	try {
		if (name === "WheelerHeroIsland") {
			const { WheelerHeroIsland } = await import("./WheelerHeroIsland");
			const initialScenario = isHeroScenario(props.initialScenario) ? props.initialScenario : undefined;
			hydrateRoot(el, <WheelerHeroIsland initialScenario={initialScenario} />);
			return;
		}
		if (name === "LossCalculatorIsland") {
			const { LossCalculatorIsland } = await import("./LossCalculatorIsland");
			const defaultChairs = typeof props.defaultChairs === "number" ? props.defaultChairs : undefined;
			const defaultAvgCheckRubles =
				typeof props.defaultAvgCheckRubles === "number" ? props.defaultAvgCheckRubles : undefined;
			const defaultPrimaryPatients =
				typeof props.defaultPrimaryPatients === "number" ? props.defaultPrimaryPatients : undefined;
			hydrateRoot(
				el,
				<LossCalculatorIsland
					defaultChairs={defaultChairs}
					defaultAvgCheckRubles={defaultAvgCheckRubles}
					defaultPrimaryPatients={defaultPrimaryPatients}
				/>,
			);
			return;
		}
		if (name === "WhiteLabelPhonePreviewIsland") {
			const { WhiteLabelPhonePreviewIsland } = await import("./WhiteLabelPhonePreviewIsland");
			const defaultClinicName =
				typeof props.defaultClinicName === "string" ? props.defaultClinicName : undefined;
			hydrateRoot(el, <WhiteLabelPhonePreviewIsland defaultClinicName={defaultClinicName} />);
			return;
		}
		if (name === "SelfServiceCheckoutIsland") {
			const { SelfServiceCheckoutIsland } = await import("./SelfServiceCheckoutIsland");
			const initialTariff = isTariffCode(props.initialTariff) ? props.initialTariff : undefined;
			hydrateRoot(el, <SelfServiceCheckoutIsland initialTariff={initialTariff} />);
			return;
		}
		if (name === "PartnerCabinetIsland") {
			const { PartnerCabinetIsland } = await import("./PartnerCabinetIsland");
			hydrateRoot(el, <PartnerCabinetIsland />);
			return;
		}
		if (name === "VoiceDiaryDemoIsland") {
			const { VoiceDiaryDemoIsland } = await import("./VoiceDiaryDemoIsland");
			const initialScenario = isVoiceScenario(props.initialScenario) ? props.initialScenario : undefined;
			const compact = typeof props.compact === "boolean" ? props.compact : undefined;
			hydrateRoot(
				el,
				<VoiceDiaryDemoIsland initialScenario={initialScenario} compact={compact} />,
			);
			return;
		}
		if (name === "CompetitorTcoIsland") {
			const { CompetitorTcoIsland } = await import("./CompetitorTcoIsland");
			const initialVendor = isTcoVendor(props.initialVendor) ? props.initialVendor : undefined;
			const initialChairs = typeof props.initialChairs === "number" ? props.initialChairs : undefined;
			const initialHorizonYears =
				props.initialHorizonYears === 1 || props.initialHorizonYears === 3
					? props.initialHorizonYears
					: undefined;
			const hideSelfVsLinkFor = isTcoVendor(props.hideSelfVsLinkFor)
				? props.hideSelfVsLinkFor
				: undefined;
			hydrateRoot(
				el,
				<CompetitorTcoIsland
					initialVendor={initialVendor}
					initialChairs={initialChairs}
					initialHorizonYears={initialHorizonYears}
					hideSelfVsLinkFor={hideSelfVsLinkFor}
				/>,
			);
		}
	} catch (err) {
		el.removeAttribute("data-hydrated");
		console.error(`[DENTE Website] Failed to hydrate island ${name}:`, err);
	}
}

export function bootIslands(): void {
	if (typeof document === "undefined") return;
	const nodes = Array.from(document.querySelectorAll("[data-island]"));
	if (nodes.length === 0) return;

	const visibleNodes: Element[] = [];
	for (const node of nodes) {
		const strategy = node.getAttribute("data-hydrate") ?? "load";
		if (strategy === "load") {
			void mountIsland(node);
		} else {
			visibleNodes.push(node);
		}
	}

	if (visibleNodes.length === 0) return;

	if (typeof IntersectionObserver === "undefined") {
		for (const node of visibleNodes) {
			void mountIsland(node);
		}
		return;
	}

	const observer = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				if (entry.isIntersecting) {
					observer.unobserve(entry.target);
					void mountIsland(entry.target);
				}
			}
		},
		{ rootMargin: "200px 0px" },
	);

	for (const node of visibleNodes) {
		observer.observe(node);
	}
}

bootIslands();
