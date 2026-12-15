import { type IntercomLocationItem, type StaffChatChannel, type StaffMemberPresenceItem } from "@dental/shared";
import { useCallback, useState } from "react";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import {
	fetchStaffChatChannelsApi,
	fetchStaffChatLocationsApi,
	fetchStaffChatMembersApi,
} from "../../../services/communicationsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { getDemoChannels, getDemoLocations } from "./staffMessengerDemoData";

export function useStaffChannels(cabinetNumber = "Каб. 1") {
	const [channels, setChannels] = useState<StaffChatChannel[]>([]);
	const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
	const [members, setMembers] = useState<StaffMemberPresenceItem[]>([]);
	const [locations, setLocations] = useState<IntercomLocationItem[]>([]);
	const [selectedLocation, setSelectedLocation] = useState(cabinetNumber);
	const [isLoading, setIsLoading] = useState(false);

	const loadLocations = useCallback(async () => {
		try {
			const loadedLocations = await fetchStaffChatLocationsApi();
			if (loadedLocations.length > 0) {
				setLocations(loadedLocations);
				const first = loadedLocations[0];
				if (first && (!selectedLocation || selectedLocation === "Каб. 1")) {
					setSelectedLocation(first.name);
				}
				return;
			}
		} catch (e) {
			clientLogger.error("Ошибка загрузки локаций:", e);
		}
		if (isDemoShowcaseMode()) {
			const fallback = getDemoLocations();
			setLocations(fallback);
			if (!selectedLocation && fallback[0]) setSelectedLocation(fallback[0].name);
		} else {
			setLocations([]);
		}
	}, [selectedLocation]);

	const loadChannels = useCallback(async () => {
		try {
			setIsLoading(true);
			const loadedChannels = await fetchStaffChatChannelsApi();
			if (loadedChannels.length > 0) {
				setChannels(loadedChannels);
				if (!activeChannelId) {
					const defaultCh = loadedChannels.find((c: StaffChatChannel) => c.slug === "general") || loadedChannels[0];
					if (defaultCh) setActiveChannelId(defaultCh.id);
				}
				return;
			}
			if (isDemoShowcaseMode()) {
				const fallback = getDemoChannels();
				setChannels(fallback);
				if (!activeChannelId && fallback[0]) setActiveChannelId(fallback[0].id);
			}
		} catch (e) {
			clientLogger.error("Ошибка загрузки каналов:", e);
			if (isDemoShowcaseMode()) {
				const fallback = getDemoChannels();
				setChannels(fallback);
				if (!activeChannelId && fallback[0]) setActiveChannelId(fallback[0].id);
			}
		} finally {
			setIsLoading(false);
		}
	}, [activeChannelId]);

	const loadMembers = useCallback(async () => {
		try {
			const loadedMembers = await fetchStaffChatMembersApi();
			setMembers(loadedMembers);
		} catch (e) {
			clientLogger.error("Ошибка загрузки сотрудников:", e);
		}
	}, []);

	return {
		channels, setChannels, activeChannelId, setActiveChannelId,
		members, setMembers, locations, setLocations,
		selectedLocation, setSelectedLocation, isLoading,
		loadLocations, loadChannels, loadMembers,
	};
}
