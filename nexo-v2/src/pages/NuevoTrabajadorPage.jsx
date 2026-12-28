import { ActionButton } from '../components/ui/ActionButton.jsx'
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx'
import { localDate } from '../services/calendar-date.js'
import { cloneElement, useId, useEffect, useMemo, useRef, useState } from 'react'
import { useBlocker, useNavigate } from 'react-router-dom'
import {
  IconArrowLeft, IconArrowRight, IconCheck, IconLoader2,
  IconUser, IconFileText, IconHeart, IconShield, IconClipboardCheck,
} from '@tabler/icons-react'
import { api } from '../services/api.js'
import { PhoneInput } from '../components/ui/PhoneInput.jsx'
import { EmailInput } from '../components/ui/EmailInput.jsx'
import { EMAIL_ERROR, validateEmail } from '../services/email-validation.js'
import { BirthDateInput, birthDateError } from '../components/ui/BirthDateInput.jsx'
import { isValidChilePhone } from '../services/chile-phone.js'
import { formatChileDate, formatChilePhone } from '../services/chile-format.js'
import { formatRut, isValidRut } from '../services/rut.js'
import { RutInput } from '../components/ui/RutInput.jsx'
import { VisibleFeedback } from '../components/ui/VisibleFeedback.jsx'
import { AFP_CHILE, PREVISION_SALUD_CHILE } from '../services/chile-social-security.js'
import { comunasDeRegion, regionesChile } from '../config/chile-geography.js'
import { WORKER_REGIMENS, WORKER_SPECIALTIES, workerSpecialtyLabel } from '../config/worker-catalogs.js'
import { HELMET_APPLICABILITY, PPE_SIZE_FIELDS, helmetOptions } from '../config/ppe-catalog.js'
import '../styles/nuevo-trabajador.css'

const TIPOS = [
  { value:'permanente', label:'Trabajador fijo', desc:'Vínculo laboral permanente en la empresa' },
  { value:'esporadico', label:'Trabajador por proyecto', desc:'Movilización según necesidad operacional' },
  { value:'disponible', label:'Trabajador disponible', desc:'En pool, listo para ser asignado' },
]

const STEPS = [
  { key:'identidad', label:'Identidad', icon:IconUser },
  { key:'vinculacion', label:'Vinculación', icon:IconFileText },
  { key:'salud', label:'Salud', icon:IconHeart },
  { key:'epp', label:'EPP', icon:IconShield },
  { key:'resumen', label:'Resumen', icon:IconClipboardCheck },
]

const INITIAL = {
  nombre:'', rut:'', nacimiento:'', tel:'', email:'',
  region:'', ciudad:'',
  tipo:'permanente', regimen:'5x2',
  cargo:'', rol:'', especialidad:'',
  mantId:'',
  afp:'', salud:'',
  helmetApplicability:'', helmetColorCode:'', helmetColorLabel:'', helmetReason:'', helmetModelClass:'',
  eppCasco:'', eppCamisa:'', eppPantalon:'', eppCalzado:'',
  eppGuante:'', eppArnes:'', eppFitTest:false,
}

const normalizeRut = value => String(value || '').replace(/[^0-9kK]/g, '').toUpperCase()

const PERSON_ERRORS = {
  INCOMPLETE_WORKER: {
    title: 'Falta información obligatoria',
    message: 'No es posible crear la persona porque falta información requerida.',
    suggestion: 'Revisa que Nombre y RUT estén informados y vuelve a intentar.',
  },
  INVALID_WORKER_RUT: {
    title: 'RUT no válido',
    message: 'El RUT ingresado no corresponde a un RUT chileno válido.',
    suggestion: 'Revisa los números y especialmente el dígito verificador.',
  },
  DUPLICATE_WORKER_RUT: {
    title: 'RUT ya registrado',
    message: 'Ya existe una persona registrada con este RUT.',
    suggestion: 'Busca la persona existente antes de crear un nuevo registro.',
  },
  INVALID_WORKER_PHONE: {
    title: 'Teléfono no válido',
    message: 'El teléfono ingresado no tiene un formato chileno válido.',
    suggestion: 'Ingresa el número con código de país. Ejemplo: +56912345678.',
  },
  INVALID_REFERENCE: {
    title: 'Información relacionada no disponible',
    message: 'Uno de los registros asociados a la persona ya no existe o cambió.',
    suggestion: 'Actualiza la información y vuelve a seleccionar el registro relacionado.',
  },
  MODULE_VERSION_CONFLICT: {
    title: 'La información cambió',
    message: 'La información fue modificada mientras estabas creando la persona.',
    suggestion: 'Actualiza la información y vuelve a intentar guardar.',
  },
}

function personError(code, fallback, overrides = {}) {
  const detail = PERSON_ERRORS[code]
  if (detail) return { code, ...detail, ...overrides }
  return { code, title: 'No pudimos crear la persona', message: fallback || 'No fue posible guardar la persona.', suggestion: 'Revisa la información e intenta nuevamente.', ...overrides }
}

function validationError(message, suggestion) {
  return { title: 'Revisa la información', message, suggestion }
}

function Field({ label, required, hint, error, fieldId, children, full = false, reserveRutError = false, controlOwnsFeedback = false }) {
  const generatedId = useId()
  const resolvedId = fieldId || generatedId
  const errorId = error && resolvedId ? `${resolvedId}-error` : undefined
  const feedbackId = reserveRutError && resolvedId ? `${resolvedId}-feedback` : errorId
  const control = children.type === 'label' ? children : cloneElement(children, {
        id: resolvedId,
        ...(controlOwnsFeedback ? {} : {
          'aria-invalid': error ? true : undefined,
          'aria-describedby': feedbackId,
        }),
        ...(children.type === BirthDateInput ? { error, showError: !error } : {}),
      })

  return (
    <div className={`nk-field ${full ? 'nk-person-field-full' : ''} ${reserveRutError ? 'nk-person-field-rut' : ''}`} data-state={error ? 'error' : undefined}>
      <label className="nk-label" htmlFor={resolvedId}>
        {label}{required && <span className="nk-person-field-required"> *</span>}
      </label>
      {control}
      {reserveRutError
        ? <p id={feedbackId} className={`nk-person-rut-feedback ${error ? "nk-field-error" : "nk-field-help"}`} role={error ? "alert" : undefined}>{error || "Formato: números, guion y dígito verificador (X.XXX.XXX-X)."}</p>
        : <>{error && !controlOwnsFeedback && <p id={errorId} className="nk-field-error" role="alert">{error}</p>}{!error && hint && <p className="nk-field-help">{hint}</p>}</>}
    </div>
  )
}

function FInput(props) { return <input className="nk-input" {...props} /> }
function FSelect({ children, ...props }) { return <select className="nk-select" {...props}>{children}</select> }

function Stepper({ current }) {
  return (
    <div className="nk-person-stepper" aria-label="Progreso de creación de persona">
      {STEPS.map((step, i) => {
        const done = i < current
        const active = i === current
        const Icon = step.icon
        return (
          <div key={step.key} className={`nk-person-step ${done ? 'is-done' : ''} ${active ? 'is-active' : ''}`} aria-current={active ? 'step' : undefined}>
            <div className="nk-person-step-marker-wrap">
              <div className="nk-person-step-marker" aria-hidden="true">
                {done ? <IconCheck size={15} strokeWidth={2.5} /> : <Icon size={15} strokeWidth={1.8} />}
              </div>
              <span className="nk-person-step-label">{step.label}</span>
            </div>
            {i < STEPS.length - 1 && <div className="nk-person-step-connector" aria-hidden="true" />}
          </div>
        )
      })}
    </div>
  )
}

function StepIdentidad({ data, onChange, onRutBlur, errors }) {
  const comunas = comunasDeRegion(data.region)
  const updateRegion = event => {
    onChange('region', event.target.value)
    onChange('ciudad', '')
  }
  return (
    <div className="nk-person-form-grid">
      <Field label="Nombre completo" required full fieldId="worker-name" error={errors.nombre}>
        <FInput autoComplete="name" value={data.nombre} onChange={e => onChange('nombre', e.target.value)} placeholder="Nombre Apellido Apellido" />
      </Field>
      <Field label="RUT" required fieldId="worker-rut" error={errors.rut} reserveRutError>
        <RutInput value={data.rut} onChange={value => onChange('rut', value)} onBlur={onRutBlur} showHint={false} required />
      </Field>
      <Field label="Fecha de nacimiento" fieldId="worker-birth-date" error={errors.nacimiento}>
        <BirthDateInput value={data.nacimiento} onChange={value => onChange('nacimiento', value)} />
      </Field>
      <Field label="Teléfono" fieldId="worker-phone" error={errors.tel}>
        <PhoneInput value={data.tel} onChange={value => onChange('tel', value)} />
      </Field>
      <Field label="Correo electrónico" fieldId="worker-email" error={errors.email} controlOwnsFeedback>
        <EmailInput autoComplete="email" value={data.email} error={errors.email} onChange={value => onChange('email', value)} placeholder="correo@email.com" />
      </Field>
      <Field label="Región">
        <FSelect value={data.region} onChange={updateRegion}>
          <option value="">Seleccionar región</option>
          {regionesChile.map(region => <option key={region} value={region}>{region}</option>)}
        </FSelect>
      </Field>
      <Field label="Comuna" hint={data.region ? 'Selecciona una comuna de la región elegida.' : 'Primero selecciona una región.'}>
        <FSelect value={data.ciudad} disabled={!data.region} onChange={e => onChange('ciudad', e.target.value)}>
          <option value="">Seleccionar comuna</option>
          {data.ciudad && !comunas.includes(data.ciudad) && <option value={data.ciudad}>{data.ciudad}</option>}
          {comunas.map(comuna => <option key={comuna} value={comuna}>{comuna}</option>)}
        </FSelect>
      </Field>
    </div>
  )
}

function StepVinculacion({ data, onChange, mantenciones, errors }) {
  return (
    <div className="nk-person-form-grid">
      <Field label="Tipo de persona" required full>
        <div className="nk-person-type-grid">
          {TIPOS.map(tipo => {
            const active = data.tipo === tipo.value
            return (
              <button key={tipo.value} type="button" className={`nk-person-type-option ${active ? 'is-active' : ''}`} onClick={() => onChange('tipo', tipo.value)} aria-pressed={active}>
                <p className="nk-person-type-title">{tipo.label}</p>
                <p className="nk-person-type-description">{tipo.desc}</p>
              </button>
            )
          })}
        </div>
      </Field>

      <Field label="Turno / jornada habitual">
        <FSelect value={data.regimen} onChange={e => onChange('regimen', e.target.value)}>
          {WORKER_REGIMENS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </FSelect>
      </Field>

      <Field label="Cargo contractual" required hint="Puesto indicado en el contrato de trabajo." fieldId="worker-role" error={errors.cargo}>
        <FInput value={data.cargo} onChange={e => onChange('cargo', e.target.value)} placeholder="Ej.: Mecánico mantenedor" />
      </Field>
      <Field label="Rol operacional" hint="Función o responsabilidad opcional desempeñada en la operación.">
        <FInput value={data.rol} onChange={e => onChange('rol', e.target.value)} placeholder="Ej.: Supervisor de mantenimiento" />
      </Field>
      <Field label="Especialidad" required hint="Categoría usada para dotación, requisitos y cobertura por especialidad." full fieldId="worker-specialty" error={errors.especialidad}>
        <FSelect value={data.especialidad} onChange={e => onChange('especialidad', e.target.value)}>
          <option value="">Seleccionar especialidad</option>
          {WORKER_SPECIALTIES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </FSelect>
      </Field>
      <Field label="Proyecto / servicio inicial" hint="Opcional. También puedes asignarlo posteriormente desde la ficha de la persona." full>
        <FSelect value={data.mantId} onChange={e => onChange('mantId', e.target.value)}>
          <option value="">Sin asignar por ahora</option>
          {mantenciones.map(item => <option key={item.id} value={item.id}>{item.nombre}</option>)}
        </FSelect>
      </Field>
    </div>
  )
}

function StepSalud({ data, onChange }) {
  return (
    <div className="nk-person-form-grid">
      <p className="nk-person-step-intro">Información previsional para control de cumplimiento y acceso a faena. Puedes completarla después desde la ficha de la persona.</p>
      <Field label="AFP"><FSelect value={data.afp} onChange={e => onChange('afp', e.target.value)}><option value="">Seleccionar AFP</option>{AFP_CHILE.map(item => <option key={item} value={item}>{item}</option>)}</FSelect></Field>
      <Field label="Previsión de salud"><FSelect value={data.salud} onChange={e => onChange('salud', e.target.value)}><option value="">Seleccionar previsión de salud</option>{PREVISION_SALUD_CHILE.map(item => <option key={item} value={item}>{item}</option>)}</FSelect></Field>
    </div>
  )
}

function StepEPP({ data, onChange, helmetPolicy, helmetColors, errors = {} }) {
  const required = data.helmetApplicability === HELMET_APPLICABILITY.REQUIRED
  return (
    <div className="nk-person-form-grid">
      <p className="nk-person-step-intro">Registra la aplicabilidad de casco y las tallas de referencia. La regla vigente la define la empresa, el cliente o la orden de servicio; no se infiere por cargo.</p>
      <p className="nk-person-step-intro" role="status">{data.mantId ? 'Se aplicará la política de la orden de servicio inicial seleccionada al guardar.' : 'Sin proyecto o servicio inicial: se aplicará la política base de la empresa hasta que exista una asignación.'}</p>
      <Field label="¿Casco requerido?" fieldId="helmet-applicability" error={errors.helmetApplicability}>
        <div id="helmet-applicability">
          <label><input type="radio" name="helmet-applicability" checked={required} onChange={() => onChange('helmetApplicability', HELMET_APPLICABILITY.REQUIRED)} /> Sí</label>
          <label><input type="radio" name="helmet-applicability" checked={data.helmetApplicability === HELMET_APPLICABILITY.NOT_REQUIRED} onChange={() => onChange('helmetApplicability', HELMET_APPLICABILITY.NOT_REQUIRED)} /> No</label>
        </div>
      </Field>
      {required && <>
        <Field label="Color de casco" fieldId="helmet-color" error={errors.helmetColorCode}>
          <FSelect value={data.helmetColorCode} onChange={event => {
            const color = helmetColors.find(item => item.code === event.target.value)
            onChange('helmetColorCode', event.target.value)
            onChange('helmetColorLabel', color?.label || '')
          }}>
            <option value="">Seleccionar color</option>
            {helmetColors.map(color => <option key={color.code} value={color.code}>{color.label}</option>)}
          </FSelect>
        </Field>
        <Field label="Talla de casco" fieldId="helmet-size" error={errors.eppCasco}>
          <FSelect value={data.eppCasco} onChange={event => onChange('eppCasco', event.target.value)}>
            <option value="">Seleccionar talla</option>
            {PPE_SIZE_FIELDS.find(field => field.key === 'casco').sizes.map(size => <option key={size} value={size}>{size}</option>)}
          </FSelect>
        </Field>
        {helmetPolicy.requireModelClass && <Field label="Clase o modelo de casco" fieldId="helmet-model" error={errors.helmetModelClass}><input className="nk-input" value={data.helmetModelClass} onChange={event => onChange('helmetModelClass', event.target.value)} /></Field>}
      </>}
      {data.helmetApplicability === HELMET_APPLICABILITY.NOT_REQUIRED && <Field label="Motivo (opcional)"><input className="nk-input" value={data.helmetReason} onChange={event => onChange('helmetReason', event.target.value)} placeholder="Ej.: función administrativa" /></Field>}
      {PPE_SIZE_FIELDS.filter(field => !field.helmet).map(field => <Field key={field.key} label={field.label}>
        <FSelect value={data[field.draftKey] ?? ''} onChange={event => onChange(field.draftKey, event.target.value)}>
          <option value="">Seleccionar talla</option>
          {field.sizes.map(size => <option key={size} value={size}>{size}</option>)}
        </FSelect>
      </Field>)}
      <Field label="Fit Test"><label><input type="checkbox" checked={Boolean(data.eppFitTest)} onChange={event => onChange('eppFitTest', event.target.checked)} /> Fit Test aprobado</label></Field>
    </div>
  )
}

function StepResumen({ data, mantenciones }) {
  const tipoLabel = TIPOS.find(item => item.value === data.tipo)?.label || data.tipo
  const mantLabel = mantenciones.find(item => item.id === data.mantId)?.nombre
  const rows = [
    ['Nombre', data.nombre], ['RUT', data.rut], ['Fecha de nacimiento', formatChileDate(data.nacimiento)], ['Teléfono', formatChilePhone(data.tel)], ['Correo', data.email],
    ['Región', data.region], ['Comuna', data.ciudad], ['Tipo de persona', tipoLabel], ['Turno / jornada', data.regimen],
    ['Cargo contractual', data.cargo], ['Rol operacional', data.rol], ['Especialidad', workerSpecialtyLabel(data.especialidad)],
    ['Proyecto / servicio inicial', mantLabel], ['AFP', data.afp], ['Previsión de salud', data.salud],
    ['Casco requerido', data.helmetApplicability === HELMET_APPLICABILITY.REQUIRED ? 'Sí' : data.helmetApplicability === HELMET_APPLICABILITY.NOT_REQUIRED ? 'No' : 'Pendiente'],
    ...(data.helmetApplicability === HELMET_APPLICABILITY.REQUIRED ? [['Color de casco', data.helmetColorLabel], ['Talla de casco', data.eppCasco], ['Clase o modelo', data.helmetModelClass]] : []),
    ...(data.helmetApplicability === HELMET_APPLICABILITY.NOT_REQUIRED ? [['Motivo sin casco', data.helmetReason]] : []),
    ['Camisa de trabajo', data.eppCamisa], ['Pantalón de trabajo', data.eppPantalon], ['Calzado de seguridad', data.eppCalzado],
    ['Guante', data.eppGuante], ['Arnés', data.eppArnes], ['Fit Test', data.eppFitTest ? 'Aprobado' : 'No aprobado'],
  ].filter(([, value]) => value)

  return (
    <div>
      <p className="nk-person-step-intro">Revisa la información antes de guardar. La documentación, exámenes y recursos adicionales se completan desde la ficha de la persona.</p>
      <div className="nk-person-summary">
        {rows.map(([label, value]) => <div key={label} className="nk-person-summary-row"><span className="nk-person-summary-label">{label}</span><span className="nk-person-summary-value">{value}</span></div>)}
      </div>
    </div>
  )
}

export default function NuevoTrabajadorPage() {
  const navigate = useNavigate()
  const [step, setStep] = useState(0)
  const [data, setData] = useState(INITIAL)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [fieldErrors, setFieldErrors] = useState({})
  const [stateData, setStateData] = useState(null)
  const hasUnsavedChanges = useMemo(
    () => Object.keys(INITIAL).some(key => data[key] !== INITIAL[key]),
    [data],
  )

  const allowNavigation = useRef(false)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => hasUnsavedChanges && !allowNavigation.current && currentLocation.pathname !== nextLocation.pathname)

  useEffect(() => {
    const warnBeforeUnload = event => {
      if (!hasUnsavedChanges) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [hasUnsavedChanges])

  useEffect(() => {
    api.get('/state').then(response => setStateData(response?.state || response)).catch(() => setStateData({}))
  }, [])

  const mantenciones = stateData?.mantenciones || []
  const existingWorkers = stateData?.trabajadores || []
  // This is a local draft of the association that this flow persists in the
  // same operation. Preview the OS policy only through that candidate
  // assignment; raw EPP context is never used as authority.
  const { helmetDraftWorker, helmetPreviewState } = useMemo(() => {
    const initialOrder = mantenciones.find(item => String(item.id) === String(data.mantId || ''))
    const helmetDraftWorker = {
      id: 'draft-worker',
      mineras: initialOrder?.minaId ? [initialOrder.minaId] : [],
      epp: {},
    }
    if (!initialOrder) return { helmetDraftWorker, helmetPreviewState: stateData || {} }
    return {
      helmetDraftWorker,
      helmetPreviewState: {
        ...(stateData || {}),
        asignaciones: [
          ...(stateData?.asignaciones || []),
          { id: 'draft-helmet-assignment', trabId: helmetDraftWorker.id, mantId: initialOrder.id, estado: 'preasignado' },
        ],
      },
    }
  }, [data.mantId, mantenciones, stateData])
  const helmetConfig = helmetOptions(helmetPreviewState, helmetDraftWorker)
  const helmetPolicy = helmetConfig.policy
  const helmetColors = helmetConfig.colors

  function onChange(field, value) {
    setData(current => ({ ...current, [field]: value }))
    setError(null)
    setFieldErrors(current => {
      if (!current[field]) return current
      const next = { ...current }
      delete next[field]
      return next
    })
  }

  function rutValidationError(value) {
    if (!String(value || '').trim()) return 'Ingresa el RUT de la persona.'
    if (!isValidRut(value)) return 'El RUT ingresado no es válido. Revisa sus números y dígito verificador.'
    if (existingWorkers.some(worker => normalizeRut(worker.rut) === normalizeRut(value))) return 'Ya existe una persona registrada con este RUT.'
    return ''
  }

  function validateRutOnBlur(event) {
    const rutError = rutValidationError(event.currentTarget.value)
    setFieldErrors(current => {
      if (!rutError && !current.rut) return current
      const next = { ...current }
      if (rutError) next.rut = rutError
      else delete next.rut
      return next
    })
  }

  function validationErrors() {
    const errors = {}
    if (step === 0) {
      if (!data.nombre.trim()) errors.nombre = 'Ingresa el nombre completo de la persona.'
      const rutError = rutValidationError(data.rut)
      if (rutError) errors.rut = rutError
      const birthError = birthDateError(data.nacimiento)
      if (birthError) errors.nacimiento = birthError
      if (data.tel && !isValidChilePhone(data.tel)) errors.tel = 'El teléfono debe comenzar con + y contener 11 dígitos, por ejemplo +56912345678.'
      const emailError = validateEmail(data.email)
      if (emailError) errors.email = emailError
    }
    if (step === 3) {
      if (!data.helmetApplicability) errors.helmetApplicability = 'Indica si el casco es requerido.'
      if (data.helmetApplicability === HELMET_APPLICABILITY.REQUIRED) {
        if (helmetPolicy.requireColor && !data.helmetColorCode) errors.helmetColorCode = 'Selecciona el color de casco permitido.'
        if (helmetPolicy.requireSize && !data.eppCasco) errors.eppCasco = 'Selecciona la talla de casco.'
        if (helmetPolicy.requireModelClass && !data.helmetModelClass.trim()) errors.helmetModelClass = 'Ingresa la clase o modelo de casco.'
      }
    }
    if (step === 1) {
      if (!data.cargo.trim()) errors.cargo = 'Ingresa el cargo de la persona.'
      if (!data.especialidad) errors.especialidad = 'Selecciona una especialidad.'
    }
    return errors
  }

  function showValidationErrors(errors) {
    setFieldErrors(errors)
    const firstField = Object.keys(errors)[0]
    if (!firstField) return false
    const ids = { nombre:'worker-name', rut:'worker-rut', nacimiento:'worker-birth-date', tel:'worker-phone', email:'worker-email', cargo:'worker-role', especialidad:'worker-specialty', helmetApplicability:'helmet-applicability', helmetColorCode:'helmet-color', eppCasco:'helmet-size', helmetModelClass:'helmet-model' }
    requestAnimationFrame(() => document.getElementById(ids[firstField])?.focus())
    return true
  }

  function leaveCreateFlow() {
    navigate('/app/trabajadores')
  }

  function goNext() {
    const errors = validationErrors()
    if (showValidationErrors(errors)) return
    setStep(current => Math.min(current + 1, STEPS.length - 1))
  }

  async function handleSubmit() {
    const errors = validationErrors()
    if (showValidationErrors(errors)) return
    setLoading(true)
    setError(null)
    try {
      const stateRes = await api.get('/state')
      const state = stateRes?.state || stateRes || {}
      const trabajadores = state.trabajadores || []
      if (trabajadores.some(worker => normalizeRut(worker.rut) === normalizeRut(data.rut))) throw Object.assign(new Error('Ya existe una persona registrada con este RUT.'), { code: 'DUPLICATE_WORKER_RUT' })

      const versionT = stateRes?.moduleVersions?.trabajadores ?? 0
      const versionA = stateRes?.moduleVersions?.asignaciones ?? 0
      const disponibilidad = data.tipo === 'disponible' ? 'disponible' : data.mantId ? 'asignado' : 'disponible'
      const newId = `t_${Date.now()}`
      const nuevo = {
        id: newId,
        nombre: data.nombre.trim(), rut: formatRut(data.rut), nacimiento: data.nacimiento || undefined,
        tel: data.tel.trim() || undefined, email: data.email.trim() || undefined,
        region: data.region || undefined, ciudad: data.ciudad || undefined,
        // `tipo` remains the employment category used by historical records;
        // the selected lifecycle is kept separately and drives the visible segment.
        tipo: data.tipo === 'disponible' ? 'esporadico' : data.tipo,
        employmentProfile: data.tipo, regimen: data.regimen,
        cargo: data.cargo.trim(), rol: data.rol.trim() || undefined, especialidad: data.especialidad,
        disponibilidad,
        afp: data.afp.trim() || undefined, salud: data.salud.trim() || undefined,
        epp: {
          casco: data.helmetApplicability === HELMET_APPLICABILITY.REQUIRED ? data.eppCasco : '',
          helmet: {
            applicability: data.helmetApplicability,
            colorCode: data.helmetApplicability === HELMET_APPLICABILITY.REQUIRED ? data.helmetColorCode : '',
            colorLabel: data.helmetApplicability === HELMET_APPLICABILITY.REQUIRED ? data.helmetColorLabel : '',
            size: data.helmetApplicability === HELMET_APPLICABILITY.REQUIRED ? data.eppCasco : '',
            modelClass: data.helmetApplicability === HELMET_APPLICABILITY.REQUIRED ? data.helmetModelClass.trim() : '',
            reason: data.helmetApplicability === HELMET_APPLICABILITY.NOT_REQUIRED ? data.helmetReason.trim() : '',
            policySnapshot: { policyId: helmetPolicy.id, scope: helmetPolicy.scope, minaId: helmetConfig.context.minaId, mantId: data.mantId || '', requireColor: helmetPolicy.requireColor, requireSize: helmetPolicy.requireSize, requireModelClass: helmetPolicy.requireModelClass, allowedColorCodes: helmetPolicy.allowedColorCodes },
          },
          camisa: data.eppCamisa || undefined, pantalon: data.eppPantalon || undefined, calzado: data.eppCalzado || undefined, guante: data.eppGuante || undefined, arnes: data.eppArnes || undefined, fitTest: Boolean(data.eppFitTest),
        },
        bloqueado: false, mineras: [], workerItems: [], creado: localDate(),
      }

      const changes = { trabajadores: { version: versionT, data: [...trabajadores, nuevo] } }
      if (data.mantId) {
        const mantencion = mantenciones.find(item => item.id === data.mantId)
        if (mantencion?.minaId) nuevo.mineras.push(mantencion.minaId)
        changes.asignaciones = {
          version: versionA,
          data: [...(state.asignaciones || []), { id:`asig_${newId}`, mantId:data.mantId, trabId:newId, turno:'día', estado:'preasignado' }],
        }
      }

      await api.put('/state/modules', { reason: `Alta de persona: ${nuevo.nombre}`, changes })
      allowNavigation.current = true
      navigate(`/app/trabajadores/${newId}`)
    } catch (cause) {
      if (cause.code === 'INVALID_WORKER_EMAIL') {
        setStep(0)
        setFieldErrors({ email: EMAIL_ERROR })
        requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById('worker-email')?.focus()))
        return
      }
      setError(personError(cause.code, cause.message))
    } finally {
      setLoading(false)
    }
  }

  const stepContent = [
    <StepIdentidad key="identidad" data={data} onChange={onChange} onRutBlur={validateRutOnBlur} errors={fieldErrors} />,
    <StepVinculacion key="vinculacion" data={data} onChange={onChange} mantenciones={mantenciones} errors={fieldErrors} />,
    <StepSalud key="salud" data={data} onChange={onChange} />,
    <StepEPP key="epp" data={data} onChange={onChange} helmetPolicy={helmetPolicy} helmetColors={helmetColors} errors={fieldErrors} />,
    <StepResumen key="resumen" data={data} mantenciones={mantenciones} />,
  ]

  return (
    <div className="nk-person-create-page">
      <ConfirmDialog open={blocker.state === 'blocked'} title="Salir sin guardar" description="Tienes cambios sin guardar. Si sales, se perderá la información de esta persona." confirmLabel="Salir y descartar" cancelLabel="Seguir editando" variant="danger" onConfirm={()=>blocker.proceed?.()} onCancel={()=>blocker.reset?.()} />
      <div className="nk-person-create-breadcrumb">
        <button className="nk-button nk-button-quiet" type="button" onClick={leaveCreateFlow}><IconArrowLeft size={15} strokeWidth={2} />Personas</button>
        <span className="nk-person-create-breadcrumb-separator" aria-hidden="true">/</span>
        <span className="nk-person-create-breadcrumb-current">Nueva persona</span>
      </div>

      <Stepper current={step} />

      <div className="nk-person-create-scroll">
        <div className="nk-person-create-content">
          <div className="nk-person-create-heading">
            <h1 className="nk-person-create-title">Nueva persona</h1>
            <h2 className="nk-person-create-step-title">{STEPS[step].label}</h2>
            <p className="nk-person-create-progress-label">Paso {step + 1} de {STEPS.length}</p>
          </div>

          {stepContent[step]}
          {error && (
            <VisibleFeedback className="nk-person-create-error">
              <strong className="nk-person-create-error-title">{error.title}</strong>
              <span>{error.message}</span>
              {error.suggestion && <span className="nk-person-create-error-suggestion"><strong>Cómo corregirlo:</strong> {error.suggestion}</span>}
            </VisibleFeedback>
          )}

          <div className="nk-person-create-actions">
            <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary" type="button" disabled={loading} onClick={() => step > 0 ? setStep(current => current - 1) : leaveCreateFlow()}>
              <IconArrowLeft size={14} strokeWidth={2} />{step === 0 ? 'Cancelar' : 'Anterior'}
            </ActionButton>

            {step < STEPS.length - 1 ? (
              <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-primary" type="button" onClick={goNext} disabled={loading}>
                Siguiente<IconArrowRight size={14} strokeWidth={2} />
              </ActionButton>
            ) : (
              <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-primary" type="button" onClick={handleSubmit} disabled={loading}>
                {loading ? <IconLoader2 size={15} className="animate-spin" aria-hidden="true" /> : <IconCheck size={15} strokeWidth={2.5} aria-hidden="true" />}
                {loading ? 'Guardando…' : 'Guardar persona'}
              </ActionButton>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
