import { BellRing, Bot, MessageCircle } from "lucide-react";
import { useState, useEffect } from "react";
import "./SettingsMessengersTab.css";

import { useAppLogicContext } from "../../contexts/AppLogicContext";
import { useSettingsDerivations } from "../../useSettingsDerivations";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui";
import { MaxSettingsPanel } from "./MaxSettingsPanel.js";
import { MessengersOverviewCard } from "./MessengersOverviewCard.js";
import { ReminderCadenceConfigPanel } from "./ReminderCadenceConfigPanel.js";
import { SettingsMessageTemplatesTab } from "./SettingsMessageTemplatesTab.js";
import { SettingsTelegramTab } from "./SettingsTelegramTab.js";
import { VkIntegrationHub } from "./VkIntegrationHub.js";
import { WhatsappSettingsPanel } from "./WhatsappSettingsPanel.js";
import { BotOnboardingWizard } from "./telegram/BotOnboardingWizard.js";
import { BotStudioModal } from "./telegram/BotStudioModal.js";

interface StaffOption {
	id: string;
	fullName: string;
	role?: string | undefined;
}

export type MessengerTabId =
	| "cadence"
	| "telegram"
	| "vk"
	| "whatsapp"
	| "max"
	| "templates";

/*
 * Контракт вкладки: только то, что она реально читает из объединённого мешка.
 * Аннотация обязательна — useAppLogic объявлен с динамическим возвратом
 * (apps/web/src/useAppLogic.tsx:934), поэтому appLogic, derivations и результат
 * Object.assign имеют динамический тип, и снятие кастов само по себе не включает ни
 * одной проверки. С этой аннотацией опечатка в имени пропса становится ошибкой.
 *
 * serverBaseUrl — шов для развёртываний, где API живёт не на том же хосте, что
 * SPA. Сегодня его НИКТО не заполняет: производителя нет ни в useAppLogic, ни в
 * SettingsView.settingsProps (там `Record<string, unknown>`, тоже стирающий типы).
 * Поэтому значение всегда undefined, и WhatsappSettingsPanel/MaxSettingsPanel
 * всегда уходят на свой запасной путь window.location.origin. Шов сохранён и
 * типизирован, но URL здесь не выдумывается: VITE_API_URL несёт суффикс /api,
 * а строители вебхуков дописывают /api сами.
 */
type MessengersMergedProps = {
	staffOptions?: StaffOption[] | undefined;
	serverBaseUrl?: string | undefined;
};

export function SettingsMessengersTab({
	props: incomingProps,
	settingsTab,
}: {
	props?: MessengersMergedProps;
	settingsTab: string;
}) {
	const appLogic = useAppLogicContext();
	const derivations = useSettingsDerivations();
	/*
	 * mergedBag остаётся непроверяемым намеренно: он целиком передаётся вниз в
	 * SettingsTelegramTab, у которого свой (пока тоже нетипизированный) набор
	 * пропсов. Сужать его до двух полей нельзя — во время исполнения вниз уходят
	 * все поля, и узкий тип соврал бы читателю о том, что нужно дочерней вкладке.
	 */
	const mergedBag = Object.assign({}, appLogic, derivations, incomingProps);
	const props: MessengersMergedProps = mergedBag;
	const [activeMessenger, setActiveMessenger] = useState<MessengerTabId>(
		settingsTab === "telegram" ? "telegram" : "cadence",
	);
	const [isBotStudioOpen, setIsBotStudioOpen] = useState<boolean>(false);

	useEffect(() => {
		if (settingsTab === "telegram") {
			setActiveMessenger("telegram");
		}
	}, [settingsTab]);

	if (settingsTab !== "messengers" && settingsTab !== "telegram") return null;

	const staffOptions = props.staffOptions ?? [];
	const serverBaseUrl = props.serverBaseUrl;

	return (
		<section className="messengers-settings" aria-label="Мессенджеры клиники">
			<div className="messengers-settings-header">
				<div className="flex gap-4">
					<MessageCircle aria-hidden="true" />
					<div>
						<p className="eyebrow">Мессенджеры и каденции</p>
						<h2>Уведомления и мессенджеры клиники</h2>
						<p>
							Настройка цепочек напоминаний пациентам (24ч до визита, 2ч с навигацией, 24ч после операции)
							и каналов доставки через WhatsApp, Telegram, ВКонтакте и SMS.
						</p>
					</div>
				</div>
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={() => setIsBotStudioOpen(true)}
					className="shrink-0 self-start mt-1"
					leftIcon={<Bot size={14} />}
				>
					<span>Настройка бота-ассистента</span>
				</DenteButton>
			</div>

			{/* Master Omnichannel Overview Card (показывается для каналов связи, скрывается в каталоге шаблонов во избежание слоеного пирога) */}
			{activeMessenger !== "templates" && (
				<div className="my-5">
					<MessengersOverviewCard
						onSelectTab={(tabId) => {
							if (
								tabId === "telegram" ||
								tabId === "whatsapp" ||
								tabId === "vk" ||
								tabId === "max" ||
								tabId === "cadence" ||
								tabId === "templates"
							) {
								setActiveMessenger(tabId as MessengerTabId);
							} else {
								setActiveMessenger("telegram");
							}
						}}
						onOpenBotStudio={() => setIsBotStudioOpen(true)}
						onOpenOperatorDesk={() => {
							if (typeof appLogic?.setCurrentView === "function") {
								appLogic.setCurrentView("communications");
							} else {
								showToast("Переход в диалоги оператора ботов", "info");
							}
						}}
					/>
				</div>
			)}

			<div
				className="messenger-channel-tabs"
				role="tablist"
				aria-label="Каналы мессенджеров"
			>
				<DenteButton
					role="tab"
					variant={activeMessenger === "cadence" ? "secondary" : "ghost"}
					size="sm"
					aria-selected={activeMessenger === "cadence"}
					aria-controls="messenger-panel-cadence"
					id="messenger-tab-cadence"
					type="button"
					onClick={() => setActiveMessenger("cadence")}
					className={`messenger-channel-tab${activeMessenger === "cadence" ? " active" : ""}`}
				>
					<span
						className="messenger-tab-badge cadence-badge"
						aria-hidden="true"
					>
						<BellRing size={11} /> 24h
					</span>
					Каденция напоминаний
				</DenteButton>

				<DenteButton
					role="tab"
					variant={activeMessenger === "telegram" ? "secondary" : "ghost"}
					size="sm"
					aria-selected={activeMessenger === "telegram"}
					aria-controls="messenger-panel-telegram"
					id="messenger-tab-telegram"
					type="button"
					onClick={() => setActiveMessenger("telegram")}
					className={`messenger-channel-tab${activeMessenger === "telegram" ? " active" : ""}`}
				>
					<span className="messenger-tab-badge tg-badge" aria-hidden="true">
						TG
					</span>
					Telegram-бот
				</DenteButton>

				<DenteButton
					role="tab"
					variant={activeMessenger === "vk" ? "secondary" : "ghost"}
					size="sm"
					aria-selected={activeMessenger === "vk"}
					aria-controls="messenger-panel-vk"
					id="messenger-tab-vk"
					type="button"
					onClick={() => setActiveMessenger("vk")}
					className={`messenger-channel-tab${activeMessenger === "vk" ? " active" : ""}`}
				>
					<span className="messenger-tab-badge vk-badge" aria-hidden="true">
						VK
					</span>
					ВКонтакте
				</DenteButton>

				<DenteButton
					role="tab"
					variant={activeMessenger === "whatsapp" ? "secondary" : "ghost"}
					size="sm"
					aria-selected={activeMessenger === "whatsapp"}
					aria-controls="messenger-panel-whatsapp"
					id="messenger-tab-whatsapp"
					type="button"
					onClick={() => setActiveMessenger("whatsapp")}
					className={`messenger-channel-tab${activeMessenger === "whatsapp" ? " active" : ""}`}
				>
					<span className="messenger-tab-badge wa-badge" aria-hidden="true">
						WA
					</span>
					WhatsApp Business
				</DenteButton>

				<DenteButton
					role="tab"
					variant={activeMessenger === "max" ? "secondary" : "ghost"}
					size="sm"
					aria-selected={activeMessenger === "max"}
					aria-controls="messenger-panel-max"
					id="messenger-tab-max"
					type="button"
					onClick={() => setActiveMessenger("max")}
					className={`messenger-channel-tab${activeMessenger === "max" ? " active" : ""}`}
				>
					<span className="messenger-tab-badge max-badge" aria-hidden="true">
						MAX
					</span>
					MAX (VK Max)
				</DenteButton>

				<DenteButton
					role="tab"
					variant={activeMessenger === "templates" ? "secondary" : "ghost"}
					size="sm"
					aria-selected={activeMessenger === "templates"}
					aria-controls="messenger-panel-templates"
					id="messenger-tab-templates"
					type="button"
					onClick={() => setActiveMessenger("templates")}
					className={`messenger-channel-tab${activeMessenger === "templates" ? " active" : ""}`}
				>
					<span
						className="messenger-tab-badge templates-badge"
						aria-hidden="true"
					>
						TXT
					</span>
					Шаблоны сообщений
				</DenteButton>
			</div>

			{activeMessenger === "cadence" && (
				<div
					id="messenger-panel-cadence"
					role="tabpanel"
					aria-labelledby="messenger-tab-cadence"
				>
					<ReminderCadenceConfigPanel />
				</div>
			)}

			{activeMessenger === "telegram" && (
				<div
					id="messenger-panel-telegram"
					role="tabpanel"
					aria-labelledby="messenger-tab-telegram"
				>
					<SettingsTelegramTab props={mergedBag} settingsTab="telegram" />
				</div>
			)}

			{activeMessenger === "vk" && (
				<div
					id="messenger-panel-vk"
					role="tabpanel"
					aria-labelledby="messenger-tab-vk"
				>
					<VkIntegrationHub serverBaseUrl={serverBaseUrl} />
				</div>
			)}

			{activeMessenger === "whatsapp" && (
				<div
					id="messenger-panel-whatsapp"
					role="tabpanel"
					aria-labelledby="messenger-tab-whatsapp"
				>
					<WhatsappSettingsPanel
						staffOptions={staffOptions}
						serverBaseUrl={serverBaseUrl}
					/>
				</div>
			)}

			{activeMessenger === "max" && (
				<div
					id="messenger-panel-max"
					role="tabpanel"
					aria-labelledby="messenger-tab-max"
				>
					<MaxSettingsPanel
						staffOptions={staffOptions}
						serverBaseUrl={serverBaseUrl}
					/>
				</div>
			)}

			{activeMessenger === "templates" && (
				<div
					id="messenger-panel-templates"
					role="tabpanel"
					aria-labelledby="messenger-tab-templates"
				>
					<SettingsMessageTemplatesTab />
				</div>
			)}

			<BotStudioModal
				isOpen={isBotStudioOpen}
				onClose={() => setIsBotStudioOpen(false)}
				parentProps={mergedBag}
				initialChannel={
					activeMessenger === "vk"
						? "vk"
						: activeMessenger === "whatsapp"
							? "whatsapp"
							: activeMessenger === "max"
								? "max"
								: "telegram"
				}
			/>
		</section>
	);
}
