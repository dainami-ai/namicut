import { useEffect, type RefObject } from "react";

/** Keep keyboard navigation in the active dialog, then restore its opener. */
export function useDialogFocus(
  root: RefObject<HTMLElement | null>,
  enabled: boolean,
  /** Focus the dialog itself on open instead of its first control (no ring on a field the user didn't pick). */
  focusDialog = false,
) {
  useEffect(() => {
    const dialog = root.current;
    if (!enabled || !dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    const targets = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]',
        ),
      ).filter((e) => e.getClientRects().length > 0);
    if (focusDialog) dialog.focus();
    else targets()[0]?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || (e.target instanceof Element && e.target.closest("dialog:modal") !== dialog.closest("dialog:modal"))) return;
      const items = targets();
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const active = document.activeElement;
      if (
        !dialog.contains(active) ||
        (!e.shiftKey && active === items.at(-1)) ||
        (e.shiftKey && active === items[0])
      ) {
        e.preventDefault();
        (e.shiftKey ? items.at(-1) : items[0])?.focus();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      if (previous?.isConnected) previous.focus();
    };
  }, [enabled]);
}
