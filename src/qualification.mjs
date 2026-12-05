// Initial scope screening only. This never authorizes a purchase or tax treatment.
export function qualify(x) {
 const unsupported=[]; const review=[];
 if (x.instrument && !['shares','unknown'].includes(x.instrument)) unsupported.push({code:'instrument',reason:'This pilot supports issued common or preferred shares, not this instrument.'});
 if (x.owner && !['individual','unknown'].includes(x.owner)) unsupported.push({code:'owner',reason:'This pilot supports direct ownership by individuals, not entities, trusts, or SPVs.'});
 if(x.usPerson==='no')unsupported.push({code:'residency',reason:'This pilot currently supports US individuals only.'});
 if(x.account==='retirement')unsupported.push({code:'account',reason:'Retirement-account positions are outside the current pilot.'});
 if(x.issuer==='other')unsupported.push({code:'issuer',reason:'This pilot currently supports Delaware C-corporations only.'});
 const expected={instrument:'shares',owner:'individual',usPerson:'yes',account:'taxable',issuer:'delaware_c_corp',fullyPaid:'yes',encumbered:'no',relatedToBuyer:'no'};
 for(const [key,value] of Object.entries(expected)){if(x[key]!==value)review.push(key);}
 if(x.documents!=='yes')review.push('documents');
 if(x.priorLoss!=='no')review.push('priorLoss');
 if(x.companyStatus!=='stalled')review.push('companyStatus');
 if(unsupported.length)return {outcome:'unsupported',reasons:unsupported,reviewFields:review,rulesVersion:'1'};
 if(review.length)return {outcome:'needs_review',reasons:[],reviewFields:review,rulesVersion:'1'};
 return {outcome:'prequalified',reasons:[],reviewFields:[],rulesVersion:'1'};
}
