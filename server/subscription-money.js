// UF amounts are integer hundredths, never floating-point CLP. Conversion into
// pesos is a separate manual commercial action captured in the accepted quote.
export function isUfPrice(value) {
 return Number.isSafeInteger(value) && value >= 0 && value <= 100000000000;
}

export function sumUfPrices(planCents, packages=[]) {
 if (!isUfPrice(planCents)) throw new RangeError('Invalid UF amount');
 let sum = planCents;
 for (const item of packages) {
  if (!isUfPrice(item.monthlyPriceUfCents) || !Number.isSafeInteger(item.quantity) || item.quantity < 1) throw new RangeError('Invalid UF package');
  sum += item.monthlyPriceUfCents * item.quantity;
  if (!isUfPrice(sum)) throw new RangeError('UF amount exceeds limit');
 }
 return sum;
}

export function isTrialOffer(offer) {
 // All snapshots created before phased plans were trials when code was FREE.
 return offer?.plan?.code === 'FREE' && offer?.commercialPhase !== 'PAID';
}

export function isTrialContract(contract) {
 if ((contract?.plan_code ?? contract?.planCode) !== 'FREE') return false;
 return contract?.snapshot?.commercialPhase !== 'PAID';
}

export function assertManualClpQuote(proposal, quote) {
 if (!Number.isSafeInteger(quote?.netAmount) || quote.netAmount < 0) throw new RangeError('Missing CLP quote');
 if (proposal?.pricingBasis === 'UF') {
  if (!isUfPrice(proposal.monthlyNetPriceUfCents) || proposal.monthlyNetPriceUfCents === 0 || quote.netAmount === 0) throw new RangeError('Invalid UF quote');
  return quote.netAmount;
 }
 if (!Number.isSafeInteger(proposal?.monthlyNetPrice) || proposal.monthlyNetPrice !== quote.netAmount) throw new RangeError('CLP quote mismatch');
 return quote.netAmount;
}



// A paid continuity of the initial free trial is never retroactive. A
// previously valid scheduled start may be executed late by the lifecycle job.
export function isTrialPaidRenewal(request, contract) {
 return request?.type === 'RENEWAL' && request.proposal?.commercialPhase === 'PAID' && isTrialContract(contract);
}
export function trialContinuityStartAllowed(request, contract, effectiveAt, schedulingAt) {
 if (!isTrialPaidRenewal(request, contract)) return true;
 const timestamp = value => value == null ? NaN : new Date(value).getTime();
 const effective = timestamp(effectiveAt), trialEnd = timestamp(contract.ends_at ?? contract.endsAt);
 const approved = timestamp(request.approved_at ?? request.approvedAt);
 if (![effective, trialEnd, approved].every(Number.isFinite) || effective < trialEnd || effective < approved) return false;
 return schedulingAt === undefined || (Number.isFinite(timestamp(schedulingAt)) && effective >= timestamp(schedulingAt));
}
