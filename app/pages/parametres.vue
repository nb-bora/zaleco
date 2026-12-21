<script setup lang="ts">
import {
  mdiAccountOutline, mdiShieldLockOutline, mdiDomain, mdiLaptop, mdiCellphone, mdiLogout,
  mdiAccountPlusOutline, mdiAlertCircleOutline, mdiCheck, mdiPlus, mdiCheckDecagram, mdiEyeOutline, mdiEyeOffOutline,
  mdiEmailFastOutline, mdiSend, mdiClose, mdiEmailAlertOutline, mdiInformationOutline, mdiCameraOutline, mdiTrashCanOutline,
  mdiCalendarSyncOutline, mdiLinkVariantPlus, mdiContentCopy, mdiCalendarClock, mdiMapMarkerOutline, mdiCogOutline,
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
  return [...new Set([...all, DEFAULT_TIMEZONE, 'UTC'])].sort()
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
    loadSessions()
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
  if (t === 'securite') loadSessions()
  if (t === 'organisation') { loadMembers(); loadInvitations() }
}, { immediate: true })
watch(() => session.currentOrg.value?.id, () => { if (tab.value === 'organisation') { feedback.value = null; loadMembers(); loadInvitations() } })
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
        <section v-if="tab === 'agenda'" class="zk-panel" data-test="agenda-panel">
          <div v-if="!cal" class="zk-card zk-card__body"><v-progress-linear indeterminate /></div>
          <template v-else>
            <div class="zk-card zk-card__body mb-4">
              <div class="zk-head">
                <span class="zk-head__icon"><v-icon :icon="mdiCalendarClock" size="20" /></span>
                <div>
                  <h2 class="zk-head__title">Mes préférences d'agenda</h2>
                  <p class="zk-muted text-body-2 mb-0">Elles s'appliquent à votre compte dans l'organisation « {{ session.currentOrg.value?.name }} ». « Comme l'organisation » suit son réglage.</p>
                </div>
              </div>
              <v-select :model-value="cal.me.own.margin ?? FOLLOW" :items="[{ value: FOLLOW, title: `Comme l'organisation (${BUFFER_LABEL[cal.margin]})` }, ...optionList(BUFFER_LABEL)]" label="Marge entre les réunions" hint="Proposée à la planification, pour les réunions de 30 minutes ou plus." persistent-hint class="mb-3" :disabled="calBusy" @update:model-value="v => savePref({ margin: v === FOLLOW ? null : v })" />
              <v-select :model-value="cal.me.own.autoAdd ?? FOLLOW" :items="[{ value: FOLLOW, title: `Comme l'organisation (${AUTO_ADD_LABEL[cal.autoAddDefault]})` }, ...optionList(AUTO_ADD_LABEL).filter(o => !cal!.autoAddLocked || o.value !== 'all')]" label="Invitations dans mon agenda en lecture seule" :hint="cal.autoAddLocked ? 'Votre organisation impose de répondre avant qu\'une invitation apparaisse.' : 'Concerne le lien d\'abonnement (Google Agenda, Outlook…).'" persistent-hint class="mb-3" :disabled="calBusy" @update:model-value="v => savePref({ autoAdd: v === FOLLOW ? null : v })" />
              <v-select :model-value="cal.me.own.shareLevel ?? FOLLOW" :items="[{ value: FOLLOW, title: `Comme l'organisation (${SHARE_LABEL[cal.shareDefault]})` }, ...optionList(SHARE_LABEL)]" label="Partage de mon agenda avec les autres membres" hint="Les administrateurs voient toujours tout." persistent-hint class="mb-3" :disabled="calBusy" @update:model-value="v => savePref({ shareLevel: v === FOLLOW ? null : v })" />
              <v-switch :model-value="cal.me.timeInsights" :disabled="calBusy || !cal.timeInsights" color="primary" density="compact" hide-details label="Afficher mon temps passé en réunion" :messages="cal.timeInsights ? undefined : 'Désactivé par votre organisation.'" @update:model-value="v => savePref({ timeInsights: !!v })" />
            </div>

            <div v-if="cal.workingLocation" class="zk-card zk-card__body mb-4" data-test="my-working-location">
              <div class="zk-head">
                <span class="zk-head__icon"><v-icon :icon="mdiMapMarkerOutline" size="20" /></span>
                <div>
                  <h2 class="zk-head__title">Où je travaille</h2>
                  <p class="zk-muted text-body-2 mb-0">Vos 7 prochains jours. Les salles du bâtiment où vous êtes sont suggérées aux organisateurs de réunions.</p>
                </div>
              </div>
              <div v-for="r in wlRows" :key="r.day" class="d-flex flex-wrap ga-3 align-center mb-2" data-test="wl-row">
                <span class="text-body-2" style="min-width: 150px; text-transform: capitalize">{{ dayLabel(r.day) }}</span>
                <v-select :model-value="r.kind ?? NONE" :items="[{ value: NONE, title: 'Non renseigné' }, ...optionList(WORK_KIND_LABEL)]" density="compact" hide-details style="max-width: 200px" aria-label="Lieu de travail" @update:model-value="v => setWl(r.day, v === NONE ? null : v, r.buildingId)" />
                <v-select v-if="r.kind === 'office'" :model-value="r.buildingId ?? NONE" :items="[{ value: NONE, title: 'Bâtiment non précisé' }, ...wlBuildings.map(b => ({ value: b.id, title: b.name ?? b.code }))]" density="compact" hide-details style="max-width: 220px" aria-label="Bâtiment" @update:model-value="v => setWl(r.day, 'office', v === NONE ? null : v)" />
              </div>
            </div>

            <div class="zk-card zk-card__body mb-4" data-test="my-status">
              <div class="zk-head">
                <span class="zk-head__icon"><v-icon :icon="mdiCalendarClock" size="20" /></span>
                <div>
                  <h2 class="zk-head__title">Mes statuts</h2>
                  <p class="zk-muted text-body-2 mb-0">Absent du bureau ou temps de concentration : ces périodes vous rendent occupé pour les organisateurs de réunions.</p>
                </div>
              </div>
              <div class="d-flex flex-wrap ga-3 align-start mb-2">
                <v-select v-model="blockDraft.kind" :items="optionList(STATUS_LABEL)" label="Statut" density="compact" hide-details style="max-width: 220px" data-test="block-kind" />
                <v-text-field v-model="blockDraft.start" type="datetime-local" label="Début" density="compact" hide-details style="max-width: 220px" data-test="block-start" />
                <v-text-field v-model="blockDraft.end" type="datetime-local" label="Fin" density="compact" hide-details style="max-width: 220px" data-test="block-end" />
                <v-text-field v-model="blockDraft.message" label="Message (facultatif)" maxlength="200" density="compact" hide-details style="max-width: 260px" />
                <v-btn color="primary" variant="tonal" :loading="blockBusy" :disabled="!blockDraft.start || !blockDraft.end" data-test="block-add" @click="addBlock">Programmer</v-btn>
              </div>
              <ul v-if="blocks.length" class="pa-0 mt-3" style="list-style: none">
                <li v-for="b in blocks" :key="b.id" class="d-flex align-center ga-2 mb-1" data-test="block-row">
                  <v-chip size="small" label>{{ STATUS_LABEL[b.kind] }}</v-chip>
                  <span class="text-body-2">{{ fmtBlock(b.startsAt) }} → {{ fmtBlock(b.endsAt) }}<template v-if="b.message"> · {{ b.message }}</template></span>
                  <v-btn :icon="mdiClose" size="x-small" variant="text" aria-label="Supprimer ce statut" @click="removeBlock(b.id)" />
                </li>
              </ul>
              <p v-else class="zk-muted text-body-2 mt-2 mb-0">Aucun statut programmé.</p>
            </div>

            <p v-if="usage" class="zk-muted text-body-2 mb-4" data-test="usage">Votre usage sur {{ usage.windowHours }} h : {{ usage.events.used }} / {{ usage.events.limit }} réunions créées, {{ usage.invitations.used }} / {{ usage.invitations.limit }} invitations.</p>
            <div class="zk-card zk-card__body mb-4" data-test="groups">
              <div class="zk-head">
                <span class="zk-head__icon"><v-icon :icon="mdiDomain" size="20" /></span>
                <div class="flex-1-1">
                  <h2 class="zk-head__title">Agendas de groupe</h2>
                  <p class="zk-muted text-body-2 mb-0">Un agenda partagé par une équipe ou un projet : rattachez-y des réunions à la planification.</p>
                </div>
                <v-btn color="primary" variant="tonal" :prepend-icon="mdiPlus" data-test="group-new" @click="newGroup">Nouveau</v-btn>
              </div>
              <p v-if="!groups.length" class="zk-muted text-body-2 mb-0">Aucun agenda de groupe.</p>
              <div v-for="g in groups" :key="g.id" class="mb-3" data-test="group-row">
                <div class="d-flex flex-wrap align-center ga-2">
                  <strong>{{ g.name }}</strong>
                  <v-chip size="x-small" label>{{ GROUP_VIS[g.visibility] }}</v-chip>
                  <span class="zk-muted text-body-2">{{ g.memberCount }} membre{{ g.memberCount > 1 ? 's' : '' }} · {{ g.timezone }}</span>
                  <v-spacer />
                  <v-btn size="small" variant="text" data-test="group-open" @click="toggleGroup(g)">{{ gOpen === g.id ? 'Masquer' : 'Voir l\'agenda' }}</v-btn>
                  <v-btn v-if="g.canManage" size="small" variant="text" @click="editGroup(g)">Modifier</v-btn>
                  <v-btn v-if="g.canManage" size="small" variant="text" color="error" @click="removeGroup(g)">Supprimer</v-btn>
                </div>
                <p v-if="g.description" class="zk-muted text-body-2 mb-1">{{ g.description }}</p>
                <ul v-if="gOpen === g.id" class="pa-0 mt-1" style="list-style: none" data-test="group-meetings">
                  <li v-for="m in gMeetings" :key="m.id" class="text-body-2" :style="m.cancelled ? 'text-decoration: line-through; opacity: .6' : ''">{{ fmtBlock(m.scheduledAt) }} · {{ m.title }} ({{ m.durationMin }} min) — {{ m.organizer }}</li>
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

            <div v-if="session.canManage.value" class="zk-card zk-card__body" data-test="org-agenda">
              <div class="zk-head">
                <span class="zk-head__icon"><v-icon :icon="mdiDomain" size="20" /></span>
                <div>
                  <h2 class="zk-head__title">Agenda de l'organisation</h2>
                  <p class="zk-muted text-body-2 mb-0">Réglages par défaut pour tous les membres. Chacun peut surcharger la marge, l'ajout des invitations et le partage.</p>
                </div>
              </div>
              <v-select :model-value="cal.defaultDurationMin" :items="DURATION_CHOICES.map(d => ({ value: d, title: `${d} minutes` }))" label="Durée par défaut d'une réunion" class="mb-3" :disabled="calBusy" @update:model-value="v => saveOrgCal({ defaultDurationMin: v })" />
              <v-select :model-value="cal.margin" :items="optionList(BUFFER_LABEL)" label="Marge par défaut" hint="Commencer plus tard ou finir plus tôt, pour les réunions de 30 minutes ou plus : le temps de passer à la suivante." persistent-hint class="mb-3" :disabled="calBusy" @update:model-value="v => saveOrgCal({ margin: v })" />
              <v-select :model-value="cal.autoAddDefault" :items="optionList(AUTO_ADD_LABEL)" label="Invitations dans l'agenda en lecture seule : par défaut" class="mb-1" :disabled="calBusy || cal.autoAddLocked" @update:model-value="v => saveOrgCal({ autoAddDefault: v })" />
              <v-switch :model-value="cal.autoAddLocked" color="primary" density="compact" hide-details label="Imposer à tous de répondre avant l'ajout d'une invitation" class="mb-3" :disabled="calBusy" @update:model-value="v => saveOrgCal({ autoAddLocked: !!v })" />
              <v-select :model-value="cal.shareDefault" :items="optionList(SHARE_LABEL)" label="Partage de l'agenda : par défaut" class="mb-3" :disabled="calBusy" @update:model-value="v => saveOrgCal({ shareDefault: v })" />
              <v-switch :model-value="cal.timeInsights" color="primary" density="compact" hide-details label="Permettre à chacun de voir son temps passé en réunion" class="mb-3" :disabled="calBusy" @update:model-value="v => saveOrgCal({ timeInsights: !!v })" />
              <p class="text-subtitle-2 mb-1">Lieu de travail</p>
              <v-switch :model-value="cal.workingLocation" color="primary" density="compact" hide-details label="Permettre à chacun d'indiquer où il travaille" class="mb-2" data-test="wl-switch" :disabled="calBusy" @update:model-value="v => saveOrgCal({ workingLocation: !!v })" />
              <template v-if="cal.workingLocation">
                <v-select :model-value="cal.wlBanner" :items="optionList(WL_BANNER_LABEL)" label="Rappel quotidien : jusqu'à quand" class="mb-3" :disabled="calBusy" @update:model-value="v => saveOrgCal({ wlBanner: v })" />
                <v-text-field v-if="cal.wlBanner === 'repeat'" :model-value="cal.wlRepeatDays" type="number" min="1" max="180" label="Revenir après (jours)" hint="De 1 à 180 jours après la fermeture du rappel." persistent-hint class="mb-3" :disabled="calBusy" @change="(e: Event) => saveOrgCal({ wlRepeatDays: Number((e.target as HTMLInputElement).value) })" />
                <v-text-field v-model="bannerDraft" label="Texte du rappel" placeholder="Où travaillez-vous aujourd'hui ?" maxlength="100" counter class="mb-2" />
                <v-btn variant="tonal" class="mb-4" :loading="calBusy" :disabled="(bannerDraft.trim() || null) === cal.wlBannerText" @click="saveOrgCal({ wlBannerText: bannerDraft.trim() || null })">Enregistrer le texte</v-btn>
              </template>
              <p class="text-subtitle-2 mb-1">Archivage</p>
              <v-text-field v-model="archiveDraft" type="email" label="Adresse d'archivage" placeholder="archives@exemple.com" hint="Chaque création, modification ou annulation de réunion y est envoyée avec son invitation (.ics). Laissez vide pour désactiver." persistent-hint data-test="archive-email" />
              <v-alert type="warning" variant="tonal" density="compact" class="text-body-2 my-3">Cette adresse reçoit le titre, la description, l'horaire, l'organisateur et les invités de toutes les réunions planifiées. Choisissez une boîte sûre.</v-alert>
              <v-btn color="primary" variant="tonal" :loading="calBusy" :disabled="(archiveDraft.trim() || null) === cal.archiveEmail" data-test="save-archive" @click="saveOrgCal({ archiveEmail: archiveDraft.trim() || null })">Enregistrer l'adresse</v-btn>
            </div>
          </template>
        </section>

        <section v-if="tab === 'profil'" class="zk-panel zk-card">
          <div class="zk-hero">
            <div class="zk-photo">
              <UserAvatar :id="session.user.value?.id" :name="displayName || '?'" :src="session.user.value?.avatarUrl" :size="88" class="zk-hero__avatar" />
              <button type="button" class="zk-photo__btn" :disabled="photoBusy" aria-label="Changer la photo de profil" @click="photoInput?.click()">
                <v-progress-circular v-if="photoBusy" indeterminate size="18" width="2" />
                <v-icon v-else :icon="mdiCameraOutline" size="18" />
              </button>
              <input ref="photoInput" type="file" accept="image/jpeg,image/png,image/webp" hidden @change="onPhotoPicked">
            </div>
            <div class="min-w-0 flex-1-1">
              <div class="zk-hero__name text-truncate">{{ displayName || '—' }}</div>
              <div class="text-body-2 zk-muted d-flex align-center ga-1 flex-wrap">
                <span class="text-truncate">{{ session.user.value?.email }}</span>
                <v-chip v-if="session.user.value?.emailVerified" size="x-small" color="success" variant="tonal" :prepend-icon="mdiCheckDecagram">Vérifiée</v-chip>
              </div>
              <div class="d-flex ga-2 mt-3 flex-wrap">
                <v-btn size="small" variant="tonal" :prepend-icon="mdiCameraOutline" :loading="photoBusy" @click="photoInput?.click()">{{ session.user.value?.avatarUrl ? 'Changer la photo' : 'Ajouter une photo' }}</v-btn>
                <v-btn v-if="session.user.value?.avatarUrl" size="small" variant="text" color="error" :prepend-icon="mdiTrashCanOutline" :disabled="photoBusy" @click="removePhoto">Supprimer</v-btn>
              </div>
            </div>
          </div>
          <div class="zk-facts">
            <div class="zk-fact">
              <span class="zk-eyebrow">Adresse e-mail</span>
              <strong :class="session.user.value?.emailVerified ? 'text-success' : 'text-warning'">{{ session.user.value?.emailVerified ? 'Vérifiée' : 'Non vérifiée' }}</strong>
            </div>
            <div class="zk-fact">
              <span class="zk-eyebrow">Espace actuel</span>
              <strong class="text-truncate">{{ session.currentOrg.value?.name ?? '—' }}</strong>
            </div>
            <div class="zk-fact">
              <span class="zk-eyebrow">Votre rôle</span>
              <strong>{{ roleLabel[session.currentOrg.value?.role ?? 'member'] }}</strong>
            </div>
          </div>
          <div class="zk-card__body">
            <div class="zk-head">
              <span class="zk-head__icon"><v-icon :icon="mdiAccountOutline" size="20" /></span>
              <div>
                <h2 class="zk-head__title">Informations personnelles</h2>
                <p class="zk-muted text-body-2 mb-0">Votre nom est visible par les membres de vos organisations.</p>
              </div>
            </div>
            <v-form class="zk-settings__form zk-settings__form--2col" @submit.prevent="saveProfile">
              <v-text-field v-model="displayName" label="Nom complet" maxlength="80" />
              <v-autocomplete
                v-model="timezone" :items="tzItems" label="Fuseau horaire" item-title="title" item-value="value"
                hint="Les réunions et les e-mails vous sont présentés à cette heure locale." persistent-hint
              />
              <v-text-field :model-value="session.user.value?.email" label="Adresse e-mail" disabled hint="La modification de l'adresse n'est pas encore disponible." persistent-hint />
              <div class="zk-actions zk-span">
                <span v-if="profileDirty" class="text-caption zk-muted">Modifications non enregistrées</span>
                <v-btn color="primary" type="submit" :loading="savingProfile" :disabled="!profileDirty">Enregistrer</v-btn>
              </div>
            </v-form>
          </div>
        </section>

        <!-- SÉCURITÉ -->
        <div v-if="tab === 'profil'" class="zk-panel zk-card zk-card__body">
          <div class="zk-head">
            <span class="zk-head__icon"><v-icon :icon="mdiCalendarSyncOutline" size="20" /></span>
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
          <div v-if="feedUrl" class="zk-feed mb-3">
            <code class="zk-feed__url">{{ feedUrl }}</code>
            <v-btn variant="tonal" size="small" :prepend-icon="mdiContentCopy" @click="copyFeed">Copier</v-btn>
          </div>
          <p class="text-body-2 zk-muted mb-3">
            {{ feedActive ? 'Un lien d\'abonnement est actif.' : 'Aucun lien d\'abonnement.' }}
            Dans Google Agenda : « Autres agendas » › « À partir de l'URL ».
          </p>
          <div class="d-flex flex-wrap ga-2">
            <v-btn variant="tonal" color="primary" :loading="feedBusy" :prepend-icon="mdiLinkVariantPlus" @click="createFeed">{{ feedActive ? 'Renouveler le lien' : 'Créer le lien' }}</v-btn>
            <v-btn v-if="feedActive" variant="text" color="error" :disabled="feedBusy" @click="revokeFeed">Révoquer</v-btn>
          </div>
        </div>

        <section v-else-if="tab === 'securite'" class="zk-sec">
          <div class="zk-overview">
            <div class="zk-overview__tile" :class="session.user.value?.emailVerified ? 'is-ok' : 'is-warn'">
              <span class="zk-overview__icon"><v-icon :icon="mdiCheckDecagram" size="22" /></span>
              <div><div class="zk-eyebrow">E-mail</div><strong>{{ session.user.value?.emailVerified ? 'Adresse vérifiée' : 'Non vérifiée' }}</strong></div>
            </div>
            <div class="zk-overview__tile">
              <span class="zk-overview__icon"><v-icon :icon="mdiLaptop" size="22" /></span>
              <div><div class="zk-eyebrow">Appareils</div><strong>{{ sessionsState === 'ready' ? `${sessions.length} connecté${sessions.length > 1 ? 's' : ''}` : '—' }}</strong></div>
            </div>
            <div class="zk-overview__tile">
              <span class="zk-overview__icon"><v-icon :icon="mdiShieldLockOutline" size="22" /></span>
              <div><div class="zk-eyebrow">Connexion</div><strong>Mot de passe</strong></div>
            </div>
          </div>

          <!-- Mot de passe -->
          <div class="zk-panel zk-card">
            <form novalidate @submit.prevent="changePassword">
              <div class="zk-card__body">
                <div class="zk-head">
                  <span class="zk-head__icon"><v-icon :icon="mdiShieldLockOutline" size="20" /></span>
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
                <v-btn color="primary" type="submit" :loading="pwd.busy">Modifier le mot de passe</v-btn>
              </div>
            </form>
          </div>

          <!-- Appareils -->
          <div class="zk-panel zk-card">
            <div class="zk-card__body zk-card__body--tight">
              <div class="zk-head mb-0">
                <span class="zk-head__icon"><v-icon :icon="mdiCellphone" size="20" /></span>
                <div class="flex-1-1 min-w-0">
                  <h2 class="zk-head__title">Appareils connectés <span v-if="sessionsState === 'ready'" class="zk-count">{{ sessions.length }}</span></h2>
                  <p class="zk-muted text-body-2 mb-0">Déconnectez un appareil perdu ou inconnu : l'effet est immédiat.</p>
                </div>
                <v-btn v-if="otherSessions.length" class="flex-none" size="small" variant="tonal" color="error" :loading="revokingOthers" @click="revokeOthers">Déconnecter les autres</v-btn>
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
                    <v-chip v-if="s.current" size="x-small" color="success" variant="flat" :prepend-icon="mdiCheck">Cet appareil</v-chip>
                  </div>
                  <div class="zk-devices__meta text-caption zk-muted">
                    <span>Activité {{ formatListDate(s.lastSeenAt) }}</span>
                    <span v-if="s.ip">IP {{ s.ip }}</span>
                    <span>Connecté le {{ new Date(s.createdAt).toLocaleDateString('fr-FR') }}</span>
                  </div>
                </div>
                <v-btn
                  :variant="s.current ? 'text' : 'outlined'" :color="s.current ? undefined : 'error'" size="small" :prepend-icon="mdiLogout"
                  :loading="revoking === s.id" @click="revoke(s)"
                >
                  {{ s.current ? 'Se déconnecter' : 'Déconnecter' }}
                </v-btn>
              </li>
            </ul>
          </div>

          <!-- Chiffrement de bout en bout -->
          <div class="zk-panel zk-card zk-card__body">
            <div class="zk-head">
              <span class="zk-head__icon"><v-icon :icon="mdiShieldLockOutline" size="20" /></span>
              <div>
                <h2 class="zk-head__title">Chiffrement de bout en bout</h2>
                <p class="zk-muted text-body-2 mb-0">
                  Les discussions directes chiffrées ne sont lisibles que sur les appareils des deux personnes. Les clés sont stockées dans ce navigateur :
                  si vous videz ses données ou changez d'appareil, l'historique chiffré n'est pas récupérable (pas de sauvegarde pour l'instant).
                </p>
              </div>
            </div>
            <div v-if="e2ee.state.value === 'ready' && e2ee.fingerprint.value" class="zk-fp">
              <div class="zk-eyebrow mb-1">Empreinte de cet appareil</div>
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
      border-radius: 14px;
      scrollbar-width: none;
    }
  }
  &__tab {
    display: flex;
    align-items: center;
    gap: 12px;
    position: relative;
    padding: 11px 14px;
    border-radius: 12px;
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
    border-radius: 12px;
    display: grid;
    place-items: center;
    color: rgb(var(--v-theme-primary));
    background: rgba(var(--v-theme-primary), 0.11);
    &--lg { width: 56px; height: 56px; border-radius: 16px; }
  }
  &__title { font-size: 1.05rem; font-weight: 650; margin-bottom: 2px; display: flex; align-items: center; gap: 8px; }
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
  border-radius: 999px;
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
.zk-sec { display: flex; flex-direction: column; gap: 20px; }

.zk-overview {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  @media (max-width: 719px) { grid-template-columns: minmax(0, 1fr); }
  &__tile {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 16px 18px;
    border-radius: var(--zk-radius-lg);
    background: rgb(var(--v-theme-surface));
    border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
    box-shadow: var(--zk-shadow-1);
    strong { font-size: 0.98rem; font-weight: 650; }
    &.is-ok .zk-overview__icon { color: rgb(var(--v-theme-success)); background: rgba(var(--v-theme-success), 0.12); }
    &.is-warn .zk-overview__icon { color: rgb(var(--v-theme-warning)); background: rgba(var(--v-theme-warning), 0.14); }
  }
  &__icon {
    flex: none;
    width: 42px;
    height: 42px;
    border-radius: 12px;
    display: grid;
    place-items: center;
    color: rgb(var(--v-theme-primary));
    background: rgba(var(--v-theme-primary), 0.1);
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
  border-radius: 12px;
  display: grid;
  place-items: center;
  background: rgba(var(--v-theme-on-surface), 0.06);
}
.zk-members li { margin: 0 -12px; padding-left: 12px !important; padding-right: 12px !important; border-radius: var(--zk-radius); transition: background-color 140ms var(--zk-ease);
  &:hover { background: rgba(var(--v-theme-on-surface), 0.04); }
  & + li { border-top: 0 !important; }
}
.min-w-0 { min-width: 0; }
</style>
