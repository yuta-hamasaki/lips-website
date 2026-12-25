import 'server-only'
import { prisma } from '@/lib/prisma'
import { printful, printfulId } from './printful'
import { cents, safeImage, ShopError } from './rules'
import { collections } from './mock'
type SyncVariant = {
  id: number
  variant_id: number
  synced: boolean
  is_ignored: boolean
  retail_price: string
  currency: string
  files: { type: string; preview_url?: string; url?: string }[]
}
type Detail = {
  sync_product: {
    id: number
    name: string
    thumbnail_url: string
    is_ignored: boolean
  }
  sync_variants: SyncVariant[]
}
type Catalog = {
  variant: {
    id: number
    size: string
    color: string
    color_code: string
    in_stock: boolean
    price: string
  }
  product: {
    id: number
    description: string
    currency?: string
    is_discontinued?: boolean
  }
}
export async function ensureCollections() {
  for (const c of collections)
    await prisma.collection.upsert({
      where: { slug: c.slug },
      create: c,
      update: {},
    })
}
export async function syncPrintfulProduct(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new ShopError('Invalid Printful product.')
  await ensureCollections()
  const detail = await printful<Detail>('/store/products/' + id)
  if (detail.sync_product?.id !== id || !Array.isArray(detail.sync_variants))
    throw new ShopError('Invalid Printful product response.', 502)
  const seen = new Set<number>()
  const prepared: {
    remote: SyncVariant
    catalog: Catalog
    previews: string[]
    price: number
    cost: number
    available: boolean
  }[] = []
  for (const v of detail.sync_variants) {
    if (!Number.isSafeInteger(v.id) || seen.has(v.id))
      throw new ShopError('Invalid Printful variants.', 502)
    if (!Number.isSafeInteger(v.variant_id) || v.variant_id <= 0) continue
    seen.add(v.id)
    const catalog = await printful<Catalog>('/products/variant/' + v.variant_id)
    if (catalog.variant?.id !== v.variant_id)
      throw new ShopError('Catalog mapping mismatch.', 502)
    const previews = v.files
      .filter((f) => f.type === 'preview')
      .map((f) => safeImage(f.preview_url) || safeImage(f.url))
      .filter((u): u is string => !!u)
    let price = 0,
      cost = 0
    try {
      if (v.currency === 'CAD') price = cents(v.retail_price)
      if (catalog.product.currency === 'CAD')
        cost = cents(catalog.variant.price)
    } catch {}
    prepared.push({
      remote: v,
      catalog,
      previews,
      price,
      cost,
      available:
        v.synced === true &&
        !v.is_ignored &&
        !detail.sync_product.is_ignored &&
        catalog.variant.in_stock === true &&
        !catalog.product.is_discontinued,
    })
  }
  const collection = await prisma.collection.findUniqueOrThrow({
    where: { slug: 'apparel' },
  })
  return prisma.$transaction(async (tx) => {
    const existing = await tx.product.findUnique({
      where: { printfulProductId: id },
    })
    const product = existing
      ? await tx.product.update({
          where: { id: existing.id },
          data: { syncedAt: new Date() },
        })
      : await tx.product.create({
          data: {
            printfulProductId: id,
            slug:
              (detail.sync_product.name
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '')
                .slice(0, 65) || 'apparel') +
              '-' +
              id,
            name: detail.sync_product.name.slice(0, 200),
            collectionId: collection.id,
            description: (prepared[0]?.catalog.product.description || '')
              .replace(/<[^>]*>/g, '')
              .slice(0, 10000),
            syncedAt: new Date(),
          },
        })
    for (const p of prepared) {
      const data = {
        printfulVariantId: p.remote.variant_id,
        size: p.catalog.variant.size || 'One size',
        color: p.catalog.variant.color || 'Default',
        colorCode: /^#[0-9a-f]{6}$/i.test(p.catalog.variant.color_code || '')
          ? p.catalog.variant.color_code
          : '#141414',
        available: p.available && !product.discontinued,
        cost: p.cost,
        syncedAt: new Date(),
      }
      await tx.productVariant.upsert({
        where: { printfulSyncVariantId: BigInt(printfulId(p.remote.id)) },
        create: {
          ...data,
          productId: product.id,
          printfulSyncVariantId: BigInt(printfulId(p.remote.id)),
          price: p.price,
          currency: 'CAD',
          active: false,
          imageUrl: p.previews[0],
        },
        update: data,
      })
    }
    // Availability belongs to Printful; active records the administrator's sale
    // selection and must survive disappearance and later reappearance.
    await tx.productVariant.updateMany({
      where: {
        productId: product.id,
        ...(seen.size
          ? { printfulSyncVariantId: { notIn: [...seen].map((id) => BigInt(id)) } }
          : {}),
      },
      data: { available: false, syncedAt: new Date() },
    })
    if (!existing) {
      const images = [
        ...new Map(
          prepared
            .flatMap((p) =>
              p.previews.map((url) => ({
                url,
                color: p.catalog.variant.color,
              })),
            )
            .map((i) => [i.url, i]),
        ).values(),
      ]
      const thumb = safeImage(detail.sync_product.thumbnail_url)
      if (thumb && !images.some((i) => i.url === thumb))
        images.push({ url: thumb, color: '' })
      if (images.length)
        await tx.productImage.createMany({
          data: images
            .slice(0, 30)
            .map((image, position) => ({
              productId: product.id,
              url: image.url,
              color: image.color || null,
              alt: product.name + (image.color ? ' / ' + image.color : ''),
              position,
            })),
        })
    }
    return product.id
  })
}
export async function importPrintfulProducts() {
  const remote: number[] = []
  for (let page = 0; ; page++) {
    if (page >= 10)
      throw new ShopError(
        'Import limit reached. Import individual products for stores with more than 1,000 products.',
        409,
      )
    const list = await printful<{ id: number }[]>(
      '/store/products?limit=100&offset=' + page * 100,
    )
    if (
      !Array.isArray(list) ||
      list.some((p) => !Number.isSafeInteger(p.id) || p.id <= 0)
    )
      throw new ShopError('Invalid Printful product list.', 502)
    remote.push(...list.map((p) => p.id))
    if (list.length < 100) break
  }
  const failures: number[] = []
  let firstFailure = ''
  for (const id of [...new Set(remote)]) {
    try {
      await syncPrintfulProduct(id)
    } catch (error) {
      failures.push(id)
      if (!firstFailure)
        firstFailure =
          error instanceof ShopError
            ? error.message
            : 'Database or product data error. Check pending migrations and regenerate Prisma Client.'
    }
  }
  await prisma.productVariant.updateMany({
    where: { product: { printfulProductId: { notIn: remote } } },
    data: { available: false },
  })
  if (failures.length)
    throw new ShopError(
      'Some products could not sync. Retry Printful IDs: ' +
        failures.join(', ') +
        '. First failure: ' +
        firstFailure,
      502,
    )
  return remote.length
}
