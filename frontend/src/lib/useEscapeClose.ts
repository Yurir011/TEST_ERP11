import { useEffect } from "react";

/** 팝업이 떠 있는 동안 Esc 키를 누르면 닫는다. 다른 곳에서 이미 처리한 Esc(목록 닫기 등)는 건드리지 않는다. */
export function useEscapeClose(onClose: () => void): void {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
}
