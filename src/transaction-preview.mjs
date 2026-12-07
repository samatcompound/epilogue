// Server-only. Buyer details are shown only after an authenticated details save.
const buyer = Object.freeze({
  legalName: 'Compound Finance, Inc.',
  entityType: 'Delaware C-corporation',
  address: '250 E Houston Apt. 3C, New York, NY 10002',
  signer: 'Samuel Zintl',
  signerTitle: 'CEO',
  email: 'sam@trycompound.com',
});

export function transactionPreview(details) {
  // Preserve share counts exactly rather than rounding with floating-point arithmetic.
  if (typeof details.shareCount !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(details.shareCount) || !/[1-9]/.test(details.shareCount)) throw new Error('Invalid share count');
  return {
    version: '2026-12-06.1', status: 'preview_only', buyer,
    seller: { legalName: details.sellerName, address: details.address },
    shares: { issuer: details.issuerLegalName, shareClass: details.shareClass, quantity: details.shareCount, ownershipReference: details.ownershipReference },
    acquisitionHistory: details.acquisitionHistory,
    transferRequirements: details.transferRequirements,
    purchasePriceCents: 100, completionFeeCents: 9900, currency: 'USD',
    feeUnit: 'One issuer and share class in one completed purchase',
    notice: 'Review these details before documents are prepared for signature. This preview is not an agreement, purchase approval, signature, or completed sale. No payment is due.',
  };
}
