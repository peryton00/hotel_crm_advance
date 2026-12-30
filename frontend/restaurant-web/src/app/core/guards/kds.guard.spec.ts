import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, UrlTree } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { AdminAuthService } from '../services/admin-auth.service';
import { ToastService } from '../services/toast.service';
import { desktopOnlyMatchGuard, kdsGuard, kdsLoginGuard } from './kds.guard';

describe('KDS route guards', () => {
  function setup(authenticated: boolean, kdsRole: boolean, admin = false) {
    const logout = vi.fn();
    const toastError = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AdminAuthService,
          useValue: {
            isAuthenticated: () => authenticated,
            isKdsRole: () => kdsRole,
            isAdmin: () => admin,
            logout,
          },
        },
        {
          provide: ToastService,
          useValue: { error: toastError },
        },
      ],
    });
    const router = TestBed.inject(Router);
    return { router, logout, toastError };
  }

  it('desktopOnlyMatchGuard redirects browser visitors to /kds/login or /kds', () => {
    const { router } = setup(false, false);
    const result1 = TestBed.runInInjectionContext(() => desktopOnlyMatchGuard({} as any, []));
    expect(result1 instanceof UrlTree).toBe(true);
    expect(router.serializeUrl(result1 as UrlTree)).toBe('/kds/login');

    TestBed.resetTestingModule();
    const { router: r2 } = setup(true, true);
    const result2 = TestBed.runInInjectionContext(() => desktopOnlyMatchGuard({} as any, []));
    expect(r2.serializeUrl(result2 as UrlTree)).toBe('/kds');
  });

  it('desktopOnlyMatchGuard allows Tauri desktop shell through', () => {
    setup(false, false);
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    try {
      const result = TestBed.runInInjectionContext(() => desktopOnlyMatchGuard({} as any, []));
      expect(result).toBe(true);
    } finally {
      delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    }
  });

  it('kdsGuard blocks non-KDS roles and redirects unauthenticated users to /kds/login', () => {
    const { router } = setup(false, false);
    const res1 = TestBed.runInInjectionContext(() => kdsGuard({} as any, {} as any));
    expect(router.serializeUrl(res1 as UrlTree)).toBe('/kds/login');

    TestBed.resetTestingModule();
    const { logout, toastError } = setup(true, false, false);
    const res2 = TestBed.runInInjectionContext(() => kdsGuard({} as any, {} as any));
    expect(res2).toBe(false);
    expect(toastError).toHaveBeenCalled();
    expect(logout).toHaveBeenCalled();
  });

  it('kdsLoginGuard redirects authenticated KDS users to /kds', () => {
    const { router } = setup(true, true);
    const res = TestBed.runInInjectionContext(() => kdsLoginGuard({} as any, {} as any));
    expect(router.serializeUrl(res as UrlTree)).toBe('/kds');
  });

  it('app routes validate cleanly without NG04014 redirectTo+canMatch conflicts', () => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes)],
    });
    const router = TestBed.inject(Router);
    expect(router.config.length).toBeGreaterThan(0);
  });
});
