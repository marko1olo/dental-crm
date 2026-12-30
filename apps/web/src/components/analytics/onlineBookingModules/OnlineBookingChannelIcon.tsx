import React from "react";
import { Activity, Globe, MapPin, MessageSquare, Send } from "lucide-react";
import type { SelfBookingChannelMetric } from "./onlineBookingTypes";

interface ChannelIconProps {
	readonly type: SelfBookingChannelMetric["iconType"];
}

export function OnlineBookingChannelIcon({ type }: ChannelIconProps) {
	switch (type) {
		case "globe":
			return <Globe size={16} className="text-[var(--teal-text)]" />;
		case "yandex":
			return <MapPin size={16} className="text-[var(--teal-text)]" />;
		case "gis":
			return <MapPin size={16} className="text-[var(--teal-text)]" />;
		case "prodoc":
			return <Activity size={16} className="text-[var(--teal-text)]" />;
		case "tg":
			return <Send size={16} className="text-[var(--teal-text)]" />;
		case "wa":
			return <MessageSquare size={16} className="text-[var(--teal-text)]" />;
		default:
			return <Globe size={16} className="text-[var(--teal-text)]" />;
	}
}
