import { NextResponse, type NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { isAdminRequest } from '@/lib/admin-auth'
import { adminRequestOrigin } from '@/lib/admin-request-origin'
import { cents, ShopError } from '@/lib/merch/rules'
import {
  openMerchReturn,
  reviewMerchReturn,
  refundMerchReturn,
  refreshMerchReturnRefund,
} from '@/lib/merch/returns'
import { scheduleMerchJobs } from '@/lib/merch/dispatch'

export const runtime = 'nodejs'
export const maxDuration = 300
export async function POST(request: NextRequest) {
  if (!(await isAdminRequest(request)))
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const origin = adminRequestOrigin(request)
  if (!origin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  let destination = '/admin/merch-orders'
  try {
    if (Number(request.headers.get('content-length')) > 16384)
      throw new ShopError('Form too large.', 413)
    const form = await request.formData()
    const text = (key: string, max = 4000) => {
      const value = form.get(key)
      if (typeof value !== 'string' || value.length > max)
        throw new ShopError('Invalid ' + key + '.')
      return value.trim()
    }
    const id = text('id', 100)
    if (!id) throw new ShopError('Invalid order identity.')
    const order = await prisma.merchOrder.findUniqueOrThrow({ where: { id } })
    destination += '/' + encodeURIComponent(id)
    const action = text('action', 30)
    if (action === 'open') await openMerchReturn(id, text('reason'))
    else if (action === 'approve')
      await reviewMerchReturn(id, 'approve', text('notes'), cents(text('amount', 12)), form.get('returnRequired') === 'on')
    else if (action === 'reject') await reviewMerchReturn(id, 'reject', text('notes'))
    else if (action === 'received') {
      if (text('confirm', 150) !== 'RECEIVED ' + order.orderNumber)
        throw new ShopError('RECEIVED に続けて注文番号を入力してください。')
      await reviewMerchReturn(id, 'received', text('notes'))
    } else if (action === 'refund') {
      if (text('confirm', 150) !== 'RETURN REFUND ' + order.orderNumber)
        throw new ShopError('RETURN REFUND に続けて注文番号を入力してください。')
      await refundMerchReturn(id)
    } else if (action === 'refresh') await refreshMerchReturnRefund(id)
    else throw new ShopError('Unknown action.')
    scheduleMerchJobs()
    return NextResponse.redirect(new URL(destination + '?saved=1', origin), 303)
  } catch (error) {
    const message = error instanceof ShopError ? error.message : '返品処理に失敗しました。記録とサービス設定を確認してください。'
    return NextResponse.redirect(new URL(destination + '?error=' + encodeURIComponent(message), origin), 303)
  }
}
