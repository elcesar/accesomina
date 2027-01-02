// Presentation metadata only. It never determines a storage path or access.
export function subscriptionDocumentFileName(value) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string') throw Object.assign(new Error('Revisa el nombre del archivo comercial.'), { status: 400, code: 'SUBSCRIPTION_DOCUMENT_FILENAME' })
  const name = value.trim()
  if (!name || name.length > 255 || /[\u0000-\u001f\u007f/\\]/.test(name)) {
    throw Object.assign(new Error('Revisa el nombre del archivo comercial.'), { status: 400, code: 'SUBSCRIPTION_DOCUMENT_FILENAME' })
  }
  return name
}
