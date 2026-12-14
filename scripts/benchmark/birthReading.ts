import sharp from 'sharp'

// 実資料比較専用。原本と補助画像が併存する場合は、比較していない変換を適用しない。
export const birthDescription = '本人の生年月日原文。年・月・日の各区切り直前の数字を原画像と照合し、別の桁や隣の列の画を混ぜない。'

export async function sharpenSinglePage(images: Buffer[]): Promise<Buffer[]> {
  if (images.length !== 1) return images
  const output = await sharp(images[0]).sharpen({ sigma: 1, m1: 0.5, m2: 1.5 }).png().toBuffer()
  if (output.length > 20 * 1024 * 1024) throw Error('PDF_OUTPUT_LIMIT')
  return [output]
}
