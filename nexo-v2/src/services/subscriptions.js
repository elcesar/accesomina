export const subscriptionStates = { ACTIVE: 'Activa', GRACE_PERIOD: 'Período de gracia', SUSPENDED: 'Suspendida', SUSPENDED_NONPAYMENT: 'Suspendida por regularización comercial', SCHEDULED_NONPAYMENT: 'Suspensión comercial programada', REACTIVATED: 'Reactivada', PENDING: 'Pendiente de activación', EXPIRED: 'Vencida' }
export const requestStates = { NEW: 'Nueva', REQUESTED: 'Solicitada', UNDER_REVIEW: 'En revisión', APPROVED: 'Aprobada', SCHEDULED: 'Programada', EXECUTED: 'Ejecutada', REJECTED: 'Rechazada', CANCELLED: 'Cancelada', EXPIRED: 'Vencida', EXECUTION_FAILED: 'Requiere reintento' }
export const requestTypes = { INITIAL: 'Contratación inicial', UPGRADE: 'Mejora de plan', DOWNGRADE: 'Reducción de plan', RENEWAL: 'Renovación', PACKAGES: 'Capacidad adicional' }
export const requestPlanCode = request => request.planCode || request.proposal?.plan?.code || request.requestedPlanCode || ''
// Paid continuity uses the historical FREE code; the commercial phase
// (rather than the code alone) determines whether documents are required.
export const requestNeedsPaidDocuments = request => requestPlanCode(request) !== 'FREE' || request?.proposal?.commercialPhase === 'PAID' || request?.commercialPhase === 'PAID'
export const requestPlanName = request => request.planName || request.proposal?.plan?.name || requestPlanCode(request)
export const money = (value, currency = 'CLP') => new Intl.NumberFormat('es-CL', { style: 'currency', currency, maximumFractionDigits: currency === 'CLP' ? 0 : 2 }).format(Number(value || 0))
export const count = value => new Intl.NumberFormat('es-CL').format(Number(value || 0))
export const dateTime = value => value && !Number.isNaN(Date.parse(value)) ? new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : 'Por definir'
export const planPrice = plan => Number(plan.monthlyPrice ?? plan.netPrice ?? 0)
export const isPricePending = offer => (offer?.code !== 'FREE' || offer?.commercialPhase === 'PAID') && offer?.priceVisibility === 'QUOTE'
export const isTrialContract = contract => contract?.planCode === 'FREE' && contract?.commercialPhase !== 'PAID'
export const hasPaidContinuity = plan => plan?.code === 'FREE' && (plan.postTrialAvailable === true || plan.postTrialPriceUfCents != null)
export const paidRenewalPlan = plan => hasPaidContinuity(plan)
  ? { ...plan, commercialPhase: 'PAID', pricingBasis: 'UF', monthlyPriceUfCents: plan.postTrialPriceUfCents, currency: 'UF' }
  : plan
// UF values are expressed as integer hundredths. Never interpret a CLP amount as UF.
export const formatUfCents = value => {
  if (value == null || String(value).trim() === '' || !Number.isSafeInteger(Number(value)) || Number(value) < 0) return null
  return `${new Intl.NumberFormat('es-CL', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value) / 100)} UF`
}
export const parseUfCents = value => {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(String(value ?? '').trim())
  if (!match) return null
  const result = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'))
  return Number.isSafeInteger(result) && result > 0 && result <= 100000000000 ? result : null
}
export const offerPrice = offer => {
  if (!offer || isPricePending(offer)) return null
  if (offer.pricingBasis === 'UF') return formatUfCents(offer.monthlyPriceUfCents)
  if (offer.pricingBasis && offer.pricingBasis !== 'CLP') return null
  if (offer.currency && offer.currency !== 'CLP') return null
  if (offer.monthlyPrice == null && offer.netPrice == null) return null
  return money(offer.monthlyPrice ?? offer.netPrice, offer.currency || 'CLP')
}
export const selectionPrice = (plan, packages = [], values = {}) => {
  if (!plan || isPricePending(plan)) return null
  const selected = packages.filter(item => Number(values[item.code] || 0) > 0)
  if (selected.some(isPricePending)) return null
  const basis = plan.pricingBasis || 'CLP'
  if (selected.some(item => (item.pricingBasis || 'CLP') !== basis)) return null
  if (basis === 'UF') {
    const amounts = [plan, ...selected].map(item => item.monthlyPriceUfCents)
    if (amounts.some(value => value == null || !Number.isSafeInteger(Number(value)) || Number(value) < 0)) return null
    const cents = Number(amounts[0]) + selected.reduce((sum, item) => sum + Number(item.monthlyPriceUfCents) * Number(values[item.code]), 0)
    return formatUfCents(cents)
  }
  if (basis !== 'CLP' || !offerPrice(plan) || selected.some(item => !offerPrice(item))) return null
  return money(planPrice(plan) + selected.reduce((sum, item) => sum + planPrice(item) * Number(values[item.code]), 0), plan.currency || 'CLP')
}
export const recommendationPrice = recommendation => {
  if (!recommendation || recommendation.priceVisibility === 'QUOTE') return null
  if (recommendation.pricingBasis === 'UF') return formatUfCents(recommendation.monthlyNetPriceUfCents)
  if (recommendation.pricingBasis && recommendation.pricingBasis !== 'CLP') return null
  if (recommendation.currency && recommendation.currency !== 'CLP') return null
  return recommendation.monthlyNetPrice == null ? null : money(recommendation.monthlyNetPrice, 'CLP')
}
export const postTrialTerms = plan => {
  if (!hasPaidContinuity(plan)) return null
  const price = plan.priceVisibility === 'QUOTE' ? null : formatUfCents(plan.postTrialPriceUfCents)
  return price ? `Después del período gratuito: ${price} netas al mes + IVA, sujeto a solicitud y aprobación. Sin cobro automático.` : 'Después del período gratuito, la continuidad requiere solicitud y aprobación. El precio se confirma en la cotización; no hay cobro automático.'
}
// Keep accepted snapshot conditions separate from a later catalogue offer.
export const currentTrialOfferTerms = (contract, activePlan) => {
  if (!isTrialContract(contract) || !hasPaidContinuity(activePlan)) return null
  const historical = contract.snapshot?.plan
  const terms = postTrialTerms(activePlan)
  if (!terms || (historical?.versionId === activePlan.versionId && historical?.versionId && postTrialTerms(historical) === terms)) return null
  return `Oferta vigente de ${activePlan.name || 'continuidad'} (no modifica tu contrato actual): ${terms}`
}
export const contractUfPrice = contract => {
  const snapshot = contract?.snapshot || {}
  if ((contract?.commercialCurrency || snapshot.commercialCurrency || snapshot.pricingBasis) !== 'UF') return null
  return formatUfCents(contract?.monthlyNetPriceUfCents ?? snapshot.monthlyNetPriceUfCents)
}
// The public collection must be complete before any prices are rendered.
export function isPublicCatalogComplete(catalog) {
  const planCodes = ['FREE', 'LA_UNION', 'PURRANQUE', 'FRUTILLAR', 'PUERTO_OCTAY']
  const packageCodes = ['EXTRA_100', 'EXTRA_200', 'EXTRA_400', 'EXTRA_800', 'EXTRA_1600']
  const plans = (catalog?.plans || []).filter(item => item.active !== false && item.publicVisible !== false && !['DRAFT', 'RETIRED'].includes(item.state || item.status))
  const packages = (catalog?.packages || []).filter(item => item.active !== false && !['DRAFT', 'RETIRED'].includes(item.state || item.status))
  if (plans.length !== planCodes.length || packages.length !== packageCodes.length) return false
  if (!planCodes.every(code => plans.filter(item => item.code === code).length === 1) || !packageCodes.every(code => packages.filter(item => item.code === code).length === 1)) return false
  const free = plans.find(item => item.code === 'FREE')
  if (!free.name || !Number.isSafeInteger(Number(free.trialMonths)) || Number(free.trialMonths) < 1 || Number(free.postTrialPriceUfCents) <= 0 || !formatUfCents(free.postTrialPriceUfCents) || free.priceVisibility === 'QUOTE') return false
  return [...plans.filter(item => item.code !== 'FREE'), ...packages].every(item =>
    item.name && item.pricingBasis === 'UF' && item.priceVisibility === 'PUBLISHED' && Number(item.monthlyPriceUfCents) > 0 && formatUfCents(item.monthlyPriceUfCents))
}
export const requestKey = () => globalThis.crypto?.randomUUID?.() || `request-${Date.now()}-${Math.random().toString(36).slice(2)}`
export const isCompanyAdministrator = session => ['client_admin', 'domian_admin'].includes(session?.user?.role)
export function errorMessage(error) {
  const messages = {
    SUBSCRIPTION_NOT_DUE: 'Todavía no se cumple la fecha acordada. Revisa la fecha y hora efectivas de la solicitud.',
    SUBSCRIPTION_TRIAL_CONTINUITY_DATE: 'La continuidad pagada debe comenzar después de la gratuidad y nunca antes de la aprobación ni de la programación. Revisa la fecha efectiva.',
    SUBSCRIPTION_DOCUMENT_METADATA: 'Completa monto neto, fecha de emisión, estado y responsable del documento comercial.',
    SUBSCRIPTION_DOCUMENT_NOT_CURRENT: 'Los documentos en borrador o anulados no permiten activar la contratación.',
    SUBSCRIPTION_DOCUMENT_DATE: 'Revisa la fecha de emisión: debe ser anterior o igual a la aceptación y no estar en el futuro.',
    SUBSCRIPTION_DOCUMENT_UNAVAILABLE: 'El archivo comercial ya no está disponible en esta empresa. Adjunta el documento vigente.',
    SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE: 'No se puede encontrar o verificar un documento comercial. Contacta a soporte para revisarlo antes de continuar.',
    SUBSCRIPTION_DOCUMENT_VERIFICATION_UNAVAILABLE: 'No fue posible verificar un documento comercial. Intenta nuevamente o contacta a soporte.',
    SUBSCRIPTION_DOCUMENTS_INVALID: 'Revisa los datos de cotización, orden de compra y factura.',
    SUBSCRIPTION_QUOTE_MONTHLY_AMOUNT_REQUIRED: 'Registra en la cotización aceptada el monto mensual neto del plan y sus bolsas. Si la solicitud antigua no admite cambios, cancélala y crea una nueva.',
    SUBSCRIPTION_QUOTE_MONTHLY_AMOUNT_MISMATCH: 'El monto mensual neto de la cotización no coincide con la propuesta. Revisa la oferta aprobada y crea una nueva solicitud.',
    SUBSCRIPTION_SELF_APPROVAL_DENIED: 'La aprobación requiere otra persona autorizada. Quien creó la solicitud no puede aprobarla.',
    SUBSCRIPTION_DOCUMENT_INVALID: 'Revisa los datos y el archivo privado del documento comercial.',
    SUBSCRIPTION_DOCUMENT_METADATA_REQUIRED: 'Completa monto neto, fecha de emisión, estado y responsable del documento.',
    SUBSCRIPTION_CAPABILITY_DENIED: 'Tu perfil no permite realizar esta acción comercial.',
    WORKER_CAPACITY_EXCEEDED: 'Has alcanzado la capacidad de trabajadores. Solicita un plan o paquete con mayor capacidad.',
    SUBSCRIPTION_CAPACITY_EXCEEDED: 'La capacidad solicitada es menor que la dotación actual. Ajusta la solicitud y vuelve a intentarlo.',
    CAPACITY_EXCEEDED: 'La dotación supera la capacidad solicitada. Revisa el plan y los paquetes.',
    SUBSCRIPTION_SUSPENDED: 'El período de tu plan terminó. Gestiona su renovación desde Mi plan.',
    SUBSCRIPTION_NONPAYMENT_SUSPENDED: 'La suscripción está suspendida por regularización comercial. La información se conserva; solicita reactivación a Nexo Klar.',
    SUBSCRIPTION_NONPAYMENT_REASON_REQUIRED: 'Registra un motivo de suspensión por no pago.',
    SUBSCRIPTION_NONPAYMENT_REFERENCE_REQUIRED: 'Registra una referencia de cobranza o factura.',
    SUBSCRIPTION_NONPAYMENT_EFFECTIVE_INVALID: 'La fecha efectiva debe estar dentro del período vigente o su gracia.',
    SUBSCRIPTION_NONPAYMENT_ALREADY_HELD: 'La suscripción ya tiene una suspensión comercial vigente o programada.',
    SUBSCRIPTION_NONPAYMENT_NOT_ACTIVE: 'La suspensión comercial ya fue resuelta.',
    SUBSCRIPTION_NONPAYMENT_NOT_FOUND: 'No encontramos la suspensión comercial solicitada.',
    SUBSCRIPTION_NONPAYMENT_PAID_ONLY: 'La suspensión por no pago corresponde a contratos pagados.',
    SUBSCRIPTION_REACTIVATION_REASON_REQUIRED: 'Registra el motivo de la reactivación.',
    SUBSCRIPTION_REACTIVATION_REFERENCE_REQUIRED: 'Registra la referencia de pago o regularización.',
    SUBSCRIPTION_REACTIVATION_SEPARATION_REQUIRED: 'La reactivación debe ser registrada por otra persona autorizada.',
    SUBSCRIPTION_REACTIVATION_RENEWAL_REQUIRED: 'El período ya terminó; gestiona una renovación antes de reactivar.',
    INVALID_SUBSCRIPTION_TRANSITION: 'El estado de la solicitud cambió. Actualiza y revisa las acciones disponibles.',
    SUBSCRIPTION_REQUEST_CONFLICT: 'La solicitud cambió mientras la revisabas. Actualiza los datos antes de continuar.',
    COMMERCIAL_DOCUMENTS_REQUIRED: 'Adjunta cotización aceptada, orden de compra y factura antes de programar o ejecutar.',
    PLAN_VERSION_CHANGED: 'La oferta cambió. Revisa los valores actualizados y confirma nuevamente la solicitud.',
    SUBSCRIPTION_OFFER_CHANGED: 'La oferta cambió. Actualiza el catálogo y revisa los valores antes de continuar.',
    SUBSCRIPTION_DOCUMENT_REQUIRED: 'Completa y adjunta los documentos comerciales requeridos.',
    SUBSCRIPTION_REQUEST_INVALID: 'Revisa el plan, las cantidades y el motivo de la solicitud.',
    SUBSCRIPTION_WORKER_LIMIT: 'La selección no cubre la dotación indicada. Elige un plan o paquetes con mayor capacidad.',
    SUBSCRIPTION_DOWNGRADE_CAPACITY: 'La dotación actual supera la capacidad solicitada. Ajusta el plan o los paquetes; tus registros se conservan.',
    SUBSCRIPTION_CHANGE_DIRECTION: 'Selecciona un plan superior para mejorar o inferior para reducir. La renovación mantiene el plan actual.',
    SUBSCRIPTION_PACKAGES_PLAN: 'Los paquetes de trabajadores sólo están disponibles para el plan de mayor capacidad.',
    SUBSCRIPTION_PACKAGE_INVALID: 'El paquete o la cantidad cambió. Actualiza el catálogo y revisa la selección.',
    SUBSCRIPTION_PACKAGES_NOT_STACKABLE: 'La configuración actual de los paquetes no permite esta combinación.',
    SUBSCRIPTION_REASON_REQUIRED: 'Registra un motivo de entre 3 y 2.000 caracteres.',
    SUBSCRIPTION_PERMISSION_DENIED: 'Tu cuenta no tiene permiso para realizar esta gestión comercial.',
    SUBSCRIPTION_REQUEST_STATE: 'El estado de la solicitud cambió. Actualiza y revisa las acciones disponibles.',
    SUBSCRIPTION_DOCUMENT_REQUIRED: 'Completa el número y adjunta el archivo privado de cada documento requerido.',
    SUBSCRIPTION_ACCEPTANCE_REQUIRED: 'Registra una fecha válida de aceptación de la cotización.',
    SUBSCRIPTION_EFFECTIVE_DATE: 'Revisa la fecha y hora efectivas acordadas para el cambio.',
    SUBSCRIPTION_DOWNGRADE_DATE: 'La reducción de capacidad comienza al terminar el período contratado.',
    SUBSCRIPTION_RENEWAL_ANCHOR: 'La renovación anticipada debe comenzar al terminar el período actual.',
    SUBSCRIPTION_MID_PERIOD_TERMS: 'Documenta las condiciones aceptadas del cambio inmediato; no hay prorrateo automático.',
    SUBSCRIPTION_IDEMPOTENCY_CONFLICT: 'La solicitud original ya se registró con otros datos. Actualiza la página y revisa su estado antes de enviar otra.',
    SUBSCRIPTION_RATE_LIMITED: 'Se recibieron varias solicitudes. Espera unos minutos antes de volver a enviar.',
    SUBSCRIPTION_CATALOG_CONFLICT: 'Otra persona actualizó esta versión. Recarga el catálogo y revisa sus cambios.',
  }
  return messages[error?.code] || error?.message || 'No fue posible completar la operación. Inténtalo nuevamente.'
}
export function capacityLevel(capacity = {}) {
  const ratio = Number(capacity.total) > 0 ? Number(capacity.used || 0) / Number(capacity.total) : 0
  const warning = Number(capacity.warningPercent ?? 80) / 100
  const critical = Number(capacity.criticalPercent ?? 90) / 100
  return { percentage: Math.round(ratio * 100), level: ratio >= 1 ? 'full' : ratio >= critical ? 'critical' : ratio >= warning ? 'warning' : 'normal' }
}
export function selectedPackages(values, packages = []) {
  return packages.filter(item => Number(values[item.code]) > 0).map(item => ({ code: item.code, quantity: Number(values[item.code]) }))
}
export function packageSelectionTotals(values, packages = []) {
  return packages.reduce((total, item) => ({ workers: total.workers + Number(item.workersQuantity || 0) * Number(values[item.code] || 0), price: total.price + planPrice(item) * Number(values[item.code] || 0) }), { workers: 0, price: 0 })
}

