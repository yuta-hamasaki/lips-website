import type { ShopProduct, ShopCollection } from './types'
export const collections: ShopCollection[] = [
  {
    slug: 'after-hours',
    name: 'AFTER HOURS',
    description: 'Japanese street culture meets the energy after dark.',
  },
  {
    slug: 'essentials',
    name: 'ESSENTIALS',
    description: 'Quiet details. An everyday rhythm.',
  },
]
// Design previews only. Never seeded as real products or accepted at checkout.
export const mockProducts: ShopProduct[] = [
  [
    'orbit-tee',
    'Orbit Tee — Japanese Edition',
    'T-shirts',
    4800,
    'after-hours',
    'black',
    'A signal from the late hours. リップス graphics, built around the beat.',
  ],
  [
    'after-hours-hoodie',
    'After Hours Hoodie',
    'Hoodies',
    9800,
    'after-hours',
    'black',
    'For the walk home and everything after. Original LIPS back graphic.',
  ],
  [
    'washed-signal-tee',
    'Washed Signal Tee',
    'T-shirts',
    5600,
    'after-hours',
    'charcoal',
    'A worn-in mood with a future-facing signal.',
  ],
  [
    'signature-tee',
    'Signature Tee',
    'T-shirts',
    4200,
    'essentials',
    'ivory',
    'The everyday uniform. A simple signature with room to move.',
  ],
  [
    'essential-sweatshirt',
    'Essential Sweatshirt',
    'Sweatshirts',
    7800,
    'essentials',
    'forest',
    'Understated, considered, ready for repeat.',
  ],
  [
    'studio-polo',
    'Studio Polo',
    'Polos',
    6800,
    'essentials',
    'ivory',
    'A cleaner line for the day after. Minimal LIPS detailing.',
  ],
].map(
  ([slug, name, category, price, collection, color, description], index) => {
    const tones: Record<string, string> = {
      black: '#141414',
      charcoal: '#404040',
      ivory: '#E2DAC5',
      forest: '#203C31',
    }
    return {
      id: 'demo-' + slug,
      slug: String(slug),
      name: String(name),
      category: String(category),
      description: String(description),
      collection: collections.find((c) => c.slug === collection)!,
      material:
        'Sample concept. Final fabric and fit are supplied by the imported Printful product.',
      care: 'Follow the garment label. Product-specific care is confirmed before launch.',
      featured: index === 0 || index === 3,
      createdAt: '2026-12-07T00:00:00.000Z',
      demo: true,
      images: ['front', 'back'].map((side) => ({
        url:
          '/merch/' +
          color +
          '-' +
          (category === 'Hoodies' ? 'hoodie' : 'tee') +
          '-' +
          side +
          '.svg',
        alt: String(name) + ' — ' + side + ' design preview',
        color: String(color),
      })),
      variants: ['S', 'M', 'L', 'XL', '2XL'].map((size) => ({
        id: 'demo-' + slug + '-' + size,
        size,
        color: String(color),
        colorCode: tones[String(color)],
        price: Number(price),
        available: size !== '2XL',
        imageUrl:
          '/merch/' +
          color +
          '-' +
          (category === 'Hoodies' ? 'hoodie' : 'tee') +
          '-front.svg',
      })),
    }
  },
)
