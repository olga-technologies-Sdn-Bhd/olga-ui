// Microsoft Entra External ID settings for the selected environment
// (src/config/environments). These are public identifiers, not credentials.
// Only email code verification uses these public settings.
import { APP_ENV } from '../config/env';
import { environment } from '../config/environments/selected';

const { entra } = environment;

if (Object.values(entra).some((value) => !value)) {
  throw new Error(`Entra sign-in is not configured for APP_ENV '${APP_ENV}' (src/config/environments/${APP_ENV}.ts)`);
}

export const entraConfig = {
  clientId: entra.clientId,
  tenantId: entra.tenantId,
  authority: entra.authority,
  apiScope: entra.apiScope,
  tenantSubdomain: entra.tenantSubdomain,
};

// Redirect-only challenges leave the user in the app.
export const inAppEmailOtp = environment.inAppEmailOtp;
export const entraScopes = ['openid', 'profile', 'email', entraConfig.apiScope];
