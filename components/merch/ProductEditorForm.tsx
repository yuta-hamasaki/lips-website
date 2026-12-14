'use client'

import { useState, type FormEvent, type ReactNode } from 'react'
import s from './admin.module.css'

export function ProductEditorForm({ children }: { children: ReactNode }) {
  const [error, setError] = useState('')

  function validatePublication(event: FormEvent<HTMLFormElement>) {
    setError('')
    const form = event.currentTarget
    const data = new FormData(form)
    if (data.get('published') !== 'on') return
    const fields = [
      ['description', '商品説明'],
      ['material', '素材・フィット'],
      ['care', '洗濯方法'],
      ['images', '画像'],
    ]
    const missing = fields.filter(([key]) => !String(data.get(key) || '').trim())
    const active = form.querySelector<HTMLInputElement>('input[name^="active_"]:checked')
    const labels = missing.map(([, label]) => label)
    if (!active) labels.push('販売するサイズ・色（1つ以上）')
    if (!labels.length) return
    event.preventDefault()
    setError('公開に必要な項目が未入力・未選択です：' + labels.join('、'))
    const target = missing.length
      ? form.elements.namedItem(missing[0][0])
      : form.querySelector('input[name^="active_"]')
    if (target instanceof HTMLElement) target.focus()
  }

  return (
    <form method="post" action="/api/admin/merch" className={s.form} onSubmit={validatePublication}>
      {error && <p role="alert" className={s.error}>{error}</p>}
      {children}
    </form>
  )
}
