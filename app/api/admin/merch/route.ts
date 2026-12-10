import { NextResponse, type NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { isAdminRequest } from '@/lib/admin-auth'
import { adminRequestOrigin } from '@/lib/admin-request-origin'
import { importPrintfulProducts, syncPrintfulProduct } from '@/lib/merch/sync'
import {
  retryFulfillment,
  cancelAndRefund,
  reconcileOrder,
  runMerchJobs,
} from '@/lib/merch/fulfillment'
import { sendNotices } from '@/lib/merch/email'
import { scheduleMerchJobs } from '@/lib/merch/dispatch'
import { cents, safeImage, ShopError } from '@/lib/merch/rules'
export const runtime = 'nodejs'
export const maxDuration = 300
export async function POST(request: NextRequest) {
  if (!(await isAdminRequest(request)))
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const origin = adminRequestOrigin(request)
  if (!origin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  let destination = '/admin/products'
  try {
    if (Number(request.headers.get('content-length')) > 65536)
      throw new ShopError('Form too large.')
    const form = await request.formData(),
      action = String(form.get('action') || ''),
      id = String(form.get('id') || '')
    if (id.length > 100) throw new ShopError('Invalid ID.')
    const text = (key: string, max = 10000) => {
      const value = form.get(key)
      if (typeof value !== 'string' || value.length > max)
        throw new ShopError('Invalid ' + key + '.')
      return value.trim()
    }
    if (action === 'import') await importPrintfulProducts()
    else if (action === 'sync') {
      const product = await prisma.product.findUniqueOrThrow({ where: { id } })
      destination = '/admin/products/' + id
      await syncPrintfulProduct(product.printfulProductId)
    } else if (action === 'save') {
      destination = '/admin/products/' + id
      const slug = text('slug', 100)
      if (
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
        [
          'checkout',
          'success',
          'track',
          'shipping',
          'returns',
          'size-guide',
          'collections',
        ].includes(slug)
      )
        throw new ShopError('Choose a valid, unique product slug.')
      const name = text('name', 200),
        description = text('description'),
        material = text('material', 4000),
        care = text('care', 4000),
        category = text('category', 100),
        collectionId = text('collectionId', 100),
        position = Number(text('position', 6))
      if (
        !name ||
        !category ||
        !Number.isInteger(position) ||
        Math.abs(position) > 10000
      )
        throw new ShopError('Check the name, category and position.')
      const collection = await prisma.collection.findUnique({
        where: { id: collectionId },
      })
      if (!collection) throw new ShopError('Invalid collection.')
      const images = text('images', 30000)
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line, position) => {
          const [url, alt, color] = line.split('|').map((s) => s.trim())
          const safe = safeImage(url)
          if (!safe || !alt || alt.length > 300 || color?.length > 100)
            throw new ShopError(
              'Each image needs an HTTPS URL and alt text, separated by |.',
            )
          return { url: safe, alt, color: color || null, position }
        })
      if (images.length > 30) throw new ShopError('Maximum 30 images.')
      const variants = await prisma.productVariant.findMany({
        where: { productId: id },
      })
      const updates = variants.map((v) => ({
        id: v.id,
        price: cents(text('price_' + v.id, 12)),
        active: form.get('active_' + v.id) === 'on',
      }))
      if (updates.some((v) => v.active && v.price <= 0))
        throw new ShopError('Active variants need a positive CAD price.')
      const published = form.get('published') === 'on',
        discontinued = form.get('discontinued') === 'on'
      const missing = [
        !description && '商品説明',
        !material && '素材・フィット',
        !care && '洗濯方法',
        !images.length && '画像',
        !updates.some((v) => v.active) && '販売するサイズ・色（1つ以上）',
      ].filter(Boolean)
      if (published && missing.length)
        throw new ShopError(
          '公開に必要な項目が未入力・未選択です：' + missing.join('、'),
        )
      await prisma.$transaction(async (tx) => {
        await tx.product.update({
          where: { id },
          data: {
            slug,
            name,
            description,
            category,
            material,
            care,
            collectionId,
            position,
            published,
            discontinued,
            featured: form.get('featured') === 'on',
          },
        })
        for (const v of updates)
          await tx.productVariant.update({
            where: { id: v.id },
            data: { price: v.price, active: v.active, currency: 'CAD' },
          })
        await tx.productImage.deleteMany({ where: { productId: id } })
        if (images.length)
          await tx.productImage.createMany({
            data: images.map((image) => ({ ...image, productId: id })),
          })
      })
    } else if (
      ['retry', 'refresh', 'refund', 'run-jobs', 'email-retry'].includes(action)
    ) {
      destination = id ? '/admin/merch-orders/' + id : '/admin/merch-orders'
      if (action === 'retry') await retryFulfillment(id)
      if (action === 'refresh') await reconcileOrder(id)
      if (action === 'refund') {
        const order = await prisma.merchOrder.findUniqueOrThrow({
          where: { id },
        })
        if (form.get('confirm') !== 'REFUND ' + order.orderNumber)
          throw new ShopError(
            'Type REFUND followed by the order number to confirm.',
          )
        await cancelAndRefund(id)
      }
      if (action === 'run-jobs') await runMerchJobs()
      if (action === 'email-retry') {
        const notice = await prisma.merchNotification.findFirst({
          where: { id: text('notificationId', 100), orderId: id },
        })
        if (!notice || notice.status === 'SENT' || notice.status === 'SENDING')
          throw new ShopError('Email is already sent or is being delivered.')
        if (notice.status === 'REVIEW' && form.get('confirm') !== 'RESEND')
          throw new ShopError(
            'Check Resend history first, then type RESEND to accept duplicate-delivery risk.',
          )
        await prisma.merchNotification.update({
          where: { id: notice.id },
          data: { status: 'PENDING', attempts: 0, createdAt: new Date() },
        })
        await sendNotices()
      }
      if (action !== 'run-jobs') scheduleMerchJobs()
    } else throw new ShopError('Unknown action.')
    return NextResponse.redirect(new URL(destination + '?saved=1', origin), 303)
  } catch (error) {
    const message =
      error instanceof ShopError
        ? error.message
        : 'The operation failed. Check service configuration and retry.'
    return NextResponse.redirect(
      new URL(destination + '?error=' + encodeURIComponent(message), origin),
      303,
    )
  }
}
