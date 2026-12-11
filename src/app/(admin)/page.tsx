"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatINR } from "@/lib/money";

interface DashboardSummary {
  today: {
    salesPaise: number;
    netProfitPaise: number;
    cashCollectedPaise: number;
    upiCollectedPaise: number;
    bankCollectedPaise: number;
    invoiceCount: number;
    uncostedManualItems: number;
  };
  customerReceivablePaise: number;
  supplierPayablePaise: number;
  oldStockCount: number;
  oldStockValuePaise: number;
  monthly: {
    monthLabel: string;
    grossSalesPaise: number;
    trackedSalesPaise: number;
    netProfitPaise: number;
    netMarginBps: number | null;
    lastMonthProfitPaise: number;
    profitChangePaise: number;
    profitChangePercentBps: number | null;
    untrackedSalesCount: number;
    untrackedSalesPaise: number;
  };
  monthlyTrend: {
    monthLabel: string;
    salesPaise: number;
    netProfitPaise: number;
  }[];
  profitBySupplier: ProfitBreakdown[];
  monthlyCashFlow: {
    netProfitPaise: number;
    cashCollectedPaise: number;
    upiCollectedPaise: number;
    bankCollectedPaise: number;
    newKhataCreditPaise: number;
    paidToWholesalersPaise: number;
  };
}

interface ProfitBreakdown {
  name: string;
  piecesSold: number;
  netProfitPaise: number;
}

const DRAWER_MODES = [
  { label: "Cash", telugu: "నగదు", key: "cashCollectedPaise" },
  { label: "UPI", telugu: "యూపీఐ", key: "upiCollectedPaise" },
  { label: "Bank", telugu: "బ్యాంక్", key: "bankCollectedPaise" },
] as const;

function formatPercentBps(basisPoints: number | null) {
  return basisPoints === null ? "—" : `${(basisPoints / 100).toFixed(2)}%`;
}

function ProfitBreakdownCard({
  title,
  rows,
}: {
  title: string;
  rows: ProfitBreakdown[];
}) {
  return (
    <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-5 text-sm text-slate-500">No tracked sales yet this month.</p>
      ) : (
        <div className="mt-4 divide-y divide-slate-100">
          {rows.map((row) => (
            <div
              key={row.name}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-slate-800">{row.name}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {row.piecesSold} {row.piecesSold === 1 ? "piece" : "pieces"}
                </p>
              </div>
              <p className="tabular-nums text-right text-sm font-semibold text-emerald-700">
                {formatINR(row.netProfitPaise)}
              </p>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

export default function AdminDashboardPage() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    let active = true;

    async function loadSummary() {
      try {
        const response = await fetch("/api/dashboard/summary", {
          cache: "no-store",
        });
        const result = (await response.json()) as
          | DashboardSummary
          | { error?: string };
        if (!response.ok || !("today" in result)) {
          throw new Error(
            "error" in result && result.error
              ? result.error
              : "Could not load dashboard summary.",
          );
        }
        if (active) {
          setSummary(result);
          setErrorMessage("");
        }
      } catch (error) {
        if (active) {
          setErrorMessage(
            error instanceof Error
              ? error.message
              : "Could not load dashboard summary.",
          );
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    void loadSummary();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-8 pb-24">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-medium text-slate-500">
            Executive overview / వ్యాపార సారాంశం
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-slate-950">
            Today at a glance
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Sales, collections, receivables, payables, and stock risk.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href="/api/backup/csv"
            download
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-600 hover:bg-slate-50"
          >
            Export Shop Backup (CSV)
          </a>
          <Link
            href="/scan"
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Open POS
          </Link>
          <Link
            href="/khata"
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-slate-950 px-4 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Customer Khata
          </Link>
        </div>
      </header>

      {errorMessage && (
        <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {errorMessage}
        </p>
      )}

      <section className="grid gap-5 xl:grid-cols-[1.1fr_0.9fr]">
        <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-slate-500">
                Today’s Sales / Net Profit
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {summary?.today.invoiceCount ?? 0} invoices
              </p>
            </div>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
              India business day
            </span>
          </div>
          <p className="tabular-nums mt-6 text-4xl font-semibold tracking-tight text-slate-950">
            {isLoading ? "…" : formatINR(summary?.today.salesPaise ?? 0)}
          </p>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-slate-100 pt-4">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Net profit
              </p>
              <p className="tabular-nums mt-1 text-xl font-semibold text-emerald-700">
                {isLoading
                  ? "…"
                  : formatINR(summary?.today.netProfitPaise ?? 0)}
              </p>
            </div>
            {summary && summary.today.uncostedManualItems > 0 && (
              <p className="max-w-xs text-right text-xs text-amber-700">
                Excludes {summary.today.uncostedManualItems} sticker-less line
                {summary.today.uncostedManualItems === 1 ? "" : "s"} without a
                recorded cost.
              </p>
            )}
          </div>
        </article>

        <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7">
          <div>
            <p className="text-sm font-medium text-slate-500">
              Daily Drawer Tally / ఈరోజు వసూళ్లు
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Sale payments plus Khata collections
            </p>
          </div>
          <div className="mt-5 space-y-3">
            {DRAWER_MODES.map((mode) => (
              <div
                key={mode.key}
                className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3"
              >
                <span className="text-sm font-medium text-slate-700">
                  {mode.label}
                  <span className="ml-1 text-xs text-slate-500">
                    / {mode.telugu}
                  </span>
                </span>
                <span className="tabular-nums text-base font-semibold text-slate-950">
                  {isLoading
                    ? "…"
                    : formatINR(summary?.today[mode.key] ?? 0)}
                </span>
              </div>
            ))}
            <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-4">
              <span className="text-sm font-bold text-slate-950">
                Total Collected / మొత్తం వసూలు
              </span>
              <span className="tabular-nums text-base font-bold text-slate-950">
                {isLoading
                  ? "…"
                  : formatINR(
                      (summary?.today.cashCollectedPaise ?? 0) +
                        (summary?.today.upiCollectedPaise ?? 0) +
                        (summary?.today.bankCollectedPaise ?? 0),
                    )}
              </span>
            </div>
          </div>
        </article>
      </section>

      {summary && (
        <section
          aria-labelledby="monthly-intelligence-heading"
          className="space-y-5"
        >
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
            <div>
              <p className="text-sm font-medium text-slate-500">
                Monthly Profit &amp; Business Intelligence
              </p>
              <h2
                id="monthly-intelligence-heading"
                className="mt-1 text-2xl font-semibold tracking-tight text-slate-950"
              >
                {summary.monthly.monthLabel} performance
              </h2>
            </div>
            <p className="text-xs text-slate-500">
              Tracked saree sales are shown separately from No Sticker sales.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-medium text-slate-500">Gross sales</p>
              <p className="tabular-nums mt-3 text-2xl font-semibold text-slate-950">
                {formatINR(summary.monthly.grossSalesPaise)}
              </p>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-medium text-slate-500">Net profit</p>
              <p className="tabular-nums mt-3 text-2xl font-semibold text-emerald-700">
                {formatINR(summary.monthly.netProfitPaise)}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    summary.monthly.profitChangePaise >= 0
                      ? "bg-emerald-50 text-emerald-800"
                      : "bg-amber-50 text-amber-800"
                  }`}
                >
                  {summary.monthly.profitChangePaise > 0 ? "+" : ""}
                  {formatINR(summary.monthly.profitChangePaise)}
                  {summary.monthly.profitChangePercentBps !== null &&
                    ` (${summary.monthly.profitChangePercentBps > 0 ? "+" : ""}${formatPercentBps(summary.monthly.profitChangePercentBps)})`}
                </span>
                <span className="text-xs text-slate-500">vs. last month</span>
              </div>
            </article>
          </div>

          {summary.monthly.untrackedSalesCount > 0 && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              Untracked “No Sticker” sales:{" "}
              <span className="tabular-nums font-semibold">
                {summary.monthly.untrackedSalesCount} ·{" "}
                {formatINR(summary.monthly.untrackedSalesPaise)}
              </span>{" "}
              (shown in gross sales, excluded from tracked sales).
            </p>
          )}

          <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Last 6 Months · Sales vs. Net Profit
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Hover or focus a bar for its exact total.
                </p>
              </div>
              <div className="flex gap-4 text-xs font-medium text-slate-600">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-slate-300" />
                  Sales
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                  Net profit
                </span>
              </div>
            </div>
            <div className="mt-5 space-y-4">
              {(() => {
                const maxSales = Math.max(
                  1,
                  ...summary.monthlyTrend.map((month) => month.salesPaise),
                );
                const maxProfit = Math.max(
                  1,
                  ...summary.monthlyTrend.map((month) =>
                    Math.abs(month.netProfitPaise),
                  ),
                );
                return summary.monthlyTrend.map((month) => {
                  const salesWidth = Math.max(
                    0,
                    Math.round((month.salesPaise / maxSales) * 100),
                  );
                  const profitWidth = Math.max(
                    0,
                    Math.round((Math.abs(month.netProfitPaise) / maxProfit) * 100),
                  );
                  return (
                    <div
                      key={month.monthLabel}
                      className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-3"
                    >
                      <span className="text-xs font-medium text-slate-500">
                        {month.monthLabel}
                      </span>
                      <div className="space-y-1.5">
                        <div
                          className="h-2.5 rounded-full bg-slate-100"
                          title={`${month.monthLabel} sales: ${formatINR(month.salesPaise)}`}
                          aria-label={`${month.monthLabel} sales: ${formatINR(month.salesPaise)}`}
                          tabIndex={0}
                        >
                          <div
                            className="h-full rounded-full bg-slate-300"
                            style={{ width: `${salesWidth}%` }}
                          />
                        </div>
                        <div
                          className="h-2.5 rounded-full bg-slate-100"
                          title={`${month.monthLabel} net profit: ${formatINR(month.netProfitPaise)}`}
                          aria-label={`${month.monthLabel} net profit: ${formatINR(month.netProfitPaise)}`}
                          tabIndex={0}
                        >
                          <div
                            className={`h-full rounded-full ${
                              month.netProfitPaise < 0 ? "bg-amber-500" : "bg-emerald-500"
                            }`}
                            style={{ width: `${profitWidth}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </article>

          <div className="grid gap-4">
            <ProfitBreakdownCard
              title="Net Profit by Supplier"
              rows={summary.profitBySupplier}
            />
          </div>

          <section aria-label="Monthly cash flow" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Net profit earned
              </p>
              <p className="tabular-nums mt-2 text-xl font-semibold text-emerald-700">
                {formatINR(summary.monthlyCashFlow.netProfitPaise)}
              </p>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Cash / UPI / Bank collected
              </p>
              <div className="tabular-nums mt-2 space-y-1 text-sm font-semibold text-slate-900">
                <p>Cash <span className="float-right">{formatINR(summary.monthlyCashFlow.cashCollectedPaise)}</span></p>
                <p>UPI <span className="float-right">{formatINR(summary.monthlyCashFlow.upiCollectedPaise)}</span></p>
                <p>Bank <span className="float-right">{formatINR(summary.monthlyCashFlow.bankCollectedPaise)}</span></p>
              </div>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                New Khata credit given
              </p>
              <p className="tabular-nums mt-2 text-xl font-semibold text-slate-950">
                {formatINR(summary.monthlyCashFlow.newKhataCreditPaise)}
              </p>
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Paid to wholesalers
              </p>
              <p className="tabular-nums mt-2 text-xl font-semibold text-slate-950">
                {formatINR(summary.monthlyCashFlow.paidToWholesalersPaise)}
              </p>
            </article>
          </section>
        </section>
      )}

      <section className="grid gap-4 md:grid-cols-3">
        <Link
          href="/khata"
          className="group rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-300 hover:shadow-md"
        >
          <p className="text-sm font-medium text-slate-500">
            Customer Khata Receivables
          </p>
          <p className="tabular-nums mt-3 text-2xl font-semibold text-slate-950">
            {isLoading
              ? "…"
              : formatINR(summary?.customerReceivablePaise ?? 0)}
          </p>
          <p className="mt-2 text-xs font-medium text-slate-500 group-hover:text-slate-800">
            View customer passbooks →
          </p>
        </Link>
        <Link
          href="/suppliers"
          className="group rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-300 hover:shadow-md"
        >
          <p className="text-sm font-medium text-slate-500">
            90-Day Wholesaler Payables
          </p>
          <p className="tabular-nums mt-3 text-2xl font-semibold text-slate-950">
            {isLoading
              ? "…"
              : formatINR(summary?.supplierPayablePaise ?? 0)}
          </p>
          <p className="mt-2 text-xs font-medium text-slate-500 group-hover:text-slate-800">
            Review supplier bills →
          </p>
        </Link>
        <Link
          href="/stock"
          className="group rounded-2xl border border-red-100 bg-red-50/60 p-5 shadow-sm transition hover:border-red-200 hover:shadow-md"
        >
          <p className="text-sm font-medium text-red-800">Old Stock Alerts</p>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <p className="text-2xl font-semibold text-slate-950">
              {isLoading
                ? "…"
                : `${(summary?.oldStockCount ?? 0).toLocaleString("en-IN")} pieces`}
            </p>
            <p className="tabular-nums text-sm font-semibold text-red-800">
              {isLoading
                ? "…"
                : formatINR(summary?.oldStockValuePaise ?? 0)}
            </p>
          </div>
          <p className="mt-2 text-xs font-medium text-slate-500 group-hover:text-slate-800">
            Aged over 120 days · floor value →
          </p>
        </Link>
      </section>
    </div>
  );
}
