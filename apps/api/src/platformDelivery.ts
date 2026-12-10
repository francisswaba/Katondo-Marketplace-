/**
 * "Deliver item(s) to me": a Katondo driver collects from the seller and delivers to the buyer.
 * Offered at checkout only while delivery is switched on and a fee is set.
 * PLATFORM_DELIVERY_FEE_MINOR is the fee per seller order in ngwee (default 8000 = K80).
 */
export const platformDeliveryFeeMinor = () => {
  const fee = Number(process.env.PLATFORM_DELIVERY_FEE_MINOR ?? 8000);
  return Number.isInteger(fee) && fee > 0 && fee <= 100_000_000 ? fee : 0;
};
export const platformDeliveryOffered = () => process.env.DELIVERY_ENABLED === 'true' && platformDeliveryFeeMinor() > 0;

/**
 * "Let Katondo deliver this": the fee a seller pays to hand a confirmed order to a Katondo driver.
 * SELLER_HANDOVER_FEE_MINOR is in ngwee (default 5000 = K50). Recorded on the job; settled with the seller by hand.
 */
export const sellerHandoverFeeMinor = () => {
  const fee = Number(process.env.SELLER_HANDOVER_FEE_MINOR ?? 5000);
  return Number.isInteger(fee) && fee > 0 && fee <= 100_000_000 ? fee : 0;
};
export const sellerHandoverOffered = () => process.env.DELIVERY_ENABLED === 'true' && sellerHandoverFeeMinor() > 0;
