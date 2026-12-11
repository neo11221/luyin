/**
 * 店主可改這個檔案。
 * - storeUrl：7-11 賣貨便商品頁。前台「前往賣貨便下單」會開這個網址。
 * - sizes：前台尺寸。label / approx 是顯示文字，price 是售價（新台幣），
 *   sizeMm 是模型最長邊（公釐），要和約略尺寸一致。
 * 運費不寫在這裡。顧客到 7-11 取貨時另外支付。
 */

/** @typedef {{ id: string, label: string, approx: string, price: number, sizeMm: number }} PlaqueSize */

/** @type {string} */
export const storeUrl = 'https://myship.7-11.com.tw/general/detail/GM2612111050792'

/** @type {PlaqueSize[]} */
export const sizes = [
  { id: 's', label: '小', approx: '約 10 cm', price: 590, sizeMm: 100 },
  { id: 'm', label: '中', approx: '約 15 cm', price: 890, sizeMm: 150 },
  { id: 'l', label: '大', approx: '約 20 cm', price: 1290, sizeMm: 200 },
]

/** @type {string} */
export const shippingNote = '運費到 7-11 取貨時另外支付。'

/**
 * @param {number} sizeMm
 * @param {string} [sizeId]
 * @returns {PlaqueSize | null}
 */
export function findSize(sizeMm, sizeId) {
  if (sizeId) {
    const byId = sizes.find((size) => size.id === sizeId)
    if (byId) return byId
  }
  return sizes.find((size) => size.sizeMm === sizeMm) ?? null
}
