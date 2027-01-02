import { OPTIONAL_RUT_ERROR } from './rut.js'
import { sessionScope, SESSION_CHANGED_EVENT } from './session-scope.js'

const BASE = '/api'
let csrfToken = null

function publishEvent(name, detail) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(name,{detail}))
}
// Only explicit user-facing writes publish global success messages.
// State synchronization and authentication operations must not look like a user save.
function isMutation(path, method, feedback) {
  if (feedback === false) return false
  if (feedback === true) return !['GET', 'HEAD'].includes(method)
  if (['GET', 'HEAD'].includes(method)) return false
  const pathname = path.split('?')[0]
  if (pathname === '/state' || pathname.startsWith('/state/')) return false
  if (pathname === '/auth' || pathname.startsWith('/auth/')) return false
  return pathname === '/settings' || /^\/(clients|contracts|workers|users|tenants|projects|orders|documents|incidents|tickets)(\/|$)/.test(pathname)
}
function loadFailure(path,method,status){
  if(method==='GET' && path.split('?')[0]==='/state' && status>=500)publishEvent('nexo:load-failed',{status})
}


const ERROR_MESSAGES = {
  INVALID_PRIMARY_COLOR: 'Selecciona un color principal válido.',
  INVALID_LOGO_FILE: 'Selecciona un logo PNG o JPG disponible de hasta 2 MB.',
  INTEGRATION_NOT_AVAILABLE: 'Esta integración aún no está disponible.',
  RECORD_VERSION_CONFLICT: 'Esta persona cambió mientras la editabas. Recarga su ficha y revisa los cambios antes de guardar.',
  AUTH_REQUIRED: 'Tu sesión ha expirado. Inicia sesión nuevamente.',
  SESSION_INVALID: 'Tu sesión ya no es válida. Inicia sesión nuevamente.',
  SESSION_CHANGED: 'La sesión cambió en otra pestaña. Estamos verificando tu acceso.',
  STALE_SESSION: 'La respuesta pertenece a una sesión anterior.',
  ACCOUNT_DISABLED: 'Tu cuenta o empresa no está habilitada para ingresar.',
  SUBSCRIPTION_INITIAL_PENDING: 'La contratación inicial no ha terminado. Vuelve a pendiente y continúa el proceso en Planes y suscripciones.',
  SUBSCRIPTION_INITIAL_PENDING_RESTORE_INVALID: 'Solo se puede retomar una contratación inicial suspendida y sin contrato. Actualiza los datos y revisa el estado.',
  SUBSCRIPTION_INITIAL_ADMIN_REQUIRED: 'Antes de ejecutar, configura un administrador de la empresa activo con correo válido.',
  SUBSCRIPTION_INITIAL_MANUAL_REQUIRED: 'La contratación inicial requiere una empresa pendiente y ejecución manual por administración de Nexo Klar.',
  SUBSCRIPTION_PENDING_DOCUMENT_UNAVAILABLE: 'La contratación inicial ya no permite adjuntar documentos. Actualiza la solicitud y revisa su estado.',
  SUBSCRIPTION_DOCUMENT_LINK_REQUIRED: 'Para continuar, revisa y vuelve a cargar el archivo correspondiente a esta solicitud.',
  SUBSCRIPTION_DOCUMENT_UNAVAILABLE: 'No fue posible verificar el documento comercial almacenado. Revisa su disponibilidad o contacta a soporte antes de continuar.',
  SUBSCRIPTION_REVIEW_FILE_MISMATCH: 'Carga exactamente el archivo ya registrado. Para cambiar documentos, inicia una nueva solicitud.',
  SUBSCRIPTION_DOCUMENT_REQUEST_UNAVAILABLE: 'La solicitud ya no permite cargar documentos. Actualiza su estado.',
  SUBSCRIPTION_DOCUMENT_COMPANY_UNAVAILABLE: 'La empresa no está disponible para adjuntar documentos comerciales. Revisa su estado antes de continuar.',
  INVALID_INVITATION_REQUEST: 'El enlace de invitación está incompleto. Solicita una invitación nueva al administrador de tu empresa.',
  INVITATION_INVALID_OR_EXPIRED: 'La invitación venció, ya se utilizó o fue reemplazada. Solicita al administrador de tu empresa que la reenvíe.',
  INVITATION_ALREADY_ACCEPTED: 'Esta cuenta ya aceptó su invitación. Usa la recuperación de contraseña si necesitas restablecer el acceso.',
  INVITATION_PASSWORD_MISMATCH: 'Las contraseñas no coinciden. Vuelve a escribir la confirmación.',
  USER_ALREADY_EXISTS: 'Este correo ya tiene acceso en la empresa. Actualiza la lista de usuarios y reenvía su invitación si está pendiente.',
  MFA_ENROLLMENT_REQUIRED: 'Debes configurar la doble autenticación antes de continuar.',
  MFA_REQUIRED: 'Ingresa el código de tu aplicación autenticadora.',
  MFA_CODE_INVALID: 'El código de doble autenticación no es válido.',
  MFA_CONFIGURATION_INVALID: 'No fue posible validar la doble autenticación. Contacta a soporte.',
  MFA_ALREADY_ENABLED: 'La doble autenticación ya está habilitada para esta cuenta.',
  MFA_SETUP_REQUIRED: 'Primero debes iniciar la configuración de doble autenticación.',
  CSRF_INVALID: 'No pudimos validar tu sesión. Actualiza la página e inténtalo nuevamente.',
  ORIGIN_REQUIRED: 'No fue posible validar el origen de la solicitud.',
  ORIGIN_NOT_ALLOWED: 'Esta solicitud no está autorizada desde este origen.',
  PERMISSION_DENIED: 'No tienes permisos para realizar esta acción.',
  FILE_REQUIRED: 'Selecciona un archivo antes de continuar.',
  IMPORT_VALIDATION_FAILED: 'El archivo contiene errores. Revisa el informe de filas y columnas antes de volver a importarlo.',
  TOO_MANY_ROWS: 'El archivo supera el máximo de 10.000 filas permitido para una carga.',
  FILE_TYPE_NOT_ALLOWED: 'El formato no está permitido. Usa PDF, JPG, PNG, Word o Excel.',
  STORAGE_NOT_CONFIGURED: 'La carga de archivos aún no está configurada en este ambiente. Contacta a soporte.',
  VIRUS_SCAN_REQUIRED: 'La carga de archivos está temporalmente suspendida mientras se configura la revisión de seguridad.',
  VIRUS_SCAN_UNAVAILABLE: 'La revisión de seguridad de archivos no está disponible. Inténtalo nuevamente en unos minutos.',
  MALWARE_DETECTED: 'El archivo fue rechazado por la revisión de seguridad.',
  LIMIT_FILE_SIZE: 'El archivo supera el tamaño máximo permitido de 10 MB.',
  ACCREDITATION_EVIDENCE_REQUIRED: 'No se puede enviar a acreditación. Revisa la vigencia de los documentos, sus archivos y las restricciones de la persona.',
  ACCREDITATION_VERSION_CONFLICT: 'La información cambió durante la validación. Recarga la página, revisa los antecedentes y vuelve a intentarlo.',
  ACCREDITATION_IMPORT_REQUIRES_REVIEW: 'El respaldo contiene nuevas acreditaciones. Revísalas y envíalas desde Gestión de trabajadores después de restaurar.',
  ACCREDITATION_VERIFICATION_TIMEOUT: 'La revisión de documentos tardó demasiado. Inténtalo de nuevo en unos minutos.',
  ACCREDITATION_TOO_MANY_EVIDENCES: 'No fue posible verificar todos los documentos de una vez. Contacta a soporte.',
  MODULE_VERSION_CONFLICT: 'La información cambió mientras la estabas editando. Actualizamos los datos; revísalos y vuelve a guardar.',
  HELMET_CONFIG_REFRESH_REQUIRED: 'La configuración de cascos se actualizó. Recarga la página antes de volver a editarla.',
  INVALID_REFERENCE: 'Uno de los registros relacionados ya no existe o no corresponde. Actualiza la página y revisa las selecciones.',
  WORKER_NOT_AVAILABLE: 'La persona no está habilitada para recibir una asignación. Habilítala antes de continuar.',
  INVALID_EPP_DELIVERY: 'Completa persona, equipo de protección, cantidad y fecha de entrega antes de guardar.',
  INVALID_EPP_DELIVERY_STATUS: 'La condición o el estado de la entrega de EPP no es válido.',
  DUPLICATE_EPP_DELIVERY: 'Ya existe una entrega de este equipo para la misma persona, fecha y lote.',
  DUPLICATE_WORKER_DOCUMENT: 'Ya existe un documento con la misma clasificación, referencia y vigencia para esta persona.',
  DUPLICATE_WORKER_DOCUMENT_ID: 'No fue posible registrar el documento porque coincide con una evidencia existente. Actualiza la página e inténtalo nuevamente.',
  DUPLICATE_WORKER_RUT: 'Ya existe una persona registrada con ese RUT.',
  INVALID_WORKER_RUT: 'El RUT ingresado no corresponde a un RUT chileno válido.',
  INVALID_WORKER_EMAIL: 'Ingresa un correo electrónico válido o deja el campo vacío.',
  INVALID_WORKER_PHONE: 'El teléfono ingresado no tiene un formato chileno válido.',
  INVALID_WORKER_BIRTH_DATE: 'La fecha de nacimiento no puede ser futura.',
  WORKER_UNDERAGE: 'La persona no cumple con la edad mínima permitida. Revisa la fecha de nacimiento ingresada.',
  WORKER_DOCUMENT_FILE_REQUIRED: 'Adjunta el archivo del documento antes de guardarlo.',
  WORKER_DOCUMENT_SIDES_REQUIRED: 'Adjunta el anverso y reverso del documento.',
  WORKER_DOCUMENT_EXPIRY_REQUIRED: 'Ingresa una fecha de vencimiento válida para este documento.',
  WORKER_DOCUMENT_FILE_UNAVAILABLE: 'El archivo no está disponible para adjuntarlo. Vuelve a cargarlo.',
  INVALID_OPPORTUNITY_RUT: OPTIONAL_RUT_ERROR,
  INCOMPLETE_WORKER_DOCUMENT: 'Completa el tipo y nombre de la evidencia antes de guardarla.',
  WORKER_NOT_FOUND: 'No encontramos a la persona asociada a esta evidencia. Actualiza la ficha e inténtalo nuevamente.',
  WORKER_DOCUMENT_NOT_FOUND: 'No encontramos la evidencia que deseas eliminar. Actualiza la ficha e inténtalo nuevamente.',
  DUPLICATE_CONTRACT_NUMBER: 'Ya existe un contrato registrado con ese número o código.',
  DUPLICATE_ASSIGNMENT: 'La persona ya está asignada a esa orden de servicio.',
  DUPLICATE_SHIFT: 'La persona ya tiene una jornada registrada para esa fecha y turno.',
  INVALID_DATES: 'Revisa las fechas ingresadas: la fecha de inicio debe ser anterior a la de término.',
  INCOMPLETE_WORKER: 'Completa los datos obligatorios de la persona antes de guardar.',
  INCOMPLETE_CLIENT: 'Completa los datos obligatorios del cliente antes de guardar.',
  INVALID_CLIENT_RUT: 'El RUT ingresado no corresponde a un RUT chileno válido.',
  DUPLICATE_CLIENT_RUT: 'Ya existe un cliente registrado con ese RUT.',
  DUPLICATE_CLIENT: 'Ya existe un cliente con el mismo nombre y organización relacionada.',
  DUPLICATE_ID: 'Ya existe un registro con ese identificador.',
  DUPLICATE_PROJECT: 'Ya existe una orden de servicio equivalente para ese cliente y fecha.',
  DUPLICATE_HOTEL: 'Ya existe un alojamiento equivalente registrado.',
  INVALID_SUBCONTRACTOR_RUT: 'El RUT del subcontratista no es válido.',
  DUPLICATE_SUBCONTRACTOR_RUT: 'Ya existe un subcontratista registrado con ese RUT.',
  DUPLICATE_VEHICLE: 'Ya existe un vehículo registrado con esa patente o número de serie.',
  DUPLICATE_HEALTH_PROTOCOL: 'Ya existe un protocolo de salud equivalente para esta persona.',
  DUPLICATE_INCIDENT: 'Ya existe un incidente equivalente registrado.',
  DUPLICATE_WORK_PERMIT: 'Ya existe un permiso de trabajo equivalente para esta orden de servicio.',
  DUPLICATE_WHATSAPP_GROUP: 'Ya existe un grupo de WhatsApp equivalente.',
  DUPLICATE_SIGNATURE_REQUEST: 'Ya existe una solicitud de firma activa equivalente.',
  FIELD_PERMISSION_DENIED: 'No tienes permisos para modificar uno o más de estos datos.',

  REGISTRATION_CLOSED: 'El registro de nuevas empresas está temporalmente cerrado. Solicita una invitación a Nexo Klar.',
  INVITE_CODE_INVALID: 'El código de invitación ingresado no es válido.',
  INVALID_COMPANY_RUT: 'El RUT de la empresa no es válido.',
  INVALID_CREDENTIALS: 'El correo, RUT o contraseña ingresados no son correctos.',
  WEAK_PASSWORD: 'La contraseña debe tener al menos 12 caracteres e incluir mayúsculas, minúsculas y un número.',
  INVALID_RESET_REQUEST: 'El enlace o la nueva contraseña no son válidos.',
  RESET_TOKEN_INVALID: 'El enlace para cambiar la contraseña no es válido o ya venció. Solicita uno nuevo.',

  USER_NOT_FOUND: 'No encontramos el usuario solicitado.',
  INVALID_ROLE: 'El permiso seleccionado no es válido.',
  CANNOT_DISABLE_SELF: 'No puedes desactivar tu propia cuenta.',
  CANNOT_RESET_SELF: 'Para tu propia cuenta, utiliza la opción de cambio de contraseña.',
  CANNOT_RESET_SELF_MFA: 'No puedes restablecer tu propia doble autenticación desde esta opción.',
  DOMIAN_ADMIN_PROTECTED: 'La cuenta administrativa de Nexo Klar está protegida y no puede modificarse de esta forma.',
  LAST_ADMIN_REQUIRED: 'La empresa debe mantener al menos un administrador activo.',

  TENANT_NOT_FOUND: 'No encontramos la empresa solicitada.',
  INVALID_TENANT_DATA: 'Revisa los datos ingresados de la empresa.',
  INVALID_STATUS: 'No fue posible cambiar el estado de la empresa.',
  DOMIAN_ACCOUNT_PROTECTED: 'La cuenta administrativa de Nexo Klar está protegida y no puede modificarse de esta forma.',
  INVALID_CONTROL_DATA: 'Revisa la información de administración de la empresa antes de guardar.',
  TENANT_MUST_BE_SUSPENDED: 'Suspende la cuenta antes de eliminar definitivamente sus datos.',
  TENANT_ERASURE_CONFIRMATION_REQUIRED: 'Confirma la eliminación con la frase indicada y selecciona un motivo.',
  INVALID_TICKET: 'Revisa los datos de la solicitud de soporte.',
  INVALID_TICKET_STATUS: 'El estado seleccionado para la solicitud de soporte no es válido.',
  TICKET_NOT_FOUND: 'No encontramos la solicitud de soporte.',

  OPERATIONAL_SETTINGS_UNAVAILABLE: 'No se pudo validar la zona horaria de la empresa. Pide al administrador que la confirme en Configuración o contacte a soporte.',
  INVALID_OPERATIONAL_TIME_ZONE: 'Ingresa una zona horaria válida que corresponda a tu empresa; si tienes dudas, consulta a soporte.',
  OPERATIONAL_ZONE_CONFIRMATION_REQUIRED: 'Confirma el cambio de zona operacional en Configuración antes de continuar.',
  INVALID_LOGO_URL: 'La dirección del logo no es válida. Utiliza una dirección HTTPS.',
  INVALID_ALERT_THRESHOLDS: 'El plazo crítico de alertas no puede ser mayor que el plazo de advertencia.',
  UNKNOWN_PROVIDER: 'La integración seleccionada no está disponible.',
  UNSAFE_INTEGRATION_URL: 'La dirección de la integración no es válida o no es segura.',

  23505: 'Ya existe un registro con esos datos.',
  SERVER_ERROR: 'Ocurrió un problema al procesar la solicitud. Inténtalo nuevamente.',
}

const STATUS_MESSAGES = {
  400: 'Revisa los datos ingresados e inténtalo nuevamente.',
  401: 'No pudimos validar tus credenciales. Inicia sesión nuevamente.',
  403: 'No tienes permisos para realizar esta acción.',
  404: 'No encontramos la información solicitada.',
  409: 'La operación no se puede completar porque existe información relacionada o en conflicto.',
  413: 'El archivo o la información enviada supera el tamaño permitido.',
  429: 'Has realizado demasiadas solicitudes. Espera unos minutos e inténtalo nuevamente.',
  500: 'Ocurrió un problema al procesar la solicitud. Inténtalo nuevamente.',
  502: 'El servicio no está disponible temporalmente. Inténtalo nuevamente en unos minutos.',
  503: 'El servicio no está disponible temporalmente. Inténtalo nuevamente en unos minutos.',
  504: 'La solicitud tardó demasiado en responder. Inténtalo nuevamente.',
}

export function friendlyApiError(code, status, metadata = {}) {
  if (code === 'WORKER_UNDERAGE' && metadata.minimumAge) {
    return `La persona no cumple con la edad mínima permitida de ${metadata.minimumAge} años. Revisa la fecha de nacimiento ingresada.`
  }
  if (ERROR_MESSAGES[code]) return ERROR_MESSAGES[code]
  if (String(code || '').startsWith('DUPLICATE_')) return 'Ya existe un registro equivalente. Revisa los datos ingresados antes de guardar.'
  if (String(code || '').startsWith('INVALID_')) return 'Revisa los datos relacionados y los campos obligatorios antes de guardar.'
  if (String(code || '').startsWith('MISSING_')) return 'Completa la información obligatoria antes de guardar.'
  if (String(code || '').includes('OVERLAPPING')) return 'El registro se superpone con una asignación o estadía existente.'
  return STATUS_MESSAGES[status] || 'No fue posible completar la operación. Inténtalo nuevamente.'
}

export function setCsrf(token) {
  csrfToken = token
}

export function getCsrf() {
  return csrfToken
}

async function parseError(res) {
  const err = await res.json().catch(() => ({}))
  // API errors historically used `error`; state validation returns `code`.
  // Preserve both contracts while code is the canonical functional identifier.
  const code = err.code || err.error || null
  const metadata = Object.fromEntries(
    Object.entries(err).filter(([key]) => !['code', 'error', 'message'].includes(key))
  )
  const message = friendlyApiError(code, res.status, metadata)

  throw Object.assign(new Error(message), {
    status: res.status,
    code,
    technicalMessage: err.message || null,
    metadata,
    ...metadata,
  })
}

// /auth/me authenticates the current cookie to bootstrap the session. The
// remaining exact method/path pairs are public on the server, including
// one-time invitation/reset tokens that identify their own account. None
// should be invalidated by another cookie's bootstrap or receive its CSRF.
// Keep protected auth operations (logout, MFA, change-password) scoped.
const SESSION_INDEPENDENT_REQUESTS = new Set([
  'GET /auth/me',
  'GET /auth/config',
  'POST /auth/login',
  'POST /auth/register',
  'POST /auth/forgot-password',
  'POST /auth/reset-password/verify',
  'POST /auth/reset-password',
  'POST /auth/invitations/verify',
  'POST /auth/invitations/accept',
  'POST /contact',
  'GET /plans',
  'POST /plans/recommend',
  'POST /commercial-requests',
])

function requestScope(path, method) {
  const key = method + ' ' + path.split('?')[0]
  return SESSION_INDEPENDENT_REQUESTS.has(key) ? null : sessionScope.capture()
}

function ensureCurrent(scope) {
  if (scope && !sessionScope.isCurrent(scope)) {
    throw Object.assign(new Error(friendlyApiError('STALE_SESSION')), { code: 'STALE_SESSION' })
  }
}

async function handleResponse(res, scope) {
  ensureCurrent(scope)
  if (!res.ok) {
    try { await parseError(res) }
    catch (error) {
      ensureCurrent(scope)
      if (scope?.tenantId && ['SESSION_CHANGED', 'CSRF_INVALID', 'SESSION_INVALID', 'AUTH_REQUIRED'].includes(error.code)) {
        publishEvent(SESSION_CHANGED_EVENT)
      }
      throw error
    }
  }
  const result = res.status === 204 ? null : await res.json()
  ensureCurrent(scope)
  return result
}

async function request(path, options = {}) {
  const { feedback, successMessage, ...fetchOptions } = options
  const headers = { 'Content-Type': 'application/json', ...fetchOptions.headers }
  const method=options.method||'GET'
  const scope = requestScope(path, method)
  if (csrfToken && scope) headers['x-csrf-token'] = csrfToken
  const notify = isMutation(path, method, options.feedback)
  if(notify)publishEvent('nexo:mutation-started')
  let res
  try { res = await fetch(`${BASE}${path}`, {
    credentials: 'same-origin',
    ...fetchOptions,
    headers,
    body: fetchOptions.body ? JSON.stringify(fetchOptions.body) : undefined,
  }) } catch(error) { loadFailure(path,method,503); throw Object.assign(new Error('No pudimos conectar con el servicio. Revisa tu conexión e inténtalo nuevamente.'),{code:'NETWORK_ERROR',cause:error}) }
  ensureCurrent(scope)
  if(!res.ok)loadFailure(path,method,res.status)
  const result = await handleResponse(res, scope)
  if(notify)publishEvent('nexo:mutation-completed',{message:successMessage || (method==='DELETE'?'Registro eliminado correctamente.':'Información guardada correctamente.')})
  return result
}

async function upload(path, file, fields = {}, options = {}) {
  const body = new FormData()
  body.append('file', file)
  Object.entries(fields).forEach(([key, value]) => {
    if (value !== undefined && value !== null) body.append(key, String(value))
  })

  const scope = requestScope(path, 'POST')
  const headers = {}
  if (csrfToken && scope) headers['x-csrf-token'] = csrfToken

  const notify = isMutation(path, 'POST', options.feedback)
  if (notify) publishEvent('nexo:mutation-started')
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body,
  })
  const result = await handleResponse(res, scope)
  if (notify) publishEvent('nexo:mutation-completed', { message: 'Archivo cargado correctamente.' })
  return result
}

export const api = {
  get: (path) => request(path, { method: 'GET' }),
  post: (path, body, options = {}) => request(path, { ...options, method: 'POST', body }),
  put: (path, body, options = {}) => request(path, { ...options, method: 'PUT', body }),
  patch: (path, body, options = {}) => request(path, { ...options, method: 'PATCH', body }),
  delete: (path, options = {}) => request(path, { ...options, method: 'DELETE' }),
  upload,
}
