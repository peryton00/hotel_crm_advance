import { inject } from '@angular/core';
import { CanActivateFn, CanMatchFn, Router } from '@angular/router';
import { AdminAuthService, isBrowserClient } from '../services/admin-auth.service';
import { ToastService } from '../services/toast.service';

/**
 * In a LAN browser (non-Tauri), all non-KDS routes redirect to the KDS terminal
 * so kitchen displays cannot access POS, Billing, Staff, or Admin settings.
 */
export const desktopOnlyMatchGuard: CanMatchFn = () => {
  if (!isBrowserClient()) return true;
  const auth = inject(AdminAuthService);
  const router = inject(Router);
  return router.createUrlTree([auth.isAuthenticated() && auth.isKdsRole() ? '/kds' : '/kds/login']);
};

/**
 * Protects `/kds`: requires an authenticated Chef / KDS staff session.
 */
export const kdsGuard: CanActivateFn = () => {
  const auth = inject(AdminAuthService);
  const router = inject(Router);
  const toast = inject(ToastService);

  if (!auth.isAuthenticated()) {
    return router.createUrlTree(['/kds/login']);
  }

  if (!auth.isKdsRole() && !auth.isAdmin()) {
    toast.error('Access restricted: only Kitchen / Chef accounts can open the KDS.');
    auth.logout();
    return false;
  }

  return true;
};

/**
 * Protects `/kds/login`: sends already-authenticated KDS staff straight to `/kds`.
 */
export const kdsLoginGuard: CanActivateFn = () => {
  const auth = inject(AdminAuthService);
  const router = inject(Router);

  if (auth.isAuthenticated() && (auth.isKdsRole() || auth.isAdmin())) {
    return router.createUrlTree(['/kds']);
  }
  return true;
};
