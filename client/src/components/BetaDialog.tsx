import { ReactNode, useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import {
  Dialog,
  DialogClose,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  useDialogComposition,
} from "@/components/ui/dialog";

// Tab-memory checks only. Ordinary workspace exits exclude unrelated open dialogs.
const workspaceDirtyChecks = new Map<object, () => boolean>();
export function registerWorkspaceDirtyCheck(
  token: object,
  check: () => boolean
) {
  workspaceDirtyChecks.set(token, check);
  return () => {
    workspaceDirtyChecks.delete(token);
  };
}
export function hasWorkspaceDirtyWork() {
  return [...workspaceDirtyChecks.values()].some(check => check());
}

export type BetaDialogProps = {
  title: string;
  children: ReactNode;
  onClose: () => void;
  restoreFocus?: HTMLElement | null;
  dismissDisabled?: boolean;
};

/** Mount when open; unmount in onClose. Radix owns autofocus, focus trapping and Escape. */
export default function BetaDialog({
  title,
  children,
  onClose,
  restoreFocus,
  dismissDisabled = false,
}: BetaDialogProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [opener] = useState<HTMLElement | null>(() =>
    restoreFocus?.isConnected
      ? restoreFocus
      : typeof document !== "undefined" &&
          document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
  );

  useEffect(() => {
    const content = contentRef.current;
    return () => {
      // A conditionally mounted dialog has no in-tree DialogTrigger. Do not cancel
      // or replace Radix autofocus events: restore only if no other control took
      // focus during close, and never steal focus from a newly opened dialog.
      window.setTimeout(() => {
        if (content?.isConnected || !opener?.isConnected) return;
        const active = document.activeElement;
        if (!active || active === document.body || !active.isConnected)
          opener.focus({ preventScroll: true });
      }, 0);
    };
  }, [opener]);

  return (
    <Dialog
      open
      modal
      onOpenChange={open => {
        if (!open && !dismissDisabled) onClose();
      }}
    >
      <DialogPortal>
        <DialogOverlay
          className="sky-modal-backdrop sky-studio-dialog-backdrop"
          style={{ zIndex: 50 }}
        />
        <BetaDialogContent
          contentRef={contentRef}
          title={title}
          dismissDisabled={dismissDisabled}
        >
          {children}
        </BetaDialogContent>
      </DialogPortal>
    </Dialog>
  );
}

function BetaDialogContent({
  contentRef,
  title,
  children,
  dismissDisabled,
}: {
  contentRef: React.RefObject<HTMLDivElement | null>;
  title: string;
  children: ReactNode;
  dismissDisabled: boolean;
}) {
  const { isComposing } = useDialogComposition();
  return (
    <DialogPrimitive.Content
      ref={contentRef}
      className="sky-modal sky-studio-dialog"
      aria-describedby={undefined}
      style={{
        position: "fixed",
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        width: "min(520px, calc(100vw - 36px))",
        zIndex: 51,
      }}
      onEscapeKeyDown={event => {
        if (dismissDisabled || event.isComposing || isComposing())
          event.preventDefault();
      }}
      onInteractOutside={event => {
        if (dismissDisabled) event.preventDefault();
      }}
    >
      <DialogClose asChild>
        <button
          className="sky-icon-button"
          style={{ float: "right" }}
          type="button"
          aria-label="Close dialog"
          disabled={dismissDisabled}
        >
          <X size={16} />
        </button>
      </DialogClose>
      <DialogTitle asChild>
        <h2>{title}</h2>
      </DialogTitle>
      {children}
    </DialogPrimitive.Content>
  );
}

export { BetaDialog };
