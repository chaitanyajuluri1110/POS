"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import QRCode from "qrcode";
import { formatINR, rupeesToPaise } from "@/lib/money";
import { QuickAddSaree } from "@/components/QuickAddSaree";

type StockFilter = "ALL" | "FRESH" | "SLOW" | "OLD";

interface StockItem {
  id: string;
  vendorQrCode: string | null;
  internalCode: string;
  description: string;
  minFloorPaise: number;
  askingPaise: number;
  ageDays: number;
  createdAt: string;
  supplierName: string | null;
  supplierBillNumber: string | null;
}

interface StockSummary {
  totalSarees: number;
  purchaseValuePaise: number;
  landedFloorValuePaise: number;
  oldStockValuePaise: number;
  oldStockCount: number;
}

interface StockResponse {
  summary: StockSummary;
  items: StockItem[];
}

const FILTERS: Array<{ value: StockFilter; label: string }> = [
  { value: "ALL", label: "All" },
  { value: "FRESH", label: "Fresh 0–60d" },
  { value: "SLOW", label: "Slow 61–120d" },
  { value: "OLD", label: "Old >120d" },
];

function ageClass(days: number): string {
  if (days > 120) {
    return "bg-red-100 text-red-800";
  }
  if (days > 60) {
    return "bg-amber-100 text-amber-800";
  }
  return "bg-emerald-100 text-emerald-800";
}

function paiseToRupeesInput(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const remainingPaise = paise % 100;
  return remainingPaise === 0
    ? String(rupees)
    : `${rupees}.${String(remainingPaise).padStart(2, "0")}`;
}

export default function StockManagementPage() {
  const [data, setData] = useState<StockResponse | null>(null);
  const [filter, setFilter] = useState<StockFilter>("ALL");
  const [search, setSearch] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(new Set());
  const [printLabels, setPrintLabels] = useState<
    Array<{ id: string; internalCode: string; askingPaise: number; qrDataUrl: string }>
  >([]);
  const [isPreparingPrint, setIsPreparingPrint] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [billFilter, setBillFilter] = useState("");
  const [editingItemId, setEditingItemId] = useState("");
  const [askingPriceDraft, setAskingPriceDraft] = useState("");
  const [isSavingAskingPrice, setIsSavingAskingPrice] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");

  useEffect(() => {
    let active = true;

    async function loadStock() {
      try {
        const response = await fetch("/api/stock/summary", {
          cache: "no-store",
        });
        const result = (await response.json()) as StockResponse & {
          error?: string;
        };
        if (!response.ok || !Array.isArray(result.items) || !result.summary) {
          throw new Error(result.error ?? "Could not load stock inventory.");
        }

        if (active) {
          setData(result);
          setErrorMessage("");
        }
      } catch (error) {
        if (active) {
          setErrorMessage(
            error instanceof Error
              ? error.message
              : "Could not load stock inventory.",
          );
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    void loadStock();
    return () => {
      active = false;
    };
  }, [refreshVersion]);

  const visibleItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (data?.items ?? []).filter((item) => {
      const matchesAge =
        filter === "ALL" ||
        (filter === "FRESH" && item.ageDays <= 60) ||
        (filter === "SLOW" && item.ageDays > 60 && item.ageDays <= 120) ||
        (filter === "OLD" && item.ageDays > 120);
      const matchesSearch =
        !query ||
        [
          item.description,
          item.vendorQrCode ?? "",
          item.internalCode,
          item.supplierName ?? "",
        ].some((value) => value.toLowerCase().includes(query));

      const matchesBill = !billFilter || item.supplierBillNumber === billFilter;
      return matchesAge && matchesSearch && matchesBill;
    });
  }, [data, filter, search, billFilter]);

  const billNumbers = useMemo(
    () =>
      [...new Set((data?.items ?? []).flatMap((item) =>
        item.supplierBillNumber ? [item.supplierBillNumber] : [],
      ))].sort((a, b) => a.localeCompare(b)),
    [data],
  );

  const kpis = [
    {
      label: "Total Sarees in Stock",
      value: data ? data.summary.totalSarees.toLocaleString("en-IN") : "—",
      subtext: "Available to sell",
    },
    {
      label: "Purchase Value",
      value: data ? formatINR(data.summary.purchaseValuePaise) : "—",
      subtext: "Base + 5% GST",
    },
    {
      label: "Landed Floor Value",
      value: data ? formatINR(data.summary.landedFloorValuePaise) : "—",
      subtext: "Includes per-piece overhead",
    },
    {
      label: "Old Stock Value",
      value: data ? formatINR(data.summary.oldStockValuePaise) : "—",
      subtext: data
        ? `${data.summary.oldStockCount} pieces · floor valuation`
        : "Aged over 120 days",
    },
  ];

  async function printSelectedLabels() {
    const selectedItems = (data?.items ?? []).filter((item) =>
      selectedItemIds.has(item.id),
    );
    if (selectedItems.length === 0) {
      return;
    }

    setIsPreparingPrint(true);
    setErrorMessage("");
    try {
      const labels = await Promise.all(
        selectedItems.map(async (item) => ({
          id: item.id,
          internalCode: item.internalCode,
          askingPaise: item.askingPaise,
          qrDataUrl: await QRCode.toDataURL(item.internalCode, {
            errorCorrectionLevel: "M",
            margin: 1,
            width: 240,
          }),
        })),
      );
      setPrintLabels(labels);
      window.setTimeout(() => window.print(), 150);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not generate QR labels.",
      );
    } finally {
      setIsPreparingPrint(false);
    }
  }

  async function saveAskingPrice(itemId: string) {
    setErrorMessage("");
    setSuccessMessage("");
    let askingPaise: number;
    try {
      askingPaise = rupeesToPaise(askingPriceDraft);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Enter a valid asking price.");
      return;
    }
    if (!Number.isSafeInteger(askingPaise) || askingPaise <= 0) {
      setErrorMessage("Asking price must be greater than ₹0.");
      return;
    }

    setIsSavingAskingPrice(true);
    try {
      const response = await fetch(`/api/stock/${encodeURIComponent(itemId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ askingRupees: askingPriceDraft.trim() }),
      });
      const result = (await response.json()) as {
        item?: { id: string; askingPaise: number };
        error?: string;
      };
      if (!response.ok || !result.item) {
        throw new Error(result.error ?? "Could not update asking price.");
      }

      setData((current) =>
        current
          ? {
              ...current,
              items: current.items.map((item) =>
                item.id === itemId
                  ? { ...item, askingPaise: result.item!.askingPaise }
                  : item,
              ),
            }
          : current,
      );
      setEditingItemId("");
      setSuccessMessage("Asking price updated.");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not update asking price.");
    } finally {
      setIsSavingAskingPrice(false);
    }
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-medium text-slate-500">
            Inventory / స్టాక్ నిర్వహణ
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-slate-950">
            Stock & valuation
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Current in-stock pieces, landed values, and aging.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <QuickAddSaree onSaved={() => setRefreshVersion((version) => version + 1)} />
          <a
            href="/inward"
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-800 transition hover:bg-slate-50"
          >
            Receive stock
          </a>
        </div>
      </header>

      {errorMessage && (
        <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {errorMessage}
        </p>
      )}
      {successMessage && (
        <p role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {successMessage}
        </p>
      )}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((kpi) => (
          <article
            key={kpi.label}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <p className="text-sm font-medium text-slate-500">{kpi.label}</p>
            <p className="tabular-nums mt-3 text-2xl font-semibold tracking-tight text-slate-950">
              {isLoading ? "…" : kpi.value}
            </p>
            <p className="mt-2 text-xs text-slate-500">{kpi.subtext}</p>
          </article>
        ))}
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-4 border-b border-slate-200 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="font-semibold text-slate-950">In-stock inventory</h2>
            <p className="mt-1 text-sm text-slate-500">
              {visibleItems.length.toLocaleString("en-IN")} pieces shown
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => void printSelectedLabels()}
              disabled={selectedItemIds.size === 0 || isPreparingPrint}
              className="min-h-11 shrink-0 rounded-xl bg-slate-950 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isPreparingPrint
                ? "Preparing labels…"
                : `Print QR Labels${selectedItemIds.size ? ` (${selectedItemIds.size})` : ""}`}
            </button>
            <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
              {FILTERS.map((option) => (
                <button
                  type="button"
                  key={option.value}
                  aria-pressed={filter === option.value}
                  onClick={() => setFilter(option.value)}
                  className={`min-h-9 rounded-lg px-3 text-xs font-semibold transition ${
                    filter === option.value
                      ? "bg-white text-slate-950 shadow-sm"
                      : "text-slate-600 hover:text-slate-950"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <input
              type="search"
              aria-label="Search inventory"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search inventory…"
              className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
            />
            <select
              aria-label="Filter by supplier bill"
              value={billFilter}
              onChange={(event) => setBillFilter(event.target.value)}
              className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-slate-400"
            >
              <option value="">All bills</option>
              {billNumbers.map((billNumber) => (
                <option key={billNumber} value={billNumber}>{billNumber}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[940px] border-collapse text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="px-5 py-3">
                  <input
                    type="checkbox"
                    aria-label="Select all visible sarees"
                    checked={
                      visibleItems.length > 0 &&
                      visibleItems.every((item) => selectedItemIds.has(item.id))
                    }
                    onChange={(event) => {
                      setSelectedItemIds((current) => {
                        const next = new Set(current);
                        for (const item of visibleItems) {
                          if (event.target.checked) next.add(item.id);
                          else next.delete(item.id);
                        }
                        return next;
                      });
                    }}
                    className="size-4 accent-slate-900"
                  />
                </th>
                <th scope="col" className="px-5 py-3">Saree</th>
                <th scope="col" className="px-5 py-3">Supplier</th>
                <th scope="col" className="px-5 py-3">Vendor QR</th>
                <th scope="col" className="px-5 py-3">Age</th>
                <th scope="col" className="px-5 py-3 text-right">Floor</th>
                <th scope="col" className="px-5 py-3 text-right">Quote</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-slate-500">
                    Loading inventory…
                  </td>
                </tr>
              ) : visibleItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-slate-500">
                    No inventory matches this filter.
                  </td>
                </tr>
              ) : (
                visibleItems.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <input
                        type="checkbox"
                        aria-label={`Select ${item.internalCode} for printing`}
                        checked={selectedItemIds.has(item.id)}
                        onChange={(event) => {
                          setSelectedItemIds((current) => {
                            const next = new Set(current);
                            if (event.target.checked) next.add(item.id);
                            else next.delete(item.id);
                            return next;
                          });
                        }}
                        className="size-4 accent-slate-900"
                      />
                    </td>
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-slate-900">{item.description}</p>
                      <p className="mt-1 text-xs text-slate-500">{item.internalCode}</p>
                    </td>
                    <td className="px-5 py-3.5 text-slate-700">
                      {item.supplierName ?? "—"}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-slate-600">
                      {item.vendorQrCode ?? "—"}
                    </td>
                    <td className="px-5 py-3.5">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${ageClass(item.ageDays)}`}>
                        {item.ageDays} days
                      </span>
                    </td>
                    <td className="tabular-nums px-5 py-3.5 text-right font-medium text-slate-800">
                      {formatINR(item.minFloorPaise)}
                    </td>
                    <td className="tabular-nums px-5 py-3.5 text-right font-semibold text-slate-950">
                      {editingItemId === item.id ? (
                        <div className="flex min-w-36 flex-col items-end gap-2">
                          <input
                            type="number"
                            inputMode="decimal"
                            min="0.01"
                            step="0.01"
                            aria-label={`Asking price for ${item.internalCode}`}
                            value={askingPriceDraft}
                            onChange={(event) => setAskingPriceDraft(event.target.value)}
                            className="h-10 w-32 rounded-lg border border-slate-200 px-2 text-right text-sm tabular-nums outline-none focus:border-slate-400"
                          />
                          <div className="flex items-center gap-2 text-xs">
                            <button
                              type="button"
                              disabled={isSavingAskingPrice}
                              onClick={() => void saveAskingPrice(item.id)}
                              className="font-semibold text-emerald-700 hover:text-emerald-900 disabled:opacity-50"
                            >
                              {isSavingAskingPrice ? "Saving…" : "Save"}
                            </button>
                            <button
                              type="button"
                              disabled={isSavingAskingPrice}
                              onClick={() => setEditingItemId("")}
                              className="font-medium text-slate-500 hover:text-slate-900 disabled:opacity-50"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex min-w-36 items-center justify-end gap-3">
                          <span>{formatINR(item.askingPaise)}</span>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingItemId(item.id);
                              setAskingPriceDraft(paiseToRupeesInput(item.askingPaise));
                              setErrorMessage("");
                              setSuccessMessage("");
                            }}
                            className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-950"
                          >
                            Edit
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section id="qr-label-print" aria-label="Printable saree QR labels">
        {printLabels.map((label) => (
          <article key={label.id} className="qr-label-item">
            <Image
              src={label.qrDataUrl}
              alt={`QR code for ${label.internalCode}`}
              width={240}
              height={240}
              unoptimized
            />
            <p className="qr-label-code">{label.internalCode}</p>
            <p className="qr-label-price tabular-nums">{formatINR(label.askingPaise)}</p>
          </article>
        ))}
      </section>

      <style jsx global>{`
        #qr-label-print {
          display: none;
        }

        @media print {
          body * {
            visibility: hidden !important;
          }

          #qr-label-print,
          #qr-label-print * {
            visibility: visible !important;
          }

          #qr-label-print {
            position: absolute;
            inset: 0;
            display: grid !important;
            grid-template-columns: repeat(4, minmax(0, 1fr));
            align-content: start;
            gap: 8mm;
            width: 100%;
            padding: 8mm;
            background: white;
          }

          .qr-label-item {
            display: flex;
            min-height: 48mm;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            border: 1px dashed #94a3b8;
            padding: 3mm;
            text-align: center;
            page-break-inside: avoid;
          }

          .qr-label-item img {
            width: 28mm;
            height: 28mm;
            object-fit: contain;
          }

          .qr-label-code {
            margin-top: 1mm;
            font-size: 10pt;
            font-weight: 700;
          }

          .qr-label-price {
            margin-top: 0.5mm;
            font-size: 9pt;
            font-weight: 600;
          }
        }
      `}</style>
    </div>
  );
}
