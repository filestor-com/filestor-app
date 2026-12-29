export type Plan = "individual" | "team";

/** localStorage key the /signup form writes when the user picks a plan.
 *  /onboarding reads it once the org is auto-provisioned and clears it. */
export const SIGNUP_PLAN_STORAGE_KEY = "filestor.signup.plan";

export const MONTHLY_PRICE = 10;
export const SERVICE_CHARGE = 1;
export const MONTHLY_RATE = `$${MONTHLY_PRICE} + $${SERVICE_CHARGE} service charge per person per month, plus applicable tax`;
export const TEAM_EXAMPLE = `A team of 3 pays $${3 * (MONTHLY_PRICE + SERVICE_CHARGE)} per month before tax.`;
