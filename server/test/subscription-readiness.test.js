import test from 'node:test';
import assert from 'node:assert/strict';
import {publicCatalogReady} from '../subscription-readiness.js';
const offer=(code,workerLimit)=>({code,workerLimit,state:'PUBLISHED',active:true,publicVisible:true,priceVisibility:'PUBLISHED',pricingBasis:'UF',monthlyPriceUfCents:111});
const pkg=(code,workersQuantity)=>({code,workersQuantity,state:'PUBLISHED',active:true,priceVisibility:'PUBLISHED',pricingBasis:'UF',monthlyPriceUfCents:111,repeatable:false,stackable:true,maxQuantity:1});
function ready(){
 return {plans:[{...offer('FREE',15),pricingBasis:'CLP',monthlyPrice:0,monthlyPriceUfCents:null,postTrialPriceUfCents:111,trialMonths:6},
  offer('LA_UNION',60),offer('PURRANQUE',180),offer('FRUTILLAR',360),offer('PUERTO_OCTAY',720)],
  packages:[pkg('EXTRA_100',100),pkg('EXTRA_200',200),pkg('EXTRA_400',400),pkg('EXTRA_800',800),pkg('EXTRA_1600',1600)]};
}
test('public catalogue fails closed for any incomplete, mixed or unapproved offer',()=>{
 assert.equal(publicCatalogReady(ready()),true);
 const cases=[
  c=>c.plans.pop(), c=>c.packages.pop(),c=>c.packages.push(pkg('EXTRA_500',500)),
  c=>c.plans[1].pricingBasis='CLP',c=>c.plans[1].priceVisibility='QUOTE',c=>c.plans[0].postTrialPriceUfCents=null,
  c=>c.plans[0].trialMonths=12,c=>c.packages[0].monthlyPriceUfCents=null,c=>c.packages[0].state='DRAFT',
  c=>c.packages[0].repeatable=true,c=>c.packages[0].workersQuantity=99,c=>c.plans[0].code='LA_UNION'
 ];
 for(const modify of cases){const c=ready();modify(c);assert.equal(publicCatalogReady(c,{enforceTransitionPolicy:true}),false);}
});
test('future coherent catalogue updates do not remain bound to initial capacity and duration',()=>{
 const c=ready();c.plans[0].trialMonths=12;c.plans[1].workerLimit=75;c.packages[0].workersQuantity=125;c.packages[0].repeatable=true;
 assert.equal(publicCatalogReady(c),true);
 assert.equal(publicCatalogReady(c,{enforceTransitionPolicy:true}),false);
});

