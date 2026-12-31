// This status is displayed only in the platform administrator's company list.
export async function hasEffectiveNonpaymentHold(client, tenantId) {
 const result = await client.query(`SELECT EXISTS (
  SELECT 1 FROM subscription_nonpayment_holds h
  JOIN subscription_contracts c ON c.id=h.subscription_id AND c.tenant_id=h.tenant_id
  WHERE h.tenant_id=$1 AND c.is_current AND c.starts_at<=now()
   AND h.released_at IS NULL AND h.effective_at<=now()
 ) AS suspended`, [tenantId]);
 return result.rows[0]?.suspended === true;
}
