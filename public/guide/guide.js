const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)]
const root = document.documentElement, toc = $('.toc'), menu = $('#menu')

// Thème : celui de l'application s'il est connu, sinon celui du système
const themeBtn = $('#theme')
function theme(t) { root.dataset.theme = t; themeBtn.textContent = t === 'dark' ? 'Thème clair' : 'Thème sombre' }
let saved = null
try { saved = localStorage.getItem('zk-theme') } catch { /* stockage indisponible */ }
theme(saved ? (saved === 'zalekoDark' ? 'dark' : 'light') : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
themeBtn.onclick = () => theme(root.dataset.theme === 'dark' ? 'light' : 'dark')

// Sommaire : ouvert sur petit écran avec le bouton, section en cours mise en avant
const setMenu = (open) => { toc.classList.toggle('show', open); menu.setAttribute('aria-expanded', open) }
menu.onclick = () => setMenu(!toc.classList.contains('show'))
toc.onclick = (e) => { if (e.target.closest('a')) setMenu(false) }
const heads = $$('main section, main h3[id]'), links = new Map($$('.toc a').map(a => [a.hash.slice(1), a]))
let tick = false
function follow() {
  tick = false
  let cur = heads[0]
  for (const h of heads) if (h.getBoundingClientRect().top < 130) cur = h
  if (innerHeight + scrollY > document.body.scrollHeight - 4) cur = heads.at(-1)
  for (const [id, a] of links) a.classList.toggle('now', id === cur.id)
  const top = links.get(cur.id)?.closest('.toc > ol > li')
  for (const li of $$('.toc > ol > li')) li.classList.toggle('open', li === top)
}
addEventListener('scroll', () => { if (!tick) { tick = true; requestAnimationFrame(follow) } }, { passive: true })
follow()

// Recherche : titres et textes, sans tenir compte des accents
const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const index = []
for (const s of $$('main section')) {
  let cur = { id: s.id, title: $('h2', s).textContent, part: '', text: '' }
  index.push(cur)
  for (const n of s.children) {
    if (n.matches('h3[id]')) index.push(cur = { id: n.id, title: n.textContent, part: $('h2', s).textContent, text: '' })
    else if (n.matches('details')) index.push({ el: n, title: $('summary', n).textContent, part: $('h2', s).textContent, text: n.textContent })
    else cur.text += ' ' + n.textContent
  }
}
for (const i of index) { i.t = norm(i.title); i.x = norm(i.text) }
const q = $('#q'), box = $('.results')
let sel = 0
// Mots courants que le guide nomme autrement
const ALIAS = { recurren: 'repeter', hebdomadaire: 'repeter', serie: 'repeter', smiley: 'emoji', dossiers: 'dossier', visio: 'reunion', telephoner: 'appel', poubelle: 'corbeille', mdp: 'mot de passe', desinscrire: 'compte', quitter: 'quitter', collegue: 'inviter', absence: 'statuts', vacances: 'statuts', conge: 'statuts' }
const forms = (w) => { const stem = w.length > 6 ? w.slice(0, Math.max(5, Math.ceil(w.length * .7))) : w.replace(/s$/, ''), k = Object.keys(ALIAS).find(k => w.startsWith(k)); return [w, stem, ...(k ? [ALIAS[k]] : [])] }
const score = (i, words, all) => { let n = 0, hit = 0; for (const f of words) { const t = f.some(w => i.t.includes(w)), x = f.some(w => i.x.includes(w)); if (t || x) hit++; n += t ? 10 : x ? 1 : 0 } return hit && (!all || hit === words.length) ? n + hit * 20 : 0 }
function search() {
  const words = norm(q.value).split(/\s+/).filter(Boolean)
  box.hidden = !words.length
  if (!words.length) return
  const run = (list, all) => index.map(i => ({ i, n: score(i, list, all) })).filter(r => r.n).sort((a, b) => b.n - a.n).slice(0, 8)
  const long = words.filter(w => w.length > 2)
  let found = run(words.map(w => [w]), true)
  if (found.length < 2) found = run((long.length ? long : words).map(forms), true)
  if (!found.length && long.length > 1) found = run(long.map(forms), false)
  box.replaceChildren(...found.map(({ i }) => {
    const li = document.createElement('li'), a = document.createElement('a'), part = document.createElement('small')
    a.href = '#' + (i.id ?? i.el.closest('section').id); a.textContent = i.title; part.textContent = i.part
    a.append(part)
    a.onclick = (e) => { if (i.el) { e.preventDefault(); i.el.open = true; i.el.scrollIntoView({ block: 'center' }) } q.value = ''; box.hidden = true }
    li.append(a); return li
  }))
  if (!found.length) { const li = document.createElement('li'), p = document.createElement('p'); p.textContent = 'Aucun résultat. Essayez un autre mot.'; li.append(p); box.append(li) }
  sel = 0; mark()
}
const mark = () => $$('a', box).forEach((a, i) => a.classList.toggle('on', i === sel))
q.oninput = search
q.onkeydown = (e) => {
  const list = $$('a', box)
  if (e.key === 'Escape') { q.value = ''; box.hidden = true }
  if (!list.length) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length; mark() }
  if (e.key === 'Enter') { e.preventDefault(); list[sel].click() }
}
document.addEventListener('click', (e) => { if (!e.target.closest('.search')) box.hidden = true })

// Images agrandies
const dlg = $('dialog'), big = $('img', dlg)
for (const b of $$('figure button')) b.onclick = () => { const im = $('img', b); big.src = im.src; big.alt = im.alt; $('p', dlg).textContent = im.alt; dlg.showModal() }
dlg.onclick = (e) => { if (e.target === dlg || e.target.closest('button')) dlg.close() }

// Une seule vidéo à la fois
const videos = $$('video')
for (const v of videos) v.onplay = () => videos.forEach(o => o !== v && o.pause())
