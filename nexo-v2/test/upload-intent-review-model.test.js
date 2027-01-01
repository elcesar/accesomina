import test from 'node:test'
import assert from 'node:assert/strict'
import { isUploadReviewId, readUploadReviewPage, uploadReviewError } from '../src/components/admin/uploadIntentReviewModel.js'

const first = '11111111-1111-4111-8111-111111111111'
const second = '22222222-2222-4222-8222-222222222222'

test('only the minimal allowed metadata is retained; locations and object keys are discarded', () => {
  const raw = { items: [{ id: first, createdAt: '2026-12-01T10:00:00Z', updatedAt: 'invalid', storage_key: 'secret-key', storage_namespace: '/private/path', extra: 'secret' }], hasMore: false, nextCursor: null }
  assert.deepEqual(readUploadReviewPage(raw), { items: [{ id: first, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: null }], nextCursor: null })
})

test('pagination requires an advancing cursor derived from the last returned record', () => {
  assert.equal(readUploadReviewPage({ items: [{ id: first }, { id: second }], hasMore: true, nextCursor: second }).nextCursor, second)
  assert.throws(() => readUploadReviewPage({ items: [{ id: first }], hasMore: true, nextCursor: first }, first))
  assert.throws(() => readUploadReviewPage({ items: [{ id: first }], hasMore: true, nextCursor: second }))
  assert.throws(() => readUploadReviewPage({ items: [], hasMore: true, nextCursor: first }))
})

test('malformed, duplicate or oversized responses fail closed', () => {
  for (const value of [null, { items: 'bad', hasMore: false }, { items: [{ id: first }, { id: first }], hasMore: false }, { items: [{ id: 'not-a-uuid' }], hasMore: false }, { items: Array(26).fill({ id: first }), hasMore: false }, { items: [], hasMore: false, nextCursor: first }]) {
    assert.throws(() => readUploadReviewPage(value))
  }
  assert.equal(isUploadReviewId('../different-company'), false)
  assert.equal(isUploadReviewId(first), true)
})

test('raw failure messages or metadata cannot leak object keys or storage paths', () => {
  const raw = '/private/bucket/secret-key'
  for (const error of [{ message: raw }, { status: 403, message: raw }, { code: 'INVALID_UPLOAD_INTENT_CURSOR', message: raw }]) assert.equal(uploadReviewError(error).includes(raw), false)
})
