// Kit de gabarits d'e-mails ZALEKO.
//
// Principes :
//  - UNE source par message : on compose des blocs, le HTML et la version texte en sont tous deux dérivés
//    (impossible qu'ils divergent) ;
//  - sûr par défaut : toute valeur interpolée est échappée, sauf si elle est marquée `raw` (ou vient de `h`) ;
//  - compatible avec les clients réels : tableaux, styles en ligne, aucune image distante (rien à bloquer,
//    rien qui trahisse l'ouverture du message), bouton « incassable » pour Outlook (VML), mode sombre,
//    texte de prévisualisation, adaptation mobile.

// ---------------------------------------------------------------- échappement
export class Raw { constructor(readonly html: string) {} }
export const raw = (html: string) => new Raw(html)
export const esc = (s: unknown) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]!))
const toHtml = (v: string | Raw) => (v instanceof Raw ? v.html : esc(v))

/** Gabarit HTML : le texte littéral est de confiance, les valeurs interpolées sont échappées (sauf `raw`). */
export function h(strings: TemplateStringsArray, ...values: unknown[]): Raw {
  return new Raw(strings.reduce((out, s, i) => out + s + (i < values.length ? (values[i] instanceof Raw ? (values[i] as Raw).html : esc(values[i])) : ''), ''))
}

// ---------------------------------------------------------------- blocs
export type Tone = 'info' | 'warn' | 'danger' | 'ok'
export type Block =
  | { k: 'p', html: string }
  | { k: 'small', html: string }
  | { k: 'code', value: string, caption?: string }
  | { k: 'button', label: string, url: string, secondary?: boolean }
  | { k: 'details', rows: [string, string][] }
  | { k: 'callout', tone: Tone, title?: string, html: string }
  | { k: 'steps', items: string[] }

export const p = (v: string | Raw): Block => ({ k: 'p', html: toHtml(v) })
export const small = (v: string | Raw): Block => ({ k: 'small', html: toHtml(v) })
export const code = (value: string, caption?: string): Block => ({ k: 'code', value, caption })
export const button = (label: string, url: string, secondary = false): Block => ({ k: 'button', label, url, secondary })
export const details = (rows: [string, string][]): Block => ({ k: 'details', rows })
export const callout = (tone: Tone, v: string | Raw, title?: string): Block => ({ k: 'callout', tone, title, html: toHtml(v) })
export const steps = (items: (string | Raw)[]): Block => ({ k: 'steps', items: items.map(toHtml) })

// ---------------------------------------------------------------- charte
const C = {
  green: '#0B6E4F', greenDark: '#085A41', mint: '#3CCF91', amber: '#F2B13C',
  bg: '#F3F1EA', card: '#FFFFFF', line: '#E4E1D8', text: '#1A1F1D', body: '#3A4540', muted: '#66726B',
  soft: '#F7F5EF', codeBg: '#EAF5EF',
}
const TONES: Record<Tone, { bar: string, bg: string, line: string, fg: string, label: string }> = {
  info: { bar: '#2A6FB0', bg: '#EEF4FB', line: '#CFE0F2', fg: '#1D4E80', label: 'Information' },
  warn: { bar: '#C98512', bg: '#FDF4E3', line: '#F1D9A6', fg: '#6E4508', label: 'À savoir' },
  danger: { bar: '#C0392B', bg: '#FDEEEC', line: '#F3C4BE', fg: '#7A1D13', label: 'Important' },
  ok: { bar: C.green, bg: '#EAF5EF', line: '#BFE0CF', fg: '#0A4D37', label: '' },
}
const FONT = '-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,\'Helvetica Neue\',Arial,sans-serif'
const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,\'Liberation Mono\',monospace'

// ---------------------------------------------------------------- rendu HTML
function renderBlock(b: Block): string {
  switch (b.k) {
    case 'p':
      return `<p class="txt" style="margin:0 0 16px;font-size:16px;line-height:1.65;color:${C.body}">${b.html}</p>`
    case 'small':
      return `<p class="muted" style="margin:0 0 16px;font-size:13px;line-height:1.6;color:${C.muted}">${b.html}</p>`
    case 'code':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr><td class="code" align="center" style="padding:22px 12px;border-radius:14px;background:${C.codeBg};font-family:${MONO};font-size:38px;line-height:1;font-weight:700;letter-spacing:12px;color:${C.green};text-indent:12px">${esc(b.value)}</td></tr>${b.caption ? `<tr><td class="muted" align="center" style="padding-top:10px;font-size:13px;color:${C.muted}">${esc(b.caption)}</td></tr>` : ''}</table>`
    case 'button': {
      const width = Math.min(420, Math.max(200, b.label.length * 9 + 64))
      const bg = b.secondary ? C.soft : C.green
      const fg = b.secondary ? C.green : '#FFFFFF'
      const border = b.secondary ? `border:1px solid ${C.line};` : ''
      return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px"><tr><td class="btn-td" style="border-radius:12px;background:${bg};${border}">
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${esc(b.url)}" style="height:50px;v-text-anchor:middle;width:${width}px" arcsize="24%" stroke="${b.secondary ? 't' : 'f'}" strokecolor="${C.line}" fillcolor="${bg}"><w:anchorlock/><center style="color:${fg};font-family:Segoe UI,Arial,sans-serif;font-size:16px;font-weight:bold">${esc(b.label)}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a class="btn-a" href="${esc(b.url)}" target="_blank" style="display:inline-block;padding:15px 30px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:700;color:${fg};text-decoration:none;border-radius:12px">${esc(b.label)}</a><!--<![endif]-->
</td></tr></table>${b.secondary ? '' : `<p class="muted" style="margin:0 0 20px;font-size:12px;line-height:1.6;color:${C.muted}">Le bouton ne fonctionne pas ? Copiez ce lien dans votre navigateur :<br><a href="${esc(b.url)}" class="lnk" style="color:${C.green};word-break:break-all">${esc(b.url)}</a></p>`}`
    }
    case 'details':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="detail" style="margin:4px 0 22px;border:1px solid ${C.line};border-radius:12px;background:${C.soft}">${b.rows.map(([k, v], i) => `<tr><td class="muted rule" style="padding:11px 16px;width:36%;font-size:13px;color:${C.muted};vertical-align:top;${i ? `border-top:1px solid ${C.line}` : ''}">${esc(k)}</td><td class="txt rule" style="padding:11px 16px;font-size:14px;font-weight:600;color:${C.text};${i ? `border-top:1px solid ${C.line}` : ''}">${esc(v)}</td></tr>`).join('')}</table>`
    case 'callout': {
      const t = TONES[b.tone]
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 22px"><tr><td class="co-${b.tone}" style="padding:14px 18px;border-radius:12px;background:${t.bg};border:1px solid ${t.line};border-left:4px solid ${t.bar};font-size:14px;line-height:1.6;color:${t.fg}">${b.title ? `<strong style="display:block;margin-bottom:2px">${esc(b.title)}</strong>` : ''}${b.html}</td></tr></table>`
    }
    case 'steps':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px">${b.items.map((it, i) => `<tr><td valign="top" style="width:34px;padding:6px 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td class="step" align="center" style="width:24px;height:24px;border-radius:12px;background:${C.codeBg};font-size:13px;font-weight:700;color:${C.green}">${i + 1}</td></tr></table></td><td class="txt" valign="top" style="padding:6px 0;font-size:15px;line-height:1.6;color:${C.body}">${it}</td></tr>`).join('')}</table>`
  }
}

export interface Category { label: string, color: string }
export const CATEGORIES = {
  account: { label: 'Compte', color: C.green },
  security: { label: 'Sécurité', color: '#C0392B' },
  org: { label: 'Organisation', color: '#2A6FB0' },
  meeting: { label: 'Réunion', color: '#8A5CC2' },
} satisfies Record<string, Category>

export interface MailDoc {
  /** Texte d'aperçu affiché dans la liste des e-mails (≈ 90 caractères). */
  preheader: string
  category: Category
  title: string
  blocks: Block[]
  /** Pourquoi cet e-mail est reçu : obligatoire, c'est ce qui distingue un message légitime d'un hameçonnage. */
  reason: string
  signoff?: boolean
}
export interface MailBrand { appUrl: string, helpEmail?: string }

export function renderHtml(doc: MailDoc, brand: MailBrand): string {
  const pre = esc(doc.preheader) + '&#847;&zwnj;&nbsp;'.repeat(70) // évite que le début du corps ne s'ajoute à l'aperçu
  return `<!DOCTYPE html>
<html lang="fr" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
<title>${esc(doc.title)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  body { margin:0; padding:0; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table { border-collapse:collapse; mso-table-lspace:0; mso-table-rspace:0; }
  a { text-decoration:none; }
  @media only screen and (max-width:620px) {
    .wrap { padding:20px 10px !important; }
    .px { padding-left:22px !important; padding-right:22px !important; }
    .h1 { font-size:24px !important; }
    .code { font-size:30px !important; letter-spacing:8px !important; text-indent:8px !important; }
    .btn-td, .btn-td table { width:100% !important; }
    .btn-a { display:block !important; text-align:center !important; }
  }
  @media (prefers-color-scheme: dark) {
    .bg { background:#0C1210 !important; }
    .card { background:#141D19 !important; border-color:#26352E !important; }
    .txt { color:#DCE8E2 !important; }
    .h1 { color:#F4FAF7 !important; }
    .muted { color:#93A79D !important; }
    .rule { border-color:#26352E !important; }
    .detail { background:#101915 !important; border-color:#26352E !important; }
    .code { background:#0F2A22 !important; color:#3CCF91 !important; }
    .step { background:#0F2A22 !important; color:#3CCF91 !important; }
    .btn-td { background:#3CCF91 !important; border-color:#3CCF91 !important; }
    .btn-a { color:#06281A !important; }
    .lnk { color:#3CCF91 !important; }
    .logo { background:#3CCF91 !important; color:#06281A !important; }
    .co-info { background:#0F1E2D !important; border-color:#1F3A55 !important; color:#A9CBEA !important; }
    .co-warn { background:#2A2010 !important; border-color:#4A3818 !important; color:#F0CE8E !important; }
    .co-danger { background:#2D1512 !important; border-color:#552520 !important; color:#F5B5AD !important; }
    .co-ok { background:#0F2A22 !important; border-color:#1D4A3A !important; color:#9FE0C2 !important; }
  }
</style>
</head>
<body class="bg" style="margin:0;padding:0;background:${C.bg};font-family:${FONT}">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all">${pre}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg" style="background:${C.bg}"><tr><td align="center" class="wrap" style="padding:36px 14px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
    <tr><td style="padding:0 6px 22px">
      <a href="${esc(brand.appUrl)}" style="text-decoration:none"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td class="logo" align="center" style="width:38px;height:38px;border-radius:11px;background:${C.green};font-family:${FONT};font-size:21px;font-weight:800;line-height:38px;color:#FFFFFF">Z</td>
        <td class="txt" style="padding-left:11px;font-family:${FONT};font-size:15px;font-weight:800;letter-spacing:3px;color:${C.text}">ZALEKO</td>
      </tr></table></a>
    </td></tr>
    <tr><td class="card px" style="padding:40px 40px 32px;background:${C.card};border:1px solid ${C.line};border-radius:20px">
      <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 14px"><tr>
        <td style="width:8px;height:8px;border-radius:4px;background:${doc.category.color};font-size:0;line-height:0">&nbsp;</td>
        <td class="muted" style="padding-left:8px;font-size:12px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:${C.muted}">${esc(doc.category.label)}</td>
      </tr></table>
      <h1 class="h1" style="margin:0 0 20px;font-size:28px;line-height:1.25;font-weight:800;letter-spacing:-0.4px;color:${C.text}">${esc(doc.title)}</h1>
      ${doc.blocks.map(renderBlock).join('\n      ')}
      ${doc.signoff ? `<p class="txt" style="margin:24px 0 0;font-size:16px;line-height:1.6;color:${C.body}">À très vite,<br><strong>L'équipe ZALEKO</strong></p>` : ''}
    </td></tr>
    <tr><td class="muted" style="padding:22px 14px 0;font-size:12px;line-height:1.7;color:${C.muted};text-align:center">
      ${esc(doc.reason)}<br>
      ZALEKO ne vous demandera jamais votre mot de passe par e-mail.${brand.helpEmail ? `<br>Une question ? Répondez simplement à ce message.` : ''}
      <br><span style="color:${C.muted}">ZALEKO · Yaoundé, Cameroun</span>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`
}

// ---------------------------------------------------------------- version texte (dérivée des mêmes blocs)
const decode = (s: string) => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'').replace(/&amp;/g, '&')
function htmlToText(html: string) {
  return decode(html
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, url: string, label: string) => {
      const l = decode(label.replace(/<[^>]+>/g, '')); const u = decode(url)
      return l === u ? u : `${l} : ${u}`
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
}

export function renderText(doc: MailDoc, brand: MailBrand): string {
  const out: string[] = ['ZALEKO', '', doc.title.toUpperCase(), '']
  for (const b of doc.blocks) {
    switch (b.k) {
      case 'p': case 'small': out.push(htmlToText(b.html), ''); break
      case 'code': out.push(`    ${b.value}`, ...(b.caption ? [`    (${b.caption})`] : []), ''); break
      case 'button': out.push(`${b.label} :`, b.url, ''); break
      case 'details': out.push(...b.rows.map(([k, v]) => `  ${k} : ${v}`), ''); break
      case 'callout': out.push(`${b.title ? `${b.title} — ` : ''}${htmlToText(b.html)}`, ''); break
      case 'steps': out.push(...b.items.map((it, i) => `  ${i + 1}. ${htmlToText(it)}`), ''); break
    }
  }
  if (doc.signoff) out.push('À très vite,', 'L\'équipe ZALEKO', '')
  out.push('--', doc.reason, 'ZALEKO ne vous demandera jamais votre mot de passe par e-mail.', ...(brand.helpEmail ? ['Une question ? Répondez simplement à ce message.'] : []), 'ZALEKO · Yaoundé, Cameroun')
  return out.join('\n')
}
