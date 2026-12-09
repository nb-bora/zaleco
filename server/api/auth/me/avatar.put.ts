const MAX_BYTES = 512 * 1024

/** Type réel de l'image d'après ses premiers octets (l'en-tête Content-Type est falsifiable). */
function sniff(b: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (b.length > 12 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg'
  if (b.length > 12 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'image/png'
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readRawBody(event, false)
  if (!body || !body.length) throw createError({ statusCode: 400, message: 'Aucune image reçue.' })
  if (body.length > MAX_BYTES) throw createError({ statusCode: 413, message: 'Image trop lourde (512 Ko maximum).' })
  const mime = sniff(body)
  if (!mime) throw createError({ statusCode: 415, message: 'Format non pris en charge. Utilisez une image JPEG, PNG ou WebP.' })
  const [row] = await useDb()`
    INSERT INTO user_avatars (user_id, mime, data) VALUES (${user.id}, ${mime}, ${body})
    ON CONFLICT (user_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = now()
    RETURNING updated_at`
  return { ok: true, avatarUrl: avatarUrl(user.id, row!.updated_at) }
})
