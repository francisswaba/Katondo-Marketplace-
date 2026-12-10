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
