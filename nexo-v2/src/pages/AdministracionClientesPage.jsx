import EmptyState from '../components/ui/EmptyState.jsx'
import { ActionButton } from '../components/ui/ActionButton.jsx'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { IconDownload, IconKey, IconRefresh, IconSettings, IconX } from '@tabler/icons-react'
import { api } from '../services/api.js'
import { isValidRut } from '../services/rut.js'
import { useAuth } from '../services/auth.jsx'
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx'
import { useConfirmation } from '../services/useConfirmation.js'
import UploadIntentReview from '../components/admin/UploadIntentReview.jsx'
import '../styles/admin-clients.css'

const STATUS = { pending: 'Pendiente de aprobación', active: 'Activa', suspended: 'Suspendida', deleted: 'Eliminada' }
const HEALTH = { verde: 'Operación estable', amarillo: 'Requiere revisión', rojo: 'Acceso restringido' }
const TICKETS = { abierto: 'Abierto', en_progreso: 'En progreso', esperando_cliente: 'Esperando cliente', resuelto: 'Resuelto', cerrado: 'Cerrado' }
const date = value => value ? String(value).slice(0, 10) : ''
const number = value => new Intl.NumberFormat('es-CL').format(Number(value || 0))
const dateTime = value => value ? new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : 'Sin registros'
const ERASURE_REASONS = { solicitud_cliente: 'Solicitud del cliente', cuenta_prueba: 'Cuenta de prueba', alta_incorrecta: 'Alta incorrecta', termino_servicio: 'Término de servicio' }
const pendingFiles = value => Number.isInteger(value) && value >= 0 ? value : null
const cleanupComplete = result => result?.cleanupPending === false && pendingFiles(result.filesPending) === 0
const pendingDescription = count => pendingFiles(count) === null ? 'Cantidad de archivos por confirmar' : `${number(count)} ${count === 1 ? 'archivo pendiente' : 'archivos pendientes'}`
const uncertainControlMessage = 'No fue posible confirmar el resultado para esta empresa. No repitas la operación; cierra esta ficha y contacta a soporte. Este bloqueo solo dura mientras esta pantalla permanezca abierta: salir o recargar no confirma el resultado.'
const tenantCreationRequestKey = () => `tenant-create:${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
const emptyNewCompany = { companyName: '', rut: '', phone: '', adminName: '', email: '', planCode: 'FREE', packageQuantities: {} }
const currentPublishedPlans = catalog => {
  const newest = new Map()
  for (const plan of catalog?.plans || []) {
    if (plan.state !== 'PUBLISHED' || plan.active === false) continue
    const previous = newest.get(plan.code)
    if (!previous || Number(plan.version || 0) > Number(previous.version || 0)) newest.set(plan.code, plan)
  }
  return [...newest.values()].sort((left, right) => Number(left.displayOrder || 0) - Number(right.displayOrder || 0))
}
const currentPublishedPackages = catalog => {
  const newest = new Map()
  for (const item of catalog?.packages || []) {
    if (item.state !== 'PUBLISHED' || item.active === false) continue
    const previous = newest.get(item.code)
    if (!previous || Number(item.version || 0) > Number(previous.version || 0)) newest.set(item.code, item)
  }
  return [...newest.values()].sort((left, right) => Number(left.displayOrder || 0) - Number(right.displayOrder || 0))
}

function controlForm(data) {
  const profile = data.profile || {}; const defaults = data.planDefaults?.[profile.plan_code || 'esencial'] || {}
  return {
    planCode: profile.plan_code || 'esencial', monthlyPriceClp: profile.monthly_price_clp ?? 0, setupPriceClp: profile.setup_price_clp ?? 0,
    includedUsers: profile.included_users ?? defaults.users ?? 3, includedWorkers: profile.included_workers ?? defaults.workers ?? 30,
    storageLimitMb: profile.storage_limit_mb ?? defaults.storage ?? 1024, enabledModules: profile.enabled_modules || [], paymentStatus: profile.payment_status || 'cortesia',
    renewalDate: date(profile.renewal_date), discountPercent: profile.discount_percent ?? 0, billingContact: profile.billing_contact || '', accountOwner: profile.account_owner || '',
    lifecycleStatus: profile.lifecycle_status || 'activo', suspensionReason: profile.suspension_reason || '', graceUntil: date(profile.grace_until), readOnlyUntil: date(profile.read_only_until),
    offboardingAt: date(profile.offboarding_at), onboardingStep: profile.onboarding_step || 1, onboardingCompleted: Boolean(profile.onboarding_completed), notes: profile.notes || '',
  }
}

export default function AdministracionClientesPage() {
  const { session } = useAuth()
  const confirmation = useConfirmation()
  const [tenants, setTenants] = useState([]); const [message, setMessage] = useState(''); const [loading, setLoading] = useState(true)
  const [changing, setChanging] = useState(''); const [deleting, setDeleting] = useState(''); const [resetting, setResetting] = useState('')
  const [selected, setSelected] = useState(null); const [control, setControl] = useState(null); const [form, setForm] = useState(null); const [controlTenantId, setControlTenantId] = useState(null)
  const [loadingControl, setLoadingControl] = useState(false); const [saving, setSaving] = useState(false); const [ticketBusy, setTicketBusy] = useState(false); const [exporting, setExporting] = useState(false); const [controlMessage, setControlMessage] = useState('')
  const [ticket, setTicket] = useState({ subject: '', description: '', severity: 'media', owner: '', dueAt: '' })
  const [tenantToErase, setTenantToErase] = useState(null); const [erasureConfirmation, setErasureConfirmation] = useState(''); const [erasureReason, setErasureReason] = useState(''); const [erasing, setErasing] = useState('')
  const [cleanups, setCleanups] = useState([]); const [cleanupsLoading, setCleanupsLoading] = useState(true); const [cleanupError, setCleanupError] = useState(''); const [cleanupMessage, setCleanupMessage] = useState('')
  const [tenantLoadError, setTenantLoadError] = useState(''); const [retryingCleanup, setRetryingCleanup] = useState('')
  const [subscriptionCatalog, setSubscriptionCatalog] = useState(null); const [newCompany, setNewCompany] = useState(emptyNewCompany)
  const [companyFieldErrors, setCompanyFieldErrors] = useState({})
  const [creatingCompany, setCreatingCompany] = useState(false); const [newCompanyError, setNewCompanyError] = useState(''); const [createdCompany, setCreatedCompany] = useState(null)
  const [erasureError, setErasureError] = useState(''); const [erasureUncertain, setErasureUncertain] = useState(false); const [erasureFieldError, setErasureFieldError] = useState(false)
  const erasureRunning = useRef(false); const cleanupRunning = useRef(false); const loadSequence = useRef(0); const tenantListSequence = useRef(0); const tenantCreationRequest = useRef(null); const erasureDialogRef = useRef(null); const erasureConfirmationRef = useRef(null); const cleanupHeadingRef = useRef(null)
  const controlSequence = useRef(0); const activeControlTenant = useRef(null); const savingByTenant = useRef(new Map()); const ticketByTenant = useRef(new Map()); const uncertainByTenant = useRef(new Set())
  const isNexoAdmin = session?.user?.role === 'domian_admin'

  const load = async ({ preserveMessage = false } = {}) => {
    if (!isNexoAdmin) return { tenants: null, cleanups: null }
    const sequence = ++loadSequence.current, tenantListVersion = ++tenantListSequence.current
    setLoading(true); setCleanupsLoading(true); setTenantLoadError(''); setCleanupError('')
    if (!preserveMessage) { setMessage(''); setCleanupMessage('') }
    const [tenantResult, cleanupResult, catalogResult] = await Promise.allSettled([api.get('/tenants'), api.get('/tenants/erasure-cleanups'), api.get('/subscriptions/admin/catalog')])
    const snapshot = { tenants: tenantResult.status === 'fulfilled' && Array.isArray(tenantResult.value) ? tenantResult.value : null, cleanups: cleanupResult.status === 'fulfilled' && Array.isArray(cleanupResult.value) ? cleanupResult.value : null, catalog: catalogResult.status === 'fulfilled' ? catalogResult.value : null }
    if (sequence === loadSequence.current) {
      if (tenantListVersion === tenantListSequence.current) {
        if (snapshot.tenants) setTenants(current => tenantListVersion === tenantListSequence.current ? snapshot.tenants : current)
        else setTenantLoadError(current => tenantListVersion === tenantListSequence.current ? 'No fue posible actualizar las empresas. Reintenta la actualización para confirmar su estado.' : current)
      }
      if (snapshot.cleanups) setCleanups(snapshot.cleanups)
      else setCleanupError('No fue posible actualizar las limpiezas pendientes. El último listado puede estar desactualizado. Reintenta la actualización.')
      if (snapshot.catalog) setSubscriptionCatalog(snapshot.catalog)
      else setNewCompanyError('No fue posible cargar el catálogo vigente. Reintenta antes de crear una empresa.')
      setLoading(false); setCleanupsLoading(false)
    }
    return snapshot
  }
  useEffect(() => {
    if (isNexoAdmin) load()
    else {
      setLoading(false); loadSequence.current++; tenantListSequence.current++; controlSequence.current++; activeControlTenant.current = null
      setSelected(null); setControl(null); setForm(null); setControlTenantId(null); setControlMessage(''); setLoadingControl(false); setSaving(false); setTicketBusy(false); setExporting(false)
      setTicket({ subject: '', description: '', severity: 'media', owner: '', dueAt: '' })
    }
  }, [isNexoAdmin])
  useEffect(() => () => { loadSequence.current++; tenantListSequence.current++; controlSequence.current++; activeControlTenant.current = null }, [])
  useEffect(() => {
    if (!tenantToErase) return undefined
    const opener = document.activeElement, dialog = erasureDialogRef.current
    dialog?.querySelector('select')?.focus()
    const keydown = event => {
      if (event.key === 'Escape') { event.preventDefault(); if (!erasureRunning.current) setTenantToErase(null); return }
      if (event.key !== 'Tab' || !dialog) return
      const controls = [...dialog.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled])')]
      if (!controls.length) { event.preventDefault(); return }
      if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1).focus() }
      else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus() }
    }
    document.addEventListener('keydown', keydown)
    return () => { document.removeEventListener('keydown', keydown); if (opener?.isConnected) opener.focus(); else cleanupHeadingRef.current?.focus() }
  }, [tenantToErase])
  const setValue = (key, value) => setForm(current => ({ ...current, [key]: value }))
  const setNewCompanyValue = (key, value) => {
    setNewCompany(current => ({ ...current, [key]: value }))
    setCompanyFieldErrors(current => ({ ...current, [key]: '' }))
  }
  const validateCompanyField = (key, value, control) => {
    const text = String(value || '').trim()
    if (!text) return 'Este campo es obligatorio.'
    if (key === 'rut' && (text.length > 20 || !/^[0-9kK.\s-]+$/.test(text) || !isValidRut(text))) return 'Ingresa un RUT de empresa válido.'
    if ((key === 'companyName' || key === 'adminName') && text.length < 3) return 'Ingresa al menos 3 caracteres.'
    if (key === 'email' && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) || control?.validity.typeMismatch)) return 'Ingresa un correo válido.'
    return ''
  }
  const validateCompanyOnBlur = (key, event) => {
    const error = validateCompanyField(key, event.currentTarget.value, event.currentTarget)
    setCompanyFieldErrors(current => ({ ...current, [key]: error }))
  }
  const createCompany = event => {
    event.preventDefault(); if (creatingCompany) return
    setNewCompanyError('')
    const form = event.currentTarget
    const fields = ['companyName', 'rut', 'adminName', 'email', 'phone', 'planCode']
    const errors = Object.fromEntries(fields.map(key => [key, validateCompanyField(key, newCompany[key], form.querySelector(`#new-company-${key}`))]))
    setCompanyFieldErrors(errors)
    const firstInvalid = fields.find(key => errors[key])
    if (firstInvalid) { form.querySelector(`#new-company-${firstInvalid}`)?.focus(); return }
    const plans = currentPublishedPlans(subscriptionCatalog), selectedPlan = plans.find(plan => plan.code === newCompany.planCode)
    if (!selectedPlan) { setNewCompanyError('Selecciona un plan vigente antes de crear la empresa.'); return }
    const selectedPackages = []
    if (selectedPlan.code === 'PUERTO_OCTAY') for (const item of currentPublishedPackages(subscriptionCatalog)) {
      const control = form.querySelector(`#new-company-package-${item.code}`)
      const raw = newCompany.packageQuantities?.[item.code]
      // noValidate suppresses native popups, not the number control constraints.
      if (control && !control.validity.valid) { setNewCompanyError('Revisa las cantidades de paquetes seleccionadas.'); control.focus(); return }
      if (raw === undefined || raw === '') continue
      const quantity = Number(raw)
      if (!Number.isInteger(quantity) || quantity < 0 || quantity > Number(item.maxQuantity || 0)) { setNewCompanyError('Revisa las cantidades de paquetes seleccionadas.'); control?.focus(); return }
      if (quantity > 0) selectedPackages.push({ code: item.code, quantity, versionId: item.versionId })
    }
    const paid = selectedPlan.code !== 'FREE'
    const preparedPayload = {
      companyName: newCompany.companyName.trim(), rut: newCompany.rut.trim(), phone: newCompany.phone.trim(),
      adminName: newCompany.adminName.trim(), email: newCompany.email.trim(),
      initialPlan: paid ? { planCode: selectedPlan.code, versionId: selectedPlan.versionId, packages: selectedPackages } : { planCode: 'FREE' }
    }
    // The confirmation dialog restores focus to the active control when closed.
    // A form submitted with Enter may still have focus on an input.
    const submitter = event.nativeEvent.submitter || form.querySelector('button[type="submit"]')
    submitter?.focus()
    confirmation.ask({
      title: paid ? 'Crear empresa pendiente de contratación' : `Crear empresa ${selectedPlan.name}`,
      description: paid ? 'Se creará la empresa con ' + selectedPlan.name + '. Quedará pendiente: no tendrá acceso ni recibirá invitación hasta que la contratación sea revisada, documentada, programada y ejecutada.' : `Se creará la empresa con ${selectedPlan.name} durante ${selectedPlan.trialMonths || 6} meses gratis. Al finalizar el alta se mostrará la credencial temporal sólo para que la entregues por un canal seguro.`,
      confirmLabel: paid ? 'Crear empresa pendiente' : `Crear empresa ${selectedPlan.name}`,
      onConfirm: async () => {
        setCreatingCompany(true); setNewCompanyError(''); setCreatedCompany(null); setMessage('')
        const payload = { ...preparedPayload, idempotencyKey: tenantCreationRequest.current || (tenantCreationRequest.current = tenantCreationRequestKey()) }
        try {
          const result = await api.post('/tenants', payload, { feedback: false })
          setCreatedCompany(result); setNewCompany(emptyNewCompany); setCompanyFieldErrors({}); tenantCreationRequest.current = null
          if (result?.idempotentReplay) {
            setMessage(result.accessRecoveryRequired
              ? 'La empresa ya se había creado en un intento anterior. Por seguridad no se vuelve a mostrar la credencial temporal: usa Restablecer acceso si debes entregarle un nuevo acceso al administrador.'
              : 'La empresa ya se había creado en un intento anterior. Recuperamos su resultado sin duplicar la contratación inicial.')
          } else setMessage(paid ? 'Empresa creada como pendiente. La contratación inicial quedó registrada para revisión comercial, cotización, documentos, programación y ejecución.' : `Empresa ${selectedPlan.name} creada y disponible para iniciar su configuración.`)
          await load({ preserveMessage: true })
        } catch (error) { setNewCompanyError(error.message || 'No fue posible crear la empresa. Ningún acceso ni contratación fue activado.') }
        finally { setCreatingCompany(false) }
      }
    })
  }

  const changeStatus = async (tenant, status) => {
    const action = status === 'active' ? 'activar' : status === 'pending' ? 'retomar la contratación de' : 'suspender'
    setChanging(tenant.id); setMessage('')
    try { const updated = await api.patch(`/tenants/${tenant.id}`, { status }); setTenants(current => current.map(item => item.id === tenant.id ? { ...item, ...updated } : item)); const emailMessage = status === 'active' && updated.approvalEmail ? (updated.approvalEmail.delivered ? ' Se notificó al administrador por correo.' : ' La cuenta fue activada, pero el correo no se pudo enviar. Revisa la configuración SMTP.') : ''; setMessage(status === 'pending' ? `La empresa ${tenant.company_name} volvió a pendiente. Continúa su contratación en Planes y suscripciones.` : `La cuenta de ${tenant.company_name} fue actualizada.${emailMessage}`) }
    catch (error) { throw new Error(error.message || `No fue posible ${action} la empresa.`) } finally { setChanging('') }
  }
  const resetAdminAccess = async tenant => {
    setResetting(tenant.id); setMessage('')
    try { const result = await api.post(`/tenants/${tenant.id}/reset-admin-password`, {}); setMessage(result?.temporaryPassword ? `Acceso restablecido. Contraseña temporal: ${result.temporaryPassword}` : 'Acceso restablecido.') }
    catch (error) { throw new Error(error.message || 'No fue posible restablecer el acceso.') } finally { setResetting('') }
  }
  const deleteTenant = async tenant => {
    setDeleting(tenant.id); setMessage('')
    try { const updated = await api.delete(`/tenants/${tenant.id}`); setTenants(current => current.map(item => item.id === tenant.id ? { ...item, ...updated } : item)); setMessage(`El cliente ${tenant.company_name} fue eliminado.`) }
    catch (error) { throw new Error(error.message || 'No fue posible eliminar el cliente.') } finally { setDeleting('') }
  }
  const openErasure = tenant => { if (erasureRunning.current) return; setTenantToErase(tenant); setErasureConfirmation(''); setErasureReason(''); setErasureError(''); setErasureFieldError(false); setErasureUncertain(false); setMessage(''); setCleanupMessage('') }
  const reconcileErasure = async tenant => {
    const snapshot = await load({ preserveMessage: true })
    if (snapshot.tenants && !snapshot.tenants.some(item => item.id === tenant.id)) {
      setTenantToErase(null)
      setMessage('La actualización confirmó que la cuenta ya no está registrada. Revisa el listado de limpiezas pendientes para comprobar el estado de sus archivos.')
    } else if (snapshot.tenants && snapshot.cleanups) {
      setErasureUncertain(false)
      setErasureError('La cuenta sigue registrada. No se confirmó la eliminación; revisa los datos y vuelve a intentar si corresponde.')
    } else setErasureError('No pudimos confirmar el resultado de la eliminación. Actualiza las empresas y las limpiezas antes de volver a enviar la solicitud.')
  }
  const checkErasure = async () => {
    if (!tenantToErase || erasureRunning.current) return
    erasureRunning.current = true; setErasing(tenantToErase.id)
    try { await reconcileErasure(tenantToErase) } finally { erasureRunning.current = false; setErasing('') }
  }
  const eraseTenant = async event => {
    event.preventDefault()
    if (!tenantToErase || erasureRunning.current || erasureUncertain) return
    const tenant = tenantToErase
    erasureRunning.current = true; setErasing(tenant.id); setMessage(''); setErasureError(''); setErasureFieldError(false)
    try {
      const result = await api.delete(`/tenants/${tenant.id}/data`, { body: { confirmation: erasureConfirmation, reasonCode: erasureReason }, feedback: false })
      if (result?.erased !== true) throw new Error('Resultado de eliminación no confirmado')
      setTenants(current => current.filter(item => item.id !== tenant.id)); setTenantToErase(null)
      if (cleanupComplete(result)) setMessage('La cuenta, sus datos y sus archivos fueron eliminados definitivamente.')
      else {
        if (result.erasureId) setCleanups(current => [{ erasureId: result.erasureId, deletedAt: null, reasonCode: erasureReason, filesPending: pendingFiles(result.filesPending), lastError: null }, ...current.filter(item => item.erasureId !== result.erasureId)])
        setMessage('La cuenta y sus datos fueron eliminados. La limpieza de archivos sigue pendiente; puedes continuarla desde Limpiezas de archivos pendientes.')
      }
      await load({ preserveMessage: true })
    } catch (error) {
      if (!error.status || error.status >= 500 || error.status === 404) {
        setErasureUncertain(true)
        setErasureError('No pudimos confirmar el resultado de la eliminación. Estamos actualizando las empresas y las limpiezas pendientes.')
        await reconcileErasure(tenant)
      } else {
        setErasureError(error.code === 'TENANT_ERASURE_CONFIRMATION_REQUIRED' ? 'Revisa el motivo y escribe la confirmación exactamente como se muestra.' : error.message || 'No fue posible eliminar la cuenta. Revisa la confirmación e inténtalo nuevamente.')
        if (error.code === 'TENANT_ERASURE_CONFIRMATION_REQUIRED') { setErasureFieldError(true); requestAnimationFrame(() => erasureConfirmationRef.current?.focus()) }
      }
    } finally { erasureRunning.current = false; setErasing('') }
  }
  const retryCleanup = async cleanup => {
    if (cleanupRunning.current || !isNexoAdmin) return
    cleanupRunning.current = true; setRetryingCleanup(cleanup.erasureId); setCleanupError(''); setCleanupMessage('')
    try {
      const result = await api.post(`/tenants/erasure-cleanup/${encodeURIComponent(cleanup.erasureId)}`, {}, { feedback: false })
      if (cleanupComplete(result)) {
        setCleanups(current => current.filter(item => item.erasureId !== cleanup.erasureId))
        setCleanupMessage('La limpieza de archivos se completó para la referencia seleccionada.')
      } else {
        setCleanups(current => current.map(item => item.erasureId === cleanup.erasureId ? { ...item, filesPending: pendingFiles(result.filesPending) } : item))
        setCleanupMessage(`La limpieza sigue pendiente. ${pendingDescription(result.filesPending)}. Puedes volver a intentarlo.`)
      }
    } catch {
      await load({ preserveMessage: true })
      setCleanupError('No pudimos confirmar que la limpieza se haya completado. Se solicitó actualizar el listado; revisa su estado antes de volver a intentar.')
    } finally { cleanupRunning.current = false; setRetryingCleanup('') }
  }
  const isCurrentControl = (tenantId, sequence) => activeControlTenant.current === tenantId && controlSequence.current === sequence
  const isSafeCurrentControl = (tenantId, sequence) => isCurrentControl(tenantId, sequence) && !uncertainByTenant.current.has(tenantId)
  const quarantineControl = tenantId => {
    uncertainByTenant.current.add(tenantId)
    setControlTenantId(current => activeControlTenant.current === tenantId ? null : current)
    setControlMessage(current => activeControlTenant.current === tenantId ? uncertainControlMessage : current)
    setLoadingControl(current => activeControlTenant.current === tenantId ? false : current)
  }
  const refreshTenantList = () => {
    // Keep the existing list available and refresh only its own endpoint.
    const version = ++tenantListSequence.current
    void api.get('/tenants').then(rows => {
      if (version !== tenantListSequence.current) return
      if (!Array.isArray(rows)) throw new Error('INVALID_TENANT_LIST')
      setTenants(current => version === tenantListSequence.current ? rows : current)
      setTenantLoadError(current => version === tenantListSequence.current ? '' : current)
    }).catch(() => {
      setTenantLoadError(current => version === tenantListSequence.current ? 'No fue posible actualizar el listado de empresas. Inténtalo nuevamente.' : current)
    })
  }
  const beginTenantOperation = (pending, tenantId) => {
    let complete
    const promise = new Promise(resolve => { complete = resolve })
    const operation = { promise, complete }; pending.set(tenantId, operation); return operation
  }
  const finishTenantOperation = (pending, tenantId, operation) => {
    if (pending.get(tenantId) === operation) pending.delete(tenantId)
    operation.complete()
  }
  const closeControl = () => {
    controlSequence.current++; activeControlTenant.current = null
    setSelected(null); setControl(null); setForm(null); setControlTenantId(null); setControlMessage(''); setLoadingControl(false); setSaving(false); setTicketBusy(false); setExporting(false)
    setTicket({ subject: '', description: '', severity: 'media', owner: '', dueAt: '' })
  }
  const openControl = async tenant => {
    const sequence = ++controlSequence.current; const tenantId = tenant.id
    activeControlTenant.current = tenantId
    setSelected(tenant); setControl(null); setForm(null); setControlTenantId(null); setControlMessage(''); setLoadingControl(true); setSaving(false); setTicketBusy(false); setExporting(false)
    setTicket({ subject: '', description: '', severity: 'media', owner: '', dueAt: '' })
    try {
      if (uncertainByTenant.current.has(tenantId)) { setControlMessage(uncertainControlMessage); return }
      const pending = [savingByTenant.current.get(tenantId)?.promise, ticketByTenant.current.get(tenantId)?.promise].filter(Boolean)
      if (pending.length) {
        setControlMessage('Hay una operación anterior en curso. No la repitas. Si tarda, puedes cerrar esta ficha y contactar a soporte.')
        await Promise.all(pending)
        if (isCurrentControl(tenantId, sequence)) setControlMessage(uncertainByTenant.current.has(tenantId) ? uncertainControlMessage : '')
      }
      if (!isCurrentControl(tenantId, sequence)) return
      if (uncertainByTenant.current.has(tenantId)) return
      const data = await api.get(`/tenants/${tenantId}/control`)
      if (!isCurrentControl(tenantId, sequence)) return
      if (data?.tenant?.id !== tenantId || !data.profile || typeof data.profile !== 'object' || Array.isArray(data.profile) || !data.usage || !data.planDefaults || !Array.isArray(data.tickets) || (Object.keys(data.profile).length > 0 && data.profile.tenant_id !== tenantId) || data.tickets.some(item => item?.tenant_id !== tenantId)) throw new Error('No fue posible verificar la empresa de esta información. Actualiza e inténtalo nuevamente.')
      setControl(current => isCurrentControl(tenantId, sequence) ? data : current)
      setForm(current => isCurrentControl(tenantId, sequence) ? controlForm(data) : current)
      setControlTenantId(current => isCurrentControl(tenantId, sequence) ? tenantId : current)
    } catch (error) { setControlMessage(current => isCurrentControl(tenantId, sequence) ? (error.message || 'No fue posible cargar la administración de la empresa.') : current) }
    finally { setLoadingControl(current => isCurrentControl(tenantId, sequence) ? false : current) }
  }
  const saveControl = async event => {
    event.preventDefault(); if (!selected || !form || controlTenantId !== selected.id || activeControlTenant.current !== selected.id || savingByTenant.current.has(selected.id) || uncertainByTenant.current.has(selected.id)) return
    const tenantId = selected.id, sequence = controlSequence.current
    const operation = beginTenantOperation(savingByTenant.current, tenantId)
    setSaving(true); setControlMessage('')
    try {
      const profile = await api.put(`/tenants/${tenantId}/control`, form, { feedback: false })
      if (profile?.tenant_id !== tenantId) throw new Error('No fue posible confirmar el resultado para esta empresa.')
      if (!isSafeCurrentControl(tenantId, sequence)) return
      setControl(current => isSafeCurrentControl(tenantId, sequence) && current ? { ...current, profile } : current)
      setForm(current => isSafeCurrentControl(tenantId, sequence) ? controlForm({ ...control, profile }) : current)
      setControlMessage(current => isSafeCurrentControl(tenantId, sequence) ? 'Administración comercial y operativa guardada.' : current)
      refreshTenantList()
    } catch { quarantineControl(tenantId) }
    finally { finishTenantOperation(savingByTenant.current, tenantId, operation); setSaving(current => activeControlTenant.current === tenantId ? false : current) }
  }
  const createTicket = async event => {
    event.preventDefault(); if (!selected || controlTenantId !== selected.id || activeControlTenant.current !== selected.id || ticket.subject.trim().length < 3 || ticketByTenant.current.has(selected.id) || uncertainByTenant.current.has(selected.id)) return
    const tenantId = selected.id, sequence = controlSequence.current
    const operation = beginTenantOperation(ticketByTenant.current, tenantId); setTicketBusy(true)
    try { const created = await api.post(`/tenants/${tenantId}/tickets`, ticket, { feedback: false }); if (created?.tenant_id !== tenantId) throw new Error('No fue posible confirmar la solicitud para esta empresa.'); if (!isSafeCurrentControl(tenantId, sequence)) return; setControl(current => isSafeCurrentControl(tenantId, sequence) && current ? { ...current, tickets: [created, ...(current.tickets || [])] } : current); setTicket(current => isSafeCurrentControl(tenantId, sequence) ? { subject: '', description: '', severity: 'media', owner: '', dueAt: '' } : current); setControlMessage(current => isSafeCurrentControl(tenantId, sequence) ? 'Solicitud de soporte registrada.' : current); refreshTenantList() }
    catch { quarantineControl(tenantId) }
    finally { finishTenantOperation(ticketByTenant.current, tenantId, operation); setTicketBusy(current => activeControlTenant.current === tenantId ? false : current) }
  }
  const updateTicket = async (id, status) => {
    if (!selected || controlTenantId !== selected.id || activeControlTenant.current !== selected.id || ticketByTenant.current.has(selected.id) || uncertainByTenant.current.has(selected.id)) return
    const tenantId = selected.id, sequence = controlSequence.current
    const operation = beginTenantOperation(ticketByTenant.current, tenantId); setTicketBusy(true)
    try { const updated = await api.patch(`/tenants/${tenantId}/tickets/${id}`, { status }, { feedback: false }); if (updated?.tenant_id !== tenantId) throw new Error('No fue posible confirmar el estado de la solicitud.'); if (!isSafeCurrentControl(tenantId, sequence)) return; setControl(current => isSafeCurrentControl(tenantId, sequence) && current ? { ...current, tickets: current.tickets.map(item => item.id === id ? updated : item) } : current); refreshTenantList() }
    catch { quarantineControl(tenantId) }
    finally { finishTenantOperation(ticketByTenant.current, tenantId, operation); setTicketBusy(current => activeControlTenant.current === tenantId ? false : current) }
  }
  const downloadBackup = async () => {
    if (!selected || controlTenantId !== selected.id || activeControlTenant.current !== selected.id || uncertainByTenant.current.has(selected.id)) return
    const tenantId = selected.id, sequence = controlSequence.current, companyName = selected.company_name
    setExporting(true); setControlMessage('')
    try { const backup = await api.post(`/tenants/${tenantId}/export-backup`, {}, { feedback: false }); if (!isSafeCurrentControl(tenantId, sequence)) return; if (backup?.tenant?.id !== tenantId) throw new Error('No fue posible verificar que el respaldo corresponda a esta empresa.'); const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = `respaldo-${companyName.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.json`; link.click(); URL.revokeObjectURL(url); setControlMessage(current => isSafeCurrentControl(tenantId, sequence) ? 'Respaldo descargado y registrado en la bitácora.' : current) }
    catch (error) { setControlMessage(current => isSafeCurrentControl(tenantId, sequence) ? (error.message || 'No fue posible generar el respaldo.') : current) }
    finally { setExporting(current => isCurrentControl(tenantId, sequence) ? false : current) }
  }

  if (!isNexoAdmin) return <section className="nk-module-page nk-admin-clients-page"><header className="nk-module-header"><div><h1>Administración de clientes</h1><p>Este módulo está disponible únicamente para Administración Nexo Klar.</p></div></header></section>
  const visible = tenants.filter(tenant => !tenant.is_domian_admin)
  const selectablePlans = currentPublishedPlans(subscriptionCatalog)
  const selectablePackages = currentPublishedPackages(subscriptionCatalog)
  const selectedInitialPlan = selectablePlans.find(plan => plan.code === newCompany.planCode)
  return <section className="nk-module-page nk-admin-clients-page">
    <header className="nk-module-header"><div><h1>Administración de clientes</h1><p>Gestiona cuentas, planes, adopción, soporte y continuidad de cada empresa.</p></div><ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary" onClick={() => load()} disabled={loading || Boolean(erasing) || Boolean(retryingCleanup)}><IconRefresh size={16} />{loading ? 'Actualizando…' : 'Actualizar'}</ActionButton></header>
    {message && <p className="nk-form-message" role="status">{message}</p>}
    {tenantLoadError && <p className="nk-field-error" role="alert">{tenantLoadError}</p>}
    <section className="nk-module-card nk-admin-clients-card" aria-labelledby="new-company-title">
      <header className="nk-admin-clients-card-head"><div><h2 id="new-company-title">Crear empresa y seleccionar plan inicial</h2><p>El plan gratuito queda disponible para configurar. Un plan pagado crea una contratación inicial pendiente: no habilita acceso ni envía una invitación hasta que Comercial y Operaciones la revisen, documenten, programen y ejecuten.</p></div></header>
      <form className="nk-admin-control-form" onSubmit={createCompany} noValidate>
        <div className="nk-form-grid">
          <label><span id="new-company-companyName-label">Razón social (obligatorio)</span><input id="new-company-companyName" aria-labelledby="new-company-companyName-label" className="nk-input" type="text" value={newCompany.companyName} onChange={event => setNewCompanyValue('companyName', event.target.value)} onBlur={event => validateCompanyOnBlur('companyName', event)} autoComplete="organization" disabled={creatingCompany} required aria-invalid={companyFieldErrors.companyName ? 'true' : undefined} aria-describedby={companyFieldErrors.companyName ? 'new-company-companyName-error' : undefined} /><span id="new-company-companyName-error" className="nk-field-error nk-company-field-error" aria-hidden={!companyFieldErrors.companyName}>{companyFieldErrors.companyName || ''}</span></label>
          <label><span id="new-company-rut-label">RUT de empresa (obligatorio)</span><input id="new-company-rut" aria-labelledby="new-company-rut-label" className="nk-input" type="text" value={newCompany.rut} onChange={event => setNewCompanyValue('rut', event.target.value)} onBlur={event => validateCompanyOnBlur('rut', event)} autoComplete="off" disabled={creatingCompany} required aria-invalid={companyFieldErrors.rut ? 'true' : undefined} aria-describedby={companyFieldErrors.rut ? 'new-company-rut-error' : undefined} /><span id="new-company-rut-error" className="nk-field-error nk-company-field-error" aria-hidden={!companyFieldErrors.rut}>{companyFieldErrors.rut || ''}</span></label>
          <label><span id="new-company-adminName-label">Nombre del administrador (obligatorio)</span><input id="new-company-adminName" aria-labelledby="new-company-adminName-label" className="nk-input" type="text" value={newCompany.adminName} onChange={event => setNewCompanyValue('adminName', event.target.value)} onBlur={event => validateCompanyOnBlur('adminName', event)} autoComplete="name" disabled={creatingCompany} required aria-invalid={companyFieldErrors.adminName ? 'true' : undefined} aria-describedby={companyFieldErrors.adminName ? 'new-company-adminName-error' : undefined} /><span id="new-company-adminName-error" className="nk-field-error nk-company-field-error" aria-hidden={!companyFieldErrors.adminName}>{companyFieldErrors.adminName || ''}</span></label>
          <label><span id="new-company-email-label">Correo del administrador (obligatorio)</span><input id="new-company-email" aria-labelledby="new-company-email-label" className="nk-input" type="email" value={newCompany.email} onChange={event => setNewCompanyValue('email', event.target.value)} onBlur={event => validateCompanyOnBlur('email', event)} autoComplete="email" disabled={creatingCompany} required aria-invalid={companyFieldErrors.email ? 'true' : undefined} aria-describedby={companyFieldErrors.email ? 'new-company-email-error' : undefined} /><span id="new-company-email-error" className="nk-field-error nk-company-field-error" aria-hidden={!companyFieldErrors.email}>{companyFieldErrors.email || ''}</span></label>
          <label><span id="new-company-phone-label">Teléfono (obligatorio)</span><input id="new-company-phone" aria-labelledby="new-company-phone-label" className="nk-input" type="text" value={newCompany.phone} onChange={event => setNewCompanyValue('phone', event.target.value)} onBlur={event => validateCompanyOnBlur('phone', event)} autoComplete="tel" disabled={creatingCompany} required aria-invalid={companyFieldErrors.phone ? 'true' : undefined} aria-describedby={companyFieldErrors.phone ? 'new-company-phone-error' : undefined} /><span id="new-company-phone-error" className="nk-field-error nk-company-field-error" aria-hidden={!companyFieldErrors.phone}>{companyFieldErrors.phone || ''}</span></label>
          <label><span id="new-company-planCode-label">Plan inicial (obligatorio)</span><select id="new-company-planCode" aria-labelledby="new-company-planCode-label" className="nk-input" value={newCompany.planCode} onChange={event => { setNewCompanyValue('planCode', event.target.value); setNewCompany(current => ({ ...current, packageQuantities: {} })) }} disabled={creatingCompany || !selectablePlans.length} required aria-invalid={companyFieldErrors.planCode ? 'true' : undefined} aria-describedby={companyFieldErrors.planCode ? 'new-company-planCode-error' : undefined}>{selectablePlans.map(plan => <option key={plan.versionId} value={plan.code}>{plan.name} · {plan.code === 'FREE' ? '6 meses sin costo' : 'contratación comercial'}</option>)}</select><span id="new-company-planCode-error" className="nk-field-error nk-company-field-error" aria-hidden={!companyFieldErrors.planCode}>{companyFieldErrors.planCode || ''}</span></label>{selectedInitialPlan?.code === 'PUERTO_OCTAY' && selectablePackages.map(item => <label key={item.versionId}><span>{item.name} (opcional, máximo {item.maxQuantity})</span><input id={`new-company-package-${item.code}`} className="nk-input" type="number" min="0" max={item.maxQuantity} step="1" placeholder="0" value={newCompany.packageQuantities?.[item.code] ?? ''} onChange={event => setNewCompany(current => ({ ...current, packageQuantities: { ...current.packageQuantities, [item.code]: event.target.value } }))} disabled={creatingCompany} /></label>)}
        </div>
        {selectedInitialPlan && <p className="nk-form-message" role="status">{selectedInitialPlan.code === 'FREE' ? `Se aplicará ${selectedInitialPlan.name} desde el catálogo vigente. Podrás entregar las credenciales de configuración al finalizar.` : 'Se usará la versión vigente de ' + selectedInitialPlan.name + '. El servidor fijará precio, cupos y condiciones; este formulario no los puede modificar.'}</p>}
        {newCompanyError && <p className="nk-field-error" role="alert">{newCompanyError}</p>}
        <footer className="nk-dialog-footer"><ActionButton className="nk-button nk-button-primary" type="submit" disabled={creatingCompany || !subscriptionCatalog || !selectablePlans.length} disabledReason={!subscriptionCatalog ? 'Espera a que cargue el catálogo vigente.' : 'Espera mientras se crea la empresa.'}>{creatingCompany ? 'Creando empresa…' : 'Crear empresa'}</ActionButton></footer>
      </form>
      {createdCompany && <section className="nk-admin-cleanups-body" aria-live="polite"><strong>{createdCompany.tenant?.company_name || 'Empresa'} registrada.</strong>{createdCompany.initialPlan?.planCode === 'FREE' && createdCompany.temporaryPassword && <p>Contraseña temporal del administrador: <code>{createdCompany.temporaryPassword}</code>. Entrégala por un canal seguro; deberá cambiarse en el primer ingreso.</p>}{createdCompany.initialPlan?.planCode !== 'FREE' && <><p>La cuenta continúa pendiente y no se notificó al administrador. Completa primero la contratación inicial.</p><Link className="nk-button nk-button-secondary" to={'/app/administracion-planes?empresa=' + createdCompany.tenant?.id}>Abrir contratación inicial</Link></>}</section>}
    </section>
    <section className="nk-module-card nk-admin-clients-card nk-admin-cleanups" aria-labelledby="tenant-erasure-cleanups-title">
      <header className="nk-admin-clients-card-head"><div><h2 ref={cleanupHeadingRef} tabIndex={-1} id="tenant-erasure-cleanups-title">Limpiezas de archivos pendientes</h2><p>Las cuentas y sus datos ya fueron eliminados. Estas referencias identifican los archivos cuya limpieza sigue pendiente.</p><p role="status">La eliminación definitiva y los reintentos de limpieza están temporalmente suspendidos mientras se revisa la seguridad de los archivos.</p></div></header>
      <div className="nk-admin-cleanups-body">
        {cleanupError && <p className="nk-field-error" role="alert">{cleanupError}</p>}
        {cleanupMessage && <p role="status">{cleanupMessage}</p>}
        {cleanupsLoading ? <p role="status">Cargando limpiezas pendientes…</p> : cleanups.length ? <ul className="nk-admin-cleanup-list">{cleanups.map(cleanup => <li key={cleanup.erasureId}>
          <div><strong>Referencia de eliminación</strong><code>{cleanup.erasureId}</code><p>{pendingDescription(cleanup.filesPending)}</p><small>{ERASURE_REASONS[cleanup.reasonCode] || 'Motivo registrado'} · {cleanup.deletedAt ? dateTime(cleanup.deletedAt) : 'Fecha por confirmar'}</small>{cleanup.lastError && <p>El último intento no pudo completar la limpieza de archivos.</p>}</div>
          <ActionButton className="nk-button nk-button-secondary" disabled disabledReason="La limpieza está temporalmente suspendida durante la revisión de seguridad." onClick={() => retryCleanup(cleanup)}>{retryingCleanup === cleanup.erasureId ? 'Reintentando…' : 'Reintentar limpieza'}</ActionButton>
        </li>)}</ul> : !cleanupError && <div><EmptyState title="No hay limpiezas de archivos pendientes." /></div>}
      </div>
    </section>
    <section className="nk-module-card nk-admin-clients-card"><header className="nk-admin-clients-card-head"><div><h2>Empresas usuarias</h2><p>El detalle de cada cuenta mantiene separado su control comercial, acceso y soporte.</p></div></header><div className="nk-table-wrapper nk-admin-clients-table-wrap"><table className="nk-table nk-admin-clients-table"><caption className="nk-visually-hidden">Administración de clientes</caption><thead><tr><th scope="col">Empresa</th><th scope="col">Plan y adopción</th><th scope="col">Administrador</th><th scope="col">Estado</th><th scope="col">Acciones</th></tr></thead><tbody>
      {loading ? <tr><td colSpan="5">Cargando empresas…</td></tr> : visible.length ? visible.map(tenant => <tr key={tenant.id}><td><strong>{tenant.company_name}</strong><small>{tenant.rut || 'Sin RUT registrado'}</small></td><td><strong>{tenant.subscription_managed ? 'Suscripción parametrizada' : tenant.plan_code || 'Condiciones actuales'}</strong><small>Paso {tenant.onboarding_step || 1}/7 · {tenant.active_users || 0} usuarios activos</small></td><td>{tenant.admin_email || '—'}<small>{tenant.active_sessions || 0} sesiones activas</small></td><td><span className={`nk-admin-clients-status ${tenant.status || ''}`}>{STATUS[tenant.status] || tenant.status || 'Sin estado'}</span>{tenant.commercialNonpaymentSuspended && <small>Suscripción suspendida por no pago</small>}</td><td><div className="nk-admin-clients-actions"><button className="nk-button nk-button-secondary nk-button-sm" onClick={() => openControl(tenant)}><IconSettings size={14} />Gestionar</button>{tenant.initialSubscriptionStatus && tenant.initialSubscriptionStatus !== 'EXECUTED' && !tenant.initialSubscriptionHasCurrentContract ? <><Link className="nk-button nk-button-secondary nk-button-sm" to={'/app/administracion-planes?empresa=' + tenant.id}>Continuar contratación</Link>{['CANCELLED', 'REJECTED'].includes(tenant.initialSubscriptionStatus) && <small>La solicitud inicial fue cancelada o rechazada. Si no hay contrato vigente, se requiere una nueva solicitud inicial autorizada.</small>}</> : <>{['pending', 'suspended'].includes(tenant.status) && <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-primary nk-button-sm" disabled={changing === tenant.id} onClick={() => confirmation.ask({title:'Activar cuenta',description:`Se activará la cuenta de ${tenant.company_name}. El servidor puede notificar al administrador por correo.`,confirmLabel:'Activar cuenta',onConfirm:()=>changeStatus(tenant,'active')})}>{changing === tenant.id ? 'Activando…' : 'Activar'}</ActionButton>}</>}{tenant.status === 'suspended' && tenant.canRestorePendingInitial && <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary nk-button-sm" disabled={changing === tenant.id} onClick={() => confirmation.ask({title:'Retomar contratación pendiente',description:`La empresa ${tenant.company_name} volverá a pendiente para continuar su contratación. No se activará la cuenta ni se enviará una invitación.`,confirmLabel:'Volver a pendiente',onConfirm:()=>changeStatus(tenant,'pending')})}>{changing === tenant.id ? 'Actualizando…' : 'Retomar contratación pendiente'}</ActionButton>}{tenant.status === 'active' && <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary nk-button-sm" disabled={changing === tenant.id} onClick={() => confirmation.ask({title:'Suspender cuenta',description:`Se suspenderá la cuenta de ${tenant.company_name} y se bloqueará su acceso.`,confirmLabel:'Suspender cuenta',variant:'danger',onConfirm:()=>changeStatus(tenant,'suspended')})}>{changing === tenant.id ? 'Suspendiendo…' : 'Suspender'}</ActionButton>}{tenant.status === 'suspended' && <ActionButton className="nk-button nk-button-danger nk-button-sm" disabled disabledReason="La eliminación definitiva está temporalmente suspendida durante la revisión de seguridad." onClick={() => openErasure(tenant)}>Eliminar datos</ActionButton>}{tenant.status !== 'deleted' && <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary nk-button-sm" disabled={resetting === tenant.id} onClick={() => confirmation.ask({title:'Restablecer acceso del administrador',description:`Se restablecerá el acceso del administrador de ${tenant.company_name}. Las sesiones activas se cerrarán.`,confirmLabel:'Restablecer acceso',variant:'danger',onConfirm:()=>resetAdminAccess(tenant)})}><IconKey size={14} />{resetting === tenant.id ? 'Restableciendo…' : 'Restablecer acceso'}</ActionButton>}{tenant.status !== 'deleted' && <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-danger nk-button-sm" disabled={deleting === tenant.id} onClick={() => confirmation.ask({title:'Eliminar cuenta de cliente',description:`Se eliminará la cuenta de ${tenant.company_name} y se bloquearán sus accesos.`,confirmLabel:'Eliminar cuenta',variant:'danger',onConfirm:()=>deleteTenant(tenant)})}>{deleting === tenant.id ? 'Eliminando…' : 'Eliminar'}</ActionButton>}</div></td></tr>) : <tr><td colSpan="5" className="nk-admin-clients-empty">No hay empresas usuarias registradas.</td></tr>}
    </tbody></table></div></section>
    {tenantToErase && <div className="nk-dialog-backdrop" role="presentation"><section ref={erasureDialogRef} className="nk-dialog nk-admin-erasure-dialog" role="dialog" aria-modal="true" aria-labelledby="tenant-erasure-title" aria-busy={Boolean(erasing)}><form className="nk-admin-erasure-form" onSubmit={eraseTenant}>
      <header><h2 id="tenant-erasure-title">Eliminar cuenta y datos definitivamente</h2><p>Se eliminarán usuarios, registros, archivos, configuraciones e integraciones de {tenantToErase.company_name}. Esta acción no se puede deshacer. Si quedan archivos pendientes, podrás continuar su limpieza desde esta pantalla.</p></header>
      <label className="nk-field"><span className="nk-label">Motivo</span><select className="nk-select" value={erasureReason} onChange={event => setErasureReason(event.target.value)} disabled={Boolean(erasing)} required><option value="">Seleccionar motivo</option>{Object.entries(ERASURE_REASONS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label>
      <label className="nk-field"><span className="nk-label">Escribe “ELIMINAR {tenantToErase.rut}” para confirmar</span><input ref={erasureConfirmationRef} className="nk-input" autoComplete="off" value={erasureConfirmation} onChange={event => { setErasureConfirmation(event.target.value); if (erasureFieldError) { setErasureFieldError(false); setErasureError('') } }} disabled={Boolean(erasing)} aria-invalid={erasureFieldError} aria-describedby={erasureFieldError ? 'tenant-erasure-error' : undefined} required /></label>
      {erasureError && <p id="tenant-erasure-error" className="nk-field-error" role="alert">{erasureError}</p>}
      {erasureUncertain && <button className="nk-button nk-button-secondary" type="button" disabled={Boolean(erasing)} onClick={checkErasure}>Comprobar estado de eliminación</button>}
      <footer className="nk-dialog-footer"><button className="nk-button nk-button-secondary" type="button" onClick={() => setTenantToErase(null)} disabled={Boolean(erasing)}>Cancelar</button><ActionButton className="nk-button nk-button-danger" type="submit" disabled={Boolean(erasing) || erasureUncertain} disabledReason={erasureUncertain ? 'Comprueba el estado antes de volver a enviar la eliminación.' : 'Espera mientras se elimina la cuenta.'}>{erasing ? 'Eliminando datos…' : 'Eliminar definitivamente'}</ActionButton></footer>
    </form></section></div>}
    {selected && <div className="nk-dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) closeControl() }}><section className="nk-dialog nk-admin-control-dialog" role="dialog" aria-modal="true" aria-labelledby="tenant-control-title"><header className="nk-dialog-header"><div><h2 id="tenant-control-title" className="nk-dialog-title">{selected.company_name}</h2><p>Administración Nexo Klar: continuidad, capacidad, soporte y respaldo.</p></div><button type="button" className="nk-button nk-button-secondary nk-button-sm" onClick={closeControl} aria-label="Cerrar administración"><IconX size={16} />Cerrar</button></header>
      {loadingControl ? <p role="status">{controlMessage || 'Cargando administración de la empresa…'}</p> : control && form && controlTenantId === selected.id ? <div className="nk-dialog-body nk-admin-control-body"><section className="nk-admin-control-summary"><span className={`nk-admin-health ${control.health}`}>{HEALTH[control.health]}</span><div><strong>{control.usage.active_users} usuarios activos</strong><small>{control.usage.active_sessions} sesiones · último acceso {dateTime(control.usage.last_access_at)}</small></div><div><strong>{number(control.usage.files)} archivos</strong><small>{number(control.usage.bytes / 1024 / 1024)} MB almacenados</small></div><ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary nk-button-sm" onClick={downloadBackup} disabled={exporting}><IconDownload size={14} />{exporting ? 'Generando…' : 'Descargar respaldo'}</ActionButton></section>{controlMessage && <p className="nk-form-message">{controlMessage}</p>}
        <section><Link className="nk-button nk-button-secondary" to={`/app/administracion-planes?empresa=${selected.id}`}>Gestionar suscripción y capacidad</Link></section>{selected.subscription_managed ? <p>Esta empresa utiliza el catálogo de planes y suscripciones. Los precios, cupos y períodos se gestionan mediante solicitudes autorizadas.</p> : <form className="nk-admin-control-form" onSubmit={saveControl} aria-busy={saving}>{saving && <p role="status">Guardando cambios. Espera para continuar editando.</p>}<fieldset className="nk-admin-control-fields" disabled={saving} aria-label="Condiciones de la empresa"><section><h3>Plan y capacidad</h3><div className="nk-form-grid"><label><span>Plan contratado</span><select className="nk-input" value={form.planCode} onChange={event => setValue('planCode', event.target.value)}>{Object.keys(control.planDefaults).map(plan => <option key={plan} value={plan}>{plan}</option>)}</select></label><label><span>Precio mensual (CLP)</span><input className="nk-input" type="number" min="0" value={form.monthlyPriceClp} onChange={event => setValue('monthlyPriceClp', event.target.value)} /></label><label><span>Usuarios incluidos</span><input className="nk-input" type="number" min="1" value={form.includedUsers} onChange={event => setValue('includedUsers', event.target.value)} /></label><label><span>Personas incluidas</span><input className="nk-input" type="number" min="0" value={form.includedWorkers} onChange={event => setValue('includedWorkers', event.target.value)} /></label><label><span>Almacenamiento (MB)</span><input className="nk-input" type="number" min="0" value={form.storageLimitMb} onChange={event => setValue('storageLimitMb', event.target.value)} /></label><label><span>Descuento (%)</span><input className="nk-input" type="number" min="0" max="100" value={form.discountPercent} onChange={event => setValue('discountPercent', event.target.value)} /></label></div></section><section><h3>Relación y continuidad</h3><div className="nk-form-grid"><label><span>Estado de pago</span><select className="nk-input" value={form.paymentStatus} onChange={event => setValue('paymentStatus', event.target.value)}><option value="al_dia">Al día</option><option value="por_vencer">Por vencer</option><option value="vencido">Vencido</option><option value="cortesia">Cortesía</option></select></label><label><span>Estado de la cuenta</span><select className="nk-input" value={form.lifecycleStatus} onChange={event => setValue('lifecycleStatus', event.target.value)}><option value="activo">Activa</option><option value="cortesia">Cortesía</option><option value="suspension_programada">Suspensión programada</option><option value="solo_lectura">Solo lectura</option><option value="baja_programada">Baja programada</option><option value="cerrado">Cerrada</option></select></label><label><span>Renovación</span><input className="nk-input" type="date" value={form.renewalDate} onChange={event => setValue('renewalDate', event.target.value)} /></label><label><span>Responsable Nexo Klar</span><input className="nk-input" value={form.accountOwner} onChange={event => setValue('accountOwner', event.target.value)} /></label><label><span>Contacto de facturación</span><input className="nk-input" value={form.billingContact} onChange={event => setValue('billingContact', event.target.value)} /></label><label><span>Onboarding</span><select className="nk-input" value={form.onboardingStep} onChange={event => setValue('onboardingStep', Number(event.target.value))}>{[1,2,3,4,5,6,7].map(step => <option key={step} value={step}>Paso {step} de 7</option>)}</select></label></div><label className="nk-admin-full-field"><span>Notas internas</span><textarea className="nk-input" rows="3" value={form.notes} onChange={event => setValue('notes', event.target.value)} /></label></section><footer className="nk-dialog-footer"><ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-primary" disabled={saving}>{saving ? 'Guardando…' : 'Guardar administración'}</ActionButton></footer></fieldset></form>}
        <section className="nk-admin-tickets"><header><div><h3>Soporte y seguimiento</h3><p>Registra y resuelve solicitudes sin salir de la empresa.</p></div></header><form className="nk-admin-ticket-form" onSubmit={createTicket}><input aria-label="Asunto de la solicitud" className="nk-input" disabled={ticketBusy} placeholder="Asunto de la solicitud" value={ticket.subject} onChange={event => setTicket(current => ({ ...current, subject: event.target.value }))} /><select aria-label="Baja — Administracion Clientes" className="nk-input" disabled={ticketBusy} value={ticket.severity} onChange={event => setTicket(current => ({ ...current, severity: event.target.value }))}><option value="baja">Baja</option><option value="media">Media</option><option value="alta">Alta</option><option value="critica">Crítica</option></select><button className="nk-button nk-button-secondary" disabled={ticketBusy}>{ticketBusy ? 'Procesando…' : 'Registrar solicitud'}</button></form><div className="nk-admin-ticket-list">{control.tickets.length ? control.tickets.map(item => <article key={item.id}><div><strong>{item.subject}</strong><small>{item.severity} · {item.owner || 'Sin responsable'} · {dateTime(item.created_at)}</small></div><select className="nk-input" disabled={ticketBusy} value={item.status} onChange={event => updateTicket(item.id, event.target.value)}>{Object.entries(TICKETS).map(([status, label]) => <option key={status} value={status}>{label}</option>)}</select></article>) : <div><EmptyState title="Todavía no hay solicitudes de soporte registradas." /></div>}</div></section>
        <UploadIntentReview tenantId={selected.id} enabled={isNexoAdmin} />
      </div> : <p className="nk-form-message">{controlMessage || 'No fue posible cargar esta empresa.'}</p>}
    </section></div>}
    <ConfirmDialog {...confirmation.dialogProps} />
  </section>
}

