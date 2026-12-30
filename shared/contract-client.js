// Resolve contract ownership consistently for lists, selectors and server checks.
// A canonical id takes precedence; historical names are accepted only when
// they identify exactly one client and every historical reference agrees.
export function resolveContractClientId(contract, clients = []) {
  const rows = Array.isArray(clients) ? clients : [];
  const canonical = String(contract?.minaId ?? '').trim();
  if (canonical) return canonical;
  const refs = ['clientId', 'clienteId', 'vinculo', 'cliente']
    .map(key => String(contract?.[key] ?? '').trim()).filter(Boolean);
  if (!refs.length) return '';
  const normalize = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const resolved = refs.map(ref => {
    const byId = rows.filter(client => String(client?.id ?? '').trim() === ref);
    if (byId.length === 1) return String(byId[0].id);
    if (byId.length > 1) return '';
    const byName = rows.filter(client => normalize(client?.nombre) && normalize(client.nombre) === normalize(ref));
    return byName.length === 1 ? String(byName[0].id) : '';
  });
  return resolved.every(id => id && id === resolved[0]) ? resolved[0] : '';
}

export function contractBelongsToClient(contract, clientId, clients = []) {
  const target = String(clientId ?? '').trim();
  return Boolean(target && contract && resolveContractClientId(contract, clients) === target);
}
