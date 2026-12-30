import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AdminAuthService } from '../../../core/services/admin-auth.service';
import { AdminThemeService } from '../../../core/services/admin-theme.service';
import { ToastService } from '../../../core/services/toast.service';

@Component({
  selector: 'app-kds-login',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="kds-login-shell" [class.theme-dark]="themeService.isDark()">
      <button
        type="button"
        class="kds-login-theme-btn"
        (click)="themeService.toggleTheme()"
        [attr.title]="themeService.isDark() ? 'Switch to light mode' : 'Switch to dark mode'"
        [attr.aria-label]="themeService.isDark() ? 'Switch to light mode' : 'Switch to dark mode'"
      >
        <i
          class="ph"
          [class.ph-sun]="themeService.isDark()"
          [class.ph-moon-stars]="!themeService.isDark()"
        ></i>
      </button>
      <div class="kds-login-card">
        <div class="kds-login-brand">
          <div class="kds-login-badge" aria-hidden="true">
            <i class="ph ph-chef-hat"></i>
          </div>
          <span class="kds-login-eyebrow">Kitchen Display Terminal</span>
          <h1 class="kds-login-title">Chef Sign In</h1>
          <p class="kds-login-subtitle">
            Sign in with a Head Chef or Kitchen staff account to view live incoming orders.
          </p>
        </div>

        @if (errorMessage()) {
          <div class="kds-login-error" role="alert">
            <i class="ph ph-warning-circle"></i>
            <span>{{ errorMessage() }}</span>
          </div>
        }

        <form class="kds-login-form" (ngSubmit)="handleLogin()">
          <label class="kds-login-field">
            <span>Kitchen Staff ID or Email</span>
            <input
              type="text"
              name="loginId"
              [(ngModel)]="loginId"
              placeholder="e.g. chef or chef@hotel.com"
              autocomplete="username"
              required
            />
          </label>

          <label class="kds-login-field">
            <span>Password</span>
            <div class="kds-password-wrap">
              <input
                [type]="showPassword() ? 'text' : 'password'"
                name="password"
                [(ngModel)]="password"
                placeholder="Enter password"
                autocomplete="current-password"
                required
              />
              <button
                type="button"
                class="kds-eye-btn"
                (click)="showPassword.set(!showPassword())"
                [attr.aria-label]="showPassword() ? 'Hide password' : 'Show password'"
              >
                <i
                  class="ph"
                  [class.ph-eye]="!showPassword()"
                  [class.ph-eye-slash]="showPassword()"
                ></i>
              </button>
            </div>
          </label>

          <button type="submit" class="kds-login-submit" [disabled]="isLoading()">
            <i class="ph ph-sign-in"></i>
            <span>{{ isLoading() ? 'Verifying...' : 'Open Kitchen Display' }}</span>
          </button>
        </form>
      </div>
    </div>
  `,
  styles: [
    `
      .kds-login-shell {
        position: relative;
        min-height: 100dvh;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1.5rem;
        background: var(--color-background);
        color: var(--color-text-primary);
      }

      .kds-login-theme-btn {
        position: fixed;
        top: 1rem;
        right: 1rem;
        width: 2.5rem;
        height: 2.5rem;
        border-radius: 999px;
        border: 1px solid var(--color-border);
        background: var(--color-surface);
        color: var(--color-text-primary);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 1.1rem;
        cursor: pointer;
      }

      .kds-login-card {
        width: 100%;
        max-width: 25rem;
        display: flex;
        flex-direction: column;
        gap: 1.25rem;
        padding: 2rem 1.75rem;
        border-radius: 1.25rem;
        background: var(--color-surface);
        border: 1px solid var(--color-border);
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.14);
      }

      .kds-login-brand {
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        gap: 0.45rem;
      }

      .kds-login-badge {
        width: 3.25rem;
        height: 3.25rem;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: color-mix(in srgb, var(--color-crimson) 14%, transparent);
        color: var(--color-crimson);
        font-size: 1.55rem;
        margin-bottom: 0.25rem;
      }

      .kds-login-eyebrow {
        font-size: 0.72rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.08em;
        color: var(--color-crimson);
      }

      .kds-login-title {
        margin: 0;
        font-size: 1.45rem;
        font-weight: 700;
        letter-spacing: -0.02em;
        color: var(--color-text-primary);
      }

      .kds-login-subtitle {
        margin: 0;
        font-size: 0.85rem;
        line-height: 1.45;
        color: var(--color-text-muted);
      }

      .kds-login-error {
        display: flex;
        align-items: flex-start;
        gap: 0.5rem;
        padding: 0.7rem 0.85rem;
        border-radius: 0.75rem;
        background: color-mix(in srgb, var(--color-crimson) 12%, transparent);
        border: 1px solid color-mix(in srgb, var(--color-crimson) 30%, transparent);
        color: var(--color-crimson);
        font-size: 0.82rem;
        font-weight: 600;
        line-height: 1.4;
      }

      .kds-login-form {
        display: flex;
        flex-direction: column;
        gap: 0.95rem;
      }

      .kds-login-field {
        display: flex;
        flex-direction: column;
        gap: 0.4rem;
        font-size: 0.8rem;
        font-weight: 600;
        color: var(--color-text-primary);

        input {
          width: 100%;
          box-sizing: border-box;
          padding: 0.72rem 0.85rem;
          border-radius: 0.75rem;
          border: 1px solid var(--color-border);
          background: var(--color-background);
          color: var(--color-text-primary);
          font-size: 0.9rem;
          outline: none;
          transition: border-color 140ms ease;

          &:focus {
            border-color: var(--color-crimson);
          }
        }
      }

      .kds-password-wrap {
        position: relative;
        display: flex;
        align-items: center;

        input {
          padding-right: 2.5rem;
        }
      }

      .kds-eye-btn {
        position: absolute;
        right: 0.55rem;
        border: none;
        background: transparent;
        color: var(--color-text-muted);
        cursor: pointer;
        padding: 0.25rem;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 1.05rem;
      }

      .kds-login-submit {
        margin-top: 0.35rem;
        width: 100%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.5rem;
        padding: 0.82rem 1rem;
        border: none;
        border-radius: 0.85rem;
        background: var(--color-crimson);
        color: #ffffff;
        font-size: 0.92rem;
        font-weight: 700;
        cursor: pointer;
        transition:
          filter 140ms ease,
          transform 100ms ease;

        &:hover:not(:disabled) {
          filter: brightness(1.06);
        }

        &:active:not(:disabled) {
          transform: scale(0.98);
        }

        &:disabled {
          opacity: 0.7;
          cursor: wait;
        }
      }
    `,
  ],
})
export class KdsLoginComponent {
  private readonly auth = inject(AdminAuthService);
  private readonly router = inject(Router);
  private readonly toastService = inject(ToastService);
  readonly themeService = inject(AdminThemeService);

  loginId = '';
  password = '';
  readonly isLoading = signal<boolean>(false);
  readonly showPassword = signal<boolean>(false);
  readonly errorMessage = signal<string>('');

  handleLogin(): void {
    if (!this.loginId.trim() || !this.password.trim()) {
      this.errorMessage.set('Please enter your Kitchen Staff ID and password.');
      return;
    }

    this.isLoading.set(true);
    this.errorMessage.set('');

    this.auth.loginWithSupabase(this.loginId.trim(), this.password, false).subscribe({
      next: (res) => {
        this.isLoading.set(false);
        if (!res.success) {
          this.errorMessage.set(
            res.message || 'Invalid credentials. Please verify your kitchen login ID and password.',
          );
          return;
        }

        if (!this.auth.isKdsRole()) {
          this.auth.logout(false, false);
          this.errorMessage.set(
            'Only Head Chef / Kitchen accounts can sign in on the Kitchen Display.',
          );
          return;
        }

        const name = res.user?.name || this.loginId;
        this.toastService.success(`Kitchen Display ready — Welcome, ${name}`);
        void this.router.navigate(['/kds']);
      },
      error: () => {
        this.isLoading.set(false);
        this.errorMessage.set('Could not reach the primary till for authentication.');
      },
    });
  }
}
