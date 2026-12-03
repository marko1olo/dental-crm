import React, { type ChangeEvent } from "react";
import { Bot, Copy, Download, ExternalLink, RefreshCw } from "lucide-react";
import type {
	DenteTelegramChatLinkPublic,
	DenteTelegramLinkCodePublic,
	DenteTelegramLinkCodeCreated,
} from "@dental/shared";
import { EmptyState } from "../../EmptyState";
import { DenteButton } from "../../ui";

type SelectChangeEvent = ChangeEvent<HTMLSelectElement>;

export type TelegramChatLinkItem = DenteTelegramChatLinkPublic & {
	telegramUsername?: string | null | undefined;
	telegramChatId?: string | number | null | undefined;
};

export type TelegramLinkPropsBag = {
	createTelegramLinkCode?: (options?: unknown) => void;
	copyTelegramTextToClipboard?: (text: string, label: string) => void;
	downloadTelegramQrSvg?: (svg: string, filename: string) => void;
	formatDateTime?: (date: string | Date | undefined) => string;
	isTelegramLoading?: boolean;
	loadTelegramControlPlane?: () => void;
	telegramLinkSubjectType?: string;
	setTelegramLinkSubjectType?: (type: string) => void;
	normalizedTelegramLinkSubjectType?: string;
	setTelegramLinkCode?: (code: unknown) => void;
	setTelegramLinkActionState?: (state: string) => void;
	telegramLinkStaffId?: string;
	setTelegramLinkStaffId?: (id: string) => void;
	isTelegramLinkCreating?: boolean;
	telegramLinkCode?: DenteTelegramLinkCodeCreated | null;
	telegramLinkActionState?: string;
	telegramQrSvgToDataUrl?: (svg: string) => string;
	telegramChatLinkLedger?: { nextCursor?: string; filteredCount?: number };
	typedTelegramChatLinks?: TelegramChatLinkItem[];
	telegramSubjectName?: (type: string, id: string) => string;
	revokeTelegramChatLink?: (id: string) => Promise<void> | void;
	telegramRevokingLinkId?: string | null;
	loadMoreTelegramChatLinks?: () => Promise<void> | void;
	isTelegramChatLinksLoadingMore?: boolean;
	telegramLinkCodeLedger?: { nextCursor?: string; filteredCount?: number; pendingCount?: number };
	typedTelegramLinkCodes?: DenteTelegramLinkCodePublic[];
	telegramLinkCodeStatusLabels?: Record<string, string>;
	loadMoreTelegramLinkCodes?: () => Promise<void> | void;
	isTelegramLinkCodesLoadingMore?: boolean;
	activePatient?: { id: string; fullName?: string };
	typedTelegramLinkStaffOptions?: Array<{ id: string; fullName: string }>;
	[key: string]: unknown;
};

export interface TelegramLinkPanelSectionProps {
	props: TelegramLinkPropsBag;
}

export function TelegramLinkPanelSection({
	props,
}: TelegramLinkPanelSectionProps) {
	const {
		createTelegramLinkCode,
		copyTelegramTextToClipboard,
		downloadTelegramQrSvg,
		formatDateTime,
		isTelegramLoading,
		loadTelegramControlPlane,
		telegramLinkSubjectType,
		setTelegramLinkSubjectType,
		normalizedTelegramLinkSubjectType,
		setTelegramLinkCode,
		setTelegramLinkActionState,
		telegramLinkStaffId,
		setTelegramLinkStaffId,
		isTelegramLinkCreating,
		telegramLinkCode,
		telegramLinkActionState,
		telegramQrSvgToDataUrl,
		telegramChatLinkLedger,
		typedTelegramChatLinks = [],
		telegramSubjectName,
		revokeTelegramChatLink,
		telegramRevokingLinkId,
		loadMoreTelegramChatLinks,
		isTelegramChatLinksLoadingMore,
		telegramLinkCodeLedger,
		typedTelegramLinkCodes = [],
		telegramLinkCodeStatusLabels,
		loadMoreTelegramLinkCodes,
		isTelegramLinkCodesLoadingMore,
		activePatient,
		typedTelegramLinkStaffOptions = [],
	} = props;

	const safeCreateTelegramLinkCode = createTelegramLinkCode ?? (() => {});
	const safeCopyTelegramTextToClipboard = copyTelegramTextToClipboard ?? (() => {});
	const safeDownloadTelegramQrSvg = downloadTelegramQrSvg ?? (() => {});
	const safeFormatDateTime = formatDateTime ?? ((d?: string | Date) => String(d ?? ""));
	const safeLoadTelegramControlPlane = loadTelegramControlPlane ?? (() => {});
	const safeSetTelegramLinkSubjectType = setTelegramLinkSubjectType ?? (() => {});
	const safeSetTelegramLinkCode = setTelegramLinkCode ?? (() => {});
	const safeSetTelegramLinkActionState = setTelegramLinkActionState ?? (() => {});
	const safeSetTelegramLinkStaffId = setTelegramLinkStaffId ?? (() => {});
	const safeTelegramQrSvgToDataUrl = telegramQrSvgToDataUrl ?? ((svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`);
	const safeTelegramSubjectName = telegramSubjectName ?? ((type: string, id: string) => `${type}:${id}`);
	const safeRevokeTelegramChatLink = revokeTelegramChatLink ?? (() => {});
	const safeLoadMoreTelegramChatLinks = loadMoreTelegramChatLinks ?? (() => {});
	const safeLoadMoreTelegramLinkCodes = loadMoreTelegramLinkCodes ?? (() => {});

	return (
		<article className="telegram-link-panel">
			<div className="panel-heading">
				<div>
					<h3>QR для подключения</h3>
					<p>
						Покажите пациенту или сотруднику. Предыдущий ожидающий код для этой
						записи будет отозван.
					</p>
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={() => void safeLoadTelegramControlPlane()}
					disabled={isTelegramLoading}
					leftIcon={<RefreshCw aria-hidden="true" />}
				>
					<span>Обновить</span>
				</DenteButton>
			</div>
			<div className="telegram-link-controls">
				<div className="settings-field">
					<span className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">
						Кого подключаем
					</span>
					<div className="flex gap-2 flex-wrap mb-2">
						{[
							{ value: "patient", label: "Активный пациент" },
							{ value: "staff", label: "Сотрудник клиники" },
						].map((option) => (
							<DenteButton
								key={option.value}
								type="button"
								variant={telegramLinkSubjectType === option.value ? "secondary" : "ghost"}
								size="sm"
								onClick={() => {
									safeSetTelegramLinkSubjectType(option.value);
									safeSetTelegramLinkCode(null);
									safeSetTelegramLinkActionState("");
								}}
								className={`rounded-full text-xs ${
									telegramLinkSubjectType === option.value
										? "border-[var(--primary)] bg-[var(--teal-soft)] text-[var(--teal-dark)] font-semibold"
										: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]"
								}`}
							>
								{option.label}
							</DenteButton>
						))}
					</div>
				</div>
				{telegramLinkSubjectType === "staff" ? (
					<label htmlFor="telegram-link-staff-select">
						Сотрудник
						<select
							id="telegram-link-staff-select"
							value={telegramLinkStaffId}
							onChange={(event: SelectChangeEvent) => {
								safeSetTelegramLinkStaffId(event.target.value);
								safeSetTelegramLinkCode(null);
								safeSetTelegramLinkActionState("");
							}}
						>
							{typedTelegramLinkStaffOptions.length === 0 ? (
								<option value="">Нет активных сотрудников</option>
							) : null}
							{typedTelegramLinkStaffOptions.map(
								(member: { id: string; fullName: string }) => (
									<option key={member.id} value={member.id}>
										{member.fullName}
									</option>
								),
							)}
						</select>
					</label>
				) : (
					<label htmlFor="telegram-link-patient-input">
						Пациент
						<input
							id="telegram-link-patient-input"
							readOnly
							value={activePatient?.fullName ?? "Нет активного пациента"}
						/>
					</label>
				)}
				<DenteButton
					variant="primary"
					clinicalAutonomy={false}
					type="button"
					onClick={() => void (createTelegramLinkCode?.())}
					disabled={
						isTelegramLinkCreating ||
						(telegramLinkSubjectType === "staff" &&
							!typedTelegramLinkStaffOptions.length)
					}
					leftIcon={<Bot aria-hidden="true" />}
				>
					{" "}
					<span>{isTelegramLinkCreating ? "Создаю" : "Создать QR/код"}</span>
				</DenteButton>
			</div>

			{telegramLinkCode ? (
				<div className="telegram-link-result">
					<div>
						<span>Код</span>
						<strong>{telegramLinkCode.code}</strong>
						<p>
							До {(formatDateTime ?? String)(telegramLinkCode.expiresAt)}. В списках
							показывается только хвост {telegramLinkCode.codeLast4}.
						</p>
						{telegramLinkCode.deepLink ? (
							<a
								href={telegramLinkCode.deepLink}
								target="_blank"
								rel="noreferrer noopener"
								aria-label="Открыть ссылку Telegram в новой вкладке"
								title="Открыть ссылку Telegram в новой вкладке"
							>
								Открыть ссылку Telegram <ExternalLink aria-hidden="true" />
							</a>
						) : null}
						<small>{telegramLinkCode.shareText}</small>
						<div className="telegram-link-actions">
							<DenteButton
								variant="secondary"
								size="sm"
								type="button"
								onClick={() =>
									void copyTelegramTextToClipboard?.(
										telegramLinkCode.code,
										"Код",
									)
								}
								leftIcon={<Copy aria-hidden="true" />}
							>
								<span>Код</span>
							</DenteButton>
							{telegramLinkCode.deepLink ? (
								<DenteButton
									variant="secondary"
									size="sm"
									type="button"
									onClick={() =>
										void copyTelegramTextToClipboard?.(
											telegramLinkCode.deepLink ?? "",
											"Ссылка",
										)
									}
									leftIcon={<Copy aria-hidden="true" />}
								>
									<span>Ссылка</span>
								</DenteButton>
							) : null}
							<DenteButton
								variant="secondary"
								size="sm"
								type="button"
								onClick={() =>
									void copyTelegramTextToClipboard?.(
										telegramLinkCode.shareText,
										"Текст",
									)
								}
								leftIcon={<Copy aria-hidden="true" />}
							>
								<span>Текст</span>
							</DenteButton>
						</div>
						{telegramLinkActionState ? (
							<small>{telegramLinkActionState}</small>
						) : null}
					</div>
					{telegramLinkCode.qrSvg ? (
						<div className="telegram-qr-card">
							<img
								src={(telegramQrSvgToDataUrl ?? String)(telegramLinkCode.qrSvg)}
								alt="QR-код для подключения Telegram"
								loading="lazy"
								decoding="async"
							/>
							<DenteButton
								variant="secondary"
								size="sm"
								type="button"
								onClick={() => downloadTelegramQrSvg?.(telegramLinkCode?.qrSvg ?? "", "telegram-qr.svg")}
								leftIcon={<Download aria-hidden="true" />}
							>
								<span>Скачать SVG</span>
							</DenteButton>
						</div>
					) : null}
				</div>
			) : null}

			<div className="telegram-link-ledgers">
				<div className="telegram-link-ledger-chats">
					<div className="panel-heading">
						<div>
							<h4>Связанные чаты</h4>
							<p>Активные связки между пациентами и ботом клиники.</p>
						</div>
						<span className="status-pill status-confirmed">
							{typedTelegramChatLinks.length}
						</span>
					</div>
					{typedTelegramChatLinks.length > 0 ? (
						<div className="telegram-link-ledger-rows">
							{typedTelegramChatLinks.map((link: TelegramChatLinkItem) => (
								<article className="telegram-link-ledger-row" key={link.id}>
									<div>
										<strong>
											{(telegramSubjectName ?? ((t, i) => `${t}:${i}`))(link.subjectType, link.subjectId)}
										</strong>
										<span>
											{link.telegramUsername
												? `@${link.telegramUsername}`
												: link.telegramChatId
													? `ID ${link.telegramChatId}`
													: link.chatIdLast4
														? `Чат ••••${link.chatIdLast4}`
														: `ID ${link.chatFingerprint.slice(0, 8)}`}
										</span>
										<small>Связан {(formatDateTime ?? String)(link.linkedAt)}</small>
									</div>
									<DenteButton
										variant="secondary"
										size="sm"
										type="button"
										onClick={() => void revokeTelegramChatLink?.(link.id)}
										disabled={
											telegramRevokingLinkId === link.id || isTelegramLoading
										}
									>
										{telegramRevokingLinkId === link.id ? "..." : "Отозвать"}
									</DenteButton>
								</article>
							))}
							{telegramChatLinkLedger?.nextCursor ? (
								<DenteButton
									variant="secondary"
									size="sm"
									type="button"
									onClick={() => void loadMoreTelegramChatLinks?.()}
									disabled={isTelegramChatLinksLoadingMore}
								>
									{isTelegramChatLinksLoadingMore
										? "Загружаем"
										: "Показать еще связки"}
								</DenteButton>
							) : null}
						</div>
					) : (
						<EmptyState
							title="Нет связанных чатов"
							description="Связанных Telegram-чатов пока нет. Создайте QR и попросите пациента открыть бота."
							className="py-6"
						/>
					)}
					<div className="telegram-link-ledger-codes">
						<span>
							{telegramLinkCodeLedger?.pendingCount ??
								typedTelegramLinkCodes.filter(
									(code: { status: string }) => code.status === "pending",
								).length}{" "}
							кодов ожидают подключения
							{telegramLinkCodeLedger
								? ` · показано ${typedTelegramLinkCodes.length} из ${telegramLinkCodeLedger.filteredCount}`
								: ""}
						</span>
						{typedTelegramLinkCodes.map((code: DenteTelegramLinkCodePublic) => (
							<small key={code.id}>
								{(telegramSubjectName ?? ((t, i) => `${t}:${i}`))(code.subjectType, code.subjectId)} · *
								{code.codeLast4} ·{" "}
								{(telegramLinkCodeStatusLabels || {
									pending: "ожидает",
									used: "использован",
									expired: "истек",
									revoked: "отозван",
								})[code.status]}{" "}
								· до {(formatDateTime ?? String)(code.expiresAt)}
							</small>
						))}
						{telegramLinkCodeLedger?.nextCursor ? (
							<DenteButton
								variant="secondary"
								size="sm"
								type="button"
								onClick={() => void loadMoreTelegramLinkCodes?.()}
								disabled={isTelegramLinkCodesLoadingMore}
							>
								{isTelegramLinkCodesLoadingMore
									? "Загружаем"
									: "Показать еще коды"}
							</DenteButton>
						) : null}
					</div>
				</div>
			</div>
		</article>
	);
}
