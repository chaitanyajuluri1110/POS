"use client";

import { useEffect, useState } from "react";
import { formatINR } from "@/lib/money";

export const RECEIPT_SHOP = {
  name: "Sri Lakshmi Sarees",
  address:
    "Near Vijaya Hospital, Srinagar Colony, Nagarkurnool - 509209",
  contacts:
    "Juluri Rani: 9490987655 | Juluri Rama Krishna: 9441906269",
  footer: "No Returns & No Exchange. Thank you for shopping with us!",
} as const;

type ReceiptData = {
  invoice: {
    id: string;
    invoiceNumber: string;
    createdAt: string;
    totalPaise: number;
    paidCashPaise: number;
    paidUpiPaise: number;
    paidBankPaise: number;
    creditPaise: number;
    customer: { name: string; phone: string; villageOrArea: string | null } | null;
    items: {
      id: string;
      description: string;
      soldPaise: number;
      returnedAt: string | null;
      returnMode: "CASH" | "KHATA" | null;
    }[];
  };
  account: {
    previousDuePaise: number;
    currentTotalDuePaise: number;
    openHistory: {
      id: string;
      type: "DEBIT" | "CREDIT";
      amountPaise: number;
      paymentMode: "CASH" | "UPI" | "BANK" | null;
      note: string | null;
      createdAt: string;
      invoiceNumber: string | null;
    }[];
  } | null;
};

interface InvoiceReceiptModalProps {
  invoiceId: string;
  triggerLabel?: string;
}

type ReceiptFormat = "A4 PDF" | "80mm" | "58mm";
const RECEIPT_FORMAT_KEY = "saree_pos_receipt_paper_width";

function formatIstDate(value: string) {
  return new Date(value).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function buildWhatsAppMessage(data: ReceiptData) {
  const { invoice } = data;
  return [
    RECEIPT_SHOP.name,
    RECEIPT_SHOP.address,
    RECEIPT_SHOP.contacts,
    "",
    `Bill No: ${invoice.invoiceNumber}`,
    `Date: ${formatIstDate(invoice.createdAt)} IST`,
    ...(invoice.customer
      ? [`Customer: ${invoice.customer.name} · ${invoice.customer.phone}`]
      : []),
    "",
    ...invoice.items.map(
      (item) => `${item.description}: ${formatINR(item.soldPaise)}`,
    ),
    `Subtotal: ${formatINR(invoice.totalPaise)}`,
    `Cash: ${formatINR(invoice.paidCashPaise)}`,
    `UPI: ${formatINR(invoice.paidUpiPaise)}`,
    `Bank: ${formatINR(invoice.paidBankPaise)}`,
    ...(data.account
      ? [
          `Previous balance: ${formatINR(data.account.previousDuePaise)}`,
          `Today's credit: ${formatINR(invoice.creditPaise)}`,
          `Total net balance due: ${formatINR(data.account.currentTotalDuePaise)}`,
        ]
      : invoice.creditPaise > 0
        ? [`Today's credit: ${formatINR(invoice.creditPaise)}`]
        : []),
    "",
    RECEIPT_SHOP.footer,
  ].join("\n");
}

export function InvoiceReceiptModal({
  invoiceId,
  triggerLabel = "Receipt / PDF",
}: InvoiceReceiptModalProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [includeHistory, setIncludeHistory] = useState(false);
  const [data, setData] = useState<ReceiptData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [printFormat, setPrintFormat] = useState<ReceiptFormat>("A4 PDF");
  const [paperPreferenceError, setPaperPreferenceError] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [isOpen]);

  async function loadReceipt() {
    try {
      const savedFormat = window.localStorage.getItem(RECEIPT_FORMAT_KEY);
      if (
        savedFormat === "A4 PDF" ||
        savedFormat === "80mm" ||
        savedFormat === "58mm"
      ) {
        setPrintFormat(savedFormat);
      }
      setPaperPreferenceError("");
    } catch (storageError) {
      console.error("Could not read receipt print format preference.", storageError);
      setPaperPreferenceError("Print format preference could not be loaded.");
    }

    setIsOpen(true);
    setIsLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/invoices/${invoiceId}/receipt`, {
        cache: "no-store",
      });
      const result = (await response.json()) as
        | ReceiptData
        | { error?: string };
      if (!response.ok || !("invoice" in result)) {
        throw new Error(
          "error" in result ? result.error : "Could not load receipt.",
        );
      }
      setData(result);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Could not load receipt.",
      );
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void loadReceipt()}
        className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50"
      >
        {triggerLabel}
      </button>
      {isOpen && (
        <div
          data-print-format={printFormat}
          className="receipt-print-root fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-slate-950/45 p-4 pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-sm transition-opacity sm:items-center"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsOpen(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Customer receipt and open Khata statement"
            className="mx-auto max-h-[85dvh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:w-full sm:p-6"
          >
            <header className="receipt-no-print flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h2 className="font-semibold text-slate-900">Receipt &amp; Khata Statement</h2>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close receipt"
                className="min-h-10 min-w-10 rounded-lg text-xl text-slate-500 hover:bg-slate-100"
              >
                ×
              </button>
            </header>

            {isLoading ? (
              <p className="p-8 text-center text-sm text-slate-500">Loading receipt…</p>
            ) : error ? (
              <p role="alert" className="m-4 rounded-lg bg-red-50 p-4 text-sm text-red-800">
                {error}
              </p>
            ) : data ? (
              <>
                <div className="max-h-[70dvh] overflow-y-auto p-4 sm:p-6">
                  <div className="receipt-no-print mx-auto mb-3 flex w-full max-w-lg items-center justify-between gap-3 text-xs">
                    <span className="font-medium text-slate-600">Print format</span>
                    <div
                      role="group"
                      aria-label="Receipt print format"
                      className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5"
                    >
                      {(["A4 PDF", "80mm", "58mm"] as const).map((format) => (
                        <button
                          key={format}
                          type="button"
                          aria-pressed={printFormat === format}
                          onClick={() => {
                            setPrintFormat(format);
                            setPaperPreferenceError("");
                            try {
                              window.localStorage.setItem(
                                RECEIPT_FORMAT_KEY,
                                format,
                              );
                            } catch (storageError) {
                              console.error(
                                "Could not save receipt print format preference.",
                                storageError,
                              );
                              setPaperPreferenceError(
                                "Print format preference could not be saved.",
                              );
                            }
                          }}
                          className={`min-h-8 rounded-md px-3 font-semibold ${
                            printFormat === format
                              ? "bg-slate-900 text-white"
                              : "text-slate-600 hover:bg-white"
                          }`}
                        >
                          {format}
                        </button>
                      ))}
                    </div>
                  </div>
                  {paperPreferenceError && (
                    <p role="status" className="receipt-no-print mb-2 text-right text-xs text-amber-700">
                      {paperPreferenceError}
                    </p>
                  )}
                  {printFormat === "A4 PDF" ? (
                    <A4Invoice data={data} includeHistory={includeHistory} />
                  ) : (
                    <ThermalReceipt data={data} format={printFormat} />
                  )}

                  {data.account && (
                    <div className="receipt-no-print mx-auto mt-4 max-w-[80mm]">
                      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3 text-sm text-slate-800">
                        <input
                          type="checkbox"
                          checked={includeHistory}
                          onChange={(event) => setIncludeHistory(event.target.checked)}
                          className="mt-0.5 h-4 w-4 accent-slate-900"
                        />
                        <span>
                          Include Open Unpaid History
                          <span className="mt-0.5 block text-xs text-slate-500">
                            చెల్లించాల్సిన పాత బిల్లుల వివరాలు
                          </span>
                        </span>
                      </label>
                    </div>
                  )}

                  {printFormat !== "A4 PDF" &&
                    includeHistory &&
                    data.account && (
                    <section className="receipt-print-history mx-auto mt-4 max-w-[80mm] text-xs text-black">
                      <h3 className="mb-2 border-b border-black pb-1 font-bold">
                        OPEN KHATA HISTORY
                      </h3>
                      {data.account.openHistory.length === 0 ? (
                        <p>No unsettled history.</p>
                      ) : (
                        <div className="space-y-2">
                          {data.account.openHistory.map((entry) => (
                            <div key={entry.id} className="flex justify-between gap-3 border-b border-dotted border-slate-400 pb-1">
                              <div>
                                <p className="font-semibold">
                                  {entry.type === "DEBIT" ? "Bill" : "Payment"}
                                  {entry.invoiceNumber ? ` #${entry.invoiceNumber}` : ""}
                                  {entry.paymentMode ? ` · ${entry.paymentMode}` : ""}
                                </p>
                                <p>{formatIstDate(entry.createdAt)} · {entry.note ?? ""}</p>
                              </div>
                              <span className="tabular-nums shrink-0 whitespace-nowrap font-semibold">
                                {entry.type === "DEBIT" ? "+" : "−"}{formatINR(entry.amountPaise)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}
                </div>
                <footer className="receipt-no-print flex flex-col gap-2 border-t border-slate-200 p-4 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="min-h-11 rounded-xl bg-slate-950 px-4 text-sm font-semibold text-white hover:bg-slate-800"
                  >
                    Save PDF / Print Receipt
                  </button>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(buildWhatsAppMessage(data))}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700"
                  >
                    Share Bill on WhatsApp
                  </a>
                </footer>
              </>
            ) : null}
          </section>
        </div>
      )}
    </>
  );
}

function A4Invoice({
  data,
  includeHistory,
}: {
  data: ReceiptData;
  includeHistory: boolean;
}) {
  const { invoice, account } = data;

  return (
    <article className="receipt-print-card receipt-a4 mx-auto w-full max-w-[720px] border border-slate-200 bg-white p-6 text-sm text-slate-950">
      <div className="receipt-a4-header grid gap-6 border-b-2 border-slate-900 pb-5 sm:grid-cols-[1.15fr_0.85fr]">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
            Showroom Invoice
          </p>
          <h3 className="mt-1 text-2xl font-bold tracking-tight">
            {RECEIPT_SHOP.name}
          </h3>
          <p className="mt-2 text-slate-700">{RECEIPT_SHOP.address}</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            {RECEIPT_SHOP.contacts}
          </p>
        </div>
        <dl className="grid content-start gap-x-4 gap-y-2 sm:grid-cols-2">
          <ReceiptDetail label="Bill No" value={invoice.invoiceNumber} />
          <ReceiptDetail
            label="Date & time (IST)"
            value={`${formatIstDate(invoice.createdAt)} IST`}
          />
          <ReceiptDetail
            label="Customer"
            value={invoice.customer?.name ?? "Walk-in customer"}
          />
          <ReceiptDetail
            label="Phone"
            value={invoice.customer?.phone ?? "—"}
          />
          <ReceiptDetail
            label="Village / Area"
            value={invoice.customer?.villageOrArea ?? "—"}
          />
        </dl>
      </div>

      <table className="mt-6 w-full border-collapse">
        <thead>
          <tr className="break-inside-avoid border border-slate-300 bg-slate-50 text-left">
            <th className="w-12 border border-slate-300 px-3 py-2.5 font-semibold">#</th>
            <th className="border border-slate-300 px-3 py-2.5 font-semibold">
              Item / Description
            </th>
            <th className="w-40 border border-slate-300 px-3 py-2.5 text-right font-semibold">
              Amount (₹)
            </th>
          </tr>
        </thead>
        <tbody>
          {invoice.items.map((item, index) => (
            <tr
              key={item.id}
              className="receipt-a4-row break-inside-avoid border-b border-slate-200"
            >
              <td className="border-x border-slate-200 px-3 py-3 text-slate-500">
                {index + 1}
              </td>
              <td className="border-x border-slate-200 px-3 py-3">
                <span className="break-words">{item.description}</span>
                {item.returnedAt && (
                  <span className="ml-2 text-xs text-slate-500">
                    Returned
                    {item.returnMode === "KHATA" ? " · Khata credit" : " · cash refund"}
                  </span>
                )}
              </td>
              <td className="tabular-nums shrink-0 whitespace-nowrap border-x border-slate-200 px-3 py-3 text-right font-medium">
                {formatINR(item.soldPaise)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {includeHistory && account && (
        <section className="mt-7">
          <h4 className="mb-2 text-sm font-bold uppercase tracking-wide">
            Open Khata History
          </h4>
          {account.openHistory.length === 0 ? (
            <p className="rounded border border-slate-200 px-3 py-3 text-slate-600">
              No unsettled bills or payments.
            </p>
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="break-inside-avoid border border-slate-300 bg-slate-50 text-left">
                  <th className="border border-slate-300 px-2 py-2">Date</th>
                  <th className="border border-slate-300 px-2 py-2">Entry</th>
                  <th className="border border-slate-300 px-2 py-2">Details</th>
                  <th className="border border-slate-300 px-2 py-2 text-right">Amount (₹)</th>
                </tr>
              </thead>
              <tbody>
                {account.openHistory.map((entry) => (
                  <tr
                    key={entry.id}
                    className="receipt-a4-row break-inside-avoid border-b border-slate-200"
                  >
                    <td className="border-x border-slate-200 px-2 py-2">
                      {formatIstDate(entry.createdAt)}
                    </td>
                    <td className="border-x border-slate-200 px-2 py-2 font-medium">
                      {entry.type === "DEBIT" ? "Bill" : "Payment"}
                      {entry.invoiceNumber ? ` #${entry.invoiceNumber}` : ""}
                    </td>
                    <td className="border-x border-slate-200 px-2 py-2">
                      {[entry.paymentMode, entry.note].filter(Boolean).join(" · ") || "—"}
                    </td>
                    <td className="tabular-nums shrink-0 whitespace-nowrap border-x border-slate-200 px-2 py-2 text-right">
                      {entry.type === "DEBIT" ? "+" : "−"}
                      {formatINR(entry.amountPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      <div className="receipt-summary mt-7 ml-auto w-full max-w-[360px] space-y-2 rounded-xl border border-slate-300 p-4">
        <h4 className="mb-3 text-sm font-bold uppercase tracking-wide">
          Account Summary
        </h4>
        <ReceiptAmount label="Subtotal" amount={invoice.totalPaise} />
        <ReceiptAmount label="Paid Today · Cash" amount={invoice.paidCashPaise} />
        <ReceiptAmount label="Paid Today · UPI" amount={invoice.paidUpiPaise} />
        <ReceiptAmount label="Paid Today · Bank" amount={invoice.paidBankPaise} />
        <div className="my-2 border-t border-slate-200" />
        <ReceiptAmount
          label="Previous Balance"
          amount={account?.previousDuePaise ?? 0}
        />
        <ReceiptAmount label="Today's Credit" amount={invoice.creditPaise} />
        <div className="my-2 border-t border-slate-900" />
        <ReceiptAmount
          label="Total Net Balance Due"
          amount={account?.currentTotalDuePaise ?? invoice.creditPaise}
          bold
        />
      </div>

      <div className="receipt-signature mt-12 grid grid-cols-2 gap-10 text-xs text-slate-600">
        <div className="border-t border-slate-400 pt-2">Customer signature</div>
        <div className="border-t border-slate-400 pt-2 text-right">
          For {RECEIPT_SHOP.name}
        </div>
      </div>
      <p className="mt-7 border-t border-slate-200 pt-4 text-center text-xs font-semibold text-slate-700">
        {RECEIPT_SHOP.footer}
      </p>
    </article>
  );
}

function ReceiptDetail({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </dt>
      <dd className="break-words font-medium text-slate-900">{value}</dd>
    </div>
  );
}

function ThermalReceipt({
  data,
  format,
}: {
  data: ReceiptData;
  format: Exclude<ReceiptFormat, "A4 PDF">;
}) {
  return (
    <article
      className={`receipt-print-card mx-auto w-full border border-slate-200 bg-white p-4 font-mono leading-relaxed text-black ${
        format === "58mm"
          ? "max-w-[210px] text-[11px]"
          : "max-w-[310px] text-xs"
      }`}
    >
      <div className="text-center">
        <h3 className="text-lg font-bold tracking-wide">{RECEIPT_SHOP.name}</h3>
        <p>{RECEIPT_SHOP.address}</p>
        <p className="mt-1 whitespace-pre-line">{RECEIPT_SHOP.contacts}</p>
      </div>
      <div className="my-3 border-t border-dashed border-black" />
      <div className="space-y-0.5">
        <p><strong>Bill No:</strong> {data.invoice.invoiceNumber}</p>
        <p><strong>Date:</strong> {formatIstDate(data.invoice.createdAt)} IST</p>
        {data.invoice.customer && (
          <>
            <p><strong>Customer:</strong> {data.invoice.customer.name}</p>
            <p><strong>Phone:</strong> {data.invoice.customer.phone}</p>
            {data.invoice.customer.villageOrArea && (
              <p><strong>Area:</strong> {data.invoice.customer.villageOrArea}</p>
            )}
          </>
        )}
      </div>
      <div className="my-3 border-t border-dashed border-black" />
      <div className="space-y-1">
        {data.invoice.items.map((item) => (
          <div key={item.id} className="flex justify-between gap-3">
            <span className="min-w-0 break-words">
              {item.description}
              {item.returnedAt ? " (Returned)" : ""}
            </span>
            <span className="tabular-nums shrink-0 whitespace-nowrap font-semibold">
              {formatINR(item.soldPaise)}
            </span>
          </div>
        ))}
      </div>
      <div className="my-3 border-t border-dashed border-black" />
      <div className="space-y-0.5">
        <ReceiptAmount label="Subtotal" amount={data.invoice.totalPaise} />
        <ReceiptAmount label="Paid today · Cash" amount={data.invoice.paidCashPaise} />
        <ReceiptAmount label="Paid today · UPI" amount={data.invoice.paidUpiPaise} />
        <ReceiptAmount label="Paid today · Bank" amount={data.invoice.paidBankPaise} />
      </div>
      {data.account && (
        <div className="receipt-summary mt-3 border border-black p-2">
          <p className="mb-1 text-center font-bold">ACCOUNT SUMMARY</p>
          <ReceiptAmount
            label="Previous Pending Balance"
            amount={data.account.previousDuePaise}
          />
          <ReceiptAmount label="Today's Credit" amount={data.invoice.creditPaise} />
          <div className="my-1 border-t border-black" />
          <ReceiptAmount
            label="Total Net Balance Due"
            amount={data.account.currentTotalDuePaise}
            bold
          />
        </div>
      )}
      <div className="my-3 border-t border-dashed border-black" />
      <p className="text-center font-bold">{RECEIPT_SHOP.footer}</p>
    </article>
  );
}

function ReceiptAmount({
  label,
  amount,
  bold = false,
}: {
  label: string;
  amount: number;
  bold?: boolean;
}) {
  return (
    <div className={`flex justify-between gap-3 ${bold ? "font-bold" : ""}`}>
      <span className="min-w-0 break-words">{label}</span>
      <span className="tabular-nums shrink-0 whitespace-nowrap">{formatINR(amount)}</span>
    </div>
  );
}
