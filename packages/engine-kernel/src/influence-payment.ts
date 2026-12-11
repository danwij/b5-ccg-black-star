export const enum PaymentRejection {
  Balance = 1,
  IncorrectTotal = 2,
  InsufficientInfluence = 3,
}

export type InfluencePaymentPlan = PaymentRejection | [ordinary: number, temporary: number];

export function planInfluencePayment(
  amount: number,
  availableOrdinary: number,
  availableTemporary: number,
  spendableUnderLimit: number,
  ordinary: number,
  temporary: number,
  automatic: boolean,
): InfluencePaymentPlan {
  if (amount > spendableUnderLimit) return PaymentRejection.Balance;
  if (automatic) {
    ordinary = Math.min(availableOrdinary, amount);
    temporary = amount - ordinary;
  }
  if (ordinary + temporary !== amount) return PaymentRejection.IncorrectTotal;
  if (ordinary > availableOrdinary || temporary > availableTemporary) return PaymentRejection.InsufficientInfluence;
  return [ordinary, temporary];
}
