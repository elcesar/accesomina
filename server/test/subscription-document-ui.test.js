import test from 'node:test'
import assert from 'node:assert/strict'
import { duplicateCommercialDocumentNotice } from '../../nexo-v2/src/services/subscription-document-ui.js'
import { subscriptionDocumentFileName } from '../subscription-document-filename.js'

test('warns when different kinds in one request reference the same content, without blocking', () => {
  const docs = { purchaseOrder: { fileId: 'same', fileName: 'orden.pdf' }, invoice: { fileId: 'same', fileName: 'factura.pdf' }, quote: { fileId: 'other' } }
  assert.match(duplicateCommercialDocumentNotice(docs, 'invoice'), /mismo contenido que la orden de compra.*puedes continuar/i)
  assert.match(duplicateCommercialDocumentNotice(docs, 'purchaseOrder'), /mismo contenido que la factura/i)
  assert.equal(duplicateCommercialDocumentNotice(docs, 'quote'), '')
  docs.invoice.fileId = 'new-file'
  assert.equal(duplicateCommercialDocumentNotice(docs, 'invoice'), '')
  assert.equal(duplicateCommercialDocumentNotice(docs, 'purchaseOrder'), '')
})

test('blank and incomplete drafts do not match; identical quote, order and invoice name all matches', () => {
  assert.equal(duplicateCommercialDocumentNotice({ invoice: {}, purchaseOrder: {} }, 'invoice'), '')
  const docs = { quote: {fileId: 'same'}, purchaseOrder: {fileId: 'same'}, invoice: {fileId: 'same'} }
  assert.match(duplicateCommercialDocumentNotice(docs, 'invoice'), /la cotización y la orden de compra/)
})

test('selected display name accepts ordinary names and rejects paths, controls and oversized names', () => {
  assert.equal(subscriptionDocumentFileName(' factura ñ 2027.pdf '), 'factura ñ 2027.pdf')
  assert.equal(subscriptionDocumentFileName(undefined), '')
  for (const value of ['a/b.pdf', 'a\\b.pdf', 'a\n.pdf', 'a\0.pdf', 'a'.repeat(256), {}, 1]) {
    assert.throws(() => subscriptionDocumentFileName(value), { code: 'SUBSCRIPTION_DOCUMENT_FILENAME' })
  }
})
