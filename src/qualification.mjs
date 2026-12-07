// Scope screening only. This never authorizes settlement or a tax deduction.
export function qualify(x) {
 const unsupported=[]; const review=[];
 const reject=(code,reason)=>unsupported.push({code,reason});
 if(x.instrument&&!['shares','unknown'].includes(x.instrument))reject('instrument','We currently purchase issued common or preferred shares, not this instrument.');
 if(x.usPerson==='no')reject('residency','The current purchase process supports US sellers only.');
 if(x.account==='retirement')reject('account','Retirement-account positions are not currently supported.');
 if(x.issuer==='other')reject('issuer','We currently purchase shares of Delaware C-corporations only.');
 if(x.sellerRole==='compensation')reject('sellerRole','The current purchase process supports shares acquired as an investor, not founder or employee compensation shares.');
 if(x.outsideFunding==='no')reject('outsideFunding','We currently purchase shares of companies that have received outside angel or institutional investment.');
 if(x.sharesExist==='no')reject('sharesExist','We cannot purchase shares that have been canceled or no longer exist.');
 const expected={instrument:['shares','Confirm that the instrument is issued stock.'],owner:['individual','Confirm the legal holder and signing authority. Entity and trust holdings require a supported ownership route.'],usPerson:['yes','Confirm the seller’s US tax status.'],account:['taxable','Confirm the shares are held in a taxable account.'],issuer:['delaware_c_corp','Confirm the issuer is a Delaware C-corporation.'],fullyPaid:['yes','Resolve any remaining payment obligations on the shares.'],encumbered:['no','Resolve any liens, pledges, or competing ownership claims.'],sellerRole:['investor','Confirm these shares were acquired as an investment.'],outsideFunding:['yes','Confirm the issuer has received outside investment.'],sharesExist:['yes','Confirm the shares still exist and remain owned by the seller.'],relatedToBuyer:['no','Review the relationship between seller and buyer.'],documents:['yes','Provide the available investment and ownership records.'],priorLoss:['no','Review any previous loss claimed on this position.']};
 for(const [key,[value,reason]]of Object.entries(expected))if(x[key]!==value)review.push({code:key,reason});
 if(x.transferPermission==='complete')review.push({code:'transferPermission',reason:'Provide the consent or waiver so its coverage can be checked.'});
 else if(x.transferPermission==='missing')review.push({code:'transferPermission',reason:'The required transfer permission must be obtained before this purchase can close.'});
 else if(x.transferPermission!=='none')review.push({code:'transferPermission',reason:'Confirm whether any approval, notice, waiver, or other transfer condition applies.'});
 // Operating condition is not a filter. Existence of shares is a separate question.
 return {outcome:unsupported.length?'unsupported':review.length?'needs_review':'prequalified',reasons:unsupported.length?unsupported:review,reviewFields:review.map(x=>x.code),rulesVersion:'2'};
}
