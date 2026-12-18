// CSV (RFC 4180) minimal : guillemets, guillemets doublés, virgules et retours à la ligne dans les champs, BOM et CRLF tolérés.

/** Découpe un texte CSV en lignes de champs. Les lignes entièrement vides sont ignorées. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let i = 0
  const endField = () => { row.push(field); field = '' }
  const endRow = () => {
    endField()
    if (row.length > 1 || row[0] !== '') rows.push(row)
    row = []
  }
  while (i < src.length) {
    const c = src[i]!
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; continue }
        quoted = false
      } else {
        field += c
      }
    } else if (c === '"' && field === '') {
      quoted = true
    } else if (c === ',') {
      endField()
    } else if (c === '\r') {
      if (src[i + 1] === '\n') i++
      endRow()
    } else if (c === '\n') {
      endRow()
    } else {
      field += c
    }
    i++
  }
  if (quoted) throw new Error('Guillemet non fermé : le fichier CSV est mal formé.')
  if (field !== '' || row.length) endRow()
  return rows
}

const needsQuotes = /[",\r\n]|^\s|\s$/
/** Sérialise des lignes en CSV (fins de ligne CRLF). Neutralise les formules de tableur (=, +, -, @ en tête de champ). */
export function toCsv(rows: (string | number | boolean | null | undefined)[][]): string {
  const cell = (v: string | number | boolean | null | undefined) => {
    let s = v === null || v === undefined ? '' : String(v)
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = `'${s}`
    return needsQuotes.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }
  return rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n'
}
