// Only authenticated android-access responses can open protected screens.
// An owned starter character by itself is not an Android membership.
export function currentPlan(access, now = Date.now()) {
  return access?.active === true && Date.parse(access.expiresAt) > now;
}
export function hasAccess(access, now = Date.now()) {
  return currentPlan(access, now) ||
    (access?.checkoutEnabled === true && access.commerceVersion === 1 &&
     Number.isFinite(access.purchasedSeconds) && access.purchasedSeconds > 0);
}
export function ownsCharacter(access, id, now = Date.now()) {
  if (!hasAccess(access, now)) return false;
  if (access.commerceVersion) return Array.isArray(access.ownedCharacters) && access.ownedCharacters.includes(id);
  return currentPlan(access, now);
}
export function signedInScreen(access, fallback = "characters") {
  if (hasAccess(access)) return fallback;
  return access?.onboardingEnabled && !access.onboardingComplete ? "onboarding" : "onboarding-plans";
}
export function guardedScreen(target, userId, access, character, demo = false) {
  if (!target || target === "auth" || target === "help") return target;
  if (demo && ["onboarding", "onboarding-plans"].includes(target)) return target;
  if (!userId) return "auth";
  if (target === "onboarding" || target === "onboarding-plans") return target;
  if (!hasAccess(access)) return signedInScreen(access);
  if ((target === "world" || target === "floating") && !ownsCharacter(access, character)) return "characters";
  return target;
}
