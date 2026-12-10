'use client'
/* eslint-disable @next/next/no-img-element */
import Link from 'next/link'
import { ShoppingBag } from 'lucide-react'
import SiteHeader from '@/components/SiteHeader'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from 'react'
import type { ShopProduct } from '@/lib/merch/types'
import {
  CART_STORAGE_KEY,
  cartLineId,
  completeCheckout,
  emptyCart,
  readCart,
  rememberCheckout,
  type CartItem as Item,
  type CartState,
} from './cart'
import s from './shop.module.css'

type Bag = {
  items: Item[]
  ready: boolean
  open: boolean
  setOpen: (v: boolean) => void
  lang: string
  setLang: (v: string) => void
  add: (p: ShopProduct, id: string, n: number) => void
  update: (id: string, n: number) => void
  remove: (id: string) => void
  beginCheckout: (quoteId: string, purchased: Item[]) => void
  completeCheckout: (quoteId: string) => void
}
const Context = createContext<Bag | null>(null)
export const money = (n: number) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(
    n / 100,
  )
function useBag() {
  const bag = useContext(Context)
  if (!bag) throw new Error('Missing shop provider')
  return bag
}
function useCopy() {
  const { lang } = useBag()
  return (en: string, ja: string) => (lang === 'ja' ? ja : en)
}
export function ShopShell({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartState>(emptyCart),
    [ready, setReady] = useState(false),
    [open, setOpen] = useState(false),
    [lang, setLang] = useState('en'),
    currentCart = useRef(cart)
  const items = cart.items
  function changeCart(change: (previous: CartState) => CartState) {
    const next = change(currentCart.current)
    if (next === currentCart.current) return
    currentCart.current = next
    setCart(next)
    // Checkout redirects leave the page immediately: persist its snapshot synchronously.
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(next))
    } catch {}
  }
  function setItems(change: (previous: Item[]) => Item[]) {
    changeCart((previous) => ({ ...previous, items: change(previous.items) }))
  }
  useEffect(() => {
    try {
      const loaded = readCart(
        JSON.parse(localStorage.getItem(CART_STORAGE_KEY) || '[]'),
      )
      currentCart.current = loaded
      setCart(loaded)
      setLang(localStorage.getItem('lips-shop-language') === 'ja' ? 'ja' : 'en')
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(loaded))
    } catch {}
    setReady(true)
  }, [])
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== CART_STORAGE_KEY) return
      try {
        const next = readCart(JSON.parse(event.newValue || '[]'))
        currentCart.current = next
        setCart(next)
      } catch {}
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  useEffect(() => {
    if (ready)
      try {
        localStorage.setItem('lips-shop-language', lang)
      } catch {}
  }, [lang, ready])
  const bag: Bag = {
    items,
    ready,
    open,
    setOpen,
    lang,
    setLang,
    beginCheckout: (quoteId, purchased) =>
      changeCart((old) => rememberCheckout(old, quoteId, purchased)),
    completeCheckout: (quoteId) => {
      if (ready) changeCart((old) => completeCheckout(old, quoteId))
    },
    add(p, id, n) {
      const v = p.variants.find((v) => v.id === id)
      if (!ready || !v?.available) return
      setItems((old) => {
        const exists = old.find((i) => i.variantId === id)
        if (exists)
          return old.map((i) =>
            i.variantId === id
              ? { ...i, quantity: Math.min(10, i.quantity + n) }
              : i,
          )
        return old.length >= 20
          ? old
          : [
              ...old,
              {
                lineId: cartLineId(),
                variantId: id,
                slug: p.slug,
                name: p.name,
                size: v.size,
                color: v.color,
                image:
                  v.imageUrl ||
                  p.images[0]?.url ||
                  '/merch/black-tee-front.svg',
                price: v.price,
                quantity: Math.min(10, n),
                demo: !!p.demo,
              },
            ]
      })
      setOpen(true)
    },
    update(id, n) {
      setItems((old) =>
        old.map((i) =>
          i.variantId === id
            ? { ...i, quantity: Math.max(1, Math.min(10, n)) }
            : i,
        ),
      )
    },
    remove(id) {
      setItems((old) => old.filter((i) => i.variantId !== id))
    },
  }
  return (
    <Context.Provider value={bag}>
      <ShopHeader />
      <div className={s.shop} lang={lang}>
        <nav className={s.collectionNav} aria-label="Collections">
          <Link href="/shop">Shop all</Link>
          <Link href="/shop/collections/after-hours">After Hours</Link>
          <Link href="/shop/collections/essentials">Essentials</Link>
        </nav>
        {children}
        <ShopFooter />
        <Drawer />
      </div>
    </Context.Provider>
  )
}
function ShopHeader() {
  const { items, open, setOpen, lang, setLang } = useBag(),
    t = useCopy()
  return (
    <SiteHeader
      actions={
        <div className={s.actions}>
          <button
            type="button"
            onClick={() => setLang(lang === 'en' ? 'ja' : 'en')}
            aria-label={
              lang === 'en' ? '日本語に切り替え' : 'Switch to English'
            }
          >
            {lang === 'en' ? 'JP' : 'EN'}
          </button>
          <button
            type="button"
            aria-label={`${t('Bag', 'バッグ')} (${items.reduce((a, i) => a + i.quantity, 0)})`}
            aria-expanded={open}
            onClick={() => setOpen(true)}
          >
            <ShoppingBag size={18} aria-hidden="true" />
            <span>{items.reduce((a, i) => a + i.quantity, 0)}</span>
          </button>
        </div>
      }
    />
  )
}
function ShopFooter() {
  const t = useCopy()
  return (
    <footer className={s.footer}>
      <div>
        <Link className={s.logo} href="/shop">
          LIPS.
        </Link>
        <p>MORE THAN MUSIC.</p>
        <small>© {new Date().getFullYear()} LIPS · Vancouver</small>
      </div>
      <nav aria-label="Shop information">
        {[
          ['size-guide', 'Size guide', 'サイズガイド'],
          ['shipping', 'Shipping', '配送'],
          ['returns', 'Returns', '返品'],
          ['track', 'Track an order', '注文状況'],
        ].map(([href, en, ja]) => (
          <Link key={href} href={'/shop/' + href}>
            {t(en, ja)}
          </Link>
        ))}
        <Link href="/privacy">Privacy</Link>
        <a
          href="https://www.instagram.com/lips_event_vancouver/"
          target="_blank"
          rel="noopener noreferrer"
        >
          Instagram ↗
        </a>
      </nav>
    </footer>
  )
}
function BagRows() {
  const { items, update, remove } = useBag(),
    t = useCopy()
  return (
    <div>
      {items.map((i) => (
        <article key={i.variantId} className={s.bagRow}>
          <Link href={'/shop/' + i.slug}>
            <img src={i.image} alt={i.name} />
          </Link>
          <div>
            <Link href={'/shop/' + i.slug}>{i.name}</Link>
            <p>
              {i.color} / {i.size}
              {i.demo ? ' · Preview' : ''}
            </p>
            <label>
              {t('Qty', '数量')}{' '}
              <select
                aria-label={t('Quantity for ', '数量 ') + i.name}
                value={i.quantity}
                onChange={(e) => update(i.variantId, Number(e.target.value))}
              >
                {Array.from({ length: 10 }, (_, n) => (
                  <option key={n + 1}>{n + 1}</option>
                ))}
              </select>
            </label>
            <button
              className={s.textButton}
              onClick={() => remove(i.variantId)}
            >
              {t('Remove', '削除')}
            </button>
          </div>
          <span>{money(i.price * i.quantity)}</span>
        </article>
      ))}
    </div>
  )
}
function Drawer() {
  const { open, setOpen, items } = useBag(),
    t = useCopy(),
    panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const previous = document.activeElement as HTMLElement,
      overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panel.current?.querySelector('button')?.focus()
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', escape)
    return () => {
      document.body.style.overflow = overflow
      document.removeEventListener('keydown', escape)
      previous?.focus()
    }
  }, [open, setOpen])
  if (!open) return null
  return (
    <div className={s.drawerLayer}>
      <button
        className={s.backdrop}
        onClick={() => setOpen(false)}
        aria-label="Close bag"
      />
      <div
        className={s.drawer}
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bag-title"
        onKeyDown={(e) => {
          if (e.key !== 'Tab') return
          const nodes = panel.current?.querySelectorAll<HTMLElement>(
            'a[href],button,select',
          )
          if (!nodes?.length) return
          const first = nodes[0],
            last = nodes[nodes.length - 1]
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault()
            last.focus()
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault()
            first.focus()
          }
        }}
      >
        <div className={s.drawerHeading}>
          <h2 id="bag-title">{t('Your bag', 'バッグ')}</h2>
          <button onClick={() => setOpen(false)} aria-label="Close bag">
            ×
          </button>
        </div>
        <div className={s.drawerBody}>
          {items.length ? (
            <BagRows />
          ) : (
            <p>
              {t(
                'Your bag is waiting for a good choice.',
                'お気に入りの商品を見つけよう。',
              )}
            </p>
          )}
        </div>
        <div className={s.drawerBottom}>
          <div className={s.total}>
            <span>{t('Subtotal', '小計')}</span>
            <strong>
              {money(items.reduce((a, i) => a + i.price * i.quantity, 0))}
            </strong>
          </div>
          <p>
            {t(
              'Shipping and tax confirmed at checkout.',
              '送料と税金は購入時に確認できます。',
            )}
          </p>
          <Link
            className={s.primary}
            href="/cart"
            onClick={() => setOpen(false)}
          >
            {t('View bag', 'バッグを見る')} ↗
          </Link>
        </div>
      </div>
    </div>
  )
}
export function ProductCard({ product: p }: { product: ShopProduct }) {
  const t = useCopy(),
    colors = [
      ...new Map(p.variants.map((v) => [v.color, v.colorCode])).entries(),
    ]
  return (
    <Link className={s.card} href={'/shop/' + p.slug}>
      <div className={s.cardImage}>
        {p.images[0] && (
          <img src={p.images[0].url} alt={p.images[0].alt} loading="lazy" />
        )}
        {p.images[1] && (
          <img
            className={s.backImage}
            src={p.images[1].url}
            alt=""
            loading="lazy"
          />
        )}
        {(p.demo || !p.variants.some((v) => v.available)) && (
          <span className={s.tag}>
            {p.demo
              ? t('Design preview', 'デザインプレビュー')
              : t('Unavailable', '販売停止中')}
          </span>
        )}
      </div>
      <div className={s.cardMeta}>
        <div>
          <p>{p.collection.name}</p>
          <h3>{p.name}</h3>
        </div>
        <span>
          {money(
            p.variants.length ? Math.min(...p.variants.map((v) => v.price)) : 0,
          )}
        </span>
      </div>
      <div className={s.swatches}>
        {colors.map(([c, hex]) => (
          <i key={c} title={c} style={{ background: hex }} />
        ))}
        <small>
          {colors.length} {t('colors', 'カラー')}
        </small>
      </div>
    </Link>
  )
}
export function ProductGrid({
  products,
  title = 'The collection.',
  description = '',
  collection,
}: {
  products: ShopProduct[]
  title?: string
  description?: string
  collection?: string
}) {
  const t = useCopy(),
    [category, setCategory] = useState(''),
    [sort, setSort] = useState('newest'),
    [stock, setStock] = useState(false)
  const list = products.filter(
    (p) =>
      (!collection || p.collection.slug === collection) &&
      (!category || p.category === category) &&
      (!stock || p.variants.some((v) => v.available)),
  )
  const price = (p: ShopProduct) => Math.min(...p.variants.map((v) => v.price))
  list.sort((a, b) =>
    sort === 'low'
      ? price(a) - price(b)
      : sort === 'high'
        ? price(b) - price(a)
        : Date.parse(b.createdAt) - Date.parse(a.createdAt),
  )
  return (
    <section className={s.catalog} id="catalog">
      <div className={s.sectionHeading}>
        <div>
          <p className={s.eyebrow}>LIPS APPAREL / CAD</p>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        <span>
          {list.length} {t('pieces', 'アイテム')}
        </span>
      </div>
      {products.some((p) => p.demo) && (
        <p className={s.notice}>
          {t(
            'Design preview · Sample artwork and prices. These pieces are not available for purchase.',
            'デザインプレビュー · デザインと価格はサンプルです。購入はできません。',
          )}
        </p>
      )}
      <div className={s.filters}>
        <label>
          {t('Category', 'カテゴリー')}
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">{t('All pieces', 'すべて')}</option>
            {[...new Set(products.map((p) => p.category))].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          {t('Sort', '並び替え')}
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="newest">{t('Newest', '新着順')}</option>
            <option value="low">
              {t('Price: low to high', '価格の低い順')}
            </option>
            <option value="high">
              {t('Price: high to low', '価格の高い順')}
            </option>
          </select>
        </label>
        <label className={s.check}>
          <input
            type="checkbox"
            checked={stock}
            onChange={(e) => setStock(e.target.checked)}
          />
          {t('Available only', '販売中のみ')}
        </label>
      </div>
      {list.length ? (
        <div className={s.grid}>
          {list.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>
      ) : (
        <div className={s.empty}>
          <h3>
            {t('A new rhythm is coming.', '新しいコレクションを準備中。')}
          </h3>
          <p>
            {t(
              'Check back for the next release, or try another filter.',
              '次回のリリースをお待ちください。',
            )}
          </p>
        </div>
      )}
    </section>
  )
}
export function ShopHome({ products }: { products: ShopProduct[] }) {
  const t = useCopy()
  return (
    <main>
      <section className={s.hero}>
        <div className={s.heroCopy}>
          <p className={s.eyebrow}>LIPS APPAREL / VANCOUVER</p>
          <h1>
            MORE
            <br />
            THAN
            <br />
            <em>MUSIC.</em>
          </h1>
          <p>{t('The feeling stays. Wear it.', '夜の余韻を、日常に。')}</p>
          <Link className={s.primary} href="#catalog">
            {t('Explore the collection', 'コレクションを見る')} ↗
          </Link>
        </div>
        <div className={s.heroArt}>
          <img
            src={products[0]?.images[1]?.url || '/merch/black-tee-back.svg'}
            alt={products[0]?.images[1]?.alt || 'LIPS apparel design concept'}
          />
          <span>01 / AFTER HOURS</span>
        </div>
      </section>
      <ProductGrid
        products={products}
        title={t('New in rotation.', '新しいリズム。')}
      />
      <div className={s.collectionPanels}>
        {[
          ['after-hours', 'AFTER HOURS', 'From the night. For the culture.'],
          ['essentials', 'ESSENTIALS', 'Less noise. More you.'],
        ].map(([slug, name, copy]) => (
          <Link
            key={slug}
            href={'/shop/collections/' + slug}
            className={slug === 'essentials' ? s.essentialPanel : s.afterPanel}
          >
            <p>THE COLLECTION</p>
            <h2>{name}</h2>
            <span>{copy}</span>
            <b>Explore ↗</b>
          </Link>
        ))}
      </div>
      <section className={s.catalog}>
        <div className={s.sectionHeading}>
          <h2>{t('In the spotlight.', 'ピックアップ。')}</h2>
        </div>
        <div className={s.grid}>
          {products
            .filter((p) => p.featured)
            .map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
        </div>
      </section>
      <section className={s.manifesto}>
        <p className={s.eyebrow}>MUSIC. PEOPLE. CULTURE.</p>
        <h2>{t('The night is just\nthe beginning.', '夜は、はじまり。')}</h2>
        <p>
          {t(
            'Born from the dance floor in Vancouver. LIPS brings hip-hop, R&B and Japanese street culture into the everyday. Two collections. One point of view.',
            'バンクーバーのダンスフロアから生まれたLIPS。HIP-HOP、R&B、日本のストリートカルチャーを日常へ。2つのコレクションに、ひとつの想い。',
          )}
        </p>
        <a
          href="https://www.instagram.com/lips_event_vancouver/"
          target="_blank"
          rel="noopener noreferrer"
        >
          Follow the culture on Instagram ↗
        </a>
      </section>
    </main>
  )
}
export function ProductDetail({ product: p }: { product: ShopProduct }) {
  const { add, ready } = useBag(),
    t = useCopy(),
    initial = p.variants.find((v) => v.available) || p.variants[0]
  const [color, setColor] = useState(initial?.color || ''),
    [size, setSize] = useState(initial?.size || ''),
    [qty, setQty] = useState(1),
    [image, setImage] = useState(-1)
  const variant = p.variants.find((v) => v.color === color && v.size === size),
    colors = [
      ...new Map(p.variants.map((v) => [v.color, v.colorCode])).entries(),
    ],
    sizes = [...new Set(p.variants.map((v) => v.size))]
  const src =
    image >= 0
      ? p.images[image]?.url
      : variant?.imageUrl ||
        p.images.find((i) => i.color === color)?.url ||
        p.images[0]?.url
  return (
    <main className={s.page}>
      <div className={s.breadcrumb}>
        <Link href="/shop">Shop</Link> /{' '}
        <Link href={'/shop/collections/' + p.collection.slug}>
          {p.collection.name}
        </Link>
      </div>
      <section className={s.detail}>
        <div>
          <div className={s.mainImage}>
            {src && (
              <img
                src={src}
                alt={p.images[image]?.alt || p.name + ' / ' + color}
              />
            )}
          </div>
          <div className={s.thumbnails}>
            {p.images.map((im, n) => (
              <button
                key={im.url + n}
                onClick={() => setImage(n)}
                aria-pressed={image === n}
                aria-label={im.alt}
              >
                <img src={im.url} alt="" />
              </button>
            ))}
          </div>
        </div>
        <div className={s.details}>
          <p className={s.eyebrow}>{p.collection.name}</p>
          <h1>{p.name}</h1>
          <p className={s.price}>
            {variant
              ? money(variant.price)
              : t('Choose a variation', 'サイズを選択')}
          </p>
          <p>{p.description}</p>
          <fieldset>
            <legend>
              {t('Color', 'カラー')} — {color}
            </legend>
            <div className={s.colors}>
              {colors.map(([c, code]) => (
                <button
                  key={c}
                  aria-label={c}
                  aria-pressed={c === color}
                  style={{ background: code }}
                  onClick={() => {
                    setColor(c)
                    setImage(-1)
                  }}
                />
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>
              {t('Size', 'サイズ')}{' '}
              <Link
                href={'/shop/size-guide?product=' + encodeURIComponent(p.slug)}
              >
                {t('Size guide ↗', 'サイズガイド ↗')}
              </Link>
            </legend>
            <div className={s.sizes}>
              {sizes.map((z) => {
                const v = p.variants.find(
                  (v) => v.color === color && v.size === z,
                )
                return (
                  <button
                    key={z}
                    aria-pressed={size === z}
                    disabled={!v?.available}
                    onClick={() => setSize(z)}
                  >
                    {z}
                  </button>
                )
              })}
            </div>
          </fieldset>
          <div className={s.addRow}>
            <select
              aria-label="Quantity"
              value={qty}
              onChange={(e) => setQty(Number(e.target.value))}
            >
              {Array.from({ length: 10 }, (_, i) => (
                <option key={i + 1}>{i + 1}</option>
              ))}
            </select>
            <button
              className={s.primary}
              disabled={!ready || !variant?.available}
              onClick={() => variant && add(p, variant.id, qty)}
            >
              {variant?.available
                ? t('Add to bag', 'バッグに追加')
                : t('Unavailable', '在庫なし')}{' '}
              ↗
            </button>
          </div>
          <p className={s.note}>
            {p.demo
              ? t(
                  'Design concept. You can try the bag; sample checkout is disabled.',
                  'プレビュー商品です。カートをお試しいただけます。購入はできません。',
                )
              : t(
                  'Made to order. Delivery options and timing are confirmed at checkout.',
                  '受注生産。配送料と配送予定は購入手続きで確認できます。',
                )}
          </p>
          <details open>
            <summary>{t('Material & care', '素材とお手入れ')}</summary>
            <p>
              {p.material ||
                t(
                  'See the garment label for fabric composition.',
                  '素材は商品タグをご確認ください。',
                )}
            </p>
            <p>
              {p.care ||
                t(
                  'Follow the garment care label.',
                  '商品タグのお手入れ方法に従ってください。',
                )}
            </p>
          </details>
          <details>
            <summary>{t('Delivery & returns', '配送と返品')}</summary>
            <Link href="/shop/shipping">Shipping ↗</Link>
            <br />
            <Link href="/shop/returns">Returns ↗</Link>
          </details>
        </div>
      </section>
    </main>
  )
}
export function Cart() {
  const { items, ready } = useBag(),
    t = useCopy()
  return (
    <main className={s.page}>
      <p className={s.eyebrow}>LIPS / BAG</p>
      <h1>{t('Good choices.', 'お気に入りを、手元に。')}</h1>
      {!ready ? (
        <p>Loading…</p>
      ) : !items.length ? (
        <div className={s.empty}>
          <p>{t('Your bag is empty.', 'バッグは空です。')}</p>
          <Link href="/shop" className={s.primary}>
            Explore the collection ↗
          </Link>
        </div>
      ) : (
        <div className={s.checkoutLayout}>
          <BagRows />
          <aside className={s.summary}>
            <h2>{t('Order summary', 'ご注文内容')}</h2>
            <div className={s.total}>
              <span>{t('Subtotal', '小計')}</span>
              <strong>
                {money(items.reduce((a, i) => a + i.price * i.quantity, 0))}
              </strong>
            </div>
            <p>
              {t(
                'Prices and availability are verified before payment. Shipping and tax are calculated during checkout.',
                '価格と販売状況は決済前に再確認します。送料と税金は購入時に計算されます。',
              )}
            </p>
            {items.some((i) => i.demo) ? (
              <p className={s.notice}>
                {t(
                  'Remove preview products to purchase real merchandise.',
                  'プレビュー商品は購入できません。',
                )}
              </p>
            ) : (
              <Link href="/shop/checkout" className={s.primary}>
                {t('Checkout', '購入手続きへ')} ↗
              </Link>
            )}
            <Link href="/shop" className={s.textLink}>
              {t('Continue shopping', 'ショッピングを続ける')}
            </Link>
          </aside>
        </div>
      )}
    </main>
  )
}
type Quote = {
  quoteId: string
  subtotal: number
  shipping: number
  discount: number
  tax: number
  total: number
  currency: string
  expiresAt: string
  taxMode: string
  shippingService: string
  cartItems: Item[]
}
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, {
    ...init,
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  const data = await r.json()
  if (!r.ok) throw new Error(data.error || 'Please try again.')
  return data
}
export function Checkout({ countries = ['CA'] }: { countries?: string[] }) {
  const { items, ready, beginCheckout } = useBag(),
    t = useCopy(),
    [quote, setQuote] = useState<Quote | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const signature = JSON.stringify(
    items.map((i) => [i.lineId, i.variantId, i.quantity]),
  )
  useEffect(() => {
    setQuote(null)
  }, [signature])
  async function calculate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setQuote(null)
    const fields = Object.fromEntries(new FormData(e.currentTarget))
    const { discountCode, ...recipient } = fields
    try {
      const calculated = await request<Omit<Quote, 'cartItems'>>(
        '/api/shop/quote',
        {
          method: 'POST',
          body: JSON.stringify({
            items: items.map((i) => ({
              variantId: i.variantId,
              quantity: i.quantity,
            })),
            recipient,
            discountCode,
          }),
        },
      )
      setQuote({ ...calculated, cartItems: items })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Please try again.')
    } finally {
      setBusy(false)
    }
  }
  async function pay() {
    if (!quote) return
    if (
      JSON.stringify(
        quote.cartItems.map((i) => [i.lineId, i.variantId, i.quantity]),
      ) !== signature
    ) {
      setQuote(null)
      setError('Your bag changed. Calculate shipping again.')
      return
    }
    if (Date.parse(quote.expiresAt) <= Date.now()) {
      setQuote(null)
      setError('Your quote expired. Calculate it again.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const { url } = await request<{ url: string }>('/api/shop/checkout', {
        method: 'POST',
        body: JSON.stringify({ quoteId: quote.quoteId }),
      })
      const target = new URL(url)
      if (
        target.protocol !== 'https:' ||
        target.hostname !== 'checkout.stripe.com'
      )
        throw new Error('Invalid payment link.')
      beginCheckout(quote.quoteId, quote.cartItems)
      window.location.assign(target.href)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Please try again.')
      setBusy(false)
    }
  }
  if (!ready) return <main className={s.page}>Loading…</main>
  return (
    <main className={s.page}>
      <p className={s.eyebrow}>LIPS / CHECKOUT</p>
      <h1>{t('Almost yours.', 'もうすぐ、あなたのものに。')}</h1>
      {!items.length || items.some((i) => i.demo) ? (
        <div className={s.empty}>
          <p>
            {t(
              'Add available products to begin. Preview products cannot be purchased.',
              '販売中の商品をお選びください。プレビュー商品は購入できません。',
            )}
          </p>
          <Link href="/cart">Back to bag ↗</Link>
        </div>
      ) : (
        <div className={s.checkoutLayout}>
          <form
            onSubmit={calculate}
            onChange={() => setQuote(null)}
            className={s.form}
          >
            <h2>{t('Delivery details', '配送先情報')}</h2>
            <p>
              {t(
                'We use this address for fulfillment. Review it carefully before payment.',
                'この住所へ発送します。決済前に内容をご確認ください。',
              )}
            </p>
            <div className={s.formGrid}>
              {[
                ['name', 'Full name', '氏名', 'name'],
                ['email', 'Email', 'メール', 'email'],
                ['address1', 'Street address', '住所', 'address-line1'],
                [
                  'address2',
                  'Apartment / suite (optional)',
                  '建物名・部屋番号（任意）',
                  'address-line2',
                ],
                ['city', 'City', '市区町村', 'address-level2'],
                [
                  'state_code',
                  'Province / state code',
                  '州コード（BCなど）',
                  'address-level1',
                ],
                ['zip', 'Postal code', '郵便番号', 'postal-code'],
                ['phone', 'Phone (optional)', '電話番号（任意）', 'tel'],
              ].map(([key, en, ja, auto]) => (
                <label key={key}>
                  {t(en, ja)}
                  <input
                    name={key}
                    autoComplete={auto}
                    required={!['address2', 'phone'].includes(key)}
                    type={
                      key === 'email'
                        ? 'email'
                        : key === 'phone'
                          ? 'tel'
                          : 'text'
                    }
                    maxLength={key === 'email' ? 254 : 150}
                  />
                </label>
              ))}
              <label>
                {t('Country', '国')}
                <select name="country_code">
                  {countries.map((c) => (
                    <option key={c} value={c}>
                      {c === 'CA' ? 'Canada' : c}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('Discount code', '割引コード')}
                <input name="discountCode" maxLength={64} />
              </label>
            </div>
            <button className={s.secondary} disabled={busy}>
              {busy
                ? t('Calculating…', '計算中…')
                : t('Calculate shipping', '送料を計算')}{' '}
              ↗
            </button>
          </form>
          <aside className={s.summary}>
            <h2>{t('Your order', 'ご注文内容')}</h2>
            {items.map((i) => (
              <div key={i.variantId} className={s.total}>
                <span>
                  {i.name}
                  <small>
                    {i.color} / {i.size} × {i.quantity}
                  </small>
                </span>
                <span>{money(i.price * i.quantity)}</span>
              </div>
            ))}
            {quote && (
              <>
                <hr />
                {[
                  ['Subtotal', '小計', quote.subtotal],
                  ['Shipping', '送料', quote.shipping],
                  ['Discount', '割引', -quote.discount],
                ].map(([en, ja, n]) => (
                  <div key={String(en)} className={s.total}>
                    <span>{t(String(en), String(ja))}</span>
                    <span>{money(Number(n))}</span>
                  </div>
                ))}
                <div className={s.total}>
                  <strong>
                    {quote.taxMode === 'automatic'
                      ? t('Before tax', '税抜合計')
                      : t('Total', '合計')}
                  </strong>
                  <strong>{money(quote.total)} CAD</strong>
                </div>
                <p>{quote.shippingService}</p>
                <p>
                  {quote.taxMode === 'automatic'
                    ? t(
                        'Tax is calculated by Stripe using your delivery address. Review the final total on the payment page.',
                        '税金は配送先に基づいてStripeで計算します。決済画面で最終金額をご確認ください。',
                      )
                    : t(
                        'No sales tax is collected under the store’s configured tax policy.',
                        'ショップ設定に基づき売上税は徴収されません。',
                      )}
                </p>
                <button className={s.primary} onClick={pay} disabled={busy}>
                  {busy
                    ? t('Opening…', '処理中…')
                    : t('Continue to Stripe', 'Stripeで決済')}{' '}
                  ↗
                </button>
              </>
            )}
            <p className={s.note}>
              {t('By continuing, you accept our', '続行すると、')}{' '}
              <Link href="/shop/shipping">{t('shipping', '配送')}</Link> /{' '}
              <Link href="/shop/returns">
                {t('returns policy', '返品ポリシー')}
              </Link>
              .
            </p>
            {error && (
              <p className={s.error} role="alert">
                {error}
              </p>
            )}
          </aside>
        </div>
      )}
    </main>
  )
}
type PublicOrder = {
  orderNumber: string
  status: string
  paymentStatus: string
  fulfillmentStatus: string
  total: number
  currency: string
  refundAmount: number
  items: { name: string; quantity: number; color: string; size: string }[]
  shipments: { carrier: string; trackingNumber: string; trackingUrl?: string }[]
}
export function Track({ success = false }: { success?: boolean }) {
  const t = useCopy(),
    { completeCheckout, ready } = useBag(),
    [token, setToken] = useState(''),
    [query, setQuery] = useState(''),
    [order, setOrder] = useState<PublicOrder | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [refresh, setRefresh] = useState(0),
    checkoutReturn = useRef<{ token: string; sessionId: string } | null>(null),
    recovered = useRef(new Set<string>())
  useEffect(() => {
    const params = new URLSearchParams(window.location.search),
      value = params.get('token'),
      sessionId = params.get('session_id')
    if (value) {
      if (sessionId) checkoutReturn.current = { token: value, sessionId }
      setToken(value)
      setQuery(value)
    }
  }, [])
  useEffect(() => {
    if (!query || !ready) return
    const controller = new AbortController()
    setBusy(true)
    setError('')
    const lookup = async () => {
      const returned = checkoutReturn.current
      if (
        success &&
        returned?.token === query &&
        !recovered.current.has(query)
      ) {
        try {
          const confirmation = await request<{ paid: boolean }>(
            '/api/shop/complete',
            {
              method: 'POST',
              body: JSON.stringify(returned),
              signal: controller.signal,
            },
          )
          if (confirmation.paid) recovered.current.add(query)
        } catch {
          if (controller.signal.aborted) return null
          setError(
            t(
              'Payment confirmation is still being checked. Refresh this page or use the link in your confirmation email.',
              '決済状況を確認中です。ページを再読み込みするか、注文確認メールのリンクをご利用ください。',
            ),
          )
        }
      }
      return request<PublicOrder>(
        '/api/shop/track?token=' + encodeURIComponent(query),
        { signal: controller.signal },
      )
    }
    lookup()
      .then((data) => {
        if (controller.signal.aborted || !data) return
        setOrder(data)
        if (success && data.paymentStatus === 'PAID')
          completeCheckout(query.split('.')[0])
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : 'Unable to retrieve order.')
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false)
      })
    return () => controller.abort()
  }, [query, refresh, success, ready]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!success || !order || order.paymentStatus !== 'PENDING') return
    const timeout = setTimeout(() => setRefresh((v) => v + 1), 5000)
    return () => clearTimeout(timeout)
  }, [order, success, refresh])
  return (
    <main className={s.track}>
      <p className={s.eyebrow}>
        LIPS / {success ? 'THANK YOU' : 'ORDER STATUS'}
      </p>
      <h1>
        {success
          ? t('Your next chapter.', 'ご注文の確認。')
          : t('Follow your order.', '注文状況を確認。')}
      </h1>
      <p>
        {success
          ? t(
              'Payment confirmation can take a moment. This page displays the verified order status.',
              '決済の反映には少し時間がかかる場合があります。確認できた注文状況を表示します。',
            )
          : t(
              'Use the private link from your confirmation email.',
              '注文確認メールの専用リンクをご利用ください。',
            )}
      </p>
      <form
        className={s.trackingForm}
        onSubmit={(e) => {
          e.preventDefault()
          setQuery(token)
          setRefresh((v) => v + 1)
        }}
      >
        <label>
          {t('Secure tracking token', '注文確認トークン')}
          <input
            value={token}
            onChange={(e) => setToken(e.target.value)}
            required
            maxLength={150}
            autoComplete="off"
          />
        </label>
        <button className={s.secondary} disabled={busy}>
          {busy ? t('Checking…', '確認中…') : t('Check status', '状況を確認')} ↗
        </button>
      </form>
      {error && (
        <p role="alert" className={s.error}>
          {error}
        </p>
      )}
      {order && (
        <section className={s.summary}>
          <h2>{order.orderNumber}</h2>
          <p className={s.status}>{order.status.replaceAll('_', ' ')}</p>
          <p>
            {t('Payment', '決済')}: {order.paymentStatus}
            <br />
            {t('Fulfillment', '製造・配送')}: {order.fulfillmentStatus}
          </p>
          {order.items.map((i, n) => (
            <div className={s.total} key={n}>
              <span>
                {i.name}
                <small>
                  {i.color} / {i.size}
                </small>
              </span>
              <span>×{i.quantity}</span>
            </div>
          ))}
          <div className={s.total}>
            <strong>Total</strong>
            <strong>{money(order.total)} CAD</strong>
          </div>
          {order.refundAmount > 0 && (
            <p>Refunded: {money(order.refundAmount)}</p>
          )}
          {order.shipments.map((s, n) => (
            <p key={n}>
              {s.carrier} · {s.trackingNumber}
              <br />
              {s.trackingUrl && (
                <a
                  href={s.trackingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Track shipment ↗
                </a>
              )}
            </p>
          ))}
        </section>
      )}
      <Link className={s.textLink} href="/shop">
        Back to the collection ↗
      </Link>
    </main>
  )
}
