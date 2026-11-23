export const enum PaymentRejection {
  Balance = 1,
  IncorrectTotal = 2,
  InsufficientInfluence = 3,
}

export type InfluencePaymentPlan = PaymentRejection | [ordinary: number, temporary: number];

export type InfluencePaymentPlanner = (
  amount: number,
  availableOrdinary: number,
  availableTemporary: number,
  spendableUnderLimit: number,
  ordinary: number,
  temporary: number,
  automatic: boolean,
) => InfluencePaymentPlan;

export const planInfluencePaymentInTypeScript: InfluencePaymentPlanner = (
  amount, availableOrdinary, availableTemporary, spendableUnderLimit, ordinary, temporary, automatic,
) => {
  if (amount > spendableUnderLimit) return PaymentRejection.Balance;
  if (automatic) {
    ordinary = Math.min(availableOrdinary, amount);
    temporary = amount - ordinary;
  }
  if (ordinary + temporary !== amount) return PaymentRejection.IncorrectTotal;
  if (ordinary > availableOrdinary || temporary > availableTemporary) return PaymentRejection.InsufficientInfluence;
  return [ordinary, temporary];
};

let planner = planInfluencePaymentInTypeScript;

export function installInfluencePaymentPlanner(candidate: InfluencePaymentPlanner): void {
  if (planner !== planInfluencePaymentInTypeScript) throw new Error("Influence payment backend is already installed.");
  planner = candidate;
}

export function planInfluencePayment(
  ...args: Parameters<InfluencePaymentPlanner>
): InfluencePaymentPlan {
  return planner(...args);
}
