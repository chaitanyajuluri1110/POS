"use client";

import Link from "next/link";
import { useState } from "react";
import { QrScanner } from "@/components/QrScanner";
import { formatINR, rupeesToPaise } from "@/lib/money";

interface QuickStockMatch {
  source: "past-bill" | "stock";
  supplierId: string | null;
  supplierName: string | null;
  billNumber: string | null;
  billDate: string | null;
  description: string;
  unit: string;
  baseRatePaise: number;
  gstPaise: number;
  minFloorPaise: number;
  askingPaise: number;
}

function toRupeesInput(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const remainingPaise = paise % 100;
  return remainingPaise === 0
    ? String(rupees)
    : `${rupees}.${String(remainingPaise).padStart(2, "0")}`;
}

export default function QuickStockPage() {
  const [code, setCode] = useState("");
  const [matches, setMatches] = useState<QuickStockMatch[]>([]);
  const [selectedMatch, setSelectedMatch] = useState<number | null>(null);
  const [currentInStockCount, setCurrentInStockCount] = useState(0);
  const [description, setDescription] = useState("");
  const [baseRateRupees, setBaseRateRupees] = useState("");
  const [askingRupees, setAskingRupees] = useState("");
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [queuedCount, setQueuedCount] = useState(0);

  function applyMatch(match: QuickStockMatch, index: number) {
    setSelectedMatch(index);
    setDescription(match.description);
    setBaseRateRupees(toRupeesInput(match.baseRatePaise));
    setAskingRupees(toRupeesInput(match.askingPaise));
    setSupplierId(match.supplierId);
  }

  async function handleScan(decodedText: string) {
    const scannedCode = decodedText.trim().toUpperCase();
    setCode(scannedCode);
    setErrorMessage("");
    setSuccessMessage("");
    setMatches([]);
    setSelectedMatch(null);
    setSupplierId(null);
    setIsLookingUp(true);

    try {
      const response = await fetch(
        `/api/stock/quick-add?code=${encodeURIComponent(scannedCode)}`,
        { cache: "no-store" },
      );
      const result = (await response.json()) as {
        matches?: QuickStockMatch[];
        currentInStockCount?: number;
        error?: string;
      };
      if (!response.ok || !Array.isArray(result.matches)) {
        throw new Error(result.error ?? "Could not look up this saree code.");
      }

      setMatches(result.matches);
      setCurrentInStockCount(result.currentInStockCount ?? 0);
      if (result.matches[0]) {
        applyMatch(result.matches[0], 0);
      } else {
        setDescription("");
        setBaseRateRupees("");
        setAskingRupees("");
        setCurrentInStockCount(0);
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not look up this saree code.",
      );
    } finally {
      setIsLookingUp(false);
    }
  }

  async function addOnePiece() {
    setErrorMessage("");
    setSuccessMessage("");
    if (!code || !description.trim()) {
      setErrorMessage("Scan a tag and enter a saree description.");
      return;
    }
    try {
      if (rupeesToPaise(baseRateRupees) <= 0 || rupeesToPaise(askingRupees) <= 0) {
        setErrorMessage("Enter valid base and asking prices greater than ₹0.");
        return;
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Enter valid prices.");
      return;
    }

    setIsSaving(true);
    try {
      const response = await fetch("/api/stock/quick-add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorQrCode: code,
          description: description.trim(),
          supplierId,
          supplierBillId: null,
          isAlreadyPaid: true,
          baseRateRupees: baseRateRupees.trim(),
          gstIncluded: false,
          overheadRupees: "20",
          askingRupees: askingRupees.trim(),
        }),
      });
      const result = (await response.json()) as {
        item?: { id: string; internalCode: string };
        error?: string;
      };
      if (!response.ok || !result.item) {
        throw new Error(result.error ?? "Could not add this saree to stock.");
      }

      setQueuedCount((count) => count + 1);
      setCurrentInStockCount((count) => count + 1);
      setSuccessMessage(
        `${result.item.internalCode} added as one piece and queued for sticker printing.`,
      );
      setCode("");
      setMatches([]);
      setSelectedMatch(null);
      setDescription("");
      setBaseRateRupees("");
      setAskingRupees("");
      setSupplierId(null);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not add this saree to stock.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  const activeMatch =
    selectedMatch === null ? null : matches[selectedMatch] ?? null;

  return (
    <main className="mx-auto max-w-xl space-y-4 px-4 py-4 pb-8">
      <header className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-slate-500">Shelf-by-shelf / షెల్ఫ్ స్టాక్</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">
            Quick stock
          </h1>
        </div>
        <Link
          href="/scan"
          className="inline-flex min-h-11 items-center rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700"
        >
          Checkout
        </Link>
      </header>

      <p className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
        Scan sarees in any order. Each save adds one physical piece without adding supplier debt.
      </p>

      <QrScanner onScan={handleScan} />

      {queuedCount > 0 && (
        <Link
          href="/stock"
          className="block rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900"
        >
          {queuedCount} piece{queuedCount === 1 ? "" : "s"} queued for stickers. Open Stock to print.
        </Link>
      )}
      {errorMessage && (
        <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {errorMessage}
        </p>
      )}
      {successMessage && (
        <p role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {successMessage}
        </p>
      )}

      {isLookingUp && (
        <p role="status" className="text-sm text-slate-500">Looking up {code}…</p>
      )}
      {code && !isLookingUp && (
        <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Scanned code</p>
              <p className="mt-1 truncate font-mono text-lg font-semibold text-slate-950">{code}</p>
            </div>
            <span className="shrink-0 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
              {currentInStockCount} in stock
            </span>
          </div>

          {matches.length > 1 && (
            <div className="space-y-2">
              <p className="text-sm font-semibold text-slate-700">Choose a bill or existing piece</p>
              {matches.map((match, index) => (
                <button
                  type="button"
                  key={`${match.source}-${match.supplierName}-${match.billNumber}-${index}`}
                  onClick={() => applyMatch(match, index)}
                  aria-pressed={selectedMatch === index}
                  className={`w-full rounded-xl border p-3 text-left ${
                    selectedMatch === index ? "border-slate-900 bg-slate-50" : "border-slate-200"
                  }`}
                >
                  <span className="block text-sm font-semibold text-slate-900">{match.description}</span>
                  <span className="mt-1 block text-xs text-slate-500">
                    {match.supplierName ?? "Supplier not linked"}
                    {match.billNumber ? ` · Bill ${match.billNumber}` : ""}
                    {match.source === "past-bill" ? " · Old bill reference" : " · Existing stock"}
                  </span>
                </button>
              ))}
            </div>
          )}

          {activeMatch && (
            <div className="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600">
              <p>
                {activeMatch.supplierName ?? "No supplier"}{activeMatch.billNumber ? ` · ${activeMatch.billNumber}` : ""}
                {activeMatch.billDate ? ` · ${new Date(activeMatch.billDate).toLocaleDateString("en-IN")}` : ""}
              </p>
              <p className="mt-1 text-xs">
                Current reference floor: <span className="tabular-nums font-semibold">{formatINR(activeMatch.minFloorPaise)}</span>
              </p>
            </div>
          )}

          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Description</span>
            <input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              className="min-h-12 w-full rounded-xl border border-slate-200 px-3 text-base outline-none focus:border-slate-400"
              maxLength={500}
              required
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label>
              <span className="mb-1 block text-sm font-medium text-slate-700">Base rate (₹)</span>
              <input
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                value={baseRateRupees}
                onChange={(event) => setBaseRateRupees(event.target.value)}
                className="tabular-nums min-h-12 w-full rounded-xl border border-slate-200 px-3 text-base"
              />
            </label>
            <label>
              <span className="mb-1 block text-sm font-medium text-slate-700">Asking (₹)</span>
              <input
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                value={askingRupees}
                onChange={(event) => setAskingRupees(event.target.value)}
                className="tabular-nums min-h-12 w-full rounded-xl border border-slate-200 px-3 text-base"
              />
            </label>
          </div>
          <p className="text-xs text-slate-500">
            Adds 5% GST and ₹20 overhead. New piece is unprinted and adds no bill debt.
          </p>
          <button
            type="button"
            onClick={() => void addOnePiece()}
            disabled={isSaving || isLookingUp}
            className="min-h-14 w-full rounded-2xl bg-slate-950 text-base font-semibold text-white disabled:opacity-50"
          >
            {isSaving ? "Saving…" : "Add 1 Piece / ఒకటి చేర్చండి"}
          </button>
        </section>
      )}
    </main>
  );
}
