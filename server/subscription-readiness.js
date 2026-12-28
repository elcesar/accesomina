// A public launch must never expose a mixed, incomplete or legacy-priced
// catalogue. Names and actual UF amounts are intentionally not stored here.
const PLAN_LIMITS = new Map([
 ['FREE',15],['LA_UNION',60],['PURRANQUE',180],['FRUTILLAR',360],['PUERTO_OCTAY',720]
]);
const PACKAGE_LIMITS = new Map([
 ['EXTRA_100',100],['EXTRA_200',200],['EXTRA_400',400],['EXTRA_800',800],['EXTRA_1600',1600]
]);
const readyOffer = item => item?.state==='PUBLISHED' && item.active!==false && item.priceVisibility==='PUBLISHED';
const positiveCents = n => Number.isSafeInteger(n) && n>0 && n<=100000000000;

export function publicCatalogReady(catalog, {enforceTransitionPolicy=false}={}) {
 if(!Array.isArray(catalog?.plans)||!Array.isArray(catalog?.packages))return false;
 if(catalog.plans.length!==PLAN_LIMITS.size||catalog.packages.length!==PACKAGE_LIMITS.size)return false;
 const seenPlans=new Set(),seenPackages=new Set();
 for(const p of catalog.plans){
  if(!PLAN_LIMITS.has(p.code)||seenPlans.has(p.code)||!readyOffer(p)||p.publicVisible===false||!Number.isSafeInteger(p.workerLimit)||p.workerLimit<=0||(enforceTransitionPolicy&&p.workerLimit!==PLAN_LIMITS.get(p.code)))return false;
  seenPlans.add(p.code);
  if(p.code==='FREE'){
   if(p.pricingBasis!=='CLP'||p.monthlyPrice!==0||!Number.isSafeInteger(p.trialMonths)||p.trialMonths<1||!positiveCents(p.postTrialPriceUfCents)||(enforceTransitionPolicy&&p.trialMonths!==6))return false;
  }else if(p.pricingBasis!=='UF'||!positiveCents(p.monthlyPriceUfCents))return false;
 }
 for(const p of catalog.packages){
  if(!PACKAGE_LIMITS.has(p.code)||seenPackages.has(p.code)||!readyOffer(p)||p.pricingBasis!=='UF'||!Number.isSafeInteger(p.workersQuantity)||p.workersQuantity<=0||!positiveCents(p.monthlyPriceUfCents)||typeof p.repeatable!=='boolean'||typeof p.stackable!=='boolean'||!Number.isSafeInteger(p.maxQuantity)||p.maxQuantity<1||(enforceTransitionPolicy&&(p.workersQuantity!==PACKAGE_LIMITS.get(p.code)||p.repeatable!==false||p.stackable!==true||p.maxQuantity!==1)))return false;
  seenPackages.add(p.code);
 }
 return true;
}

