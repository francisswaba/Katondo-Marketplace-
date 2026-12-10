import { apiUrl } from './catalogue';

const staffRoles = ['platform_operator', 'administrator', 'super_administrator', 'seller_reviewer', 'customer_support', 'finance_operator', 'fulfilment_operator', 'auditor'];

/**
 * Where someone lands right after signing in with no particular page in mind: staff go to the workspace,
 * sellers to their shop, everyone else to the home page. Any failure falls back to the home page.
 */
export async function landingFor(accessToken: string): Promise<string> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4000);
    const response = await fetch(`${apiUrl}/api/account/settings`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: controller.signal });
    window.clearTimeout(timer);
    if (!response.ok) return '/';
    const { account } = await response.json() as { account?: { roles?: string[]; policiesRequired?: boolean } };
    const roles = account?.roles ?? [];
    if (account?.policiesRequired) return '/';
    if (roles.some((role) => staffRoles.includes(role))) return '/admin';
    if (roles.some((role) => role === 'individual_seller' || role === 'business_seller')) return '/sell';
    return '/';
  } catch {
    return '/';
  }
}
