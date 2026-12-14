import { permanentRedirect } from 'next/navigation'

// Existing collection links now lead to the unified apparel catalog.
export default function LegacyCollectionPage() {
  permanentRedirect('/shop/products')
}
