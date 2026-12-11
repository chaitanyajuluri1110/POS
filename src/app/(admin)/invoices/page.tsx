"use client";

import { useCallback, useEffect, useState } from "react";
import { formatINR } from "@/lib/money";
import { InvoiceReceiptModal } from "@/components/InvoiceReceiptModal";

type ReturnMode = "CASH" | "KHATA";

interface InvoiceItem {
  id: string;
  sareeItemId: string | null;
  manualLabel: string | null;
  soldPaise: number;
  profitPaise: number | null;
  returnedAt: string | null;
  returnMode: ReturnMode | null;
  sareeItem: { internalCode: string; description: string } | null;
}

interface InvoiceRecord {
  id: string;
  invoiceNumber: string;
  customerId: string | null;
  totalPaise: number;
  paidCashPaise: number;
  paidUpiPaise: number;
  paidBankPaise: number;
  creditPaise: number;
  voidedAt: string | null;
  createdAt: string;
  customer: { name: string; phone: string } | null;
  items: InvoiceItem[];
  netProfitPaise: number;
}

interface InvoicesResponse {
  invoices: InvoiceRecord[];
  error?: string;
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function InvoiceHistoryPage() {
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [message, setMessage] = useState("");
  const [activeAction, setActiveAction] = useState("");

  const loadInvoices = useCallback(async () => {
    const response = await fetch("/api/invoices", { cache: "no-store" });
    const data = (await response.json()) as InvoicesResponse;
    if (!response.ok || !Array.isArray(data.invoices)) {
      throw new Error(data.error ?? "Could not load invoice history.");
    }
    setInvoices(data.invoices);
    setLoadError("");
  }, []);

  useEffect(() => {
    let active = true;
    void fetch("/api/invoices", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as InvoicesResponse;
        if (!response.ok || !Array.isArray(data.invoices)) {
          throw new Error(data.error ?? "Could not load invoice history.");
        }
        if (active) {
          setInvoices(data.invoices);
          setLoadError("");
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setLoadError(error instanceof Error ? error.message : "Could not load invoice history.");
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  async function voidInvoice(invoice: InvoiceRecord) {
    if (
      !window.confirm(
        `Void invoice ${invoice.invoiceNumber}? Stock will be restored and Khata credit reversed. Cash, UPI, and bank refunds are not automatically reversed.`,
      )
    ) {
      return;
    }

    setActiveAction(`void:${invoice.id}`);
    setActionError("");
    setMessage("");
    try {
      const response = await fetch(`/api/invoices/${invoice.id}/void`, {
        method: "POST",
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error ?? "Could not void this invoice.");
      }
      setMessage(`Invoice ${invoice.invoiceNumber} was voided. Original tender refunds remain a separate cash-handling action.`);
      await loadInvoices();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not void this invoice.");
    } finally {
      setActiveAction("");
    }
  }

  async function returnItem(
    invoice: InvoiceRecord,
    item: InvoiceItem,
    refundMode: ReturnMode,
  ) {
    const refundLabel = refundMode === "CASH" ? "cash refund" : "Khata credit";
    if (
      !window.confirm(
        `Return this saree for ${formatINR(item.soldPaise)} as a ${refundLabel}?`,
      )
    ) {
      return;
    }

    setActiveAction(`return:${item.id}`);
    setActionError("");
    setMessage("");
    try {
      const response = await fetch(`/api/invoices/${invoice.id}/return-item`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId: item.id, refundMode }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error ?? "Could not return this saree.");
      }
      setMessage(
        `${formatINR(item.soldPaise)} ${refundMode === "CASH" ? "cash refund recorded" : "Khata credit recorded"} for ${invoice.invoiceNumber}.`,
      );
      await loadInvoices();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not return this saree.");
    } finally {
      setActiveAction("");
    }
  }

  return (
    <div className="space-y-7">
      <header>
        <p className="text-sm font-medium text-slate-500">Sales / Invoices</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight text-slate-950">
          Invoice history
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Recent sales, payment splits, net profit, and recorded returns.
        </p>
      </header>

      {message && (
        <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {message}
        </p>
      )}
      {(loadError || actionError) && (
        <div role="alert" className="flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <span>{actionError || loadError}</span>
          {loadError && (
            <button type="button" onClick={() => void loadInvoices().catch((error: unknown) => setLoadError(error instanceof Error ? error.message : "Could not load invoice history."))} className="font-semibold underline">
              Retry
            </button>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-sm text-slate-500">
          Loading invoices…
        </div>
      ) : invoices.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-sm text-slate-500">
          No invoices have been recorded yet.
        </div>
      ) : (
        <div className="space-y-4">
          {invoices.map((invoice) => {
            const hasReturnedItem = invoice.items.some((item) => item.returnedAt);
            const canVoid =
              !invoice.voidedAt &&
              !hasReturnedItem &&
              !activeAction;

            return (
              <article key={invoice.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <header className="flex flex-col justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-start">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-semibold text-slate-950">{invoice.invoiceNumber}</h2>
                      {invoice.voidedAt && (
                        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
                          Voided
                        </span>
                      )}
                      {!invoice.voidedAt && hasReturnedItem && (
                        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
                          Partial return
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-slate-500">
                      {formatDate(invoice.createdAt)} · {invoice.customer?.name ?? "Walk-in customer"}
                      {invoice.customer?.phone ? ` · ${invoice.customer.phone}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-4 sm:text-right">
                    <div>
                      <p className="text-xs text-slate-500">Invoice total</p>
                      <p className="tabular-nums text-lg font-semibold text-slate-950">
                        {formatINR(invoice.totalPaise)}
                      </p>
                    </div>
                    <InvoiceReceiptModal invoiceId={invoice.id} />
                    {canVoid && (
                      <button
                        type="button"
                        disabled={activeAction !== ""}
                        onClick={() => void voidInvoice(invoice)}
                        className="min-h-10 rounded-lg border border-red-200 px-3 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        {activeAction === `void:${invoice.id}` ? "Voiding…" : "Void invoice"}
                      </button>
                    )}
                  </div>
                </header>

                <div className="grid gap-3 border-b border-slate-100 px-5 py-4 sm:grid-cols-5">
                  {[
                    ["Cash", invoice.paidCashPaise],
                    ["UPI", invoice.paidUpiPaise],
                    ["Bank", invoice.paidBankPaise],
                    ["Khata", invoice.creditPaise],
                    ["Net profit", invoice.voidedAt ? 0 : invoice.netProfitPaise],
                  ].map(([label, amount]) => (
                    <div key={label} className="flex justify-between gap-2 text-sm sm:block">
                      <span className="text-slate-500">{label}</span>
                      <span className="tabular-nums font-semibold text-slate-900">
                        {formatINR(Number(amount))}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="divide-y divide-slate-100">
                  {invoice.items.map((item) => {
                    const itemName =
                      item.sareeItem?.description ??
                      item.manualLabel ??
                      "Unlabeled sale";
                    return (
                      <div key={item.id} className="flex flex-col justify-between gap-3 px-5 py-4 sm:flex-row sm:items-center">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-900">{itemName}</p>
                          <p className="mt-1 text-xs text-slate-500">
                            {item.sareeItem?.internalCode ?? (item.sareeItemId ? "Tracked saree" : "Manual sale")}
                            {!item.sareeItemId ? " · no stock record" : ""}
                            {item.returnedAt
                              ? ` · Returned ${formatDate(item.returnedAt)} (${item.returnMode === "KHATA" ? "Khata credit" : "cash refund"})`
                              : ""}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="tabular-nums text-sm font-semibold text-slate-900">
                            {formatINR(item.soldPaise)}
                          </span>
                          {!invoice.voidedAt && !item.returnedAt && item.sareeItemId && (
                            <>
                              <button
                                type="button"
                                disabled={activeAction !== ""}
                                onClick={() => void returnItem(invoice, item, "CASH")}
                                className="min-h-9 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                {activeAction === `return:${item.id}` ? "Saving…" : "Refund cash"}
                              </button>
                              {invoice.customerId && (
                                <button
                                  type="button"
                                  disabled={activeAction !== ""}
                                  onClick={() => void returnItem(invoice, item, "KHATA")}
                                  className="min-h-9 rounded-lg border border-emerald-200 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                                >
                                  Credit Khata
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
