-- Additive capability only: no names, amounts, prices, contracts or offers are
-- published by this migration. CLP snapshots created before it remain valid.
ALTER TABLE subscription_plan_versions
 ADD COLUMN IF NOT EXISTS pricing_basis text NOT NULL DEFAULT 'CLP',
 ADD COLUMN IF NOT EXISTS monthly_price_uf_cents bigint,
 ADD COLUMN IF NOT EXISTS post_trial_price_uf_cents bigint;
ALTER TABLE subscription_plan_versions ALTER COLUMN monthly_price DROP NOT NULL;
ALTER TABLE subscription_plan_versions ADD CONSTRAINT subscription_plan_pricing_basis_check
 CHECK (pricing_basis IN ('CLP','UF'));
ALTER TABLE subscription_plan_versions ADD CONSTRAINT subscription_plan_uf_values_check
 CHECK ((pricing_basis='CLP' AND monthly_price IS NOT NULL AND monthly_price>=0 AND monthly_price_uf_cents IS NULL)
  OR (pricing_basis='UF' AND code<>'FREE' AND monthly_price IS NULL AND monthly_price_uf_cents IS NOT NULL AND monthly_price_uf_cents BETWEEN 1 AND 100000000000));
ALTER TABLE subscription_plan_versions ADD CONSTRAINT subscription_plan_trial_post_price_check
 CHECK (post_trial_price_uf_cents IS NULL OR
  (code='FREE' AND pricing_basis='CLP' AND post_trial_price_uf_cents BETWEEN 1 AND 100000000000));

ALTER TABLE subscription_package_versions
 ADD COLUMN IF NOT EXISTS pricing_basis text NOT NULL DEFAULT 'CLP',
 ADD COLUMN IF NOT EXISTS monthly_price_uf_cents bigint;
ALTER TABLE subscription_package_versions DROP CONSTRAINT IF EXISTS subscription_package_versions_code_check;
ALTER TABLE subscription_package_versions ADD CONSTRAINT subscription_package_codes_check
 CHECK (code IN ('EXTRA_100','EXTRA_200','EXTRA_400','EXTRA_500','EXTRA_800','EXTRA_1600'));
ALTER TABLE subscription_package_versions ALTER COLUMN monthly_price DROP NOT NULL;
ALTER TABLE subscription_package_versions DROP CONSTRAINT IF EXISTS subscription_package_versions_monthly_price_check;
ALTER TABLE subscription_package_versions ADD CONSTRAINT subscription_package_pricing_check
 CHECK ((pricing_basis='CLP' AND monthly_price IS NOT NULL AND monthly_price>0 AND monthly_price_uf_cents IS NULL)
  OR (pricing_basis='UF' AND monthly_price IS NULL AND monthly_price_uf_cents IS NOT NULL AND monthly_price_uf_cents BETWEEN 1 AND 100000000000));

-- Package contract details are snapshots: no UF amount is assigned a fake CLP
-- conversion, and old rows retain their original values and currency.
ALTER TABLE subscription_contract_packages
 ADD COLUMN IF NOT EXISTS monthly_price_uf_cents bigint;
ALTER TABLE subscription_contract_packages ALTER COLUMN monthly_price DROP NOT NULL;
ALTER TABLE subscription_contract_packages DROP CONSTRAINT IF EXISTS subscription_contract_packages_monthly_price_check;
ALTER TABLE subscription_contract_packages ADD CONSTRAINT subscription_contract_packages_pricing_check
 CHECK ((monthly_price IS NOT NULL AND monthly_price>0 AND monthly_price_uf_cents IS NULL)
  OR (monthly_price IS NULL AND monthly_price_uf_cents IS NOT NULL AND monthly_price_uf_cents BETWEEN 1 AND 100000000000));

