import { CustomerTxType, SupplierTxType } from "@prisma/client";
import { toSafePaise } from "@/lib/accounting";
import { prisma } from "@/lib/db";
import { getSupplierBillBalancePaise } from "@/lib/supplier-balances";
import { withApiErrorHandling } from "@/lib/api-error";

function csvCell(value: string | number | null): string {
  if (value === null) return "";
  let text = String(value);
  if (typeof value === "string" && /^\s*[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

function csvRow(values: Array<string | number | null>): string {
  return values.map(csvCell).join(",");
}

async function getCsvBackup() {
  const [stock, customers, customerLedger, suppliers, supplierReturns] =
    await Promise.all([
      prisma.sareeItem.findMany({
        where: { status: "IN_STOCK" },
        orderBy: [{ createdAt: "asc" }, { internalCode: "asc" }],
        select: {
          internalCode: true,
          vendorQrCode: true,
          description: true,
          status: true,
          minFloorPaise: true,
          askingPaise: true,
          createdAt: true,
          supplier: { select: { name: true } },
        },
      }),
      prisma.customer.findMany({
        orderBy: { name: "asc" },
        select: { id: true, name: true, phone: true, villageOrArea: true },
      }),
      prisma.customerLedger.groupBy({
        by: ["customerId", "type"],
        _sum: { amountPaise: true },
      }),
      prisma.supplier.findMany({
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          city: true,
          creditDays: true,
          bills: {
            where: { status: { in: ["OPEN", "PARTIAL"] } },
            orderBy: [{ billDate: "asc" }, { billNumber: "asc" }],
            select: {
              id: true,
              billNumber: true,
              billDate: true,
              totalPaise: true,
              paidPaise: true,
            },
          },
        },
      }),
      prisma.supplierLedger.groupBy({
        by: ["billId", "type"],
        where: {
          type: SupplierTxType.PURCHASE_RETURN,
          billId: { not: null },
        },
        _sum: { amountPaise: true },
      }),
    ]);

  const customerTotals = new Map<string, { debits: bigint; credits: bigint }>();
  for (const entry of customerLedger) {
    const totals = customerTotals.get(entry.customerId) ?? {
      debits: BigInt(0),
      credits: BigInt(0),
    };
    const amount = BigInt(entry._sum.amountPaise ?? 0);
    if (entry.type === CustomerTxType.DEBIT) totals.debits += amount;
    else totals.credits += amount;
    customerTotals.set(entry.customerId, totals);
  }

  const returnsByBill = new Map<string, number>();
  for (const entry of supplierReturns) {
    if (entry.billId && entry.type === SupplierTxType.PURCHASE_RETURN) {
      returnsByBill.set(entry.billId, entry._sum.amountPaise ?? 0);
    }
  }

  const rows: Array<Array<string | number | null>> = [
    ["ACTIVE STOCK"],
    [
      "Internal Code",
      "Vendor QR",
      "Description",
      "Status",
      "Floor Price (Paise)",
      "Quote Price (Paise)",
      "Created At",
      "Supplier",
    ],
    ...stock.map((item) => [
      item.internalCode,
      item.vendorQrCode,
      item.description,
      item.status,
      item.minFloorPaise,
      item.askingPaise,
      item.createdAt.toISOString(),
      item.supplier?.name ?? null,
    ]),
    [],
    ["CUSTOMER KHATA BALANCES"],
    ["Customer ID", "Name", "Phone", "Village / Area", "Net Due (Paise)"],
    ...customers.map((customer) => {
      const totals = customerTotals.get(customer.id) ?? {
        debits: BigInt(0),
        credits: BigInt(0),
      };
      return [
        customer.id,
        customer.name,
        customer.phone,
        customer.villageOrArea,
        toSafePaise(
          totals.debits - totals.credits,
          `Customer ${customer.id} due in CSV backup`,
        ),
      ];
    }),
    [],
    ["SUPPLIER PAYABLES"],
    [
      "Supplier ID",
      "Supplier",
      "City",
      "Credit Days",
      "Bill Number",
      "Bill Date",
      "Bill Total (Paise)",
      "Paid (Paise)",
      "Returns (Paise)",
      "Bill Payable (Paise)",
      "Supplier Total Payable (Paise)",
    ],
  ];

  for (const supplier of suppliers) {
    const bills = supplier.bills.map((bill) => ({
      ...bill,
      returnedPaise: returnsByBill.get(bill.id) ?? 0,
      balancePaise: getSupplierBillBalancePaise(
        bill,
        returnsByBill.get(bill.id) ?? 0,
      ),
    }));
    const totalPayable = bills.reduce(
      (total, bill) => total + BigInt(bill.balancePaise),
      BigInt(0),
    );

    if (bills.length === 0) {
      rows.push([
        supplier.id,
        supplier.name,
        supplier.city,
        supplier.creditDays,
        null,
        null,
        0,
        0,
        0,
        0,
        toSafePaise(totalPayable, `${supplier.name} payable in CSV backup`),
      ]);
      continue;
    }

    for (const bill of bills) {
      rows.push([
        supplier.id,
        supplier.name,
        supplier.city,
        supplier.creditDays,
        bill.billNumber,
        bill.billDate.toISOString(),
        bill.totalPaise,
        bill.paidPaise,
        bill.returnedPaise,
        bill.balancePaise,
        toSafePaise(totalPayable, `${supplier.name} payable in CSV backup`),
      ]);
    }
  }

  const csv = `\uFEFF${rows.map(csvRow).join("\r\n")}\r\n`;
  const date = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="saree-shop-backup-${date}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}

export const GET = withApiErrorHandling(
  "GET /api/backup/csv",
  getCsvBackup,
);
