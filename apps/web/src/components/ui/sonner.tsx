import type { CSSProperties } from "react";
import {
  CheckCircleIcon,
  CircleNotchIcon,
  InfoIcon,
  WarningCircleIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

export function Toaster({ ...props }: ToasterProps) {
  return (
    <Sonner
      theme="light"
      position="bottom-center"
      className="toaster group"
      closeButton
      richColors
      offset={20}
      icons={{
        success: <CheckCircleIcon size={17} weight="fill" />,
        info: <InfoIcon size={17} weight="fill" />,
        warning: <WarningIcon size={17} weight="fill" />,
        error: <WarningCircleIcon size={17} weight="fill" />,
        loading: <CircleNotchIcon size={17} className="is-spinning" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover, #ffffff)",
          "--normal-text": "var(--popover-foreground, #1d1d1f)",
          "--normal-border": "var(--border, rgba(15, 23, 42, 0.1))",
          "--border-radius": "14px",
        } as CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "mt-sonner-toast",
          title: "mt-sonner-title",
          description: "mt-sonner-desc",
          actionButton: "mt-sonner-action",
          closeButton: "mt-sonner-close",
        },
      }}
      {...props}
    />
  );
}
