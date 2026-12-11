export interface SupplierBillBalance {
  id: string;
  totalPaise: number;
  paidPaise: number;
}

export function getSupplierBillBalancePaise(
  bill: SupplierBillBalance,
  returnedPaise = 0,
): number {
  return Math.max(0, bill.totalPaise - bill.paidPaise - returnedPaise);
}
