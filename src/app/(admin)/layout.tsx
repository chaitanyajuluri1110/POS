import Link from "next/link";
import type { ReactNode } from "react";
import { MobileBottomNav } from "@/components/MobileBottomNav";

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-2 lg:h-16 lg:flex-row lg:items-center lg:justify-between lg:gap-6 lg:py-0 sm:px-6 lg:px-8">
          <Link
            href="/"
            className="flex min-h-10 shrink-0 items-center gap-3 font-semibold tracking-tight text-slate-950"
          >
            <span className="grid size-9 place-items-center rounded-xl bg-slate-950 text-sm font-bold text-white">
              S
            </span>
            <span>Saree Shop</span>
            <span className="hidden rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium uppercase tracking-wide text-slate-500 sm:inline-flex">
              Admin
            </span>
          </Link>

          <nav
            aria-label="Admin navigation"
            className="hidden items-center gap-1 overflow-x-auto overscroll-x-contain rounded-xl bg-slate-100 p-1 pl-4 text-xs font-medium [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:flex md:w-full lg:w-auto lg:overflow-visible lg:text-sm"
          >
            <Link
              href="/"
              className="flex min-h-11 shrink-0 items-center rounded-lg px-3 text-slate-600 transition hover:bg-white hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 lg:min-h-9 lg:px-3"
            >
              Overview
            </Link>
            <Link
              href="/inward"
              className="flex min-h-11 shrink-0 items-center rounded-lg px-3 text-slate-600 transition hover:bg-white hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 lg:min-h-9 lg:px-3"
            >
              Inward
            </Link>
            <Link
              href="/stock"
              className="flex min-h-11 shrink-0 items-center rounded-lg px-3 text-slate-600 transition hover:bg-white hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 lg:min-h-9 lg:px-3"
            >
              Stock
            </Link>
            <Link
              href="/suppliers"
              className="flex min-h-11 shrink-0 items-center rounded-lg px-3 text-slate-600 transition hover:bg-white hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 lg:min-h-9 lg:px-3"
            >
              Suppliers
            </Link>
            <Link
              href="/invoices"
              className="flex min-h-11 shrink-0 items-center rounded-lg px-3 text-slate-600 transition hover:bg-white hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 lg:min-h-9 lg:px-3"
            >
              Invoices
            </Link>
            <Link
              href="/khata"
              className="flex min-h-11 shrink-0 items-center rounded-lg px-3 text-slate-600 transition hover:bg-white hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 lg:min-h-9 lg:px-3"
            >
              Khata
            </Link>
            <Link
              href="/scan"
              className="flex min-h-11 shrink-0 items-center rounded-lg px-3 text-slate-600 transition hover:bg-white hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 lg:min-h-9 lg:px-3"
            >
              POS
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl px-4 py-8 pb-28 sm:px-6 md:pb-8 lg:px-8">
        {children}
      </main>
      <MobileBottomNav />
    </div>
  );
}
