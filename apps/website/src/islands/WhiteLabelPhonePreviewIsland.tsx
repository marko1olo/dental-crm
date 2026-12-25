import React, { useMemo, useState } from "react";
import { Bell, CalendarCheck, FileCheck2, ShieldCheck, Smartphone, Sparkles } from "../components/Icons";

const BRAND_SWATCHES = [
	{ hex: "#0d9488", label: "Изумруд DENTE" },
	{ hex: "#0284c7", label: "Медицинский синий" },
	{ hex: "#7c3aed", label: "Эстетика" },
	{ hex: "#be123c", label: "Премиум бордо" },
] as const;

export interface WhiteLabelPhonePreviewIslandProps {
	readonly defaultClinicName?: string | undefined;
}

export function buildShortClinicName(name: string): string {
	const cleaned = name.trim();
	if (!cleaned) return "Моя клиника";
	return cleaned.length <= 12 ? cleaned : `${cleaned.slice(0, 11).trim()}…`;
}

export const WhiteLabelPhonePreviewIsland: React.FC<WhiteLabelPhonePreviewIslandProps> = ({
	defaultClinicName = "Дента Люкс",
}) => {
	const [clinicName, setClinicName] = useState<string>(defaultClinicName);
	const [accentHex, setAccentHex] = useState<string>(BRAND_SWATCHES[0].hex);
	const [platform, setPlatform] = useState<"ios" | "android">("ios");

	const displayClinicName = clinicName.trim() || "Стоматология Дента Люкс";
	const shortName = useMemo(() => buildShortClinicName(displayClinicName), [displayClinicName]);
	const initials = useMemo(() => {
		const words = displayClinicName.split(/\s+/).filter(Boolean);
		const first = words[0]?.[0] ?? "Д";
		const second = words[1]?.[0] ?? words[0]?.[1] ?? "Л";
		return `${first}${second}`.toUpperCase();
	}, [displayClinicName]);

	return (
		<div
			className="dente-card p-5 sm:p-7 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center"
			data-testid="whitelabel-preview-island"
		>
			<div className="lg:col-span-6 flex flex-col gap-4">
				<span className="dente-badge w-fit">
					<Smartphone className="w-3.5 h-3.5" />
					<span>0 ₽ вместо 10 000 ₽ в месяц у конкурентов</span>
				</span>
				<h2 className="text-xl sm:text-2xl font-bold text-[var(--ink)] leading-snug">
					Собственное приложение вашей клиники без отдельной разработки
				</h2>
				<p className="text-sm text-[var(--ink-2)]">
					Пациент сканирует QR-код на стойке и получает кабинет с вашим логотипом и названием на экране смартфона — без оплаты зарубежного кабинета разработчика и без ожидания модерации.
				</p>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<label className="flex flex-col gap-1.5 text-sm">
						<span className="font-medium text-[var(--ink-2)]">Название вашей клиники</span>
						<input
							type="text"
							maxLength={40}
							value={clinicName}
							onChange={(e) => setClinicName(e.target.value)}
							placeholder="Например: Дента Люкс"
							className="dente-input"
							data-testid="whitelabel-name-input"
						/>
					</label>

					<div className="flex flex-col gap-1.5 text-sm">
						<span className="font-medium text-[var(--ink-2)]">Платформа на превью</span>
						<div className="dente-segmented w-full" role="group" aria-label="Выбор платформы">
							<button
								type="button"
								className="dente-segmented-btn flex-1 text-xs"
								aria-pressed={platform === "ios"}
								onClick={() => setPlatform("ios")}
							>
								iPhone
							</button>
							<button
								type="button"
								className="dente-segmented-btn flex-1 text-xs"
								aria-pressed={platform === "android"}
								onClick={() => setPlatform("android")}
							>
								Android
							</button>
						</div>
					</div>
				</div>

				<div className="flex flex-col gap-2">
					<span className="text-sm font-medium text-[var(--ink-2)]">Фирменный цвет</span>
					<div className="grid grid-cols-2 gap-2.5">
						{BRAND_SWATCHES.map((swatch) => {
							const active = accentHex === swatch.hex;
							return (
								<button
									key={swatch.hex}
									type="button"
									onClick={() => setAccentHex(swatch.hex)}
									aria-label={swatch.label}
									aria-pressed={active}
									className={`h-11 sm:h-9 px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-2 transition-colors ${
										active
											? "border-[var(--ink)] bg-[var(--paper-soft)] text-[var(--ink)]"
											: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink-2)]"
									}`}
								>
									<span
										className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/15"
										style={{ backgroundColor: swatch.hex }}
									/>
									<span>{swatch.label}</span>
								</button>
							);
						})}
					</div>
				</div>

				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5 flex items-start gap-2.5 text-xs text-[var(--ink-2)]">
					<ShieldCheck className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" />
					<span>
						Уведомления на заблокированном экране не содержат диагнозов, номеров зубов или сумм долга — только аккуратное приглашение на визит в соответствии с врачебной тайной.
					</span>
				</div>
			</div>

			{/* Превью экрана смартфона */}
			<div className="lg:col-span-6 flex justify-center">
				<div
					className="w-full max-w-[320px] rounded-[30px] border-4 border-[var(--ink)] bg-[var(--paper)] p-3.5 shadow-xl flex flex-col gap-3"
					data-testid="whitelabel-phone-frame"
				>
					<div className="flex items-center justify-between text-[11px] font-medium text-[var(--ink-muted)] px-1">
						<span>{platform === "ios" ? "iPhone · На экране «Домой»" : "Android · Прямой пакет"}</span>
						<span>{shortName}</span>
					</div>

					{/* Обезличенный Push */}
					<div className="rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 flex items-start gap-2.5">
						<div
							className="w-9 h-9 rounded-xl flex items-center justify-center text-white text-xs font-bold shrink-0"
							style={{ backgroundColor: accentHex }}
						>
							{initials}
						</div>
						<div className="min-w-0">
							<div className="flex items-center justify-between gap-2">
								<span className="text-xs font-semibold text-[var(--ink)] truncate">
									Напоминание от {shortName}
								</span>
								<Bell className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
							</div>
							<p className="text-xs text-[var(--ink-2)] mt-0.5 leading-snug">
								Ждём вас завтра в 14:30. Нажмите, чтобы подтвердить визит в кабинете.
							</p>
						</div>
					</div>

					{/* Экран приложения пациента */}
					<div className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-3.5 flex flex-col gap-3">
						<div className="flex items-center justify-between gap-2">
							<div className="flex items-center gap-2 min-w-0">
								<div
									className="w-8 h-8 rounded-lg flex items-center justify-center text-white text-xs font-bold shrink-0"
									style={{ backgroundColor: accentHex }}
								>
									{initials}
								</div>
								<div className="min-w-0">
									<div className="text-xs font-bold text-[var(--ink)] truncate" data-testid="whitelabel-preview-title">
										{displayClinicName}
									</div>
									<div className="text-[11px] text-[var(--ink-muted)]">Кабинет пациента</div>
								</div>
							</div>
							<span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--success-soft)] text-[var(--success-fg)] shrink-0">
								2 400 бонусов
							</span>
						</div>

						<div className="rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] p-2.5 flex items-center justify-between gap-2">
							<div className="flex items-center gap-2 min-w-0">
								<CalendarCheck className="w-4 h-4 shrink-0" style={{ color: accentHex }} />
								<div className="text-xs min-w-0">
									<div className="font-semibold text-[var(--ink)]">Завтра, 14:30</div>
									<div className="text-[11px] text-[var(--ink-muted)] truncate">Плановый осмотр</div>
								</div>
							</div>
							<span
								className="text-xs font-semibold px-2.5 py-1 rounded-lg text-white shrink-0"
								style={{ backgroundColor: accentHex }}
							>
								Подтвердить
							</span>
						</div>

						<div className="grid grid-cols-2 gap-2">
							<div className="rounded-xl border border-[var(--line)] p-2.5 text-xs flex flex-col gap-1">
								<Sparkles className="w-4 h-4" style={{ color: accentHex }} />
								<span className="font-semibold text-[var(--ink)]">Паспорт улыбки</span>
								<span className="text-[11px] text-[var(--ink-muted)]">Снимки и гарантии</span>
							</div>
							<div className="rounded-xl border border-[var(--line)] p-2.5 text-xs flex flex-col gap-1">
								<FileCheck2 className="w-4 h-4" style={{ color: accentHex }} />
								<span className="font-semibold text-[var(--ink)]">Справка 13%</span>
								<span className="text-[11px] text-[var(--ink-muted)]">Готова для ФНС</span>
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
};

export default WhiteLabelPhonePreviewIsland;
