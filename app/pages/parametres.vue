<script setup lang="ts">
import {
  mdiAccountOutline, mdiShieldLockOutline, mdiDomain, mdiLaptop, mdiCellphone, mdiLogout,
  mdiAccountPlusOutline, mdiAlertCircleOutline, mdiCheck, mdiPlus, mdiCheckDecagram, mdiEyeOutline, mdiEyeOffOutline, mdiPaletteOutline,
  mdiEmailFastOutline, mdiSend, mdiClose, mdiEmailAlertOutline, mdiInformationOutline, mdiCameraOutline, mdiTrashCanOutline,
  mdiCalendarSyncOutline, mdiLinkVariantPlus, mdiContentCopy, mdiCalendarClock, mdiMapMarkerOutline, mdiCogOutline,
  mdiEmailOutline, mdiBriefcaseOutline, mdiCrownOutline, mdiWeb, mdiLockOutline, mdiRefresh, mdiLinkVariant, mdiChevronDown,
  mdiClockOutline, mdiShareVariantOutline, mdiSpeedometer, mdiCalendarBlankOutline,
} from '@mdi/js'
import { AUTO_ADD_LABEL, BUFFER_LABEL, DURATION_CHOICES, SHARE_LABEL, type AgendaShare, type AutoAdd, type BufferMode, type StatusKind, type WlBanner, type WorkKind, STATUS_LABEL, WL_BANNER_LABEL, WORK_KIND_LABEL } from '../../shared/utils/calendar-settings'
import { DEFAULT_TIMEZONE, cityOf } from '../../shared/utils/timezone'

useHead({ title: 'Paramètres · ZALEKO' })

interface SessionRow { id: string, userAgent: string | null, ip: string | null, createdAt: string, lastSeenAt: string, current: boolean }
interface OrgMember { id: string, displayName: string, email: string, role: 'owner' | 'admin' | 'member', joinedAt: string, avatarUrl?: string | null }

interface InviteRow { id: string, email: string, role: 'admin' | 'member', status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'REVOKED', delivery: 'pending' | 'sent' | 'failed', invitedBy: string | null, createdAt: string, expiresAt: string, lastSentAt: string, sends: number }

const route = useRoute()
const router = useRouter()
const session = useSession()
const e2ee = useE2ee()

const tabs = [
  { value: 'profil', label: 'Profil', icon: mdiAccountOutline },
  { value: 'agenda', label: 'Agenda', icon: mdiCalendarClock },
  { value: 'securite', label: 'Appareils et sécurité', icon: mdiShieldLockOutline },
  { value: 'organisation', label: 'Organisation', icon: mdiDomain },
] as const
type Tab = typeof tabs[number]['value']
const tab = computed<Tab>({
  get: () => (tabs.some(t => t.value === route.query.onglet) ? route.query.onglet as Tab : 'profil'),
  set: v => router.replace({ query: { onglet: v } }),
})

const toast = ref<{ show: boolean, text: string, color: string }>({ show: false, text: '', color: 'success' })
function notify(text: string, color = 'success') {
  toast.value = { show: true, text, color }
}

// ---------------------------------------------------------------- profil
const displayName = ref(session.user.value?.displayName ?? '')
const timezone = ref(session.user.value?.timezone ?? DEFAULT_TIMEZONE)
const savingProfile = ref(false)
// Fuseaux proposés : ceux du navigateur (liste complète), avec le fuseau courant garanti dans la liste.
const TIMEZONES = (() => {
  const all = (typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []) as string[]
  return [...new Set([...all, DEFAULT_TIMEZONE, 'UTC'])].sort((a, b) => a.localeCompare(b))
})()
const tzItems = computed(() => TIMEZONES.map(z => ({ value: z, title: `${cityOf(z)} · ${z}` })))
const profileDirty = computed(() => (displayName.value.trim() !== session.user.value?.displayName && displayName.value.trim().length > 0)
  || timezone.value !== session.user.value?.timezone)
async function saveProfile() {
  savingProfile.value = true
  try {
    await api('/api/auth/me', { method: 'PATCH', body: { displayName: displayName.value.trim(), timezone: timezone.value } })
    await session.refresh()
    notify('Profil mis à jour')
  } catch (e) {
    notify(errorMessage(e), 'error')
  } finally {
    savingProfile.value = false
  }
}

// ---------------------------------------------------------------- confidentialité des discussions
const privacyBusy = ref(false)
const wall = useChatWallpaper()
async function savePrivacy(patch: { sharePresence?: boolean, shareReceipts?: boolean }) {
  privacyBusy.value = true
  try {
    await api('/api/auth/me', { method: 'PATCH', body: patch })
    await session.refresh()
    notify('Confidentialité mise à jour')
  } catch (e) {
    notify(errorMessage(e), 'error')
    await session.refresh()
  } finally {
    privacyBusy.value = false
  }
}

// ---------------------------------------------------------------- photo de profil
const photoInput = ref<HTMLInputElement | null>(null)
const photoBusy = ref(false)
const PHOTO_SIZE = 256
/** Recadre au carré et réduit à 256 px : l'image envoyée pèse quelques dizaines de Ko, quelle que soit la photo d'origine. */
async function toSquare(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const side = Math.min(bmp.width, bmp.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = PHOTO_SIZE
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE)
  bmp.close()
  const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/jpeg', 0.88))
  if (!blob) throw new Error('encode')
  return blob
}
async function onPhotoPicked(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!file.type.startsWith('image/')) return notify('Choisissez une image (JPEG, PNG ou WebP).', 'error')
  if (file.size > 15 * 1024 * 1024) return notify('Image trop lourde (15 Mo maximum).', 'error')
  photoBusy.value = true
  try {
    const blob = await toSquare(file)
    await api('/api/auth/me/avatar', { method: 'PUT', body: blob, headers: { 'Content-Type': 'image/jpeg' } })
    await session.refresh()
    notify('Photo de profil mise à jour')
  } catch (err) {
    notify(err instanceof Error && err.message === 'encode' || err instanceof DOMException ? 'Cette image ne peut pas être lue.' : errorMessage(err), 'error')
  } finally {
    photoBusy.value = false
  }
}
async function removePhoto() {
  photoBusy.value = true
  try {
    await api('/api/auth/me/avatar', { method: 'DELETE' })
    await session.refresh()
    notify('Photo supprimée')
  } catch (err) {
    notify(errorMessage(err), 'error')
  } finally {
    photoBusy.value = false
  }
}

// ---------------------------------------------------------------- sessions (appareils)
const sessions = ref<SessionRow[]>([])
const sessionsState = ref<'loading' | 'ready' | 'error'>('loading')
const revoking = ref<string | null>(null)
async function loadSessions() {
  sessionsState.value = 'loading'
  try {
    sessions.value = await api<SessionRow[]>('/api/auth/sessions')
    sessionsState.value = 'ready'
  } catch {
    sessionsState.value = 'error'
  }
}
async function revoke(s: SessionRow) {
  revoking.value = s.id
  try {
    await api(`/api/auth/sessions/${s.id}`, { method: 'DELETE' })
    if (s.current) {
      session.clear()
      await navigateTo('/connexion')
      return
    }
    sessions.value = sessions.value.filter(x => x.id !== s.id)
    notify('Appareil déconnecté')
  } catch (e) {
    notify(errorMessage(e), 'error')
  } finally {
    revoking.value = null
  }
}
// Empreinte E2EE : copie pour la comparer avec l'interlocuteur.
async function copyFingerprint() {
  const f = e2ee.fingerprint.value
  if (!f) return
  try { await navigator.clipboard.writeText(f); notify('Empreinte copiée') } catch { notify('Copie impossible : sélectionnez l\'empreinte.', 'error') }
}
// ---------------------------------------------------------------- mot de passe
const pwd = reactive({ current: '', next: '', show: false, busy: false, touched: false })
const pwdErrors = reactive<{ current: string | null, next: string | null }>({ current: null, next: null })
async function changePassword() {
  pwd.touched = true
  pwdErrors.current = pwd.current ? null : 'Saisissez votre mot de passe actuel.'
  const u = session.user.value
  const r = pwd.next ? await evaluatePassword(pwd.next, u?.displayName ?? '', u?.email ?? '') : null
  pwdErrors.next = !r ? 'Choisissez un nouveau mot de passe.' : r.ok ? null : passwordProblem(r)
  if (pwdErrors.current || pwdErrors.next) return
  pwd.busy = true
  try {
    const res = await api<{ closedSessions: number }>('/api/auth/password/change', { method: 'POST', body: { current: pwd.current, password: pwd.next } })
    Object.assign(pwd, { current: '', next: '', touched: false, show: false })
    notify(res.closedSessions ? `Mot de passe modifié · ${res.closedSessions} autre(s) appareil(s) déconnecté(s)` : 'Mot de passe modifié')
    loadSessions()
  } catch (e) {
    const f = fieldOf(e)
    if (f === 'current') pwdErrors.current = errorMessage(e)
    else if (f === 'password') pwdErrors.next = errorMessage(e)
    else notify(errorMessage(e), 'error')
  } finally {
    pwd.busy = false
  }
}

const sortedSessions = computed(() => [...sessions.value].sort((a, b) => Number(b.current) - Number(a.current)))
const otherSessions = computed(() => sessions.value.filter(x => !x.current))
const revokingOthers = ref(false)
async function revokeOthers() {
  revokingOthers.value = true
  try {
    await Promise.all(otherSessions.value.map(x => api(`/api/auth/sessions/${x.id}`, { method: 'DELETE' })))
    notify('Les autres appareils ont été déconnectés')
  } catch (e) {
    notify(errorMessage(e), 'error')
  } finally {
    revokingOthers.value = false
    void loadSessions()
  }
}
const initialOf = (email: string) => (email.trim()[0] ?? '?').toUpperCase()

const isMobileUa = (ua: string | null) => !!ua && /Android|iPhone|iPad|Mobile/.test(ua)

// ---------------------------------------------------------------- organisation
const members = ref<OrgMember[]>([])
const membersState = ref<'loading' | 'ready' | 'error'>('loading')
const inviteEmail = ref('')
const inviteRole = ref<'member' | 'admin'>('member')
const inviting = ref(false)
const inviteError = ref<string | null>(null)
const newOrgDialog = ref(false)
const roleLabel: Record<OrgMember['role'], string> = { owner: 'Propriétaire', admin: 'Administrateur', member: 'Membre' }

async function loadMembers() {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  membersState.value = 'loading'
  try {
    members.value = await api<OrgMember[]>(`/api/orgs/${orgId}/members`)
    membersState.value = 'ready'
  } catch {
    membersState.value = 'error'
  }
}
// ---------------------------------------------------------------- invitations
const invitations = ref<InviteRow[]>([])
const invitationsState = ref<'loading' | 'ready' | 'error'>('loading')
const feedback = ref<{ kind: 'success' | 'info' | 'warning' | 'error', text: string, resendId?: string } | null>(null)
const busyInvite = ref<string | null>(null)
const statusLabel: Record<InviteRow['status'], string> = { PENDING: 'En attente', ACCEPTED: 'Acceptée', REJECTED: 'Refusée', EXPIRED: 'Expirée', REVOKED: 'Annulée' }
const statusColor: Record<InviteRow['status'], string | undefined> = { PENDING: 'warning', ACCEPTED: 'success', REJECTED: undefined, EXPIRED: undefined, REVOKED: undefined }
const pendingCount = computed(() => invitations.value.filter(i => i.status === 'PENDING').length)
const canInviteAdmin = computed(() => session.currentOrg.value?.role === 'owner')
const roleItems = computed(() => [{ title: 'Membre', value: 'member' }, ...(canInviteAdmin.value ? [{ title: 'Administrateur', value: 'admin' }] : [])])

async function loadInvitations() {
  const orgId = session.currentOrg.value?.id
  if (!orgId || !session.canManage.value) return
  invitationsState.value = 'loading'
  try {
    invitations.value = await api<InviteRow[]>(`/api/orgs/${orgId}/invitations`)
    invitationsState.value = 'ready'
  } catch {
    invitationsState.value = 'error'
  }
}

async function invite() {
  const orgId = session.currentOrg.value?.id
  const email = inviteEmail.value.trim()
  if (!orgId || !email) return
  inviting.value = true
  feedback.value = null
  try {
    const r = await api<{ email: string, delivery: 'sent' | 'failed', expiresAt: string }>(`/api/orgs/${orgId}/invitations`, { method: 'POST', body: { email, role: inviteRole.value } })
    inviteEmail.value = ''
    feedback.value = r.delivery === 'sent'
      ? { kind: 'success', text: `Invitation envoyée à ${r.email}. Elle reste valable jusqu'au ${new Date(r.expiresAt).toLocaleDateString('fr-FR')}.` }
      : { kind: 'warning', text: `L'invitation pour ${r.email} est créée, mais l'e-mail n'a pas pu partir. Utilisez « Renvoyer » dans la liste ci-dessous.` }
    await loadInvitations()
  } catch (e) {
    const code = codeOf(e)
    const data = (e as { data?: { data?: { invitationId?: string } } })?.data?.data
    feedback.value = {
      kind: code === 'ALREADY_PENDING' || code === 'ALREADY_MEMBER' ? 'info' : 'error',
      text: errorMessage(e),
      resendId: code === 'ALREADY_PENDING' ? data?.invitationId : undefined,
    }
  } finally {
    inviting.value = false
  }
}

async function resendInvite(id: string) {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  busyInvite.value = id
  try {
    const r = await api<{ delivery: 'sent' | 'failed' }>(`/api/orgs/${orgId}/invitations/${id}/resend`, { method: 'POST' })
    feedback.value = r.delivery === 'sent' ? { kind: 'success', text: 'Invitation renvoyée avec un nouveau lien. L\'ancien ne fonctionne plus.' } : { kind: 'warning', text: 'Le nouvel e-mail n\'a pas pu partir. Réessayez dans un instant.' }
    await loadInvitations()
  } catch (e) {
    feedback.value = { kind: 'error', text: errorMessage(e) }
  } finally {
    busyInvite.value = null
  }
}

// ---------------------------------------------------------------- agenda : préférences personnelles et réglages de l'organisation
interface Prefs { margin: BufferMode, autoAdd: AutoAdd, shareLevel: AgendaShare, timeInsights: boolean, own: { margin: BufferMode | null, autoAdd: AutoAdd | null, shareLevel: AgendaShare | null, timeInsights: boolean | null } }
interface OrgCal { defaultDurationMin: number, margin: BufferMode, autoAddDefault: AutoAdd, autoAddLocked: boolean, timeInsights: boolean, shareDefault: AgendaShare, archiveEmail: string | null, releaseUnused: boolean, autoreplace: boolean, workingLocation: boolean, wlBanner: WlBanner, wlRepeatDays: number, wlBannerText: string | null, me: Prefs }
const cal = ref<OrgCal | null>(null)
const usage = ref<{ windowHours: number, events: { used: number, limit: number }, invitations: { used: number, limit: number } } | null>(null)
const calBusy = ref(false)
const archiveDraft = ref('')
const FOLLOW = '__org__'
const optionList = <T extends string>(labels: Record<T, string>) => Object.entries(labels).map(([value, title]) => ({ value, title: title as string }))
async function loadCal() {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  try {
    cal.value = await api<OrgCal>(`/api/orgs/${orgId}/calendar-settings`)
    archiveDraft.value = cal.value.archiveEmail ?? ''
    bannerDraft.value = cal.value.wlBannerText ?? ''
  } catch (e) { notify(errorMessage(e), 'error') }
}
async function savePref(patch: Record<string, unknown>) {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  calBusy.value = true
  try { await api(`/api/orgs/${orgId}/calendar-prefs`, { method: 'PUT', body: patch }); await loadCal(); notify('Préférence enregistrée') } catch (e) { notify(errorMessage(e), 'error'); await loadCal() } finally { calBusy.value = false }
}
async function saveOrgCal(patch: Record<string, unknown>) {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  calBusy.value = true
  try { await api(`/api/orgs/${orgId}/calendar-settings`, { method: 'PUT', body: patch }); await loadCal(); notify('Réglage enregistré') } catch (e) { notify(errorMessage(e), 'error'); await loadCal() } finally { calBusy.value = false }
}

// Lieu de travail (7 prochains jours) et statuts programmés.
interface WlDay { day: string, kind: WorkKind | null, buildingId: string | null }
const wlRows = ref<WlDay[]>([])
const wlBuildings = ref<{ id: string, code: string, name: string | null }[]>([])
const bannerDraft = ref('')
const NONE = '__none__'
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const dayLabel = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
/** Libellé d'un jour de la liste « Où je travaille » : « Aujourd'hui », « Demain », puis le jour de la semaine. */
function dayParts(day: string, i: number) {
  const d = new Date(`${day}T12:00:00`)
  const weekday = d.toLocaleDateString('fr-FR', { weekday: 'long' })
  return { name: i === 0 ? 'Aujourd\'hui' : i === 1 ? 'Demain' : weekday.charAt(0).toUpperCase() + weekday.slice(1), date: d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) }
}
async function loadUsage() {
  const orgId = session.currentOrg.value?.id
  if (orgId) usage.value = await api<NonNullable<typeof usage.value>>(`/api/orgs/${orgId}/my-usage`).catch(() => null)
}
async function loadWl() {
  const orgId = session.currentOrg.value?.id
  if (!orgId || !cal.value?.workingLocation) { wlRows.value = []; return }
  const days = Array.from({ length: 7 }, (_, i) => localDay(new Date(Date.now() + i * 86_400_000)))
  try {
    const [r, b] = await Promise.all([
      api<{ days: { day: string, kind: WorkKind, buildingId: string | null }[] }>(`/api/orgs/${orgId}/working-locations?from=${days[0]}&to=${days[6]}`),
      api<{ id: string, code: string, name: string | null }[]>(`/api/orgs/${orgId}/buildings`),
    ])
    wlBuildings.value = b
    wlRows.value = days.map((day) => { const x = r.days.find(d => d.day === day); return { day, kind: x?.kind ?? null, buildingId: x?.buildingId ?? null } })
  } catch (e) { notify(errorMessage(e), 'error') }
}
async function setWl(day: string, kind: WorkKind | null, buildingId: string | null) {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  try { await api(`/api/orgs/${orgId}/working-locations`, { method: 'PUT', body: { days: [day], kind, buildingId: kind === 'office' ? buildingId : null } }); await loadWl() } catch (e) { notify(errorMessage(e), 'error'); await loadWl() }
}
interface StatusBlock { id: string, kind: StatusKind, startsAt: string, endsAt: string, message: string | null }
const blocks = ref<StatusBlock[]>([])
const blockDraft = reactive({ kind: 'ooo' as StatusKind, start: '', end: '', message: '' })
const blockBusy = ref(false)
const fmtBlock = (iso: string) => new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
async function loadBlocks() {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  try { blocks.value = await api<StatusBlock[]>(`/api/orgs/${orgId}/status-blocks`) } catch (e) { notify(errorMessage(e), 'error') }
}
async function addBlock() {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  blockBusy.value = true
  try {
    await api(`/api/orgs/${orgId}/status-blocks`, { method: 'POST', body: { kind: blockDraft.kind, startsAt: new Date(blockDraft.start).toISOString(), endsAt: new Date(blockDraft.end).toISOString(), message: blockDraft.message.trim() || null } })
    blockDraft.start = ''; blockDraft.end = ''; blockDraft.message = ''
    await loadBlocks(); notify('Statut programmé')
  } catch (e) { notify(errorMessage(e), 'error') } finally { blockBusy.value = false }
}
async function removeBlock(id: string) {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  try { await api(`/api/orgs/${orgId}/status-blocks/${id}`, { method: 'DELETE' }); await loadBlocks() } catch (e) { notify(errorMessage(e), 'error') }
}

// Reprise de l'agenda d'un membre qui part.
const hv = reactive({ open: false, id: '', name: '', to: '' as string, busy: false, error: null as string | null, result: null as string | null })
function openHandover(m: OrgMember) {
  Object.assign(hv, { open: true, id: m.id, name: m.displayName, to: session.user.value?.id === m.id ? '' : (session.user.value?.id ?? ''), busy: false, error: null, result: null })
}
async function runHandover() {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  hv.busy = true; hv.error = null
  try {
    const r = await api<{ transferred: number, cancelled: number, left: number }>(`/api/orgs/${orgId}/members/${hv.id}/calendar-handover`, { method: 'POST', body: { transferTo: hv.to } })
    hv.result = `${r.transferred} réunion(s) confiée(s), ${r.cancelled} annulée(s), ${r.left} participation(s) retirée(s).`
  } catch (e) { hv.error = errorMessage(e) } finally { hv.busy = false }
}
// Agendas de groupe.
interface GroupItem { id: string, name: string, description: string | null, timezone: string, visibility: 'org' | 'members', memberCount: number, myRole: string | null, canManage: boolean, canAdd: boolean }
interface GroupMeeting { id: string, title: string, scheduledAt: string, durationMin: number, cancelled: boolean, organizer: string }
const groups = ref<GroupItem[]>([])
const orgMembers = ref<{ id: string, displayName: string }[]>([])
const gDialog = ref(false)
const gBusy = ref(false)
const gError = ref<string | null>(null)
const gForm = reactive({ id: '' as string, name: '', description: '', timezone: '', visibility: 'members' as 'org' | 'members', memberIds: [] as string[], managerIds: [] as string[] })
const gOpen = ref<string | null>(null)
const gMeetings = ref<GroupMeeting[]>([])
const GROUP_VIS: Record<string, string> = { members: 'Membres seulement', org: 'Toute l\'organisation' }
async function loadGroups() {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  try { groups.value = await api<GroupItem[]>(`/api/orgs/${orgId}/groups`) } catch (e) { notify(errorMessage(e), 'error') }
}
async function newGroup() {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  Object.assign(gForm, { id: '', name: '', description: '', timezone: session.user.value?.timezone ?? '', visibility: 'members', memberIds: [], managerIds: [] })
  gError.value = null
  orgMembers.value = await api<{ id: string, displayName: string }[]>(`/api/orgs/${orgId}/members`).catch(() => [])
  gDialog.value = true
}
async function editGroup(g: GroupItem) {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  const d = await api<{ members: { id: string, role: string }[] }>(`/api/orgs/${orgId}/groups/${g.id}`).catch(() => null)
  if (!d) return
  orgMembers.value = await api<{ id: string, displayName: string }[]>(`/api/orgs/${orgId}/members`).catch(() => [])
  Object.assign(gForm, { id: g.id, name: g.name, description: g.description ?? '', timezone: g.timezone, visibility: g.visibility, memberIds: d.members.map(m => m.id), managerIds: d.members.filter(m => m.role === 'manager').map(m => m.id) })
  gError.value = null
  gDialog.value = true
}
async function saveGroup() {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  gBusy.value = true; gError.value = null
  try {
    const base = { name: gForm.name.trim(), description: gForm.description.trim() || null, timezone: gForm.timezone.trim() || undefined, visibility: gForm.visibility }
    if (!gForm.id) {
      await api(`/api/orgs/${orgId}/groups`, { method: 'POST', body: { ...base, memberIds: gForm.memberIds } })
    } else {
      await api(`/api/orgs/${orgId}/groups/${gForm.id}`, { method: 'PATCH', body: base })
      const all = [...new Set([...gForm.memberIds, ...gForm.managerIds])]
      await api(`/api/orgs/${orgId}/groups/${gForm.id}/members`, { method: 'PUT', body: { members: all.map(userId => ({ userId, role: gForm.managerIds.includes(userId) ? 'manager' : 'member' })) } })
    }
    gDialog.value = false
    await loadGroups(); notify('Agenda de groupe enregistré')
  } catch (e) { gError.value = errorMessage(e) } finally { gBusy.value = false }
}
async function removeGroup(g: GroupItem) {
  const orgId = session.currentOrg.value?.id
  if (!orgId || !window.confirm(`Supprimer l'agenda « ${g.name} » ? Ses réunions sont conservées, sans groupe.`)) return
  try { await api(`/api/orgs/${orgId}/groups/${g.id}`, { method: 'DELETE' }); if (gOpen.value === g.id) gOpen.value = null; await loadGroups(); notify('Agenda de groupe supprimé') } catch (e) { notify(errorMessage(e), 'error') }
}
async function toggleGroup(g: GroupItem) {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  if (gOpen.value === g.id) { gOpen.value = null; return }
  const from = new Date(); const to = new Date(from.getTime() + 30 * 86_400_000)
  try {
    gMeetings.value = await api<GroupMeeting[]>(`/api/orgs/${orgId}/groups/${g.id}/meetings`, { query: { from: from.toISOString(), to: to.toISOString() } })
    gOpen.value = g.id
  } catch (e) { notify(errorMessage(e), 'error') }
}
watch(tab, async (t) => { if (t === 'agenda') { await loadCal(); await Promise.all([loadWl(), loadBlocks(), loadGroups(), loadUsage()]) } }, { immediate: true })

// Agenda en lecture seule : le lien complet n'est affiché qu'au moment où il est créé ou renouvelé.
const feedActive = ref(false)
const feedUrl = ref<string | null>(null)
const feedBusy = ref(false)
async function loadFeed() {
  try { feedActive.value = (await api<{ active: boolean }>('/api/calendar/subscription')).active } catch { feedActive.value = false }
}
async function createFeed() {
  feedBusy.value = true
  try {
    const r = await api<{ url: string }>('/api/calendar/subscription', { method: 'POST' })
    feedUrl.value = r.url
    feedActive.value = true
    notify('Lien créé. Copiez-le maintenant : il ne sera plus affiché.')
  } catch (e) {
    notify(errorMessage(e), 'error')
  } finally {
    feedBusy.value = false
  }
}
async function revokeFeed() {
  feedBusy.value = true
  try {
    await api('/api/calendar/subscription', { method: 'DELETE' })
    feedActive.value = false
    feedUrl.value = null
    notify('Lien révoqué : l\'ancien abonnement ne reçoit plus rien.')
  } catch (e) {
    notify(errorMessage(e), 'error')
  } finally {
    feedBusy.value = false
  }
}
async function copyFeed() {
  if (!feedUrl.value) return
  try { await navigator.clipboard.writeText(feedUrl.value); notify('Lien copié') } catch { notify('Copie impossible : sélectionnez le lien.', 'error') }
}
onMounted(loadFeed)

async function revokeInvite(id: string) {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  busyInvite.value = id
  try {
    await api(`/api/orgs/${orgId}/invitations/${id}`, { method: 'DELETE' })
    feedback.value = { kind: 'info', text: 'Invitation annulée : son lien ne fonctionne plus.' }
    await loadInvitations()
  } catch (e) {
    feedback.value = { kind: 'error', text: errorMessage(e) }
  } finally {
    busyInvite.value = null
  }
}

watch(tab, (t) => {
  if (t === 'securite') void loadSessions()
  if (t === 'organisation') { void loadMembers(); void loadInvitations() }
}, { immediate: true })
watch(() => session.currentOrg.value?.id, () => { if (tab.value === 'organisation') { feedback.value = null; void loadMembers(); void loadInvitations() } })
</script>

<template>
  <div class="zk-settings">
    <PageHeader :icon="mdiCogOutline" title="Paramètres" subtitle="Gérez votre profil, la sécurité de vos appareils et votre organisation." class="zk-settings__header" />

    <div class="zk-settings__layout">
      <nav class="zk-settings__nav" aria-label="Sections des paramètres">
        <button
          v-for="t in tabs" :key="t.value" type="button" class="zk-settings__tab" :class="{ 'is-active': tab === t.value }"
          :aria-current="tab === t.value ? 'page' : undefined" @click="tab = t.value"
        >
          <v-icon :icon="t.icon" size="20" class="zk-settings__tab-icon" />
          <span>{{ t.label }}</span>
        </button>
      </nav>

      <div class="zk-settings__content">
        <!-- PROFIL -->
        <!-- AGENDA -->
        <section v-if="tab === 'agenda'" class="zk-ag" data-test="agenda-panel">
          <div v-if="!cal" class="zk-panel zk-card zk-card__body"><v-progress-linear indeterminate /></div>
          <template v-else>
            <!-- Repères -->
            <div class="zk-panel zk-ag__facts" data-test="agenda-facts">
              <div class="zk-ag__fact">
                <span class="zk-ag__ficon"><v-icon :icon="mdiWeb" size="22" /></span>
                <div class="min-w-0"><span class="zk-eyebrow">Fuseau horaire</span><strong class="d-block">{{ cityOf(session.user.value?.timezone ?? DEFAULT_TIMEZONE) }}</strong></div>
              </div>
              <div class="zk-ag__fact">
                <span class="zk-ag__ficon"><v-icon :icon="mdiClockOutline" size="22" /></span>
                <div class="min-w-0"><span class="zk-eyebrow">Marge</span><strong class="d-block">{{ BUFFER_LABEL[cal.me.margin] }}</strong></div>
              </div>
              <div class="zk-ag__fact">
                <span class="zk-ag__ficon"><v-icon :icon="mdiShareVariantOutline" size="22" /></span>
                <div class="min-w-0"><span class="zk-eyebrow">Partage</span><strong class="d-block">{{ SHARE_LABEL[cal.me.shareLevel] }}</strong></div>
              </div>
            </div>

            <!-- Préférences personnelles -->
            <div class="zk-panel zk-card">
              <div class="zk-card__head">
                <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiCalendarClock" size="26" /></span>
                <div class="min-w-0">
                  <h2 class="zk-head__title">Mes préférences d'agenda</h2>
                  <p class="zk-muted text-body-2 mb-0">S'appliquent à votre compte dans « {{ session.currentOrg.value?.name }} ». « Comme l'organisation » suit le réglage de l'organisation.</p>
                </div>
              </div>
              <div class="zk-set">
                <div class="zk-set__row">
                  <div><div class="zk-set__label" id="pref-margin">Marge entre les réunions</div><div class="zk-set__hint">Proposée à la planification, pour les réunions de 30 minutes ou plus.</div></div>
                  <v-select :model-value="cal.me.own.margin ?? FOLLOW" :items="[{ value: FOLLOW, title: `Organisation : ${BUFFER_LABEL[cal.margin]}` }, ...optionList(BUFFER_LABEL)]" density="compact" hide-details aria-labelledby="pref-margin" :disabled="calBusy" @update:model-value="v => savePref({ margin: v === FOLLOW ? null : v })" />
                </div>
                <div class="zk-set__row">
                  <div><div class="zk-set__label" id="pref-autoadd">Invitations dans mon agenda en lecture seule</div><div class="zk-set__hint">{{ cal.autoAddLocked ? 'Votre organisation impose de répondre avant qu\'une invitation apparaisse.' : 'Concerne le lien d\'abonnement (Google Agenda, Outlook…).' }}</div></div>
                  <v-select :model-value="cal.me.own.autoAdd ?? FOLLOW" :items="[{ value: FOLLOW, title: `Organisation : ${AUTO_ADD_LABEL[cal.autoAddDefault]}` }, ...optionList(AUTO_ADD_LABEL).filter(o => !cal!.autoAddLocked || o.value !== 'all')]" density="compact" hide-details aria-labelledby="pref-autoadd" :disabled="calBusy" @update:model-value="v => savePref({ autoAdd: v === FOLLOW ? null : v })" />
                </div>
                <div class="zk-set__row">
                  <div><div class="zk-set__label" id="pref-share">Partage de mon agenda avec les autres membres</div><div class="zk-set__hint">Les administrateurs voient toujours tout.</div></div>
                  <v-select :model-value="cal.me.own.shareLevel ?? FOLLOW" :items="[{ value: FOLLOW, title: `Organisation : ${SHARE_LABEL[cal.shareDefault]}` }, ...optionList(SHARE_LABEL)]" density="compact" hide-details aria-labelledby="pref-share" :disabled="calBusy" @update:model-value="v => savePref({ shareLevel: v === FOLLOW ? null : v })" />
                </div>
                <div class="zk-set__row zk-set__row--switch">
                  <div><div class="zk-set__label" id="pref-insights">Afficher mon temps passé en réunion</div><div class="zk-set__hint">{{ cal.timeInsights ? 'Un résumé hebdomadaire apparaît sur votre accueil.' : 'Désactivé par votre organisation.' }}</div></div>
                  <v-switch :model-value="cal.me.timeInsights" :disabled="calBusy || !cal.timeInsights" color="primary" density="compact" hide-details inset aria-labelledby="pref-insights" @update:model-value="v => savePref({ timeInsights: !!v })" />
                </div>
              </div>
            </div>

            <!-- Où je travaille -->
            <div v-if="cal.workingLocation" class="zk-panel zk-card" data-test="my-working-location">
              <div class="zk-card__head">
                <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiMapMarkerOutline" size="26" /></span>
                <div class="min-w-0">
                  <h2 class="zk-head__title">Où je travaille</h2>
                  <p class="zk-muted text-body-2 mb-0">Vos 7 prochains jours. Les salles du bâtiment où vous êtes sont suggérées aux organisateurs de réunions.</p>
                </div>
              </div>
              <div class="zk-set">
                <div v-for="(r, i) in wlRows" :key="r.day" class="zk-set__row zk-set__row--day" :class="{ 'is-today': i === 0 }" data-test="wl-row">
                  <div class="zk-day">
                    <span class="zk-day__name">{{ dayParts(r.day, i).name }}</span>
                    <span class="zk-set__hint">{{ dayParts(r.day, i).date }}</span>
                  </div>
                  <div class="zk-set__pair">
                    <v-select :model-value="r.kind ?? NONE" :items="[{ value: NONE, title: 'Non renseigné' }, ...optionList(WORK_KIND_LABEL)]" density="compact" hide-details aria-label="Lieu de travail" @update:model-value="v => setWl(r.day, v === NONE ? null : v, r.buildingId)" />
                    <v-select v-if="r.kind === 'office'" :model-value="r.buildingId ?? NONE" :items="[{ value: NONE, title: 'Bâtiment non précisé' }, ...wlBuildings.map(b => ({ value: b.id, title: b.name ?? b.code }))]" density="compact" hide-details aria-label="Bâtiment" @update:model-value="v => setWl(r.day, 'office', v === NONE ? null : v)" />
                  </div>
                </div>
              </div>
            </div>

            <!-- Statuts -->
            <div class="zk-panel zk-card" data-test="my-status">
              <div class="zk-card__head">
                <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiCalendarClock" size="26" /></span>
                <div class="min-w-0">
                  <h2 class="zk-head__title">Mes statuts</h2>
                  <p class="zk-muted text-body-2 mb-0">Absent du bureau ou temps de concentration : ces périodes vous rendent occupé pour les organisateurs de réunions.</p>
                </div>
              </div>
              <form class="zk-status-form" @submit.prevent="addBlock">
                <v-select v-model="blockDraft.kind" :items="optionList(STATUS_LABEL)" label="Statut" density="compact" hide-details data-test="block-kind" />
                <v-text-field v-model="blockDraft.start" type="datetime-local" label="Début" density="compact" hide-details data-test="block-start" />
                <v-text-field v-model="blockDraft.end" type="datetime-local" label="Fin" density="compact" hide-details data-test="block-end" />
                <v-text-field v-model="blockDraft.message" label="Message (facultatif)" maxlength="200" density="compact" hide-details class="zk-status-form__msg" />
                <v-btn color="primary" type="submit" rounded="lg" :prepend-icon="mdiPlus" :loading="blockBusy" :disabled="!blockDraft.start || !blockDraft.end" data-test="block-add">Programmer</v-btn>
              </form>
              <ul v-if="blocks.length" class="zk-blocks">
                <li v-for="b in blocks" :key="b.id" class="zk-blocks__item" data-test="block-row">
                  <v-chip size="small" :color="b.kind === 'ooo' ? 'warning' : 'primary'" variant="tonal" :prepend-icon="mdiCalendarBlankOutline">{{ STATUS_LABEL[b.kind] }}</v-chip>
                  <span class="zk-blocks__when zk-tabular">{{ fmtBlock(b.startsAt) }} → {{ fmtBlock(b.endsAt) }}</span>
                  <span v-if="b.message" class="zk-blocks__msg zk-muted text-truncate">{{ b.message }}</span>
                  <v-btn :icon="mdiClose" size="x-small" variant="text" class="ml-auto" aria-label="Supprimer ce statut" @click="removeBlock(b.id)" />
                </li>
              </ul>
              <p v-else class="zk-ag__none"><v-icon :icon="mdiCalendarBlankOutline" size="18" /> Aucun statut programmé.</p>
            </div>

            <!-- Usage -->
            <div v-if="usage" class="zk-panel zk-card zk-card__body zk-usage" data-test="usage">
              <div class="zk-usage__head">
                <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiSpeedometer" size="26" /></span>
                <div><h2 class="zk-head__title">Mon usage</h2><p class="zk-muted text-body-2 mb-0">Sur les {{ usage.windowHours }} dernières heures.</p></div>
              </div>
              <div class="zk-usage__grid">
                <div v-for="m in [{ label: 'Réunions créées', ...usage.events }, { label: 'Invitations envoyées', ...usage.invitations }]" :key="m.label" class="zk-usage__item">
                  <div class="d-flex align-baseline justify-space-between">
                    <span class="text-body-2">{{ m.label }}</span>
                    <span class="zk-tabular zk-usage__num"><strong>{{ m.used }}</strong> <span class="zk-muted">/ {{ m.limit }}</span></span>
                  </div>
                  <v-progress-linear :model-value="Math.min(100, m.limit ? (m.used / m.limit) * 100 : 0)" height="8" rounded color="primary" bg-color="on-surface" bg-opacity="0.08" :aria-label="m.label" />
                </div>
              </div>
            </div>

            <!-- Agendas de groupe -->
            <div class="zk-panel zk-card" data-test="groups">
              <div class="zk-card__head">
                <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiDomain" size="26" /></span>
                <div class="min-w-0">
                  <h2 class="zk-head__title">Agendas de groupe</h2>
                  <p class="zk-muted text-body-2 mb-0">Un agenda partagé par une équipe ou un projet : rattachez-y des réunions à la planification.</p>
                </div>
                <v-btn color="primary" variant="tonal" rounded="lg" :prepend-icon="mdiPlus" data-test="group-new" @click="newGroup">Nouveau</v-btn>
              </div>
              <p v-if="!groups.length" class="zk-ag__none"><v-icon :icon="mdiDomain" size="18" /> Aucun agenda de groupe pour le moment.</p>
              <div v-for="g in groups" :key="g.id" class="zk-group" data-test="group-row">
                <div class="zk-group__top">
                  <span class="zk-group__badge" aria-hidden="true">{{ g.name.slice(0, 1).toUpperCase() }}</span>
                  <div class="zk-group__info">
                    <div class="d-flex flex-wrap align-center ga-2">
                      <strong class="text-truncate">{{ g.name }}</strong>
                      <v-chip size="x-small" label variant="tonal">{{ GROUP_VIS[g.visibility] }}</v-chip>
                    </div>
                    <div class="zk-set__hint">{{ g.memberCount }} membre{{ g.memberCount > 1 ? 's' : '' }} · {{ g.timezone }}</div>
                    <p v-if="g.description" class="zk-muted text-body-2 mb-0 mt-1">{{ g.description }}</p>
                  </div>
                  <div class="zk-group__actions">
                    <v-btn size="small" variant="tonal" rounded="lg" data-test="group-open" @click="toggleGroup(g)">{{ gOpen === g.id ? 'Masquer' : 'Voir l\'agenda' }}</v-btn>
                    <v-btn v-if="g.canManage" size="small" variant="text" rounded="lg" @click="editGroup(g)">Modifier</v-btn>
                    <v-btn v-if="g.canManage" size="small" variant="text" color="error" rounded="lg" @click="removeGroup(g)">Supprimer</v-btn>
                  </div>
                </div>
                <ul v-if="gOpen === g.id" class="zk-group__meetings" data-test="group-meetings">
                  <li v-for="m in gMeetings" :key="m.id" class="text-body-2" :class="{ 'is-cancelled': m.cancelled }">
                    <span class="zk-tabular zk-muted">{{ fmtBlock(m.scheduledAt) }}</span>
                    <span>{{ m.title }} <span class="zk-muted">({{ m.durationMin }} min) — {{ m.organizer }}</span></span>
                  </li>
                  <li v-if="!gMeetings.length" class="zk-muted text-body-2">Aucune réunion dans les 30 prochains jours.</li>
                </ul>
              </div>
            </div>

            <v-dialog v-model="gDialog" max-width="560">
              <v-card>
                <v-card-title>{{ gForm.id ? 'Modifier l\'agenda de groupe' : 'Nouvel agenda de groupe' }}</v-card-title>
                <v-card-text>
                  <v-alert v-if="gError" type="error" variant="tonal" density="compact" class="mb-3">{{ gError }}</v-alert>
                  <v-text-field v-model="gForm.name" label="Nom" maxlength="100" class="mb-2" data-test="group-name" />
                  <v-textarea v-model="gForm.description" label="Description (facultatif)" maxlength="500" rows="2" auto-grow class="mb-2" />
                  <v-text-field v-model="gForm.timezone" label="Fuseau horaire" placeholder="Africa/Douala" class="mb-2" />
                  <v-select v-model="gForm.visibility" :items="optionList(GROUP_VIS)" label="Visibilité" class="mb-2" />
                  <v-autocomplete v-model="gForm.memberIds" :items="orgMembers" item-title="displayName" item-value="id" multiple chips closable-chips label="Membres" class="mb-2" />
                  <v-autocomplete v-if="gForm.id" v-model="gForm.managerIds" :items="orgMembers.filter(m => gForm.memberIds.includes(m.id) || gForm.managerIds.includes(m.id))" item-title="displayName" item-value="id" multiple chips closable-chips label="Gestionnaires" hint="Ils peuvent modifier le groupe et ses membres." persistent-hint />
                </v-card-text>
                <v-card-actions>
                  <v-spacer />
                  <v-btn variant="text" @click="gDialog = false">Annuler</v-btn>
                  <v-btn color="primary" variant="flat" :loading="gBusy" :disabled="!gForm.name.trim()" data-test="group-save" @click="saveGroup">Enregistrer</v-btn>
                </v-card-actions>
              </v-card>
            </v-dialog>

            <!-- Organisation (administrateurs) -->
            <div v-if="session.canManage.value" class="zk-panel zk-card" data-test="org-agenda">
              <div class="zk-card__head">
                <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiDomain" size="26" /></span>
                <div class="min-w-0">
                  <h2 class="zk-head__title">Agenda de l'organisation <v-chip size="x-small" label variant="tonal" color="primary">Administrateurs</v-chip></h2>
                  <p class="zk-muted text-body-2 mb-0">Réglages par défaut pour tous les membres. Chacun peut surcharger la marge, l'ajout des invitations et le partage.</p>
                </div>
              </div>

              <div class="zk-set">
                <div class="zk-set__group">Réunions</div>
                <div class="zk-set__row">
                  <div><div class="zk-set__label" id="org-duration">Durée par défaut</div><div class="zk-set__hint">Durée proposée à la planification d'une réunion.</div></div>
                  <v-select :model-value="cal.defaultDurationMin" :items="DURATION_CHOICES.map(d => ({ value: d, title: `${d} minutes` }))" density="compact" hide-details aria-labelledby="org-duration" :disabled="calBusy" @update:model-value="v => saveOrgCal({ defaultDurationMin: v })" />
                </div>
                <div class="zk-set__row">
                  <div><div class="zk-set__label" id="org-margin">Marge par défaut</div><div class="zk-set__hint">Commencer plus tard ou finir plus tôt, pour les réunions de 30 minutes ou plus : le temps de passer à la suivante.</div></div>
                  <v-select :model-value="cal.margin" :items="optionList(BUFFER_LABEL)" density="compact" hide-details aria-labelledby="org-margin" :disabled="calBusy" @update:model-value="v => saveOrgCal({ margin: v })" />
                </div>

                <div class="zk-set__group">Invitations et partage</div>
                <div class="zk-set__row">
                  <div><div class="zk-set__label" id="org-autoadd">Invitations dans l'agenda en lecture seule</div><div class="zk-set__hint">Valeur par défaut des membres.</div></div>
                  <v-select :model-value="cal.autoAddDefault" :items="optionList(AUTO_ADD_LABEL)" density="compact" hide-details aria-labelledby="org-autoadd" :disabled="calBusy || cal.autoAddLocked" @update:model-value="v => saveOrgCal({ autoAddDefault: v })" />
                </div>
                <div class="zk-set__row zk-set__row--switch">
                  <div><div class="zk-set__label" id="org-lock">Imposer de répondre avant l'ajout d'une invitation</div><div class="zk-set__hint">S'applique à tous les membres.</div></div>
                  <v-switch :model-value="cal.autoAddLocked" color="primary" density="compact" hide-details inset aria-labelledby="org-lock" :disabled="calBusy" @update:model-value="v => saveOrgCal({ autoAddLocked: !!v })" />
                </div>
                <div class="zk-set__row">
                  <div><div class="zk-set__label" id="org-share">Partage de l'agenda</div><div class="zk-set__hint">Valeur par défaut des membres.</div></div>
                  <v-select :model-value="cal.shareDefault" :items="optionList(SHARE_LABEL)" density="compact" hide-details aria-labelledby="org-share" :disabled="calBusy" @update:model-value="v => saveOrgCal({ shareDefault: v })" />
                </div>
                <div class="zk-set__row zk-set__row--switch">
                  <div><div class="zk-set__label" id="org-insights">Temps passé en réunion</div><div class="zk-set__hint">Permettre à chacun de voir son temps passé en réunion.</div></div>
                  <v-switch :model-value="cal.timeInsights" color="primary" density="compact" hide-details inset aria-labelledby="org-insights" :disabled="calBusy" @update:model-value="v => saveOrgCal({ timeInsights: !!v })" />
                </div>

                <div class="zk-set__group">Lieu de travail</div>
                <div class="zk-set__row zk-set__row--switch">
                  <div><div class="zk-set__label" id="org-wl">Indiquer où l'on travaille</div><div class="zk-set__hint">Permettre à chacun d'indiquer son lieu de travail.</div></div>
                  <v-switch :model-value="cal.workingLocation" color="primary" density="compact" hide-details inset aria-labelledby="org-wl" data-test="wl-switch" :disabled="calBusy" @update:model-value="v => saveOrgCal({ workingLocation: !!v })" />
                </div>
                <template v-if="cal.workingLocation">
                  <div class="zk-set__row">
                    <div><div class="zk-set__label" id="org-banner">Rappel quotidien</div><div class="zk-set__hint">Jusqu'à quand le rappel est affiché.</div></div>
                    <v-select :model-value="cal.wlBanner" :items="optionList(WL_BANNER_LABEL)" density="compact" hide-details aria-labelledby="org-banner" :disabled="calBusy" @update:model-value="v => saveOrgCal({ wlBanner: v })" />
                  </div>
                  <div v-if="cal.wlBanner === 'repeat'" class="zk-set__row">
                    <div><div class="zk-set__label" id="org-repeat">Revenir après (jours)</div><div class="zk-set__hint">De 1 à 180 jours après la fermeture du rappel.</div></div>
                    <v-text-field :model-value="cal.wlRepeatDays" type="number" min="1" max="180" density="compact" hide-details aria-labelledby="org-repeat" :disabled="calBusy" @change="(e: Event) => saveOrgCal({ wlRepeatDays: Number((e.target as HTMLInputElement).value) })" />
                  </div>
                  <div class="zk-set__row">
                    <div><div class="zk-set__label" id="org-bannertext">Texte du rappel</div><div class="zk-set__hint">{{ bannerDraft.length }} / 100 caractères</div></div>
                    <div class="zk-set__inline">
                      <v-text-field v-model="bannerDraft" placeholder="Où travaillez-vous aujourd'hui ?" maxlength="100" density="compact" hide-details aria-labelledby="org-bannertext" />
                      <v-btn variant="tonal" :loading="calBusy" :disabled="(bannerDraft.trim() || null) === cal.wlBannerText" @click="saveOrgCal({ wlBannerText: bannerDraft.trim() || null })">Enregistrer</v-btn>
                    </div>
                  </div>
                </template>

                <div class="zk-set__group">Archivage</div>
                <div class="zk-set__row">
                  <div><div class="zk-set__label" id="org-archive">Adresse d'archivage</div><div class="zk-set__hint">Chaque création, modification ou annulation de réunion y est envoyée avec son invitation (.ics). Laissez vide pour désactiver.</div></div>
                  <div class="zk-set__inline">
                    <v-text-field v-model="archiveDraft" type="email" placeholder="archives@exemple.com" density="compact" hide-details aria-labelledby="org-archive" data-test="archive-email" />
                    <v-btn color="primary" variant="tonal" :loading="calBusy" :disabled="(archiveDraft.trim() || null) === cal.archiveEmail" data-test="save-archive" @click="saveOrgCal({ archiveEmail: archiveDraft.trim() || null })">Enregistrer</v-btn>
                  </div>
                </div>
                <v-alert type="warning" variant="tonal" density="compact" class="zk-set__alert text-body-2">Cette adresse reçoit le titre, la description, l'horaire, l'organisateur et les invités de toutes les réunions planifiées. Choisissez une boîte sûre.</v-alert>
              </div>
            </div>
          </template>
        </section>

        <section v-else-if="tab === 'profil'" class="zk-pf" data-test="profile-panel">
          <!-- Identité -->
          <div class="zk-panel zk-pf__hero">
            <div class="zk-pf__photo">
              <UserAvatar :id="session.user.value?.id" :name="displayName || '?'" :src="session.user.value?.avatarUrl" :size="104" class="zk-pf__avatar" />
              <button type="button" class="zk-photo__btn" :disabled="photoBusy" aria-label="Changer la photo de profil" @click="photoInput?.click()">
                <v-progress-circular v-if="photoBusy" indeterminate size="18" width="2" />
                <v-icon v-else :icon="mdiCameraOutline" size="18" />
              </button>
              <input id="zk-photo-input" ref="photoInput" aria-label="Choisir une photo de profil" type="file" accept="image/jpeg,image/png,image/webp" hidden @change="onPhotoPicked">
            </div>
            <div class="min-w-0 flex-1-1">
              <h2 class="zk-pf__name text-truncate">{{ displayName || '—' }}</h2>
              <div class="zk-pf__mail">
                <v-icon :icon="mdiEmailOutline" size="18" />
                <span class="text-truncate">{{ session.user.value?.email }}</span>
                <v-chip v-if="session.user.value?.emailVerified" size="small" color="success" variant="tonal" :prepend-icon="mdiCheckDecagram">Vérifié</v-chip>
                <v-chip v-else size="small" color="warning" variant="tonal">Non vérifié</v-chip>
              </div>
              <div class="d-flex ga-2 mt-4 flex-wrap">
                <v-btn variant="tonal" rounded="lg" :prepend-icon="mdiCameraOutline" :loading="photoBusy" @click="photoInput?.click()">{{ session.user.value?.avatarUrl ? 'Changer la photo' : 'Ajouter une photo' }}</v-btn>
                <v-btn v-if="session.user.value?.avatarUrl" variant="tonal" color="error" rounded="lg" :prepend-icon="mdiTrashCanOutline" :disabled="photoBusy" @click="removePhoto">Supprimer</v-btn>
              </div>
              <p class="zk-pf__tip">JPEG, PNG ou WebP · recadrée au carré automatiquement.</p>
            </div>
          </div>

          <!-- Repères -->
          <div class="zk-panel zk-pf__facts">
            <div class="zk-pf__fact">
              <span class="zk-pf__ficon"><v-icon :icon="mdiEmailOutline" size="22" /></span>
              <div class="min-w-0">
                <span class="zk-eyebrow">Adresse e-mail</span>
                <strong :class="session.user.value?.emailVerified ? 'text-success' : 'text-warning'">{{ session.user.value?.emailVerified ? 'Vérifiée' : 'Non vérifiée' }}</strong>
              </div>
            </div>
            <div class="zk-pf__fact">
              <span class="zk-pf__ficon"><v-icon :icon="mdiBriefcaseOutline" size="22" /></span>
              <div class="min-w-0 flex-1-1">
                <span class="zk-eyebrow">Espace actuel</span>
                <v-menu v-if="session.orgs.value.length > 1" location="bottom start">
                  <template #activator="{ props }">
                    <button v-bind="props" type="button" class="zk-pf__org" aria-label="Changer d'espace">
                      <strong class="text-truncate">{{ session.currentOrg.value?.name ?? '—' }}</strong>
                      <v-icon :icon="mdiChevronDown" size="18" />
                    </button>
                  </template>
                  <v-list density="compact" min-width="220">
                    <v-list-item v-for="o in session.orgs.value" :key="o.id" :title="o.name" :active="o.id === session.currentOrg.value?.id" @click="session.selectOrg(o.id)" />
                  </v-list>
                </v-menu>
                <strong v-else class="text-truncate d-block">{{ session.currentOrg.value?.name ?? '—' }}</strong>
              </div>
            </div>
            <div class="zk-pf__fact">
              <span class="zk-pf__ficon"><v-icon :icon="mdiCrownOutline" size="22" /></span>
              <div class="min-w-0">
                <span class="zk-eyebrow">Votre rôle</span>
                <strong>{{ roleLabel[session.currentOrg.value?.role ?? 'member'] }}</strong>
              </div>
            </div>
          </div>

          <!-- Informations personnelles -->
          <div class="zk-panel zk-pf__card">
            <div class="zk-head">
              <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiAccountOutline" size="26" /></span>
              <div>
                <h2 class="zk-head__title">Informations personnelles</h2>
                <p class="zk-muted text-body-2 mb-0">Votre nom est visible par les membres de vos organisations.</p>
              </div>
            </div>
            <v-form class="zk-settings__form zk-settings__form--2col" @submit.prevent="saveProfile">
              <v-text-field v-model="displayName" label="Nom complet" maxlength="80" counter persistent-counter :prepend-inner-icon="mdiAccountOutline" autocomplete="name" />
              <v-autocomplete
                v-model="timezone" :items="tzItems" label="Fuseau horaire" item-title="title" item-value="value" :prepend-inner-icon="mdiWeb"
                hint="Les réunions et les e-mails vous sont présentés à cette heure locale." persistent-hint
              />
              <v-text-field :model-value="session.user.value?.email" label="Adresse e-mail" disabled :prepend-inner-icon="mdiEmailOutline" :append-inner-icon="mdiLockOutline" hint="Modification de l'adresse bientôt disponible." persistent-hint />
              <div class="zk-actions zk-pf__save">
                <span v-if="profileDirty" class="text-caption zk-muted">Modifications non enregistrées</span>
                <v-btn color="primary" type="submit" size="large" :prepend-icon="mdiCheck" :loading="savingProfile" :disabled="!profileDirty">Enregistrer</v-btn>
              </div>
            </v-form>
          </div>

          <!-- Confidentialité des discussions -->
          <div class="zk-panel zk-pf__card zk-pf__card--set" data-test="privacy-card">
            <div class="zk-head">
              <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiEyeOutline" size="26" /></span>
              <div>
                <h2 class="zk-head__title">Confidentialité des discussions</h2>
                <p class="zk-muted text-body-2 mb-0">Choisissez ce que les autres voient de votre activité. Ces réglages sont réciproques : si vous masquez les vôtres, vous ne voyez pas non plus ceux des autres.</p>
              </div>
            </div>
            <div class="zk-set zk-set--flush">
              <div class="zk-set__row zk-set__row--switch">
                <div><div id="priv-presence" class="zk-set__label">Statut en ligne et dernière connexion</div><div class="zk-set__hint">Affiche « en ligne » ou « vu aujourd'hui à 14:32 » dans vos discussions.</div></div>
                <v-switch :model-value="session.user.value?.sharePresence !== false" :disabled="privacyBusy" color="primary" density="compact" hide-details inset aria-labelledby="priv-presence" data-test="share-presence" @update:model-value="v => savePrivacy({ sharePresence: !!v })" />
              </div>
              <div class="zk-set__row zk-set__row--switch">
                <div><div id="priv-receipts" class="zk-set__label">Confirmations de lecture</div><div class="zk-set__hint">Les coches bleues indiquent qu'un message a été lu. Désactivées, vos messages restent marqués « remis ».</div></div>
                <v-switch :model-value="session.user.value?.shareReceipts !== false" :disabled="privacyBusy" color="primary" density="compact" hide-details inset aria-labelledby="priv-receipts" data-test="share-receipts" @update:model-value="v => savePrivacy({ shareReceipts: !!v })" />
              </div>
            </div>
          </div>

          <!-- Fond des discussions (propre à cet appareil) -->
          <div class="zk-panel zk-pf__card zk-pf__card--set" data-test="wallpaper-card">
            <div class="zk-head">
              <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiPaletteOutline" size="26" /></span>
              <div>
                <h2 class="zk-head__title">Fond des discussions</h2>
                <p class="zk-muted text-body-2 mb-0">Choisissez le décor derrière vos messages. Ce réglage est propre à cet appareil.</p>
              </div>
            </div>
            <div class="zk-wp">
              <div class="zk-wp__preview" aria-hidden="true">
                <ChatWallpaper conv-id="apercu" :quiet="false" />
                <div class="zk-wp__bubble zk-wp__bubble--in">Salut ! On se voit à 14 h ?</div>
                <div class="zk-wp__bubble zk-wp__bubble--out">Parfait, à tout à l'heure 👍</div>
              </div>
              <div class="zk-wp__opts">
                <div class="zk-set__label" id="wp-style">Style</div>
                <v-btn-toggle :model-value="wall.config.value.style" mandatory divided density="comfortable" color="primary" variant="outlined" aria-labelledby="wp-style" data-test="wall-style" @update:model-value="v => wall.update({ style: v })">
                  <v-btn value="doodle">Motifs</v-btn>
                  <v-btn value="plain">Uni</v-btn>
                </v-btn-toggle>
                <div class="zk-set__label mt-4" id="wp-tint">Teinte</div>
                <div class="zk-wp__tints" role="radiogroup" aria-labelledby="wp-tint">
                  <button v-for="t in WALL_TINTS" :key="t.id" type="button" role="radio" class="zk-wp__tint" :class="{ 'is-on': wall.config.value.tint === t.id }" :aria-checked="wall.config.value.tint === t.id" :aria-label="t.label" :title="t.label" :data-test="`wall-tint-${t.id}`" :style="{ background: t.swatch }" @click="wall.update({ tint: t.id })" />
                </div>
                <div class="zk-set__row zk-set__row--switch mt-3 px-0">
                  <div><div id="wp-motion" class="zk-set__label">Animer le fond</div><div class="zk-set__hint">Dérive lente des motifs, légère parallaxe au défilement. Désactivé automatiquement si votre système réduit les animations.</div></div>
                  <v-switch :model-value="wall.config.value.motion" color="primary" density="compact" hide-details inset aria-labelledby="wp-motion" data-test="wall-motion" @update:model-value="v => wall.update({ motion: !!v })" />
                </div>
              </div>
            </div>
          </div>

          <!-- Agenda en lecture seule -->
          <div class="zk-panel zk-pf__card" data-test="feed-card">
            <div class="zk-head">
              <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiCalendarSyncOutline" size="26" /></span>
              <div>
                <h2 class="zk-head__title">Agenda en lecture seule</h2>
                <p class="zk-muted text-body-2 mb-0">
                  Abonnez votre agenda (Google Agenda, Outlook, Apple Agenda) à ce lien : vos réunions planifiées y apparaissent et se mettent à jour.
                  Le lien est secret ; renouvelez-le ou révoquez-le à tout moment.
                </p>
              </div>
            </div>
            <v-alert v-if="feedUrl" type="warning" variant="tonal" density="compact" class="text-body-2 mb-3">
              Copiez ce lien maintenant : il ne sera plus affiché. Renouveler le lien rend l'ancien inutilisable.
            </v-alert>
            <div v-if="feedUrl || feedActive" class="zk-pf__link" :class="{ 'is-masked': !feedUrl }">
              <v-icon :icon="mdiLinkVariant" size="20" />
              <code>{{ feedUrl ?? 'Lien actif · masqué pour votre sécurité' }}</code>
              <v-btn v-if="feedUrl" variant="outlined" rounded="lg" size="small" :prepend-icon="mdiContentCopy" @click="copyFeed">Copier</v-btn>
            </div>
            <p class="zk-pf__hint">
              <v-icon :icon="mdiInformationOutline" size="16" />
              {{ feedActive ? 'Un lien d\'abonnement est actif.' : 'Aucun lien d\'abonnement.' }}
              Dans Google Agenda : « Autres agendas » › « À partir de l'URL ».
            </p>
            <div class="d-flex flex-wrap ga-3 mt-4">
              <v-btn variant="outlined" color="primary" rounded="lg" :loading="feedBusy" :prepend-icon="feedActive ? mdiRefresh : mdiLinkVariantPlus" @click="createFeed">{{ feedActive ? 'Renouveler le lien' : 'Créer le lien' }}</v-btn>
              <v-btn v-if="feedActive" variant="tonal" color="error" rounded="lg" :prepend-icon="mdiTrashCanOutline" :disabled="feedBusy" @click="revokeFeed">Révoquer</v-btn>
            </div>
          </div>
        </section>

        <section v-else-if="tab === 'securite'" class="zk-sec">
          <div class="zk-panel zk-sec__facts" data-test="security-facts">
            <div class="zk-sec__fact">
              <span class="zk-sec__ficon" :class="session.user.value?.emailVerified ? 'is-ok' : 'is-warn'"><v-icon :icon="mdiCheckDecagram" size="22" /></span>
              <div class="min-w-0"><span class="zk-eyebrow">E-mail</span><strong :class="session.user.value?.emailVerified ? 'text-success' : 'text-warning'">{{ session.user.value?.emailVerified ? 'Adresse vérifiée' : 'Non vérifiée' }}</strong></div>
            </div>
            <div class="zk-sec__fact">
              <span class="zk-sec__ficon"><v-icon :icon="mdiLaptop" size="22" /></span>
              <div class="min-w-0"><span class="zk-eyebrow">Appareils</span><strong>{{ sessionsState === 'ready' ? `${sessions.length} connecté${sessions.length > 1 ? 's' : ''}` : '—' }}</strong></div>
            </div>
            <div class="zk-sec__fact">
              <span class="zk-sec__ficon" :class="e2ee.state.value === 'ready' ? 'is-ok' : undefined"><v-icon :icon="mdiLockOutline" size="22" /></span>
              <div class="min-w-0"><span class="zk-eyebrow">Chiffrement</span><strong>{{ e2ee.state.value === 'ready' ? 'Actif sur cet appareil' : e2ee.state.value === 'error' ? 'Indisponible' : 'Préparation…' }}</strong></div>
            </div>
          </div>

          <!-- Mot de passe -->
          <div class="zk-panel zk-card zk-sec__card">
            <form novalidate @submit.prevent="changePassword">
              <div class="zk-card__body">
                <div class="zk-head">
                  <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiShieldLockOutline" size="26" /></span>
                  <div>
                    <h2 class="zk-head__title">Mot de passe</h2>
                    <p class="zk-muted text-body-2 mb-0">Choisissez une phrase longue et unique, que vous n'utilisez nulle part ailleurs.</p>
                  </div>
                </div>
                <input type="email" name="username" autocomplete="username" :value="session.user.value?.email" hidden readonly>
                <div class="zk-pwd">
                  <AuthField id="pwd-current" v-model="pwd.current" label="Mot de passe actuel" :type="pwd.show ? 'text' : 'password'" autocomplete="current-password" :error="pwdErrors.current" :disabled="pwd.busy" @update:model-value="pwdErrors.current = null" />
                  <AuthField id="pwd-new" v-model="pwd.next" label="Nouveau mot de passe" :type="pwd.show ? 'text' : 'password'" autocomplete="new-password" :error="pwdErrors.next" :disabled="pwd.busy" @update:model-value="pwdErrors.next = null" @blur="pwd.touched = true">
                    <template #append-inner>
                      <button type="button" class="zk-eye" :aria-pressed="pwd.show" :aria-label="pwd.show ? 'Masquer les mots de passe' : 'Afficher les mots de passe'" @click="pwd.show = !pwd.show">
                        <v-icon :icon="pwd.show ? mdiEyeOffOutline : mdiEyeOutline" size="20" />
                      </button>
                    </template>
                    <template #below>
                      <AuthPasswordMeter :password="pwd.next" :name="session.user.value?.displayName ?? ''" :email="session.user.value?.email ?? ''" :touched="pwd.touched" />
                    </template>
                  </AuthField>
                </div>
              </div>
              <div class="zk-card__foot">
                <p class="zk-card__note"><v-icon :icon="mdiInformationOutline" size="16" /> Vos autres appareils seront déconnectés et un e-mail de confirmation vous sera envoyé.</p>
                <v-btn color="primary" type="submit" size="large" :prepend-icon="mdiCheck" :loading="pwd.busy">Modifier le mot de passe</v-btn>
              </div>
            </form>
          </div>

          <!-- Appareils -->
          <div class="zk-panel zk-card zk-sec__card">
            <div class="zk-card__body zk-card__body--tight">
              <div class="zk-head mb-0">
                <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiCellphone" size="26" /></span>
                <div class="flex-1-1 min-w-0">
                  <h2 class="zk-head__title">Appareils connectés <span v-if="sessionsState === 'ready'" class="zk-count">{{ sessions.length }}</span></h2>
                  <p class="zk-muted text-body-2 mb-0">Déconnectez un appareil perdu ou inconnu : l'effet est immédiat.</p>
                </div>
                <v-btn v-if="otherSessions.length" class="flex-none" size="small" variant="tonal" color="error" rounded="lg" :prepend-icon="mdiLogout" :loading="revokingOthers" @click="revokeOthers">Déconnecter les autres</v-btn>
              </div>
            </div>

            <div v-if="sessionsState === 'loading'" class="zk-card__body pt-0"><v-skeleton-loader v-for="i in 2" :key="i" type="list-item-avatar-two-line" /></div>
            <div v-else-if="sessionsState === 'error'" class="zk-card__body">
              <EmptyState :icon="mdiAlertCircleOutline" tone="error" title="Chargement impossible">
                <v-btn variant="tonal" @click="loadSessions">Réessayer</v-btn>
              </EmptyState>
            </div>
            <ul v-else class="zk-devices">
              <li v-for="s in sortedSessions" :key="s.id" class="zk-devices__item" :class="{ 'is-current': s.current }">
                <span class="zk-devices__icon"><v-icon :icon="isMobileUa(s.userAgent) ? mdiCellphone : mdiLaptop" size="22" /></span>
                <div class="flex-1-1 min-w-0">
                  <div class="d-flex align-center ga-2 flex-wrap">
                    <span class="font-weight-semibold">{{ describeDevice(s.userAgent) }}</span>
                    <v-chip v-if="s.current" size="small" color="success" variant="tonal" :prepend-icon="mdiCheck">Cet appareil</v-chip>
                  </div>
                  <div class="zk-devices__meta text-caption zk-muted">
                    <span>Activité {{ formatListDate(s.lastSeenAt) }}</span>
                    <span v-if="s.ip">IP {{ s.ip }}</span>
                    <span>Connecté le {{ new Date(s.createdAt).toLocaleDateString('fr-FR') }}</span>
                  </div>
                </div>
                <v-btn
                  :variant="s.current ? 'tonal' : 'outlined'" :color="s.current ? undefined : 'error'" size="small" rounded="lg" :prepend-icon="mdiLogout"
                  :loading="revoking === s.id" @click="revoke(s)"
                >
                  {{ s.current ? 'Se déconnecter' : 'Déconnecter' }}
                </v-btn>
              </li>
            </ul>
          </div>

          <!-- Chiffrement de bout en bout -->
          <div class="zk-panel zk-card zk-card__body zk-sec__card">
            <div class="zk-head">
              <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiLockOutline" size="26" /></span>
              <div>
                <h2 class="zk-head__title">Chiffrement de bout en bout <v-chip v-if="e2ee.state.value === 'ready'" size="small" color="success" variant="tonal" :prepend-icon="mdiCheck">Actif</v-chip></h2>
                <p class="zk-muted text-body-2 mb-0">
                  Les discussions directes chiffrées ne sont lisibles que sur les appareils des deux personnes. Les clés sont stockées dans ce navigateur :
                  si vous videz ses données ou changez d'appareil, l'historique chiffré n'est pas récupérable (pas de sauvegarde pour l'instant).
                </p>
              </div>
            </div>
            <div v-if="e2ee.state.value === 'ready' && e2ee.fingerprint.value" class="zk-fp">
              <div class="d-flex align-center justify-space-between ga-3 mb-2">
                <div class="zk-eyebrow">Empreinte de cet appareil</div>
                <v-btn size="x-small" variant="outlined" rounded="lg" :prepend-icon="mdiContentCopy" @click="copyFingerprint">Copier</v-btn>
              </div>
              <code>{{ e2ee.fingerprint.value }}</code>
              <p class="text-caption zk-muted mt-2 mb-0">Comparez-la avec votre interlocuteur (appel, en personne) pour vérifier qu'aucune clé n'a été substituée.</p>
            </div>
            <v-alert v-else-if="e2ee.state.value === 'error'" type="warning" variant="tonal" density="compact" class="text-body-2">
              Le chiffrement n'a pas pu démarrer dans ce navigateur. Vos nouvelles discussions directes resteront en clair.
            </v-alert>
            <p v-else class="zk-muted text-body-2 mb-0">Préparation de l'appareil…</p>
          </div>
        </section>

        <!-- ORGANISATION -->
        <section v-else class="d-flex flex-column ga-5">
          <div class="zk-panel zk-card">
            <div class="zk-hero zk-hero--org">
              <span class="zk-head__icon zk-head__icon--lg"><v-icon :icon="mdiDomain" size="28" /></span>
              <div class="min-w-0 flex-1-1">
                <div class="zk-eyebrow mb-1">{{ session.currentOrg.value?.kind === 'personal' ? 'Espace personnel' : 'Organisation' }}</div>
                <h2 class="zk-hero__name text-truncate">{{ session.currentOrg.value?.name }}</h2>
                <v-chip class="mt-2" size="small" variant="tonal" color="primary">{{ roleLabel[session.currentOrg.value?.role ?? 'member'] }}</v-chip>
              </div>
              <v-btn variant="tonal" :prepend-icon="mdiPlus" @click="newOrgDialog = true">Nouvelle organisation</v-btn>
            </div>
            <div class="zk-facts">
              <div class="zk-fact"><span class="zk-eyebrow">Membres</span><strong class="zk-tabular">{{ membersState === 'ready' ? members.length : '—' }}</strong></div>
              <div v-if="session.canManage.value" class="zk-fact"><span class="zk-eyebrow">Invitations en attente</span><strong class="zk-tabular">{{ invitationsState === 'ready' ? pendingCount : '—' }}</strong></div>
              <div class="zk-fact"><span class="zk-eyebrow">Votre rôle</span><strong>{{ roleLabel[session.currentOrg.value?.role ?? 'member'] }}</strong></div>
            </div>

            <div v-if="session.canManage.value" class="zk-card__body">
              <h3 class="text-subtitle-1 font-weight-semibold mb-1">Inviter une personne</h3>
              <p class="zk-muted text-body-2 mb-4">
                Elle reçoit un lien par e-mail, qu'elle ait déjà un compte ZALEKO ou non. Sans compte, elle en crée un en quelques secondes
                puis rejoint l'organisation automatiquement.
              </p>
              <v-form class="zk-invite zk-invite--box" @submit.prevent="invite">
                <v-text-field v-model="inviteEmail" label="Adresse e-mail" type="email" inputmode="email" autocomplete="off" :prepend-inner-icon="mdiEmailFastOutline" @update:model-value="feedback = null" />
                <v-select v-model="inviteRole" :items="roleItems" label="Rôle" />
                <v-btn color="primary" type="submit" size="large" :prepend-icon="mdiSend" :loading="inviting" :disabled="!inviteEmail.trim()">Inviter</v-btn>
              </v-form>
              <v-alert v-if="feedback" :type="feedback.kind" density="compact" variant="tonal" class="mt-3" role="status">
                {{ feedback.text }}
                <template v-if="feedback.resendId" #append>
                  <v-btn size="small" variant="text" :loading="busyInvite === feedback.resendId" @click="resendInvite(feedback.resendId!)">Renvoyer</v-btn>
                </template>
              </v-alert>
            </div>
          </div>

          <div v-if="session.canManage.value" class="zk-panel zk-card zk-card__body">
            <h3 class="zk-list-title">
              Invitations <span v-if="pendingCount" class="zk-count zk-count--warn">{{ pendingCount }} en attente</span>
            </h3>
            <div v-if="invitationsState === 'loading'"><v-skeleton-loader v-for="i in 2" :key="i" type="list-item-two-line" /></div>
            <EmptyState v-else-if="invitationsState === 'error'" :icon="mdiAlertCircleOutline" tone="error" title="Chargement impossible">
              <v-btn variant="tonal" @click="loadInvitations">Réessayer</v-btn>
            </EmptyState>
            <div v-else-if="!invitations.length" class="zk-empty">
              <v-icon :icon="mdiEmailFastOutline" size="28" />
              <span>Aucune invitation pour l'instant.</span>
            </div>
            <ul v-else class="zk-invitations">
              <li v-for="i in invitations" :key="i.id" :class="{ 'is-inactive': i.status !== 'PENDING' }">
                <span class="zk-initial">{{ initialOf(i.email) }}</span>
                <div class="flex-1-1 min-w-0">
                  <div class="font-weight-semibold text-truncate">{{ i.email }}</div>
                  <div class="text-caption zk-muted">
                    {{ i.role === 'admin' ? 'Administrateur' : 'Membre' }} · invité le {{ new Date(i.createdAt).toLocaleDateString('fr-FR') }}
                    <template v-if="i.status === 'PENDING'"> · expire le {{ new Date(i.expiresAt).toLocaleDateString('fr-FR') }}</template>
                  </div>
                  <div v-if="i.delivery === 'failed' && i.status === 'PENDING'" class="text-caption text-error d-flex align-center ga-1">
                    <v-icon :icon="mdiEmailAlertOutline" size="14" /> L'e-mail n'a pas pu être remis
                  </div>
                </div>
                <v-chip size="small" variant="tonal" :color="statusColor[i.status]">{{ statusLabel[i.status] }}</v-chip>
                <div class="zk-invitations__actions">
                  <v-btn v-if="i.status === 'PENDING' || i.status === 'EXPIRED'" size="small" variant="text" :loading="busyInvite === i.id" @click="resendInvite(i.id)">Renvoyer</v-btn>
                  <v-btn v-if="i.status === 'PENDING'" size="small" variant="text" color="error" :prepend-icon="mdiClose" :disabled="busyInvite === i.id" @click="revokeInvite(i.id)">Annuler</v-btn>
                </div>
              </li>
            </ul>
          </div>

          <div class="zk-panel zk-card zk-card__body">
            <h3 class="zk-list-title">
              Membres <span class="zk-count">{{ members.length }}</span>
            </h3>
            <div v-if="membersState === 'loading'"><v-skeleton-loader v-for="i in 3" :key="i" type="list-item-avatar-two-line" /></div>
            <EmptyState v-else-if="membersState === 'error'" :icon="mdiAlertCircleOutline" tone="error" title="Chargement impossible">
              <v-btn variant="tonal" @click="loadMembers">Réessayer</v-btn>
            </EmptyState>
            <ul v-else class="zk-members">
              <li v-for="m in members" :key="m.id">
                <UserAvatar :id="m.id" :name="m.displayName" :src="m.avatarUrl" :size="40" />
                <div class="flex-1-1 min-w-0">
                  <div class="font-weight-semibold text-truncate">
                    {{ m.displayName }} <span v-if="m.id === session.user.value?.id" class="zk-subtle font-weight-regular">(vous)</span>
                  </div>
                  <div class="text-caption zk-muted text-truncate">{{ m.email }}</div>
                </div>
                <v-btn v-if="session.canManage.value && m.role !== 'owner' && (m.role !== 'admin' || session.currentOrg.value?.role === 'owner')" size="small" variant="text" data-test="handover-open" @click="openHandover(m)">Reprendre l'agenda</v-btn>
                <v-chip size="small" :color="m.role === 'owner' ? 'secondary' : m.role === 'admin' ? 'primary' : undefined" variant="tonal">{{ roleLabel[m.role] }}</v-chip>
              </li>
            </ul>
            <v-dialog v-model="hv.open" max-width="520">
              <v-card>
                <v-card-title>Reprendre l'agenda de {{ hv.name }}</v-card-title>
                <v-card-text>
                  <p class="text-body-2 mb-3">Ses réunions à venir qui comptent des invités ou des salles sont confiées au nouvel organisateur ; celles sans invité ni salle sont annulées sans prévenir personne. Ses salles gérées, statuts et lieux de travail sont supprimés. Les réunions passées ne changent pas. {{ hv.name }} reste membre de l'organisation.</p>
                  <v-select v-model="hv.to" :items="members.filter(x => x.id !== hv.id)" item-title="displayName" item-value="id" label="Nouvel organisateur" data-test="handover-to" />
                  <v-alert v-if="hv.result" type="success" variant="tonal" density="compact" data-test="handover-result">{{ hv.result }}</v-alert>
                  <v-alert v-if="hv.error" type="error" variant="tonal" density="compact">{{ hv.error }}</v-alert>
                </v-card-text>
                <v-card-actions>
                  <v-spacer />
                  <v-btn variant="text" @click="hv.open = false">Fermer</v-btn>
                  <v-btn color="primary" variant="flat" :loading="hv.busy" :disabled="!hv.to || !!hv.result" data-test="handover-confirm" @click="runHandover">Reprendre</v-btn>
                </v-card-actions>
              </v-card>
            </v-dialog>
          </div>
        </section>
      </div>
    </div>

    <v-snackbar v-model="toast.show" :color="toast.color" :timeout="3500" location="bottom">{{ toast.text }}</v-snackbar>
    <NewOrgDialog v-model="newOrgDialog" />
  </div>
</template>

<style scoped lang="scss">
.zk-settings {
  max-width: 1120px;
  margin: 0 auto;
  padding: clamp(20px, 4vw, 40px) clamp(16px, 4vw, 40px) 96px;

  &__header { margin-bottom: 28px; }
  &__layout {
    display: grid;
    grid-template-columns: 240px minmax(0, 1fr);
    gap: 28px;
    align-items: start;
    @media (max-width: 959px) { grid-template-columns: minmax(0, 1fr); gap: 16px; }
  }
  &__nav {
    display: flex;
    flex-direction: column;
    gap: 4px;
    position: sticky;
    top: 88px;
    @media (max-width: 959px) {
      position: static;
      flex-direction: row;
      overflow-x: auto;
      padding: 4px;
      gap: 4px;
      background: rgba(var(--v-theme-on-surface), 0.05);
      border-radius: var(--zk-radius);
      scrollbar-width: none;
    }
  }
  &__tab {
    display: flex;
    align-items: center;
    gap: 12px;
    position: relative;
    padding: 11px 14px;
    border-radius: var(--zk-radius);
    font-size: 0.92rem;
    text-align: left;
    white-space: nowrap;
    color: rgba(var(--v-theme-on-surface), 0.72);
    transition: background-color 140ms var(--zk-ease), color 140ms var(--zk-ease);
    &:hover { background: rgba(var(--v-theme-on-surface), 0.05); color: rgb(var(--v-theme-on-surface)); }
    &.is-active {
      color: rgb(var(--v-theme-primary));
      background: rgba(var(--v-theme-primary), 0.11);
      font-weight: 600;
      @media (min-width: 960px) {
        &::before {
          content: '';
          position: absolute;
          left: -1px;
          top: 10px;
          bottom: 10px;
          width: 3px;
          border-radius: 3px;
          background: rgb(var(--v-theme-primary));
        }
      }
      @media (max-width: 959px) {
        background: rgb(var(--v-theme-surface));
        box-shadow: var(--zk-shadow-1);
      }
    }
  }
  &__form {
    display: grid;
    gap: 16px;
    max-width: 520px;
    &--2col {
      max-width: none;
      align-items: start; // un champ ne s'étire pas à la hauteur de son voisin (aide sous le fuseau horaire)
      grid-template-columns: repeat(2, minmax(0, 1fr));
      column-gap: 20px;
      @media (max-width: 719px) { grid-template-columns: minmax(0, 1fr); }
    }
  }
}

.zk-card {
  overflow: hidden;
  &__body { padding: clamp(20px, 3vw, 32px); }
}
.zk-card > .zk-card__body + .zk-card__body, .zk-hero + .zk-card__body { border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }

.zk-hero {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: clamp(20px, 3vw, 28px) clamp(20px, 3vw, 32px);
  background:
    radial-gradient(120% 140% at 0% 0%, rgba(var(--v-theme-primary), 0.14), transparent 60%),
    rgba(var(--v-theme-on-surface), 0.02);
  @media (max-width: 599px) { flex-wrap: wrap; }
  &__avatar { box-shadow: 0 0 0 4px rgb(var(--v-theme-surface)), var(--zk-shadow-2); border-radius: 50%; flex: none; }
  &__name { font-family: var(--zk-font-display); font-size: 1.3rem; font-weight: 650; letter-spacing: -0.02em; line-height: 1.25; }
}

.zk-photo {
  position: relative;
  flex: none;
  &__btn {
    position: absolute;
    right: -2px;
    bottom: -2px;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    color: #fff;
    background: rgb(var(--v-theme-primary));
    box-shadow: 0 0 0 3px rgb(var(--v-theme-surface)), var(--zk-shadow-1);
    transition: transform 140ms var(--zk-ease);
    &:hover:not(:disabled) { transform: scale(1.08); }
  }
}

.zk-head {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  margin-bottom: 24px;
  &__icon {
    flex: none;
    width: 40px;
    height: 40px;
    border-radius: var(--zk-radius);
    display: grid;
    place-items: center;
    color: rgb(var(--v-theme-primary));
    background: rgba(var(--v-theme-primary), 0.11);
    &--lg { width: 56px; height: 56px; border-radius: var(--zk-radius); }
  }
  &__title { font-size: 1.05rem; font-weight: 650; margin-bottom: 2px; display: flex; align-items: center; gap: 4px 8px; flex-wrap: wrap; }
}
.zk-list-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 1.05rem;
  font-weight: 650;
  margin-bottom: 16px;
}
.zk-count {
  font-family: var(--zk-font-body, inherit);
  font-size: 0.74rem;
  font-weight: 600;
  padding: 2px 9px;
  border-radius: var(--zk-radius);
  color: rgba(var(--v-theme-on-surface), 0.7);
  background: rgba(var(--v-theme-on-surface), 0.07);
  &--warn { color: rgb(var(--v-theme-warning)); background: rgba(var(--v-theme-warning), 0.14); }
}
.zk-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 14px;
  padding-top: 8px;
}
.zk-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 28px 16px;
  border: 1px dashed rgba(var(--v-theme-on-surface), 0.16);
  border-radius: var(--zk-radius);
  color: rgba(var(--v-theme-on-surface), 0.55);
  font-size: 0.875rem;
}

.zk-span { grid-column: 1 / -1; }

.zk-facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.zk-fact {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 16px clamp(20px, 3vw, 32px);
  strong { font-size: 1rem; font-weight: 650; }
  & + & { border-left: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
  @media (max-width: 599px) {
    & + & { border-left: 0; border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
  }
}
.zk-facts + .zk-card__body { border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }


// ---- Onglet Profil : cartes séparées (identité, repères, informations, agenda en lecture seule)
.zk-pf {
  display: flex;
  flex-direction: column;
  gap: 20px;
  &__hero {
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: center;
    gap: clamp(16px, 3vw, 28px);
    padding: clamp(20px, 3vw, 32px);
    background:
      radial-gradient(90% 160% at 100% 0%, rgba(var(--v-theme-primary), 0.16), transparent 60%),
      radial-gradient(60% 120% at 0% 100%, rgba(var(--v-theme-primary), 0.07), transparent 70%),
      rgb(var(--v-theme-surface));
    @media (max-width: 599px) { flex-direction: column; text-align: center; .zk-pf__mail, .d-flex { justify-content: center; } }
  }
  &__photo { position: relative; flex: none; }
  &__avatar { box-shadow: 0 0 0 5px rgb(var(--v-theme-surface)), var(--zk-shadow-2); border-radius: 50%; }
  &__name { font-family: var(--zk-font-display); font-size: clamp(1.4rem, 3vw, 1.75rem); font-weight: 700; letter-spacing: -0.02em; line-height: 1.2; }
  &__mail { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 6px; color: rgba(var(--v-theme-on-surface), 0.72); min-width: 0; }
  &__tip { margin: 10px 0 0; font-size: 0.78rem; color: rgba(var(--v-theme-on-surface), 0.55); }

  &__facts {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    @media (max-width: 719px) { grid-template-columns: minmax(0, 1fr); }
  }
  &__fact {
    display: flex;
    align-items: center;
    gap: 14px;
    min-width: 0;
    padding: 18px clamp(16px, 2.4vw, 26px);
    strong { display: block; font-size: 1.02rem; font-weight: 650; }
    & + & { border-left: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
    @media (max-width: 719px) { & + & { border-left: 0; border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); } }
  }
  &__ficon {
    flex: none;
    width: 44px;
    height: 44px;
    border-radius: var(--zk-radius);
    display: grid;
    place-items: center;
    color: rgb(var(--v-theme-primary));
    background: rgba(var(--v-theme-primary), 0.1);
  }
  &__org {
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    padding: 0;
    border-radius: 8px;
    cursor: pointer;
    text-align: left;
    &:hover { color: rgb(var(--v-theme-primary)); }
    &:focus-visible { outline: 2px solid rgb(var(--v-theme-primary)); outline-offset: 2px; }
  }

  &__card {
    padding: clamp(20px, 3vw, 32px);
    .zk-head { margin-bottom: 22px; }
  }
  &__save { grid-column: 1 / -1; padding-top: 0; }
  &__card--set .zk-set--flush { padding: 0; }

  &__link {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px 10px 16px;
    border-radius: var(--zk-radius);
    color: rgb(var(--v-theme-primary));
    background: rgba(var(--v-theme-primary), 0.08);
    border: 1px solid rgba(var(--v-theme-primary), 0.28);
    min-height: 52px;
    code { flex: 1; min-width: 0; font-size: 0.84rem; overflow-wrap: anywhere; line-height: 1.4; background: none; color: inherit; }
    &.is-masked code { color: rgba(var(--v-theme-on-surface), 0.62); font-family: inherit; }
    @media (max-width: 599px) { border-radius: var(--zk-radius); flex-wrap: wrap; }
  }
  &__hint {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin: 12px 0 0;
    font-size: 0.84rem;
    color: rgba(var(--v-theme-on-surface), 0.66);
    .v-icon { margin-top: 2px; flex: none; }
  }
}

.zk-feed {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 12px 14px; border-radius: var(--zk-radius);
  background: rgba(var(--v-theme-on-surface), 0.04);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  &__url { flex: 1 1 260px; min-width: 0; font-size: 0.8rem; overflow-wrap: anywhere; line-height: 1.5; }
}
.zk-fp {
  padding: 14px 16px;
  border-radius: var(--zk-radius);
  background: rgba(var(--v-theme-on-surface), 0.04);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  code { display: block; font-size: 0.82rem; line-height: 1.6; word-break: break-word; letter-spacing: 0.02em; }
}
// ---- Onglet Appareils et sécurité : mêmes cartes que le profil (repères, halo, pilules)
.zk-sec {
  display: flex; flex-direction: column; gap: 20px;
  &__facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); @media (max-width: 719px) { grid-template-columns: minmax(0, 1fr); } }
  &__fact {
    display: flex; align-items: center; gap: 14px; min-width: 0; padding: 18px clamp(16px, 2.4vw, 26px);
    strong { display: block; font-size: 1.02rem; font-weight: 650; }
    & + & { border-left: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
    @media (max-width: 719px) { & + & { border-left: 0; border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); } }
  }
  &__ficon {
    flex: none; width: 44px; height: 44px; border-radius: var(--zk-radius); display: grid; place-items: center;
    color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), 0.1);
    &.is-ok { color: rgb(var(--v-theme-success)); background: rgba(var(--v-theme-success), 0.12); }
    &.is-warn { color: rgb(var(--v-theme-warning)); background: rgba(var(--v-theme-warning), 0.14); }
  }
  &__card {
    background: radial-gradient(60% 40% at 100% 0%, rgba(var(--v-theme-primary), 0.08), transparent 70%), rgb(var(--v-theme-surface));
    .zk-head__title { font-size: 1.12rem; }
  }
  .zk-devices {
    border-top: 0; margin-top: 16px !important; padding: 0 clamp(20px, 3vw, 32px) clamp(20px, 3vw, 28px) !important; display: grid; gap: 10px;
    li, li:first-child, li:last-child {
      padding: 14px 16px !important; border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); border-radius: var(--zk-radius-lg);
      background: rgb(var(--v-theme-surface)); flex-wrap: wrap;
    }
    li + li { border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
    .is-current { box-shadow: none; border-color: rgba(var(--v-theme-success), 0.4); }
  }
  .zk-card__foot { background: rgba(var(--v-theme-primary), 0.04); }
  .zk-card__note { max-width: 380px; }
  .zk-devices li > .flex-1-1 { flex: 1 1 0 !important; min-width: 150px; }
  @media (max-width: 599px) {
    .zk-head:has(> .v-btn) { flex-wrap: wrap; > .flex-1-1 { flex: 1 1 0 !important; min-width: 150px; } > .v-btn { margin-left: 70px; } }
    .zk-devices li > .v-btn { margin-left: 56px; }
    .zk-devices__meta { flex-direction: column; span + span::before { content: none; } }
  }
  .zk-fp { border-radius: var(--zk-radius-lg); background: rgba(var(--v-theme-primary), 0.05); border-color: rgba(var(--v-theme-primary), 0.16); code { font-family: ui-monospace, monospace; } }
}

// ---- Onglet Agenda : cartes séparées, lignes « libellé à gauche, réglage à droite »
$line: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
.zk-ag {
  display: flex;
  flex-direction: column;
  gap: 20px;
  &__none {
    display: flex; align-items: center; justify-content: center; gap: 8px;
    margin: 0 clamp(20px, 3vw, 32px) clamp(20px, 3vw, 28px); padding: 22px 16px;
    border: 1px dashed rgba(var(--v-theme-on-surface), 0.18); border-radius: var(--zk-radius);
    font-size: 0.875rem; color: rgba(var(--v-theme-on-surface), 0.6);
  }
  // Repères en tête d'onglet (comme sur le profil)
  &__facts {
    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
    @media (max-width: 719px) { grid-template-columns: minmax(0, 1fr); }
  }
  &__fact {
    display: flex; align-items: center; gap: 14px; min-width: 0; padding: 18px clamp(16px, 2.4vw, 26px);
    strong { font-size: 1.02rem; font-weight: 650; }
    & + & { border-left: $line; }
    @media (max-width: 719px) { & + & { border-left: 0; border-top: $line; } }
  }
  &__ficon {
    flex: none; width: 44px; height: 44px; border-radius: var(--zk-radius); display: grid; place-items: center;
    color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), 0.1);
  }
  // Têtes de carte : léger halo de la couleur principale, comme la carte d'identité du profil
  > .zk-card > .zk-card__head {
    background: radial-gradient(70% 160% at 100% 0%, rgba(var(--v-theme-primary), 0.09), transparent 65%);
    .zk-head__title { font-size: 1.12rem; }
  }
  .v-btn { letter-spacing: 0; }
}
.zk-card__head {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: clamp(20px, 3vw, 28px) clamp(20px, 3vw, 32px) 20px;
  > div { flex: 1 1 200px; min-width: 0; }
  > .v-btn { margin-left: auto; }
  @media (max-width: 599px) { &:has(> .v-btn) { flex-wrap: wrap; > .v-btn { margin-left: 54px; } } }
}
.zk-set {
  display: grid;
  padding: 0 clamp(20px, 3vw, 32px) 8px;
  &__group {
    display: flex; align-items: center; gap: 12px;
    padding: 22px 0 8px;
    font-size: 0.72rem;
    font-weight: 650;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: rgb(var(--v-theme-primary));
    &::after { content: ''; flex: 1; height: 1px; background: rgba(var(--v-theme-primary), 0.18); }
    &:first-child { padding-top: 6px; }
  }
  &__row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(280px, 400px);
    align-items: center;
    gap: 8px 32px;
    padding: 16px 0;
    border-top: $line;
    @media (max-width: 719px) { grid-template-columns: minmax(0, 1fr); gap: 10px; }
    &--switch { grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
    &--day {
      padding: 10px 12px; margin: 0 -12px; border-top: 0; border-radius: var(--zk-radius);
      transition: background-color 140ms var(--zk-ease);
      &:hover { background: rgba(var(--v-theme-on-surface), 0.03); }
      &.is-today { background: rgba(var(--v-theme-primary), 0.07); .zk-day__name { color: rgb(var(--v-theme-primary)); } }
    }
  }
  &__group + &__row, &__row:first-child { border-top: 0; }
  &__label { font-size: 0.92rem; font-weight: 600; line-height: 1.35; }
  &__hint { font-size: 0.82rem; line-height: 1.4; color: rgba(var(--v-theme-on-surface), 0.62); margin-top: 2px; }
  &__pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
  &__inline { display: flex; gap: 10px; align-items: center; > :first-child { flex: 1 1 auto; min-width: 0; } > .v-btn { flex: none; } }
  &__alert { margin: 4px 0 16px; }
}
.zk-day { display: flex; align-items: baseline; gap: 10px; &__name { font-weight: 600; font-size: 0.92rem; min-width: 96px; } .zk-set__hint { margin: 0; } }

.zk-status-form {
  display: grid;
  grid-template-columns: minmax(150px, 1fr) minmax(190px, 1.2fr) minmax(190px, 1.2fr);
  gap: 12px;
  margin: 0 clamp(20px, 3vw, 32px) 18px;
  padding: 16px;
  border-radius: var(--zk-radius-lg);
  background: rgba(var(--v-theme-primary), 0.05);
  border: 1px solid rgba(var(--v-theme-primary), 0.14);
  align-items: center;
  &__msg { grid-column: 1 / 3; }
  .v-btn { justify-self: start; }
  @media (max-width: 719px) { grid-template-columns: minmax(0, 1fr); &__msg { grid-column: auto; } }
}
.zk-blocks {
  list-style: none;
  margin: 0;
  padding: 0 clamp(20px, 3vw, 32px) 12px;
  &__item {
    display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; padding: 10px 8px 10px 14px; margin-bottom: 8px; min-width: 0;
    border: $line; border-radius: var(--zk-radius); background: rgb(var(--v-theme-surface));
  }
  &__when { font-size: 0.875rem; }
  &__msg { font-size: 0.875rem; min-width: 0; max-width: 100%; }
}

.zk-usage {
  &__head { display: flex; align-items: center; gap: 14px; margin-bottom: 20px; .zk-head__title { margin: 0; font-size: 1.12rem; } }
  &__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
  &__item { display: grid; gap: 10px; padding: 14px 16px; border-radius: var(--zk-radius); background: rgba(var(--v-theme-on-surface), 0.03); border: $line; }
  &__num strong { font-size: 1.25rem; font-family: var(--zk-font-display); }
}

.zk-group {
  margin: 0 clamp(20px, 3vw, 32px) 12px;
  padding: 16px;
  border: $line;
  border-radius: var(--zk-radius-lg);
  transition: border-color 140ms var(--zk-ease), box-shadow 140ms var(--zk-ease);
  &:hover { border-color: rgba(var(--v-theme-primary), 0.3); box-shadow: var(--zk-shadow-1); }
  &:last-child { margin-bottom: clamp(20px, 3vw, 28px); }
  &__top { display: flex; align-items: flex-start; gap: 14px; flex-wrap: wrap; > .zk-group__info { flex: 1 1 200px; min-width: 0; } }
  &__badge {
    flex: none; width: 40px; height: 40px; border-radius: var(--zk-radius); display: grid; place-items: center;
    font-family: var(--zk-font-display); font-weight: 650; color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), 0.11);
  }
  &__actions { display: flex; flex-wrap: wrap; gap: 2px; margin-right: -8px; @media (max-width: 719px) { flex-basis: 100%; margin: 0 0 0 54px; } }
  &__meetings {
    list-style: none; margin: 14px 0 0 54px; padding: 4px 14px; border-radius: var(--zk-radius);
    background: rgba(var(--v-theme-on-surface), 0.035);
    @media (max-width: 719px) { margin-left: 0; }
    li { display: flex; flex-wrap: wrap; gap: 4px 14px; padding: 8px 0; & + li { border-top: $line; } &.is-cancelled { text-decoration: line-through; opacity: 0.6; } }
    .zk-tabular { min-width: 150px; }
  }
}


.zk-pwd {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
  align-items: start;
  @media (max-width: 719px) { grid-template-columns: minmax(0, 1fr); }
}
.zk-card__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 16px clamp(20px, 3vw, 32px);
  background: rgba(var(--v-theme-on-surface), 0.03);
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.zk-card__note {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  max-width: 460px;
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.45;
  color: rgba(var(--v-theme-on-surface), 0.62);
  .v-icon { margin-top: 1px; flex: none; }
}

.zk-devices__meta { display: flex; flex-wrap: wrap; column-gap: 12px; margin-top: 2px;
  span + span::before { content: '·'; margin-right: 12px; }
}

.zk-initial {
  flex: none;
  width: 38px;
  height: 38px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-weight: 650;
  color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.11);
}

.zk-invite--box {
  padding: 16px;
  border-radius: var(--zk-radius);
  background: rgba(var(--v-theme-on-surface), 0.03);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.zk-invite {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 180px auto;
  gap: 12px;
  align-items: start;
  @media (max-width: 599px) { grid-template-columns: minmax(0, 1fr); }
}

.zk-invitations {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px 0;
    border-top: 1px solid rgba(var(--v-theme-on-surface), 0.08);
    &:first-child { border-top: 0; padding-top: 0; }
    &:last-child { padding-bottom: 0; }
    &.is-inactive { opacity: 0.7; .zk-initial { color: inherit; background: rgba(var(--v-theme-on-surface), 0.07); } }
    @media (max-width: 599px) { flex-wrap: wrap; }
  }
  &__actions { display: flex; gap: 4px; }
}

.zk-devices, .zk-members {
  list-style: none;
  padding: 0;
  margin: 0;
  li {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px 0;
    & + li { border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
    &:first-child { padding-top: 0; }
    &:last-child { padding-bottom: 0; }
  }
}
.zk-devices {
  margin-top: 20px !important;
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  li, li:first-child, li:last-child { padding: 16px clamp(20px, 3vw, 32px) !important; transition: background-color 140ms var(--zk-ease); }
  li:not(.is-current):hover { background: rgba(var(--v-theme-on-surface), 0.03); }
}
.zk-devices__item.is-current {
  background: linear-gradient(90deg, rgba(var(--v-theme-success), 0.09), rgba(var(--v-theme-success), 0.02));
  box-shadow: inset 3px 0 0 rgb(var(--v-theme-success));
  .zk-devices__icon { background: rgba(var(--v-theme-success), 0.16); color: rgb(var(--v-theme-success)); }
}
.zk-card__body--tight { padding-bottom: 0; }
.zk-devices__icon {
  flex: none;
  width: 42px;
  height: 42px;
  border-radius: var(--zk-radius);
  display: grid;
  place-items: center;
  background: rgba(var(--v-theme-on-surface), 0.06);
}
.zk-members li { margin: 0 -12px; padding-left: 12px !important; padding-right: 12px !important; border-radius: var(--zk-radius); transition: background-color 140ms var(--zk-ease);
  &:hover { background: rgba(var(--v-theme-on-surface), 0.04); }
  & + li { border-top: 0 !important; }
}
.min-w-0 { min-width: 0; }

.zk-wp { display: grid; grid-template-columns: minmax(220px, 1fr) minmax(240px, 1.1fr); gap: 20px; align-items: start; margin-top: 14px; @media (max-width: 759px) { grid-template-columns: 1fr; } }
.zk-wp__preview {
  position: relative; isolation: isolate; overflow: hidden; min-height: 220px; padding: 18px 14px; display: flex; flex-direction: column; justify-content: flex-end; gap: 8px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); border-radius: var(--zk-radius); background: rgb(var(--v-theme-background));
}
.zk-wp__bubble { max-width: 78%; padding: 7px 12px; font-size: 0.86rem; border-radius: var(--zk-radius); box-shadow: 0 1px 1px rgba(0, 0, 0, 0.12); }
.zk-wp__bubble--in { align-self: flex-start; background: rgb(var(--v-theme-surface)); }
.zk-wp__bubble--out { align-self: flex-end; background: rgb(var(--v-theme-primary)); color: rgb(var(--v-theme-on-primary)); }
.zk-wp__tints { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 8px; }
.zk-wp__tint {
  width: 34px; height: 34px; border-radius: var(--zk-radius); cursor: pointer; border: 2px solid transparent;
  box-shadow: 0 0 0 1px rgba(var(--v-border-color), 0.28); transition: transform 120ms;
  &:hover { transform: scale(1.08); }
  &:focus-visible { outline: 2px solid rgb(var(--v-theme-primary)); outline-offset: 3px; }
  &.is-on { border-color: rgb(var(--v-theme-surface)); box-shadow: 0 0 0 2px rgb(var(--v-theme-primary)); }
}
</style>
