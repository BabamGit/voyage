// Point d'entrée du mode comptes (AUTH_MODE=accounts), chargé à la demande par server/index.js.
export { createAccountsAuth, accountsConfigFromEnv } from './auth.js';
export { createAccountRoutes } from './routes.js';
export { openAccountStore } from './store.js';
