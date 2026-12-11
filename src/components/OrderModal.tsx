import { useEffect, useState } from 'react'
import { findSize, shippingNote, storeUrl } from '../config.js'

interface OrderModalProps {
  imageUrl: string
  code: string
  shareUrl: string
  sizeMm: number
  sizeId: string
  onClose: () => void
}

export function OrderModal({ imageUrl, code, shareUrl, sizeMm, sizeId, onClose }: OrderModalProps) {
  const [copied, setCopied] = useState<'code' | 'link' | null>(null)
  const [storeNotice, setStoreNotice] = useState<string | null>(null)
  const size = findSize(sizeMm, sizeId)
  const sizeLabel = size ? `${size.label}（${size.approx}）` : `最長邊 ${sizeMm} mm`
  const priceLabel = size ? `NT$${size.price.toLocaleString('zh-TW')}` : '售價見賣場'

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function writeClipboard(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch {
      try {
        const area = document.createElement('textarea')
        area.value = value
        document.body.appendChild(area)
        area.select()
        const ok = document.execCommand('copy')
        area.remove()
        return ok
      } catch {
        return false
      }
    }
  }

  async function copy(value: string, which: 'code' | 'link') {
    if (!(await writeClipboard(value))) return
    setCopied(which)
    window.setTimeout(() => setCopied((current) => (current === which ? null : current)), 1600)
  }

  async function openStore() {
    if (await writeClipboard(code)) {
      setCopied('code')
      setStoreNotice('訂製碼已複製，下單後在問答中心直接貼上即可')
    }
    window.open(storeUrl, '_blank', 'noopener,noreferrer')
  }

  function downloadPreview() {
    if (!imageUrl) return
    const link = document.createElement('a')
    link.href = imageUrl
    link.download = '路印-預覽.png'
    link.click()
  }

  return (
    <div className="modal-back" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="order-title">訂購這枚路印</h2>
          <button type="button" className="text-button" onClick={onClose}>
            關閉
          </button>
        </div>
        <p className="modal-price">
          {sizeLabel} <strong>{priceLabel}</strong>
        </p>
        {imageUrl ? <img className="modal-preview" src={imageUrl} alt="路牌預覽" /> : <p className="muted">預覽圖還沒準備好。</p>}
        <div className="modal-actions">
          <button type="button" onClick={downloadPreview} disabled={!imageUrl}>
            下載預覽圖
          </button>
          <button type="button" className="go" onClick={() => void openStore()}>
            前往賣貨便下單
          </button>
        </div>
        {storeNotice ? <p className="notice">{storeNotice}</p> : null}

        <ol className="steps">
          <li>複製訂製碼</li>
          <li>前往 7-11 賣貨便賣場下單</li>
          <li>下單後到賣場「問答中心」貼上訂製碼</li>
        </ol>
        <p className="muted">{shippingNote}</p>

        <div className="copy-row">
          <h3>訂製碼</h3>
          <button type="button" onClick={() => void copy(code, 'code')}>
            {copied === 'code' ? '已複製' : '複製訂製碼'}
          </button>
        </div>
        <textarea className="order-code" readOnly value={code} aria-label="訂製碼" />
        <p className="muted">共 {code.length.toLocaleString('zh-TW')} 字。請整段複製，不要改到任何字。</p>

        <div className="copy-row">
          <h3>分享連結</h3>
          <button type="button" onClick={() => void copy(shareUrl, 'link')}>
            {copied === 'link' ? '已複製' : '複製連結'}
          </button>
        </div>
        <input className="share-link" readOnly value={shareUrl} aria-label="分享連結" />
      </div>
    </div>
  )
}
