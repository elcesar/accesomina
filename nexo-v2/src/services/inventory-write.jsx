import { useAuth } from './auth.jsx'
import { roleCanWriteStateKey, userCanReadModule } from '../../../shared/role-access.js'

// Inventory screens save multiple collections. Module-level access alone is
// not sufficient when an operational role may update vehicles but not stock.
export function useInventoryWrite() {
  const { session } = useAuth()
  const role = session?.user?.role
  const modules = session?.user?.permissions?.modules || {}
  return (...keys) => keys.every(key => roleCanWriteStateKey(role, key) && userCanReadModule({ role, modules }, key))
}

export const INVENTORY_WRITE_REASON = 'No tienes permiso para modificar inventario. Solicita acceso al administrador de tu empresa.'
