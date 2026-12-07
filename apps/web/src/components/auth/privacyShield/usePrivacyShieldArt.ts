import { useEffect, useState } from "react";
import { logger } from "../../../utils/logger";
import {
	isAtmosphereLowSpecActive,
	isSaveDataOrSlowConnection,
	loadRichAtmosphereManifest,
	loadStarterAtmosphereManifest,
	mergeAtmosphereManifests,
	readAtmosphereSettings,
} from "../atmospherePreferences";
import {
	type AuthArtItem,
	getCurrentTimeSlot,
	selectAuthArt,
} from "../authArtSelector";

export function usePrivacyShieldArt(isOpen: boolean) {
	const [manifest, setManifest] = useState<AuthArtItem[]>([]);
	const [selectedArt, setSelectedArt] = useState<AuthArtItem | null>(null);
	const [artLoaded, setArtLoaded] = useState(false);
	const [artError, setArtError] = useState(false);

	useEffect(() => {
		setArtLoaded(false);
		setArtError(false);
	}, [selectedArt]);

	useEffect(() => {
		if (!isOpen) return;
		let isMounted = true;
		loadStarterAtmosphereManifest()
			.then((starter) => {
				if (!isMounted) return;
				setManifest(starter);
				if (!isSaveDataOrSlowConnection() && !isAtmosphereLowSpecActive()) {
					void loadRichAtmosphereManifest().then((rich) => {
						if (isMounted && rich.length > 0) {
							setManifest(mergeAtmosphereManifests(starter, rich));
						}
					});
				}
			})
			.catch((err: unknown) => {
				logger.warn("[DoctorPrivacyShield] Failed to load auth art manifest:", err);
			});
		return () => {
			isMounted = false;
		};
	}, [isOpen]);

	useEffect(() => {
		if (!isOpen || manifest.length === 0) {
			setSelectedArt(null);
			return;
		}
		const settings = readAtmosphereSettings();
		if (!settings.enabled) {
			setSelectedArt(null);
			return;
		}
		const themeAttr =
			typeof document !== "undefined"
				? document.documentElement.getAttribute("data-theme") ?? undefined
				: undefined;
		const slot = settings.dynamicByTimeOfDay ? getCurrentTimeSlot(themeAttr) : "day";
		const isReducedMotion =
			typeof window !== "undefined" &&
			(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);

		const art = selectAuthArt(manifest, {
			pack: settings.pack,
			slot,
			saveData: isSaveDataOrSlowConnection(),
			reducedMotion: isReducedMotion,
			theme: themeAttr,
		});
		setSelectedArt(art);
	}, [isOpen, manifest]);

	return { selectedArt, artLoaded, setArtLoaded, artError, setArtError };
}
