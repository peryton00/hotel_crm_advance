"use client";

import { useState, useEffect, useRef } from "react";
import { sendServiceRequest, type ServiceRequestType } from "@/lib/api";
import {
  BellRinging,
  Drop,
  ForkKnife,
  Receipt,
  ChatText,
  CheckCircle,
  Clock,
  PaperPlaneRight,
  X,
} from "@phosphor-icons/react";

const COOLDOWN_MS = 30_000;

const QUICK_ACTIONS: {
  type: Exclude<ServiceRequestType, "CUSTOM">;
  label: string;
  Icon: typeof BellRinging;
}[] = [
  { type: "CALL_WAITER", label: "Call Waiter", Icon: BellRinging },
  { type: "WATER", label: "Water / Refill", Icon: Drop },
  { type: "CUTLERY", label: "Cutlery / Napkins", Icon: ForkKnife },
  { type: "BILL", label: "Ready for Bill", Icon: Receipt },
];

interface WaiterServiceSheetProps {
  tableId: string;
  tableNumber?: string;
  seatingSessionId?: string;
  hasCartBar?: boolean;
  hidden?: boolean;
}

export function WaiterServiceSheet({
  tableId,
  tableNumber,
  seatingSessionId,
  hasCartBar = false,
  hidden = false,
}: WaiterServiceSheetProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const [customNote, setCustomNote] = useState("");
  const [sendingType, setSendingType] = useState<ServiceRequestType | null>(null);
  const [confirmedLabel, setConfirmedLabel] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<number>(0);
  const [cooldownLeft, setCooldownLeft] = useState<number>(0);
  const noteInputRef = useRef<HTMLInputElement>(null);

  const storageKey = `service_cooldown_${tableId}`;

  useEffect(() => {
    try {
      const saved = Number(sessionStorage.getItem(storageKey) || 0);
      if (saved > Date.now()) setCooldownUntil(saved);
    } catch {}
  }, [storageKey]);

  useEffect(() => {
    const sync = () => {
      const remaining = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
      setCooldownLeft(remaining);
      return remaining;
    };
    if (sync() <= 0) return;
    const id = setInterval(() => {
      if (sync() <= 0) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [cooldownUntil]);

  useEffect(() => {
    if (showCustom) noteInputRef.current?.focus();
  }, [showCustom]);

  const startCooldown = () => {
    const until = Date.now() + COOLDOWN_MS;
    setCooldownUntil(until);
    try {
      sessionStorage.setItem(storageKey, String(until));
    } catch {}
  };

  const triggerRequest = async (type: ServiceRequestType, label: string, note?: string) => {
    if (sendingType || cooldownLeft > 0) return;
    if (type === "CUSTOM" && !note?.trim()) {
      setErrorMsg("Please enter a short note for your waiter.");
      noteInputRef.current?.focus();
      return;
    }

    setSendingType(type);
    setErrorMsg(null);
    try {
      await sendServiceRequest(tableId, {
        request_type: type,
        note,
        seating_session_id: seatingSessionId,
      });
      startCooldown();
      setConfirmedLabel(label);
      setCustomNote("");
      setShowCustom(false);
    } catch (err: any) {
      if (err?.status === 429) {
        startCooldown();
        setConfirmedLabel(null);
        setErrorMsg("Please wait 30 seconds between service requests.");
      } else {
        setErrorMsg(err?.message || "Could not notify your waiter. Please try again.");
      }
    } finally {
      setSendingType(null);
    }
  };

  if (!tableId) return null;

  return (
    <>
      {!hidden && !isOpen && (
        <div
          className={`fixed left-4 z-20 animate-slide-up-spring ${
            hasCartBar
              ? "bottom-[calc(5.5rem+env(safe-area-inset-bottom))]"
              : "bottom-[calc(1.25rem+env(safe-area-inset-bottom))]"
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setIsOpen(true);
            }}
            className="bg-white/95 dark:bg-[#20242d]/95 hover:bg-white dark:hover:bg-[#272c37] text-neutral-900 dark:text-neutral-100 px-3.5 py-2.5 rounded-full text-xs font-bold shadow-xl flex items-center gap-2 border border-neutral-200/90 dark:border-white/15 backdrop-blur-md active:scale-95 transition-all cursor-pointer touch-tactile select-none"
            aria-label="Call waiter or request table service"
          >
            <BellRinging
              size={16}
              weight="bold"
              className={
                cooldownLeft > 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-[#c21807] dark:text-[#ea580c]"
              }
            />
            <span>{cooldownLeft > 0 ? `Waiter · ${cooldownLeft}s` : "Call Waiter"}</span>
          </button>
        </div>
      )}

      {isOpen && (
        <div
          onClick={() => setIsOpen(false)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
          aria-label="Table service request"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#16181e] w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-5 shadow-2xl border border-neutral-100 dark:border-white/10 max-h-[85dvh] overflow-y-auto overscroll-contain flex flex-col gap-3.5 animate-slide-up-spring double-bezel"
          >
            <div className="w-10 h-1 rounded-full bg-neutral-300 dark:bg-white/20 mx-auto -mt-1 sm:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-extrabold font-display text-neutral-900 dark:text-neutral-100 text-sm">
                  {tableNumber ? `Table ${tableNumber} Service` : "Table Service"}
                </h3>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                  Tap once to notify your waiter
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="w-8 h-8 rounded-full bg-neutral-100 dark:bg-white/10 text-neutral-600 dark:text-neutral-300 flex items-center justify-center hover:bg-neutral-200 dark:hover:bg-white/20 transition-colors cursor-pointer touch-tactile active:scale-90 shrink-0"
                aria-label="Close service sheet"
              >
                <X size={15} weight="bold" />
              </button>
            </div>

            {confirmedLabel && (
              <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/50 p-3 flex items-start gap-2.5 animate-fade-in">
                <CheckCircle
                  size={18}
                  weight="fill"
                  className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                    Request sent — your waiter has been notified
                  </p>
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300/80 mt-0.5">
                    {confirmedLabel}
                    {cooldownLeft > 0 ? ` · Next request in ${cooldownLeft}s` : ""}
                  </p>
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/40 px-3 py-2.5 text-xs font-medium text-amber-900 dark:text-amber-200">
                {errorMsg}
              </div>
            )}

            {cooldownLeft > 0 && !confirmedLabel && (
              <div className="rounded-2xl bg-neutral-100 dark:bg-white/5 px-3 py-2 flex items-center gap-2 text-xs font-semibold text-neutral-600 dark:text-neutral-300 tabular-nums">
                <Clock size={15} weight="bold" />
                <span>Cooldown active · {cooldownLeft}s remaining</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              {QUICK_ACTIONS.map(({ type, label, Icon }) => {
                const disabled = Boolean(sendingType) || cooldownLeft > 0;
                const isSending = sendingType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    disabled={disabled}
                    onClick={() => triggerRequest(type, label)}
                    className={`p-3.5 rounded-2xl border text-left flex flex-col gap-2 transition-all touch-tactile select-none ${
                      disabled
                        ? "bg-neutral-50 dark:bg-white/5 border-neutral-200/70 dark:border-white/5 text-neutral-400 dark:text-neutral-500 cursor-not-allowed"
                        : "bg-neutral-50/80 dark:bg-[#20242d] border-neutral-200/90 dark:border-white/10 text-neutral-900 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-[#272c37] active:scale-[0.97] cursor-pointer"
                    }`}
                  >
                    <Icon
                      size={20}
                      weight="bold"
                      className={
                        disabled
                          ? "text-neutral-400 dark:text-neutral-500"
                          : "text-[#c21807] dark:text-[#ea580c]"
                      }
                    />
                    <span className="text-xs font-bold leading-snug">
                      {isSending ? "Sending..." : label}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="pt-1 border-t border-neutral-100 dark:border-white/10">
              {!showCustom ? (
                <button
                  type="button"
                  disabled={Boolean(sendingType) || cooldownLeft > 0}
                  onClick={() => {
                    setErrorMsg(null);
                    setShowCustom(true);
                  }}
                  className={`w-full py-2.5 px-3.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-all touch-tactile select-none ${
                    Boolean(sendingType) || cooldownLeft > 0
                      ? "bg-neutral-50 dark:bg-white/5 border-neutral-200/60 dark:border-white/5 text-neutral-400 dark:text-neutral-500 cursor-not-allowed"
                      : "bg-white dark:bg-[#20242d] border-neutral-200 dark:border-white/10 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-[#272c37] active:scale-[0.98] cursor-pointer"
                  }`}
                >
                  <ChatText size={16} weight="bold" />
                  <span>Custom Note</span>
                </button>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    triggerRequest("CUSTOM", customNote.trim() || "Custom Note", customNote);
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    ref={noteInputRef}
                    type="text"
                    maxLength={120}
                    enterKeyHint="send"
                    value={customNote}
                    onChange={(e) => setCustomNote(e.target.value)}
                    placeholder="e.g. Extra chili sauce, high chair..."
                    className="flex-1 min-w-0 bg-neutral-100 dark:bg-white/5 border border-neutral-200 dark:border-white/10 focus:border-[#c21807] dark:focus:border-[#ea580c] rounded-xl px-3 py-2.5 text-base sm:text-sm font-medium text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={Boolean(sendingType) || cooldownLeft > 0 || !customNote.trim()}
                    className="px-3.5 py-2.5 rounded-xl bg-[#c21807] hover:bg-[#a61406] disabled:opacity-45 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer touch-tactile active:scale-95"
                    aria-label="Send custom note"
                  >
                    <PaperPlaneRight size={15} weight="bold" />
                    <span>{sendingType === "CUSTOM" ? "..." : "Send"}</span>
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
