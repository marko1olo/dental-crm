/**
 * apps/web/src/components/visit/mobileChairside/ToothQuickStatusSheet.tsx
 * DENTE Dental CRM — Native iOS Bottom Sheet for Tooth Clinical Status
 * Standard: Apple HIG & Touch Ergonomics (Mandate 8ze & Mandate 8e)
 *
 * Invariants:
 * 1. Touch Targets >= 44x44px (List items >= 52px height)
 * 2. Grouped List Cards (iOS Settings / Apple Health style)
 * 3. 0px Horizontal Drift (overflow-x: clip; max-width: 100vw)
 * 4. All 17 Clinical States structured by clinical discipline
 * 5. Natural Thumb Zone Sticky Footer with 1-click Norm action
 */

import React, { useMemo, useState } from "react";
import { CheckCircle2, ShieldCheck, Stethoscope, Zap, Crown, Syringe } from "lucide-react";
import { triggerHaptic } from "../../../native/mobileBridge";
import { MobileBottomSheet } from "../../mobile/MobileBottomSheet";
import { DenteButton, DenteFileDropzone } from "../../ui";
import { TOOTH_STATUS_OPTIONS, type ToothStatusOptionItem } from "./types";
import { getToothFolkAndAnatomicalNameRu } from "../../../lib/clinicalProtocols";
import { compressChairsidePhoto } from "../../photography/chairsidePhotoCompressor";
import { showToast } from "../../GlobalToast";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export interface ToothQuickStatusSheetProps {
  readonly toothNumber: string | null;
  readonly isOpen: boolean;
  readonly currentStatus?: string | undefined;
  readonly onClose: () => void;
  readonly onSelectStatus: (statusId: string, item: ToothStatusOptionItem) => void;
  readonly onCaptureToothPhoto?: ((toothNumber: string, file: File | Blob) => void | Promise<void>) | undefined;
  readonly testId?: string | undefined;
}

interface CategoryGroup {
  id: "therapy" | "endo" | "orthopedics" | "surgery";
  title: string;
  icon: React.ReactNode;
  items: readonly ToothStatusOptionItem[];
}

export const ToothQuickStatusSheet: React.FC<ToothQuickStatusSheetProps> = ({
  toothNumber,
  isOpen,
  currentStatus,
  onClose,
  onSelectStatus,
  onCaptureToothPhoto,
  testId = "mobile-tooth-quick-status-sheet",
}) => {
  const [isPhotoCapturing, setIsPhotoCapturing] = useState(false);

  const numericTooth = toothNumber ? Number.parseInt(toothNumber, 10) : null;
  const subtitle = numericTooth ? getToothFolkAndAnatomicalNameRu(numericTooth) : undefined;

  const handleCaptureFile = async (file: File) => {
    if (!toothNumber) return;
    setIsPhotoCapturing(true);
    try {
      const compressed = await compressChairsidePhoto(file, {
        maxDimension: 1920,
        quality: 0.85,
        targetMime: "image/webp",
      });
      const targetName = `tooth-${toothNumber}-${Date.now()}.webp`;

      if (onCaptureToothPhoto) {
        await onCaptureToothPhoto(toothNumber, compressed);
      }

      if (typeof window !== "undefined") {
        emitClinicEvent("odontogram:photo-captured", {
              toothNumber,
              file: compressed,
              fileName: targetName,
            });
      }
      showToast(`Снимок зуба ${toothNumber} сохранён в протокол`, "success");
    } catch {
      showToast("Не удалось обработать фотоснимок", "error");
    } finally {
      setIsPhotoCapturing(false);
    }
  };

  const groupedOptions = useMemo<CategoryGroup[]>(() => {
    const therapyItems = TOOTH_STATUS_OPTIONS.filter((i) => i.category === "therapy");
    const endoItems = TOOTH_STATUS_OPTIONS.filter((i) => i.category === "endo");
    const orthoItems = TOOTH_STATUS_OPTIONS.filter((i) => i.category === "orthopedics");
    const surgeryItems = TOOTH_STATUS_OPTIONS.filter((i) => i.category === "surgery");

    return [
      {
        id: "therapy",
        title: "Терапия и профилактика",
        icon: <Stethoscope size={15} className="text-[var(--ok-fg)] shrink-0" />,
        items: therapyItems,
      },
      {
        id: "endo",
        title: "Эндодонтия и корни",
        icon: <Zap size={15} className="text-[var(--bad-fg)] shrink-0" />,
        items: endoItems,
      },
      {
        id: "orthopedics",
        title: "Ортопедия и реставрация",
        icon: <Crown size={15} className="text-[var(--info-fg)] shrink-0" />,
        items: orthoItems,
      },
      {
        id: "surgery",
        title: "Хирургия и имплантация",
        icon: <Syringe size={15} className="text-[var(--violet-700)] shrink-0" />,
        items: surgeryItems,
      },
    ];
  }, []);

  if (!toothNumber) return null;

  const handleSelect = (item: ToothStatusOptionItem) => {
    triggerHaptic("selection");
    onSelectStatus(item.id, item);
  };

  const footerAction = (
    <div className="flex gap-2 w-full">
      <DenteButton
        type="button"
        variant="secondary"
        size="lg"
        onClick={() => {
          const healthyItem = TOOTH_STATUS_OPTIONS.find((i) => i.id === "Healthy");
          if (healthyItem) {
            triggerHaptic("success");
            onSelectStatus("Healthy", healthyItem);
          }
        }}
        className="flex-1 min-h-[50px] h-[50px] rounded-xl !bg-[var(--ok-bg)] hover:!bg-[var(--ok-bg)] hover:opacity-90 !border-[var(--ok-border)] !text-[var(--ok-fg)] font-bold text-sm"
        data-testid={`${testId}-healthy-norm-btn`}
      	leftIcon={<ShieldCheck className="w-4 h-4 text-current shrink-0" />}
      >
        <span>Здоров / Интактный (Норма)</span>
      </DenteButton>
      <DenteButton
        type="button"
        variant="secondary"
        size="lg"
        onClick={onClose}
        className="min-h-[50px] h-[50px] px-5 rounded-xl font-bold text-sm"
      >
        Отмена
      </DenteButton>
    </div>
  );

  return (
    <MobileBottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={`Зуб ${toothNumber}: Клинический статус`}
      subtitle={subtitle}
      footer={footerAction}
      testId={testId}
    >
      <div className="w-full max-w-full overflow-x-clip box-border space-y-4 pb-4">
        {/* Quick Instant Tooth Snapshot from Camera (Apple HIG & Mandates 8e, 8aw) */}
        <div className="pt-1">
          <DenteFileDropzone
            accept="image/*"
            showImagePreviews={false}
            disabled={isPhotoCapturing}
            title={`Сделать фото зуба ${toothNumber}`}
            selectLabel={isPhotoCapturing ? "Сжатие снимка..." : `Фото зуба ${toothNumber}`}
            testId={`${testId}-photo-dropzone`}
            onFilesSelected={(files) => {
              if (files[0]) void handleCaptureFile(files[0]);
            }}
          />
        </div>

        {groupedOptions.map((group) => (
          <div key={group.id} className="w-full">
            <div className="flex items-center gap-1.5 px-2 pb-1.5 text-xs font-bold tracking-wider text-[var(--muted)]">
              {group.icon}
              <span>{group.title}</span>
            </div>
            <div className="w-full bg-[var(--paper)] border border-[var(--line)] rounded-2xl overflow-hidden shadow-2xs divide-y divide-[var(--line-subtle)]">
              {group.items.map((item) => {
                const isCurrent = currentStatus === item.id;
                return (
                  <DenteButton
                    key={item.id}
                    type="button"
                    variant="ghost"
                    multiline
                    onClick={() => handleSelect(item)}
                    className={`w-full min-h-[52px] px-4 py-3 rounded-none justify-between gap-3 text-left select-none ${
                      isCurrent
                        ? "bg-[var(--teal-surface)]"
                        : "bg-transparent"
                    }`}
                    data-testid={`${testId}-item-${item.id}`}
                  >
                    <span className="flex items-center justify-between gap-3 w-full min-w-0">
                      <span className="flex-1 min-w-0 pr-1 font-normal block">
                        <span className="flex items-center gap-2 flex-wrap">
                          <span className={`text-[15px] font-bold leading-snug break-words ${
                            isCurrent ? "text-[var(--primary-text)] font-black" : "text-[var(--ink)]"
                          }`}>
                            {item.label}
                          </span>
                          {isCurrent && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[var(--teal-soft)] text-[var(--primary-text)]">
                              Текущий
                            </span>
                          )}
                        </span>
                        <span className="block text-[12px] text-[var(--muted)] mt-0.5 leading-snug break-words whitespace-normal">
                          {item.desc}
                        </span>
                      </span>
                      <span className="shrink-0 flex items-center justify-center w-6 h-6">
                        {isCurrent ? (
                          <CheckCircle2 className="w-5 h-5 text-[var(--primary-text)] shrink-0" />
                        ) : (
                          <span className="w-4 h-4 rounded-full border-2 border-[var(--line)] block" />
                        )}
                      </span>
                    </span>
                  </DenteButton>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </MobileBottomSheet>
  );
};
