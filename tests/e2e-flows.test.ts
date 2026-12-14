import { randomUUID } from "node:crypto";
import { config as loadDotenv } from "dotenv";
import { describe, expect, it } from "vitest";

const dotenv = loadDotenv();
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const applicationDatabaseUrl =
  process.env.DATABASE_URL ?? dotenv.parsed?.DATABASE_URL;
const integrationIt = testDatabaseUrl ? it : it.skip;
const DAY_MS = 24 * 60 * 60 * 1_000;

if (!testDatabaseUrl) {
  console.info("Database E2E is skipped: configure TEST_DATABASE_URL to run it.");
}

function requestWithJson(path: string, payload: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

async function expectJson<T>(
  response: Response,
  expectedStatus: number,
): Promise<T> {
  const body = (await response.json()) as T & { error?: string };
  expect(response.status, body.error ?? "API response status").toBe(expectedStatus);
  return body;
}

function utcDaysAgo(days: number): Date {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
      days * DAY_MS,
  );
}

describe("Saree POS database-backed API workflows", () => {
  integrationIt(
    "covers reference, quick stock, inward, supplier ledger, labels, checkout, Khata, and valuation",
    async () => {
      if (!testDatabaseUrl) {
        throw new Error("TEST_DATABASE_URL is required for database integration tests.");
      }
      if (
        applicationDatabaseUrl === testDatabaseUrl &&
        process.env.ALLOW_APP_DATABASE_E2E !== "1"
      ) {
        throw new Error(
          "Refusing to run E2E on DATABASE_URL unless ALLOW_APP_DATABASE_E2E=1 is explicitly set.",
        );
      }

      process.env.DATABASE_URL = testDatabaseUrl;
      const { prisma } = await import("@/lib/db");
      const [
        referencesApi,
        quickStockApi,
        inwardApi,
        openingBillApi,
        supplierPaymentApi,
        supplierReturnApi,
        suppliersApi,
        markPrintedApi,
        checkoutApi,
        khataPaymentApi,
        stockSummaryApi,
      ] = await Promise.all([
        import("@/app/api/bills/save-reference/route"),
        import("@/app/api/stock/quick-add/route"),
        import("@/app/api/inward/route"),
        import("@/app/api/suppliers/opening-bill/route"),
        import("@/app/api/suppliers/pay/route"),
        import("@/app/api/suppliers/return/route"),
        import("@/app/api/suppliers/route"),
        import("@/app/api/stock/mark-printed/route"),
        import("@/app/api/checkout/route"),
        import("@/app/api/khata/pay/route"),
        import("@/app/api/stock/summary/route"),
      ]);

      const runPrefix = `TEST-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;
      const referenceBillNumber = `${runPrefix}-REF`;
      const newBillNumber = `${runPrefix}-NEW`;
      const oldBillNumber = `${runPrefix}-OLD`;
      const referenceQrCode = `${runPrefix}-A7456`;
      const inwardQrCode = `${runPrefix}-INWARD`;
      const customerPhone = `${runPrefix}-PHONE`;
      const idempotencyKey = `${runPrefix}-CHECKOUT`;
      const testSupplierName = `${runPrefix}-Supplier`;
      let supplierId: string | null = null;
      let connected = false;
      let writesStarted = false;

      async function cleanupTestRows() {
        const [bills, invoices, customer, supplier] = await Promise.all([
          prisma.supplierBill.findMany({
            where: supplierId
              ? { supplierId, billNumber: { in: [newBillNumber, oldBillNumber] } }
              : { billNumber: { in: [] } },
            select: { id: true },
          }),
          prisma.invoice.findMany({
            where: { idempotencyKey },
            select: { id: true },
          }),
          prisma.customer.findUnique({
            where: { phone: customerPhone },
            select: { id: true },
          }),
          prisma.supplier.findUnique({
            where: { name: testSupplierName },
            select: { id: true },
          }),
        ]);
        const billIds = bills.map((bill) => bill.id);
        const invoiceIds = invoices.map((invoice) => invoice.id);

        await prisma.$transaction(async (tx) => {
          await tx.customerLedger.deleteMany({
            where: {
              OR: [
                ...(customer ? [{ customerId: customer.id }] : []),
                { invoiceId: { in: invoiceIds } },
              ],
            },
          });
          await tx.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
          await tx.sareeItem.deleteMany({
            where: {
              OR: [
                { vendorQrCode: { in: [referenceQrCode, inwardQrCode] } },
                ...(billIds.length ? [{ supplierBillId: { in: billIds } }] : []),
              ],
            },
          });
          await tx.supplierLedger.deleteMany({
            where: { billId: { in: billIds } },
          });
          await tx.supplierBill.deleteMany({ where: { id: { in: billIds } } });
          await tx.pastBillReference.deleteMany({
            where: {
              supplierName: "Sandhya Silks",
              billNumber: referenceBillNumber,
              vendorQrCode: referenceQrCode,
            },
          });
          if (customer) {
            await tx.customer.delete({ where: { id: customer.id } });
          }
          if (supplier) {
            await tx.supplier.delete({ where: { id: supplier.id } });
          }
        });

        const remainingTestRows = await Promise.all([
          prisma.pastBillReference.count({
            where: {
              supplierName: "Sandhya Silks",
              billNumber: referenceBillNumber,
              vendorQrCode: referenceQrCode,
            },
          }),
          prisma.supplierBill.count({
            where: supplierId
              ? { supplierId, billNumber: { in: [newBillNumber, oldBillNumber] } }
              : { billNumber: { in: [] } },
          }),
          prisma.sareeItem.count({
            where: { vendorQrCode: { in: [referenceQrCode, inwardQrCode] } },
          }),
          prisma.supplierLedger.count({
            where: { referenceNote: { contains: runPrefix } },
          }),
          prisma.invoice.count({ where: { idempotencyKey } }),
          prisma.customer.count({ where: { phone: customerPhone } }),
          prisma.supplier.count({ where: { name: testSupplierName } }),
        ]);
        expect(remainingTestRows).toEqual([0, 0, 0, 0, 0, 0, 0]);
      }

      try {
        await prisma.$connect();
        connected = true;
        await prisma.pastBillReference.count();
        await prisma.sareeItem.count({ where: { status: "RETURNED_TO_SUPPLIER" } });

        const beforeSummaryResponse = await stockSummaryApi.GET();
        const beforeSummary = await expectJson<{
          summary: { totalSarees: number; oldStockCount: number };
          items: Array<{ id: string }>;
        }>(beforeSummaryResponse, 200);
        writesStarted = true;
        const testSupplier = await prisma.supplier.create({
          data: {
            name: testSupplierName,
            creditDays: 90,
            city: "Test",
          },
          select: { id: true },
        });
        supplierId = testSupplier.id;

        const referenceResponse = await referencesApi.POST(
          requestWithJson("/api/bills/save-reference", {
            supplierName: "Sandhya Silks",
            billNumber: referenceBillNumber,
            billDate: new Date().toISOString().slice(0, 10),
            items: [
              {
                vendorQrCode: referenceQrCode,
                description: "Test referenced saree",
                unit: "PCS",
                qty: 1,
                baseRateRupees: "1440",
              },
            ],
          }),
        );
        await expectJson<{ savedCount: number }>(referenceResponse, 201);
        expect(
          await prisma.sareeItem.count({
            where: { vendorQrCode: referenceQrCode, status: "IN_STOCK" },
          }),
        ).toBe(0);
        expect(
          await prisma.supplierBill.count({ where: { billNumber: referenceBillNumber } }),
        ).toBe(0);
        expect(
          await prisma.supplierLedger.count({
            where: { referenceNote: { contains: referenceBillNumber } },
          }),
        ).toBe(0);

        const lookupResponse = await quickStockApi.GET(
          new Request(
            `http://localhost/api/stock/quick-add?code=${encodeURIComponent(referenceQrCode.toLowerCase())}`,
          ),
        );
        const lookup = await expectJson<{
          currentInStockCount: number;
          matches: Array<{
            source: string;
            baseRatePaise: number;
            minFloorPaise: number;
            askingPaise: number;
          }>;
        }>(lookupResponse, 200);
        expect(lookup.currentInStockCount).toBe(0);
        expect(lookup.matches[0]).toMatchObject({
          source: "past-bill",
          baseRatePaise: 144_000,
          minFloorPaise: 153_200,
        });

        const quickAddPayload = {
          vendorQrCode: referenceQrCode,
          description: "Test referenced saree",
          supplierId: null,
          supplierBillId: null,
          isAlreadyPaid: true,
          baseRateRupees: "1440",
          gstIncluded: false,
          overheadRupees: "20",
          askingRupees: "2270",
        };
        const firstQuickAdd = await expectJson<{
          item: { id: string; internalCode: string; supplierBillId: string | null };
        }>(
          await quickStockApi.POST(
            requestWithJson("/api/stock/quick-add", quickAddPayload),
          ),
          201,
        );
        const secondQuickAdd = await expectJson<{
          item: { id: string; internalCode: string; supplierBillId: string | null };
        }>(
          await quickStockApi.POST(
            requestWithJson("/api/stock/quick-add", quickAddPayload),
          ),
          201,
        );
        const quickItems = await prisma.sareeItem.findMany({
          where: {
            id: { in: [firstQuickAdd.item.id, secondQuickAdd.item.id] },
          },
          orderBy: { id: "asc" },
        });
        expect(quickItems).toHaveLength(2);
        expect(new Set(quickItems.map((item) => item.internalCode)).size).toBe(2);
        expect(
          quickItems.every(
            (item) =>
              item.status === "IN_STOCK" &&
              !item.stickerPrinted &&
              item.supplierBillId === null &&
              item.minFloorPaise === 153_200,
          ),
        ).toBe(true);

        const countAfterQuickAdds = await quickStockApi.GET(
          new Request(
            `http://localhost/api/stock/quick-add?code=${encodeURIComponent(referenceQrCode)}`,
          ),
        );
        expect(
          (await expectJson<{ currentInStockCount: number }>(countAfterQuickAdds, 200))
            .currentInStockCount,
        ).toBe(2);

        const inwardResponse = await inwardApi.POST(
          requestWithJson("/api/inward", {
            supplierId,
            billNumber: newBillNumber,
            billDate: new Date().toISOString(),
            gstIncluded: false,
            overheadRupees: "20",
            items: [
              {
                vendorQrCode: inwardQrCode,
                description: "Test inward saree",
                qty: 3,
                baseRateRupees: "1000",
                askingRupees: "1600",
              },
            ],
          }),
        );
        const inwardResult = await expectJson<{
          billId: string;
          totalPaise: number;
          newItems: Array<{ id: string; internalCode: string }>;
        }>(inwardResponse, 201);
        expect(inwardResult.totalPaise).toBe(315_000);
        expect(inwardResult.newItems).toHaveLength(3);
        const inwardBill = await prisma.supplierBill.findUniqueOrThrow({
          where: { id: inwardResult.billId },
        });
        expect(inwardBill.totalPaise).toBe(315_000);
        expect(
          await prisma.supplierLedger.count({
            where: {
              supplierId,
              billId: inwardResult.billId,
              type: "CREDIT_PURCHASE",
              amountPaise: 315_000,
            },
          }),
        ).toBe(1);
        expect(
          await prisma.sareeItem.count({
            where: {
              supplierBillId: inwardResult.billId,
              status: "IN_STOCK",
              stickerPrinted: false,
            },
          }),
        ).toBe(3);

        const oldBillDate = new Date(Date.now() - 100 * DAY_MS).toISOString();
        const openingBillResponse = await openingBillApi.POST(
          requestWithJson("/api/suppliers/opening-bill", {
            supplierId,
            billNumber: oldBillNumber,
            billDate: oldBillDate,
            totalRupees: "50000",
            alreadyPaidOrCnRupees: "10000",
            adjustmentType: "PAYMENT",
            paymentMode: "CASH",
          }),
        );
        const openingBillResult = await expectJson<{
          bill: {
            id: string;
            totalPaise: number;
            paidPaise: number;
            status: string;
          };
        }>(openingBillResponse, 201);
        expect(openingBillResult.bill).toMatchObject({
          totalPaise: 5_000_000,
          paidPaise: 1_000_000,
          status: "PARTIAL",
        });
        expect(
          openingBillResult.bill.totalPaise - openingBillResult.bill.paidPaise,
        ).toBe(4_000_000);

        const suppliersResponse = await suppliersApi.GET();
        const suppliersResult = await expectJson<{
          suppliers: Array<{
            id: string;
            openBills: Array<{
              billNumber: string;
              balancePaise: number;
              aging: { isOverdue: boolean; daysOverdue: number };
            }>;
          }>;
        }>(suppliersResponse, 200);
        const openedBill = suppliersResult.suppliers
          .find((supplier) => supplier.id === supplierId)
          ?.openBills.find((bill) => bill.billNumber === oldBillNumber);
        expect(openedBill).toMatchObject({
          balancePaise: 4_000_000,
          aging: { isOverdue: true, daysOverdue: 10 },
        });

        const paymentResponse = await supplierPaymentApi.POST(
          requestWithJson("/api/suppliers/pay", {
            supplierId,
            amountPaise: 2_000_000,
            paymentMode: "UPI",
            referenceNote: `${runPrefix}-FIFO`,
            date: new Date().toISOString(),
          }),
        );
        const paymentResult = await expectJson<{
          allocations: Array<{ billId: string; billNumber: string; amountPaise: number }>;
        }>(paymentResponse, 201);
        expect(paymentResult.allocations[0]).toMatchObject({
          billId: openingBillResult.bill.id,
          billNumber: oldBillNumber,
          amountPaise: 2_000_000,
        });
        expect(paymentResult.allocations.some((entry) => entry.billId === inwardResult.billId))
          .toBe(false);
        expect(
          (await prisma.supplierBill.findUniqueOrThrow({
            where: { id: openingBillResult.bill.id },
          })).paidPaise,
        ).toBe(3_000_000);

        const inwardItems = await prisma.sareeItem.findMany({
          where: { supplierBillId: inwardResult.billId },
          orderBy: { internalCode: "asc" },
        });
        const returnedItem = inwardItems[0];
        const returnValuePaise = returnedItem.baseRatePaise + returnedItem.gstPaise;
        const returnResponse = await supplierReturnApi.POST(
          requestWithJson("/api/suppliers/return", {
            supplierId,
            targetBillId: inwardResult.billId,
            sareeItemIds: [returnedItem.id],
            manualCnPaise: 0,
            referenceNote: `${runPrefix}-RETURN`,
            date: new Date().toISOString(),
          }),
        );
        const returnResult = await expectJson<{ returnedPaise: number }>(
          returnResponse,
          201,
        );
        expect(returnResult.returnedPaise).toBe(returnValuePaise);
        expect(
          (await prisma.sareeItem.findUniqueOrThrow({
            where: { id: returnedItem.id },
          })).status,
        ).toBe("RETURNED_TO_SUPPLIER");
        expect(
          await prisma.supplierLedger.count({
            where: {
              supplierId,
              billId: inwardResult.billId,
              type: "PURCHASE_RETURN",
              amountPaise: returnValuePaise,
            },
          }),
        ).toBe(1);
        const suppliersAfterReturnResponse = await suppliersApi.GET();
        const suppliersAfterReturn = await expectJson<{
          suppliers: Array<{
            id: string;
            openBills: Array<{ billNumber: string; balancePaise: number }>;
          }>;
        }>(suppliersAfterReturnResponse, 200);
        expect(
          suppliersAfterReturn.suppliers
            .find((supplier) => supplier.id === supplierId)
            ?.openBills.find((bill) => bill.billNumber === newBillNumber)?.balancePaise,
        ).toBe(315_000 - returnValuePaise);
        expect(
          await prisma.sareeItem.count({
            where: { vendorQrCode: inwardQrCode, status: "IN_STOCK" },
          }),
        ).toBe(2);

        const markPrintedResponse = await markPrintedApi.POST(
          requestWithJson("/api/stock/mark-printed", {
            itemIds: [firstQuickAdd.item.id],
          }),
        );
        await expectJson<{ printedCount: number }>(markPrintedResponse, 200);
        expect(
          (await prisma.sareeItem.findUniqueOrThrow({
            where: { id: firstQuickAdd.item.id },
          })).stickerPrinted,
        ).toBe(true);
        expect(
          (await prisma.sareeItem.findUniqueOrThrow({
            where: { id: secondQuickAdd.item.id },
          })).stickerPrinted,
        ).toBe(false);

        const checkoutSaree = inwardItems[1];
        const checkoutPayload = {
          idempotencyKey,
          customerId: null,
          newCustomer: {
            name: `${runPrefix} Customer`,
            phone: customerPhone,
            villageOrArea: "Test Village",
          },
          paidCashPaise: 100_000,
          paidUpiPaise: 140_000,
          paidBankPaise: 50_000,
          items: [
            {
              sareeItemId: checkoutSaree.id,
              manualLabel: null,
              soldPaise: 190_000,
            },
            {
              sareeItemId: null,
              manualLabel: "Unlabeled Pattu Saree",
              soldPaise: 250_000,
            },
          ],
        };
        const checkoutResponse = await checkoutApi.POST(
          requestWithJson("/api/checkout", checkoutPayload),
        );
        const checkout = await expectJson<{
          id: string;
          invoiceNumber: string;
          totalPaise: number;
          creditPaise: number;
          replayed: boolean;
        }>(checkoutResponse, 201);
        expect(checkout).toMatchObject({
          totalPaise: 440_000,
          creditPaise: 150_000,
          replayed: false,
        });
        expect(
          (await prisma.sareeItem.findUniqueOrThrow({
            where: { id: checkoutSaree.id },
          })).status,
        ).toBe("SOLD");
        const invoiceItems = await prisma.invoiceItem.findMany({
          where: { invoiceId: checkout.id },
          orderBy: { soldPaise: "asc" },
        });
        expect(invoiceItems).toHaveLength(2);
        expect(invoiceItems).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              sareeItemId: checkoutSaree.id,
              soldPaise: 190_000,
            }),
            expect.objectContaining({
              sareeItemId: null,
              manualLabel: "Unlabeled Pattu Saree",
              soldPaise: 250_000,
            }),
          ]),
        );
        const customer = await prisma.customer.findUniqueOrThrow({
          where: { phone: customerPhone },
        });
        const checkoutLedger = await prisma.customerLedger.findMany({
          where: { customerId: customer.id, invoiceId: checkout.id },
        });
        expect(checkoutLedger).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ type: "DEBIT", amountPaise: 440_000 }),
            expect.objectContaining({ type: "CREDIT", amountPaise: 290_000 }),
          ]),
        );
        expect(
          checkoutLedger.reduce(
            (balance, row) =>
              balance + (row.type === "DEBIT" ? row.amountPaise : -row.amountPaise),
            0,
          ),
        ).toBe(150_000);

        const replayResponse = await checkoutApi.POST(
          requestWithJson("/api/checkout", checkoutPayload),
        );
        const replay = await expectJson<{ id: string; replayed: boolean }>(
          replayResponse,
          200,
        );
        expect(replay).toMatchObject({ id: checkout.id, replayed: true });
        expect(
          await prisma.invoice.count({ where: { idempotencyKey } }),
        ).toBe(1);
        expect(
          await prisma.customerLedger.count({
            where: { customerId: customer.id, invoiceId: checkout.id },
          }),
        ).toBe(2);

        const khataResponse = await khataPaymentApi.POST(
          requestWithJson("/api/khata/pay", {
            customerId: customer.id,
            amountPaise: 60_000,
            paymentMode: "CASH",
            note: `${runPrefix}-KHATA`,
          }),
        );
        const khata = await expectJson<{
          duePaise: number;
          entry: { type: string; amountPaise: number; paymentMode: string };
        }>(khataResponse, 201);
        expect(khata).toMatchObject({
          duePaise: 90_000,
          entry: { type: "CREDIT", amountPaise: 60_000, paymentMode: "CASH" },
        });

        await Promise.all([
          prisma.sareeItem.update({
            where: { id: firstQuickAdd.item.id },
            data: { createdAt: utcDaysAgo(30) },
          }),
          prisma.sareeItem.update({
            where: { id: secondQuickAdd.item.id },
            data: { createdAt: utcDaysAgo(80) },
          }),
          prisma.sareeItem.update({
            where: { id: inwardItems[2].id },
            data: { createdAt: utcDaysAgo(130) },
          }),
        ]);
        const stockSummaryResponse = await stockSummaryApi.GET();
        const stockSummary = await expectJson<{
          summary: { totalSarees: number; oldStockCount: number };
          items: Array<{ id: string; ageDays: number }>;
          returnedItems: Array<{ id: string }>;
        }>(stockSummaryResponse, 200);
        expect(stockSummary.summary.totalSarees).toBe(
          beforeSummary.summary.totalSarees + 3,
        );
        const activeTestItems = stockSummary.items.filter((item) =>
          [firstQuickAdd.item.id, secondQuickAdd.item.id, inwardItems[2].id].includes(item.id),
        );
        expect(activeTestItems.map((item) => item.ageDays).sort((a, b) => a - b)).toEqual([
          30, 80, 130,
        ]);
        expect(stockSummary.returnedItems.some((item) => item.id === returnedItem.id)).toBe(true);
        expect(stockSummary.items.some((item) => item.id === returnedItem.id)).toBe(false);
        expect(stockSummary.items.some((item) => item.id === checkoutSaree.id)).toBe(false);
        expect(stockSummary.summary.oldStockCount).toBe(
          beforeSummary.summary.oldStockCount + 1,
        );
      } finally {
        if (connected && writesStarted) {
          try {
            await cleanupTestRows();
          } finally {
            await prisma.$disconnect();
          }
        } else {
          await prisma.$disconnect();
        }
      }
    },
    120_000,
  );
});
