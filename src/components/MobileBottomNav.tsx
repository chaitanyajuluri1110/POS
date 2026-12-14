"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  Boxes,
  ClipboardList,
  LayoutDashboard,
  MoreHorizontal,
  PackagePlus,
  ScanLine,
  Truck,
  X,
} from "lucide-react";

const TABS = [
  { href: "/scan", label: "POS", telugu: "అమ్మకం", icon: ScanLine },
  { href: "/khata", label: "Khata", telugu: "ఖాతా", icon: BookOpen },
  {
    href: "/",
    label: "Dashboard",
    telugu: "సారాంశం",
    icon: LayoutDashboard,
    featured: true,
  },
  { href: "/invoices", label: "Invoices", telugu: "బిల్లులు", icon: ClipboardList },
] as const;

const MORE_LINKS = [
  { href: "/stock", label: "Stock", telugu: "స్టాక్", icon: Boxes },
  { href: "/quick-stock", label: "Quick stock", telugu: "త్వరిత స్టాక్", icon: PackagePlus },
  { href: "/inward", label: "Inward", telugu: "కొనుగోలు", icon: PackagePlus },
  { href: "/suppliers", label: "Suppliers", telugu: "సరఫరాదారులు", icon: Truck },
] as const;

export function MobileBottomNav() {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const isMoreActive = MORE_LINKS.some(
    (link) => link.href === pathname || pathname.startsWith(`${link.href}/`),
  );

  return (
    <>
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-2 pb-[max(env(safe-area-inset-bottom),0.5rem)] pt-2 shadow-[0_-8px_24px_rgba(15,23,42,0.06)] backdrop-blur md:hidden"
      >
        <div className="mx-auto grid max-w-xl grid-cols-5 gap-1">
          {TABS.map(({ href, label, telugu, icon: Icon, ...tab }) => {
            const active =
              href === "/"
                ? pathname === "/"
                : pathname === href || pathname.startsWith(`${href}/`);
            const featured = "featured" in tab && tab.featured;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-semibold transition ${
                  featured ? "-mt-6" : "rounded-xl"
                } ${active && !featured ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
              >
                <span
                  className={`grid place-items-center ${
                    featured
                      ? `size-14 rounded-full border-4 border-white shadow-lg ring-1 ring-slate-200 ${
                          active
                            ? "bg-slate-700 text-white"
                            : "bg-slate-900 text-white"
                        }`
                      : ""
                  }`}
                >
                  <Icon
                    aria-hidden="true"
                    className={featured ? "size-6" : "size-5"}
                    strokeWidth={2}
                  />
                </span>
                <span className="leading-4">{label}</span>
                <span className="text-[9px] font-medium leading-3 text-slate-500">
                  {telugu}
                </span>
              </Link>
            );
          })}
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen(true)}
            className={`flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-semibold transition ${
              moreOpen || isMoreActive
                ? "bg-slate-900 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <MoreHorizontal aria-hidden="true" className="size-5" strokeWidth={2} />
            <span className="leading-4">More</span>
            <span className={`text-[9px] font-medium leading-3 ${moreOpen || isMoreActive ? "text-slate-300" : "text-slate-500"}`}>
              మరిన్ని
            </span>
          </button>
        </div>
      </nav>

      {moreOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 backdrop-blur-sm transition-opacity md:hidden">
          <button
            type="button"
            aria-label="Close More menu"
            onClick={() => setMoreOpen(false)}
            className="absolute inset-0 cursor-default"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-more-title"
            className="relative max-h-[88dvh] w-full max-w-lg mx-auto overflow-y-auto rounded-t-2xl border border-slate-200 bg-white px-5 pt-5 pb-[calc(7rem+env(safe-area-inset-bottom))] shadow-2xl"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-slate-200" />
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 id="mobile-more-title" className="text-lg font-semibold text-slate-950">
                  More / మరిన్ని
                </h2>
                <p className="mt-0.5 text-sm text-slate-500">Shop management</p>
              </div>
              <button
                type="button"
                aria-label="Close More menu"
                onClick={() => setMoreOpen(false)}
                className="grid size-10 place-items-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X aria-hidden="true" className="size-5" />
              </button>
            </div>
            <div className="space-y-2 pb-3">
              {MORE_LINKS.map(({ href, label, telugu, icon: Icon }) => {
                const active = pathname === href;
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={() => setMoreOpen(false)}
                    className={`flex min-h-14 items-center gap-3 rounded-2xl border px-4 transition ${
                      active
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
                    }`}
                  >
                    <Icon aria-hidden="true" className="size-5 shrink-0" />
                    <span className="flex-1 text-sm font-semibold">{label}</span>
                    <span className={`text-xs ${active ? "text-slate-300" : "text-slate-500"}`}>
                      {telugu}
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
