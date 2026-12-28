// A scope changes only when the authenticated identity/session changes or is
// explicitly invalidated. A settings revision is independent: changing a
// timezone in the current session must not remount a form.
export function createSessionScope() {
  let identity = null
  let epoch = 0
  let settingsRevision = 0
  const capture = () => ({ epoch, settingsRevision, tenantId: identity?.tenantId ?? null })
  const isCurrent = (snapshot) => snapshot?.epoch === epoch
  const isSettingsCurrent = (snapshot) => isCurrent(snapshot) && snapshot.settingsRevision === settingsRevision
  const invalidate = () => {
    identity = null
    epoch += 1
    settingsRevision = 0
  }
  const accept = (session) => {
    const next = session ? {
      tenantId: session.tenant?.id ?? null,
      userId: session.user?.id ?? null,
      csrf: session.csrfToken ?? null,
    } : null
    if (!next || !identity || next.tenantId !== identity.tenantId || next.userId !== identity.userId || next.csrf !== identity.csrf) {
      invalidate()
      identity = next
    }
    return capture()
  }
  const commitSettings = (snapshot, tenantId) => {
    if (!identity || !isSettingsCurrent(snapshot) || !tenantId || tenantId !== identity.tenantId) return false
    settingsRevision += 1
    return true
  }
  return { capture, isCurrent, isSettingsCurrent, invalidate, accept, commitSettings }
}

export const sessionScope = createSessionScope()
export const SESSION_CHANGED_EVENT = 'nexo:session-changed'
export const SESSION_SIGNAL_KEY = 'nexo:session-signal'
