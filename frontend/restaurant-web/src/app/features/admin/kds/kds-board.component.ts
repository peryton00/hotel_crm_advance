import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterModule } from '@angular/router';
import { RestaurantDataService } from '../../../data-access/services/restaurant-data.service';
import { AdminAuthService, isBrowserClient } from '../../../core/services/admin-auth.service';
import { AdminThemeService } from '../../../core/services/admin-theme.service';
import { NetworkStatusService } from '../../../core/services/network-status.service';
import { SoundService } from '../../../core/services/sound.service';
import { ToastService } from '../../../core/services/toast.service';
import { Order, OrderItem, OrderStatus } from '../../../core/models/order.model';

type KdsFilter = 'ALL' | 'STARTED' | 'READY';

@Component({
  selector: 'app-kds-board',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
    <div
      class="kds-page"
      [class.kds-standalone]="isStandalone()"
      [class.theme-dark]="themeService.isDark()"
    >
      <header class="kds-header">
        <div class="kds-title-group">
          <h1 class="heading-display">Kitchen Display</h1>
          <span class="kds-count-pill">{{ activeKitchenOrders().length }} active</span>
        </div>

        <div class="kds-controls">
          <div class="kds-filter-bar" role="tablist" aria-label="Kitchen ticket filter">
            @for (tab of filterTabs; track tab.key) {
              <button
                type="button"
                role="tab"
                class="kds-filter-btn"
                [class.active]="activeFilter() === tab.key"
                [attr.aria-selected]="activeFilter() === tab.key"
                (click)="activeFilter.set(tab.key)"
              >
                <span>{{ tab.label }}</span>
                <span class="kds-tab-count">{{ tabCount(tab.key) }}</span>
              </button>
            }
          </div>

          <button
            type="button"
            class="kds-icon-btn"
            [class.muted]="soundService.isMuted()"
            (click)="unlockKitchenAudio()"
            [attr.title]="soundService.isMuted() ? 'Unmute kitchen chime' : 'Mute kitchen chime'"
            aria-label="Toggle kitchen audio alerts"
          >
            <i
              class="ph"
              [class.ph-speaker-high]="!soundService.isMuted()"
              [class.ph-speaker-simple-slash]="soundService.isMuted()"
            ></i>
            @if (!audioUnlocked() && !soundService.isMuted()) {
              <span>Enable Sound</span>
            }
          </button>

          <button
            type="button"
            class="kds-icon-btn"
            (click)="themeService.toggleTheme()"
            [attr.title]="themeService.isDark() ? 'Switch to light mode' : 'Switch to dark mode'"
            [attr.aria-label]="
              themeService.isDark() ? 'Switch to light mode' : 'Switch to dark mode'
            "
          >
            <i
              class="ph"
              [class.ph-sun]="themeService.isDark()"
              [class.ph-moon-stars]="!themeService.isDark()"
            ></i>
          </button>

          @if (isStandalone()) {
            <button type="button" class="kds-back-link" (click)="auth.logout()">
              <i class="ph ph-sign-out"></i>
              <span>Sign Out</span>
            </button>
          } @else {
            <a routerLink="/admin/orders" class="kds-back-link">
              <i class="ph ph-list-bullets"></i>
              <span>Order Queue</span>
            </a>
          }
        </div>
      </header>

      @if (!network.isOnline()) {
        <div class="kds-offline-banner" role="status">
          <i class="ph ph-wifi-slash"></i>
          <span>Till disconnected — reconnecting automatically over local network...</span>
        </div>
      }

      @if (showBrowserAudioModal()) {
        <div
          class="kds-audio-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="kds-audio-modal-title"
        >
          <div class="kds-audio-modal-card">
            <div class="kds-audio-modal-icon" aria-hidden="true">
              <i class="ph ph-bell-ringing"></i>
            </div>
            <h2 id="kds-audio-modal-title" class="kds-audio-modal-title">
              Enable Kitchen Sound Alerts
            </h2>
            <p class="kds-audio-modal-desc">
              This browser requires your permission before playing chime alerts when new kitchen
              orders arrive.
            </p>
            @if (audioUnlockError()) {
              <p class="kds-audio-modal-error" role="alert">{{ audioUnlockError() }}</p>
            }
            <div class="kds-audio-modal-actions">
              <button
                type="button"
                class="kds-audio-accept-btn"
                [disabled]="unlockingAudio()"
                (click)="acceptBrowserAudio()"
              >
                <i class="ph ph-speaker-high"></i>
                <span>{{ unlockingAudio() ? 'Enabling...' : 'Accept & Enable Sound' }}</span>
              </button>
              <button
                type="button"
                class="kds-audio-mute-btn"
                [disabled]="unlockingAudio()"
                (click)="muteBrowserAudio()"
              >
                Keep Muted
              </button>
            </div>
          </div>
        </div>
      }

      @if (
        (!audioUnlocked() || soundService.autoplayBlocked()) &&
        !soundService.isMuted() &&
        !showBrowserAudioModal()
      ) {
        <button type="button" class="kds-audio-unlock-banner" (click)="acceptBrowserAudio()">
          <i class="ph ph-bell-ringing"></i>
          <span>Tap here to enable kitchen order sound alerts in this browser</span>
        </button>
      }

      @if (filteredOrders().length === 0) {
        <div class="kds-empty">
          <i class="ph ph-cooking-pot"></i>
          <h2>Kitchen line clear</h2>
          <p>New dine-in and takeaway tickets appear here automatically.</p>
        </div>
      } @else {
        <div class="kds-grid">
          @for (order of filteredOrders(); track order.id) {
            <article
              class="kot-card"
              [class.kot-new]="isNewArrival(order)"
              [class.kot-urgent]="elapsedMinutes(order.createdAt) >= 20"
              [class.kot-warn]="
                elapsedMinutes(order.createdAt) >= 10 && elapsedMinutes(order.createdAt) < 20
              "
              [class.kot-ready]="order.status === 'READY'"
            >
              <header class="kot-header">
                <div class="kot-header-top">
                  <div class="kot-source-group">
                    <span
                      class="kot-source-badge"
                      [class.takeaway]="order.orderType === 'TAKEAWAY'"
                    >
                      {{ sourceLabel(order) }}
                    </span>
                    <span class="kot-number" [attr.title]="'Order #' + order.orderNumber">
                      #{{ shortOrderNumber(order.orderNumber) }}
                    </span>
                  </div>
                  <span
                    class="kot-timer"
                    [class.urgent]="elapsedMinutes(order.createdAt) >= 20"
                    [class.warn]="
                      elapsedMinutes(order.createdAt) >= 10 && elapsedMinutes(order.createdAt) < 20
                    "
                  >
                    <i class="ph ph-timer"></i>
                    {{ elapsedLabel(order.createdAt) }}
                  </span>
                </div>
                <div class="kot-header-meta">
                  <span
                    class="kot-status-pill"
                    [class.status-new]="isNewArrival(order)"
                    [class.status-started]="order.status === 'PREPARING'"
                    [class.status-ready]="order.status === 'READY'"
                  >
                    @if (isNewArrival(order)) {
                      <span class="kot-new-dot" aria-hidden="true"></span>
                    }
                    {{ isNewArrival(order) ? 'New Order' : statusLabel(order.status) }}
                  </span>
                  <span class="kot-item-count">
                    {{ totalItemCount(order) }}
                    {{ totalItemCount(order) === 1 ? 'item' : 'items' }}
                  </span>
                </div>
              </header>

              @if (order.notes) {
                <div class="kot-order-note">
                  <i class="ph ph-note-pencil"></i>
                  <span>{{ order.notes }}</span>
                </div>
              }

              <ul class="kot-items">
                @for (item of order.items; track item.id) {
                  <li class="kot-item">
                    <div class="kot-item-main">
                      <span class="kot-qty">{{ item.quantity }}×</span>
                      <span class="kot-name">{{ item.name }}</span>
                    </div>
                    @if (itemModifiers(item)) {
                      <div class="kot-mods">{{ itemModifiers(item) }}</div>
                    }
                    @if (itemNote(item)) {
                      <div class="kot-item-note">{{ itemNote(item) }}</div>
                    }
                  </li>
                }
              </ul>

              <footer class="kot-footer">
                @if (order.status === 'READY') {
                  <div class="kot-ready-banner">
                    <i class="ph ph-check-circle"></i>
                    <span>Ready</span>
                  </div>
                } @else {
                  <button
                    type="button"
                    class="kot-bump-btn"
                    [class.bump-ready]="order.status === 'PREPARING'"
                    (click)="bumpOrder(order)"
                  >
                    <span>{{ nextActionLabel(order.status) }}</span>
                    <i class="ph ph-arrow-right"></i>
                  </button>
                }
              </footer>
            </article>
          }
        </div>
      }
    </div>
  `,
  styles: [
    `
      .kds-page {
        display: flex;
        flex-direction: column;
        gap: 1.25rem;
        min-height: 100%;
      }

      .kds-page.kds-standalone {
        min-height: 100dvh;
        box-sizing: border-box;
        padding: 1.25rem 1.5rem 2rem;
        background: var(--color-background);
        color: var(--color-text-primary);
      }

      .kds-header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        padding-bottom: 0.75rem;
        border-bottom: 1px solid var(--color-border);
      }

      .kds-title-group {
        display: flex;
        align-items: center;
        gap: 0.75rem;
      }

      .kds-count-pill {
        padding: 0.25rem 0.65rem;
        border-radius: 999px;
        background: var(--color-crimson);
        color: #ffffff;
        font-size: 0.75rem;
        font-weight: 700;
        letter-spacing: 0.02em;
      }

      .kds-controls {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.65rem;
      }

      .kds-filter-bar {
        display: flex;
        flex-wrap: wrap;
        gap: 0.35rem;
        background: var(--color-surface);
        padding: 0.25rem;
        border-radius: 0.65rem;
        border: 1px solid var(--color-border);
      }

      .kds-filter-btn {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        padding: 0.4rem 0.75rem;
        border: none;
        border-radius: 0.45rem;
        background: transparent;
        color: var(--color-text-muted);
        font-size: 0.8rem;
        font-weight: 600;
        cursor: pointer;
        transition:
          background-color 140ms ease,
          color 140ms ease,
          transform 100ms ease;

        &:active {
          transform: scale(0.97);
        }

        &.active {
          background: var(--color-crimson);
          color: #ffffff;

          .kds-tab-count {
            background: rgba(255, 255, 255, 0.22);
            color: #ffffff;
          }
        }
      }

      .kds-tab-count {
        padding: 0.05rem 0.4rem;
        border-radius: 999px;
        background: var(--color-background);
        color: var(--color-text-primary);
        font-size: 0.72rem;
        font-weight: 700;
      }

      .kds-icon-btn,
      .kds-back-link {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        padding: 0.45rem 0.8rem;
        border-radius: 0.55rem;
        border: 1px solid var(--color-border);
        background: var(--color-surface);
        color: var(--color-text-primary);
        font-size: 0.82rem;
        font-weight: 600;
        text-decoration: none;
        cursor: pointer;
        transition:
          background-color 140ms ease,
          transform 100ms ease;

        &:hover {
          background: var(--color-surface-hover, var(--color-background));
        }

        &:active {
          transform: scale(0.97);
        }

        &.muted {
          color: var(--color-text-muted);
        }
      }

      .kds-offline-banner {
        display: flex;
        align-items: center;
        gap: 0.55rem;
        padding: 0.65rem 1rem;
        border-radius: 0.65rem;
        background: rgba(194, 24, 7, 0.12);
        border: 1px solid var(--color-crimson);
        color: var(--color-crimson);
        font-size: 0.85rem;
        font-weight: 700;
      }

      .kds-audio-modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 1200;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1.25rem;
        background: rgba(15, 23, 42, 0.56);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
      }

      .kds-audio-modal-card {
        width: 100%;
        max-width: 26rem;
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        gap: 0.85rem;
        padding: 1.75rem 1.5rem 1.5rem;
        border-radius: 1.25rem;
        background: var(--color-surface);
        border: 1px solid var(--color-border);
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.28);
        animation: kdsModalIn 220ms cubic-bezier(0.22, 1, 0.36, 1);
      }

      @keyframes kdsModalIn {
        from {
          opacity: 0;
          transform: translateY(10px) scale(0.97);
        }
        to {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
      }

      .kds-audio-modal-icon {
        width: 3.25rem;
        height: 3.25rem;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: color-mix(in srgb, var(--color-crimson) 14%, transparent);
        color: var(--color-crimson);
        font-size: 1.5rem;
      }

      .kds-audio-modal-title {
        margin: 0;
        font-size: 1.15rem;
        font-weight: 700;
        letter-spacing: -0.01em;
        color: var(--color-text-primary);
      }

      .kds-audio-modal-desc {
        margin: 0;
        font-size: 0.88rem;
        line-height: 1.5;
        color: var(--color-text-muted);
      }

      .kds-audio-modal-error {
        margin: 0;
        padding: 0.55rem 0.75rem;
        border-radius: 0.6rem;
        background: color-mix(in srgb, var(--color-crimson) 12%, transparent);
        color: var(--color-crimson);
        font-size: 0.8rem;
        font-weight: 600;
      }

      .kds-audio-modal-actions {
        width: 100%;
        display: flex;
        flex-direction: column;
        gap: 0.55rem;
        margin-top: 0.35rem;
      }

      .kds-audio-accept-btn {
        width: 100%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.5rem;
        padding: 0.8rem 1.1rem;
        border: none;
        border-radius: 0.85rem;
        background: var(--color-crimson);
        color: #ffffff;
        font-size: 0.92rem;
        font-weight: 700;
        cursor: pointer;
        transition:
          transform 100ms ease,
          filter 140ms ease;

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

      .kds-audio-mute-btn {
        width: 100%;
        padding: 0.65rem 1rem;
        border-radius: 0.85rem;
        border: 1px solid var(--color-border);
        background: transparent;
        color: var(--color-text-muted);
        font-size: 0.84rem;
        font-weight: 600;
        cursor: pointer;
        transition:
          background-color 140ms ease,
          color 140ms ease;

        &:hover:not(:disabled) {
          background: var(--color-surface-hover, var(--color-background));
          color: var(--color-text-primary);
        }
      }

      .kds-audio-unlock-banner {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 0.55rem;
        width: 100%;
        padding: 0.7rem 1rem;
        border-radius: 0.7rem;
        border: 1px solid rgba(212, 175, 55, 0.5);
        background: rgba(212, 175, 55, 0.16);
        color: var(--color-text-primary);
        font-size: 0.86rem;
        font-weight: 700;
        cursor: pointer;

        i {
          color: #b45309;
          font-size: 1.1rem;
        }
      }

      .kds-empty {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        text-align: center;
        padding: 4rem 1.5rem;
        background: var(--color-surface);
        border: 1px dashed var(--color-border);
        border-radius: 0.9rem;
        color: var(--color-text-muted);

        i {
          font-size: 2.5rem;
          color: var(--color-taupe);
          margin-bottom: 0.75rem;
        }

        h2 {
          margin: 0 0 0.35rem;
          color: var(--color-text-primary);
          font-size: 1.1rem;
        }

        p {
          margin: 0;
          font-size: 0.88rem;
        }
      }

      .kds-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
        gap: 1rem;
        align-items: stretch;
      }

      .kot-card {
        display: flex;
        flex-direction: column;
        height: 100%;
        background: var(--color-surface);
        border: 1px solid var(--color-border);
        border-top: 4px solid var(--color-text-primary);
        border-radius: 0.9rem;
        box-shadow: 0 2px 8px rgba(18, 18, 18, 0.05);
        overflow: hidden;
        transition:
          transform 150ms ease,
          box-shadow 150ms ease;

        &.kot-warn {
          border-top-color: var(--color-gold);
        }

        &.kot-urgent {
          border-top-color: var(--color-crimson);
        }

        &.kot-ready {
          border-top-color: #16a34a;
        }

        &.kot-new {
          border-color: rgba(194, 24, 7, 0.45);
          border-top-color: var(--color-crimson);
          box-shadow:
            0 0 0 3px rgba(194, 24, 7, 0.12),
            0 8px 20px rgba(194, 24, 7, 0.1);
          animation: kotArrive 280ms cubic-bezier(0.2, 0.8, 0.2, 1);
        }
      }

      @keyframes kotArrive {
        from {
          opacity: 0;
          transform: translateY(8px) scale(0.985);
        }
        to {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
      }

      .kot-header {
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
        padding: 0.9rem 1rem 0.75rem;
        border-bottom: 1px solid var(--color-border);
      }

      .kot-header-top,
      .kot-header-meta {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
      }

      .kot-source-group {
        display: flex;
        align-items: center;
        gap: 0.45rem;
        min-width: 0;
      }

      .kot-source-badge {
        padding: 0.24rem 0.6rem;
        border-radius: 0.45rem;
        background: var(--color-text-primary);
        color: var(--color-surface);
        font-size: 0.84rem;
        font-weight: 800;
        letter-spacing: -0.01em;
        white-space: nowrap;

        &.takeaway {
          background: var(--color-gold);
          color: #121212;
        }
      }

      .kot-number {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 0.76rem;
        font-weight: 700;
        color: var(--color-text-muted);
        white-space: nowrap;
      }

      .kot-status-pill {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        padding: 0.16rem 0.5rem;
        border-radius: 999px;
        background: var(--color-bg);
        color: var(--color-text-muted);
        font-size: 0.7rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.04em;

        &.status-new {
          background: rgba(194, 24, 7, 0.12);
          color: var(--color-crimson);
        }

        &.status-started {
          background: rgba(212, 175, 55, 0.18);
          color: #92400e;
        }

        &.status-ready {
          background: rgba(22, 163, 74, 0.14);
          color: #15803d;
        }
      }

      .kot-new-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: var(--color-crimson);
        box-shadow: 0 0 0 0 rgba(194, 24, 7, 0.55);
        animation: kotPulse 1.6s ease-out infinite;
      }

      @keyframes kotPulse {
        0% {
          box-shadow: 0 0 0 0 rgba(194, 24, 7, 0.55);
        }
        70% {
          box-shadow: 0 0 0 6px rgba(194, 24, 7, 0);
        }
        100% {
          box-shadow: 0 0 0 0 rgba(194, 24, 7, 0);
        }
      }

      .kot-item-count {
        font-size: 0.74rem;
        font-weight: 600;
        color: var(--color-text-muted);
        font-variant-numeric: tabular-nums;
      }

      .kot-timer {
        display: inline-flex;
        align-items: center;
        gap: 0.28rem;
        padding: 0.2rem 0.5rem;
        border-radius: 999px;
        background: var(--color-bg);
        font-size: 0.76rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        color: var(--color-text-muted);
        white-space: nowrap;

        &.warn {
          background: rgba(212, 175, 55, 0.18);
          color: #92400e;
        }

        &.urgent {
          background: rgba(194, 24, 7, 0.12);
          color: var(--color-crimson);
        }
      }

      .kot-order-note {
        display: flex;
        align-items: flex-start;
        gap: 0.4rem;
        padding: 0.55rem 1rem;
        background: rgba(212, 175, 55, 0.12);
        color: var(--color-text-primary);
        font-size: 0.8rem;
        font-weight: 600;
        border-bottom: 1px solid var(--color-border);
      }

      .kot-items {
        list-style: none;
        margin: 0;
        padding: 0.5rem 1rem;
        flex: 1;
        display: flex;
        flex-direction: column;
      }

      .kot-item {
        display: flex;
        flex-direction: column;
        gap: 0.22rem;
        padding: 0.55rem 0;
        border-bottom: 1px dashed var(--color-border);

        &:last-child {
          border-bottom: none;
        }
      }

      .kot-item-main {
        display: flex;
        align-items: center;
        gap: 0.55rem;
      }

      .kot-qty {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 2rem;
        padding: 0.15rem 0.4rem;
        border-radius: 0.38rem;
        background: rgba(194, 24, 7, 0.1);
        font-size: 0.85rem;
        font-weight: 800;
        color: var(--color-crimson);
        font-variant-numeric: tabular-nums;
      }

      .kot-name {
        font-size: 0.92rem;
        font-weight: 600;
        color: var(--color-text-primary);
        overflow-wrap: anywhere;
      }

      .kot-mods {
        padding-left: 2.25rem;
        font-size: 0.76rem;
        color: var(--color-text-muted);
      }

      .kot-item-note {
        margin-left: 2.25rem;
        padding: 0.2rem 0.45rem;
        border-left: 2px solid var(--color-crimson);
        background: var(--color-bg);
        font-size: 0.76rem;
        font-weight: 600;
        color: var(--color-text-primary);
      }

      .kot-footer {
        padding: 0.75rem 1rem;
        border-top: 1px solid var(--color-border);
      }

      .kot-bump-btn {
        width: 100%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.45rem;
        padding: 0.65rem 1rem;
        border: none;
        border-radius: 0.55rem;
        background: var(--color-text-primary);
        color: var(--color-surface);
        font-size: 0.85rem;
        font-weight: 700;
        cursor: pointer;
        transition:
          opacity 140ms ease,
          transform 100ms ease;

        &:hover {
          opacity: 0.92;
        }

        &:active {
          transform: scale(0.98);
        }

        &.bump-ready {
          background: var(--color-crimson);
          color: #ffffff;
        }
      }

      .kot-ready-banner {
        width: 100%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.45rem;
        padding: 0.6rem 1rem;
        border-radius: 0.55rem;
        background: rgba(22, 163, 74, 0.14);
        color: #15803d;
        font-size: 0.85rem;
        font-weight: 700;
      }

      @media (prefers-reduced-motion: reduce) {
        .kds-filter-btn,
        .kds-icon-btn,
        .kds-back-link,
        .kot-card,
        .kot-bump-btn,
        .kds-audio-modal-card {
          transition: none;
          animation: none;
        }

        .kot-new-dot {
          animation: none;
        }
      }
    `,
  ],
})
export class KdsBoardComponent {
  private readonly dataService = inject(RestaurantDataService);
  private readonly toastService = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  readonly auth = inject(AdminAuthService);
  readonly themeService = inject(AdminThemeService);
  readonly network = inject(NetworkStatusService);
  readonly soundService = inject(SoundService);

  readonly activeFilter = signal<KdsFilter>('ALL');
  readonly audioUnlocked = signal<boolean>(false);
  readonly unlockingAudio = signal<boolean>(false);
  readonly audioUnlockError = signal<string>('');
  readonly isStandalone = signal<boolean>(
    isBrowserClient() || (typeof window !== 'undefined' && window.location.pathname === '/kds'),
  );
  readonly showBrowserAudioModal = computed(
    () =>
      this.isBrowserEnvironment() &&
      this.isKdsLogin() &&
      (!this.audioUnlocked() || this.soundService.autoplayBlocked()) &&
      !this.soundService.isMuted(),
  );
  private readonly nowTick = signal<number>(Date.now());
  private readonly knownOrderIds = new Set<string>();
  private initializedOrders = false;
  readonly newlyArrivedIds = signal<Set<string>>(new Set());

  readonly filterTabs: { key: KdsFilter; label: string }[] = [
    { key: 'ALL', label: 'All' },
    { key: 'STARTED', label: 'Started' },
    { key: 'READY', label: 'Ready' },
  ];

  private readonly kitchenStatuses: Set<OrderStatus> = new Set([
    'PENDING',
    'ACCEPTED',
    'PREPARING',
    'READY',
  ]);

  readonly activeKitchenOrders = computed(() =>
    this.dataService
      .orders()
      .filter((o) => this.kitchenStatuses.has(o.status) && o.paymentStatus !== 'PAID')
      .slice()
      .sort((a, b) => this.parseUtcMs(b.createdAt) - this.parseUtcMs(a.createdAt)),
  );

  readonly filteredOrders = computed(() => {
    const filter = this.activeFilter();
    const list = this.activeKitchenOrders();
    if (filter === 'ALL') return list;
    if (filter === 'STARTED') {
      return list.filter((o) => o.status === 'PREPARING');
    }
    return list.filter((o) => o.status === 'READY');
  });

  constructor() {
    const timer = setInterval(() => this.nowTick.set(Date.now()), 15000);
    this.destroyRef.onDestroy(() => clearInterval(timer));

    effect(() => {
      const current = this.activeKitchenOrders();
      if (!this.initializedOrders) {
        for (const o of current) this.knownOrderIds.add(o.id);
        this.initializedOrders = true;
        return;
      }
      const added: string[] = [];
      for (const o of current) {
        if (!this.knownOrderIds.has(o.id)) {
          this.knownOrderIds.add(o.id);
          if (o.status === 'PENDING' || o.status === 'ACCEPTED') {
            added.push(o.id);
          }
        }
      }
      if (added.length > 0) {
        this.newlyArrivedIds.update((prev) => {
          const next = new Set(prev);
          for (const id of added) next.add(id);
          return next;
        });
        this.soundService.playOrderArrivalSound();
      }
    });
  }

  isNewArrival(order: Order): boolean {
    if (order.status !== 'PENDING' && order.status !== 'ACCEPTED') return false;
    return this.newlyArrivedIds()?.has(order.id) || this.elapsedMinutes(order.createdAt) < 3;
  }

  isBrowserEnvironment(): boolean {
    return isBrowserClient();
  }

  isKdsLogin(): boolean {
    return this.auth.isAuthenticated() && this.auth.isKdsRole();
  }

  async acceptBrowserAudio(): Promise<void> {
    if (this.unlockingAudio()) return;
    this.unlockingAudio.set(true);
    this.audioUnlockError.set('');
    try {
      const ok = await this.soundService.unlockForBrowser();
      if (ok) {
        this.audioUnlocked.set(true);
        this.toastService.success('Kitchen audio alerts enabled');
      } else {
        this.audioUnlockError.set(
          'Browser blocked audio playback. Click Accept again or allow Sound in site settings.',
        );
      }
    } finally {
      this.unlockingAudio.set(false);
    }
  }

  muteBrowserAudio(): void {
    this.soundService.setMuted(true);
    this.audioUnlockError.set('');
  }

  unlockKitchenAudio(): void {
    if (!this.audioUnlocked() && !this.soundService.isMuted()) {
      void this.acceptBrowserAudio();
      return;
    }
    this.soundService.toggleMute();
    this.audioUnlocked.set(!this.soundService.isMuted());
  }

  tabCount(key: KdsFilter): number {
    const list = this.activeKitchenOrders();
    if (key === 'ALL') return list.length;
    if (key === 'STARTED') {
      return list.filter((o) => o.status === 'PREPARING').length;
    }
    return list.filter((o) => o.status === 'READY').length;
  }

  private parseUtcMs(raw: string): number {
    const trimmed = (raw || '').trim();
    if (!trimmed) return Number.NaN;
    const iso =
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(trimmed) && !trimmed.endsWith('Z')
        ? `${trimmed.replace(' ', 'T')}Z`
        : trimmed;
    return Date.parse(iso);
  }

  elapsedMinutes(createdAt: string): number {
    const created = this.parseUtcMs(createdAt);
    if (Number.isNaN(created)) return 0;
    return Math.max(0, Math.floor((this.nowTick() - created) / 60000));
  }

  elapsedLabel(createdAt: string): string {
    const mins = this.elapsedMinutes(createdAt);
    if (mins < 1) return '<1m';
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return `${hrs}h ${rem}m`;
  }

  shortOrderNumber(orderNumber: string): string {
    const raw = (orderNumber || '').trim();
    if (!raw) return '—';
    const uuidMatch = raw.match(/^(?:ORD-)?([0-9a-f]{8})-[0-9a-f]{4}-/i);
    if (uuidMatch) {
      return uuidMatch[1].slice(0, 6).toUpperCase();
    }
    return raw.length > 12 ? raw.slice(-6).toUpperCase() : raw;
  }

  totalItemCount(order: Order): number {
    return (order.items || []).reduce((sum, item) => sum + (item.quantity || 0), 0);
  }

  sourceLabel(order: Order): string {
    if (order.orderType === 'TAKEAWAY') {
      return order.pickupReference ? `Takeaway · ${order.pickupReference}` : 'Takeaway';
    }
    return order.tableNumber ? `Table ${order.tableNumber}` : 'Dine-In';
  }

  statusLabel(status: OrderStatus): string {
    switch (status) {
      case 'PENDING':
      case 'ACCEPTED':
        return 'New';
      case 'PREPARING':
        return 'Started';
      case 'READY':
        return 'Ready';
      default:
        return status;
    }
  }

  nextStatus(status: OrderStatus): OrderStatus {
    return status === 'PREPARING' ? 'READY' : 'PREPARING';
  }

  nextActionLabel(status: OrderStatus): string {
    return status === 'PREPARING' ? 'Ready' : 'Started';
  }

  bumpOrder(order: Order): void {
    const next = this.nextStatus(order.status);
    const res = this.dataService.updateOrderStatusAtomic(order.id, next);
    if (!res.success) {
      this.toastService.error(res.error || 'Could not update ticket status');
      return;
    }
    this.toastService.success(`Order #${order.orderNumber} → ${this.statusLabel(next)}`);
  }

  itemModifiers(item: OrderItem): string {
    const parts: string[] = [];
    if (item.selectedPortion) {
      parts.push(item.selectedPortion.label);
    }
    if (item.selectedVariants?.length) {
      for (const v of item.selectedVariants) {
        parts.push(v.optionName);
      }
    }
    if (item.selectedAddons?.length) {
      for (const a of item.selectedAddons) {
        parts.push(`+${a.name || a.addonName || ''}`);
      }
    }
    return parts.filter(Boolean).join(' · ');
  }

  itemNote(item: OrderItem): string {
    return (item.notes || item.specialInstructions || item.customInstructions || '').trim();
  }
}
