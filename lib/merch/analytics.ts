import 'server-only'
import { prisma } from '@/lib/prisma'
export async function merchAnalytics() {
  const [totals, products, collections, net] = await Promise.all([
    prisma.merchOrder.aggregate({
      where: { paidAt: { not: null } },
      _count: true,
      _sum: {
        total: true,
        tax: true,
        refundAmount: true,
        productionCost: true,
        productionShipping: true,
        productionTax: true,
        productionTotal: true,
        stripeFee: true,
      },
    }),
    prisma.$queryRaw<
      Array<{ name: string; units: number; revenue: number }>
    >`SELECT i."productName" AS name, SUM(i.quantity)::int AS units, SUM(i.quantity::bigint * i."unitPrice")::float8 AS revenue FROM "MerchOrderItem" i JOIN "MerchOrder" o ON o.id=i."orderId" WHERE o."paidAt" IS NOT NULL GROUP BY i."productName" ORDER BY revenue DESC LIMIT 50`,
    prisma.$queryRaw<
      Array<{ name: string; units: number; revenue: number }>
    >`SELECT i."collectionName" AS name, SUM(i.quantity)::int AS units, SUM(i.quantity::bigint * i."unitPrice")::float8 AS revenue FROM "MerchOrderItem" i JOIN "MerchOrder" o ON o.id=i."orderId" WHERE o."paidAt" IS NOT NULL GROUP BY i."collectionName" ORDER BY revenue DESC`,
    // Fully refunded orders contribute zero. Partial refunds are deducted in full
    // conservatively until refund tax allocation is reconciled in the seller's ledger.
    prisma.$queryRaw<
      Array<{ amount: number }>
    >`SELECT COALESCE(SUM(GREATEST("total" - "tax" - "refundAmount", 0)), 0)::float8 AS amount FROM "MerchOrder" WHERE "paidAt" IS NOT NULL`,
  ])
  return { totals, products, collections, netRevenue: net[0].amount }
}
