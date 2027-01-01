import test from 'node:test';
import assert from 'node:assert/strict';
import {trialContinuityStartAllowed} from '../subscription-money.js';

const free={plan_code:'FREE',snapshot:{commercialPhase:'TRIAL'},ends_at:'2027-05-05T12:00:00Z'};
const req={type:'RENEWAL',proposal:{commercialPhase:'PAID'},approved_at:'2027-05-06T12:00:00Z'};
test('first paid continuity cannot start before trial end, approval or scheduling',()=>{
 assert.equal(trialContinuityStartAllowed(req,free,'2027-05-05T12:00:00Z','2027-05-06T12:00:00Z'),false);
 assert.equal(trialContinuityStartAllowed(req,free,'2027-05-06T12:00:00Z','2027-05-06T13:00:00Z'),false);
 assert.equal(trialContinuityStartAllowed(req,free,'2027-05-07T12:00:00Z','2027-05-06T13:00:00Z'),true);
 assert.equal(trialContinuityStartAllowed({...req,approved_at:null},free,'2027-05-07T12:00:00Z'),false);
});
test('timely approved and scheduled continuity keeps the authorized start if execution is late',()=>{
 const early={...req,approved_at:'2027-05-04T12:00:00Z'};
 assert.equal(trialContinuityStartAllowed(early,free,free.ends_at,'2027-05-04T12:00:00Z'),true);
 assert.equal(trialContinuityStartAllowed(early,free,free.ends_at),true);
 assert.equal(trialContinuityStartAllowed(req,free,free.ends_at),false);
});
test('ordinary paid renewals keep existing policy, including historical FREE code in paid phase',()=>{
 assert.equal(trialContinuityStartAllowed(req,{...free,snapshot:{commercialPhase:'PAID'}},free.ends_at),true);
});
