import { useState } from "preact/hooks";
import { copyText } from "../utils/copy";

interface CopyButtonProps {
  /** The text placed on the clipboard */
  text: string;
  /** What the button copies, for its label: "Copy" alone when omitted */
  label?: string;
}

/**
 * Copies text to the clipboard. Inside a sandboxed frame the host may withhold
 * the clipboardWrite permission the server asks for, so the copy is tried two
 * ways (see utils/copy); when both fail, the button says so instead of
 * pretending.
 */
export function CopyButton({ text, label }: CopyButtonProps) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async (event: MouseEvent) => {
    event.stopPropagation();
    setState((await copyText(text)) ? "copied" : "failed");
    setTimeout(() => setState("idle"), 2000);
  };
  const idle = label ? `Copy ${label}` : "Copy";
  return (
    <button type="button" class={`copy-button copy-${state}`} onClick={copy} aria-live="polite">
      {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : idle}
    </button>
  );
}
