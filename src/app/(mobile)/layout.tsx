import type { ReactNode } from "react";
import { MobileBottomNav } from "@/components/MobileBottomNav";

export default function MobileLayout({ children }: { children: ReactNode }) {
  return (
    <div className="pb-28 md:pb-0">
      {children}
      <MobileBottomNav />
    </div>
  );
}
