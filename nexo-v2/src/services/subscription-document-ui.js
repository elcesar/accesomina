const names = { quote: 'la cotización', purchaseOrder: 'la orden de compra', invoice: 'la factura' }

// Los identificadores iguales en una solicitud apuntan al mismo contenido
// deduplicado; no dan información sobre documentos de otras solicitudes.
export function duplicateCommercialDocuments(documents, kind) {
  const id = documents?.[kind]?.fileId
  if (!id) return []
  return Object.keys(names).filter(other => other !== kind && documents?.[other]?.fileId === id)
}

export function duplicateCommercialDocumentNotice(documents, kind) {
  const matches = duplicateCommercialDocuments(documents, kind)
  if (!matches.length) return ''
  return `Este archivo tiene el mismo contenido que ${matches.map(key => names[key]).join(' y ')}. Revisa si corresponde; puedes continuar.`
}
