import { useAuth } from './auth.jsx'
import { useModuleAccess } from './module-access.jsx'
import { roleCanWriteStateKey } from '../../../shared/role-access.js'

// Inventory screens save multiple collections. Module-level access alone is
// not sufficient when an operational role may update vehicles but not stock.
export function useInventoryWrite() {
  const { session } = useAuth()
  const { canWrite } = useModuleAccess()
  return (...keys) => canWrite('vehiculos') && keys.every(key => roleCanWriteStateKey(session?.user?.role, key))
}

export const INVENTORY_WRITE_REASON = 'No tienes permiso para modificar inventario. Solicita acceso al administrador de tu empresa.'
