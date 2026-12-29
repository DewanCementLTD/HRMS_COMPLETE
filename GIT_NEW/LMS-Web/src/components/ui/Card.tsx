"use client";

import { cn } from "@/lib/utils";
import { ReactNode, useState } from "react";
import { ChevronDown } from "lucide-react";

interface CardProps {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
}

export function Card({ children, className, onClick }: CardProps) {
  return (
    <div
      onClick={onClick}
      className={cn(
        "bg-white rounded-2xl border border-line shadow-[0_1px_3px_rgba(15,30,70,0.04)] hover:shadow-[0_6px_20px_rgba(15,30,70,0.06)] transition-all duration-300",
        onClick && "cursor-pointer",
        className
      )}
    >
      {children}
    </div>
  );
}

export function CardHeader({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("px-6 py-4 border-b border-line/70", className)}>
      {children}
    </div>
  );
}

export function CardContent({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("px-6 py-4", className)}>{children}</div>;
}

/**
 * A card whose body opens and closes from its header, like the sidebar groups.
 * The body stays mounted (only hidden), so form values and required checks
 * keep working; a required field left empty inside opens the card.
 */
export function CollapsibleCard({ title, icon, defaultOpen = false, children, className }: {
  title: ReactNode; icon?: ReactNode; defaultOpen?: boolean; children: ReactNode; className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Card className={className}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={cn("w-full flex items-center gap-2 px-6 py-4 text-left", open && "border-b border-line/70")}
      >
        {icon}
        <h2 className="flex-1 text-lg font-semibold text-gray-900">{title}</h2>
        <ChevronDown className={cn("h-5 w-5 text-slate-400 transition-transform", !open && "-rotate-90")} />
      </button>
      <div hidden={!open} onInvalidCapture={() => setOpen(true)}>{children}</div>
    </Card>
  );
}
