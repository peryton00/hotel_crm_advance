import { Component, ElementRef, HostListener, inject, signal, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';

let nextMenuId = 0;

@Component({
  selector: 'app-table-row-menu',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="row-menu-wrap">
      <button
        #triggerBtn
        type="button"
        class="row-menu-trigger"
        [class.is-open]="isOpen()"
        (click)="toggle($event)"
        title="More actions"
        aria-label="More actions"
        [attr.aria-expanded]="isOpen()"
      >
        <i class="ph-bold ph-dots-three-vertical"></i>
      </button>

      @if (isOpen()) {
        <div
          class="row-menu-popover"
          role="menu"
          [style.top.px]="menuTop()"
          [style.right.px]="menuRight()"
          (click)="onMenuClick($event)"
        >
          <ng-content></ng-content>
        </div>
      }
    </div>
  `,
  styles: [
    `
      :host {
        display: inline-flex;
        align-items: center;
      }

      .row-menu-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
      }

      .row-menu-trigger {
        width: 32px;
        height: 32px;
        border-radius: 9px;
        border: 1px solid var(--border-color, rgba(0, 0, 0, 0.1));
        background: var(--bg-surface, #ffffff);
        color: var(--text-secondary, #4b5563);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        font-size: 1.05rem;
        transition:
          background-color 0.15s ease,
          border-color 0.15s ease,
          color 0.15s ease,
          transform 0.12s ease;

        &:hover,
        &.is-open {
          background: var(--bg-subtle, rgba(0, 0, 0, 0.05));
          color: var(--text-primary, #111827);
          border-color: var(--border-strong, rgba(0, 0, 0, 0.18));
        }

        &:active {
          transform: scale(0.95);
        }
      }

      .row-menu-popover {
        position: fixed;
        z-index: 1200;
        min-width: 176px;
        max-width: 240px;
        padding: 6px;
        border-radius: 12px;
        background: var(--bg-surface, rgba(255, 255, 255, 0.96));
        backdrop-filter: blur(16px);
        border: 1px solid var(--border-color, rgba(0, 0, 0, 0.1));
        box-shadow:
          0 12px 30px -6px rgba(0, 0, 0, 0.16),
          0 4px 12px -2px rgba(0, 0, 0, 0.08);
        display: flex;
        flex-direction: column;
        gap: 2px;
        animation: rowMenuIn 0.14s cubic-bezier(0.16, 1, 0.3, 1);
      }

      @keyframes rowMenuIn {
        from {
          opacity: 0;
          transform: translateY(-4px) scale(0.97);
        }
        to {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
      }

      .row-menu-popover ::ng-deep > button,
      .row-menu-popover ::ng-deep > a {
        display: flex;
        align-items: center;
        gap: 9px;
        width: 100%;
        padding: 8px 10px;
        border: none;
        border-radius: 8px;
        background: transparent;
        color: var(--text-primary, #111827);
        font-size: 0.8125rem;
        font-weight: 500;
        text-align: left;
        text-decoration: none;
        cursor: pointer;
        white-space: nowrap;
        box-shadow: none;
        transition:
          background-color 0.12s ease,
          color 0.12s ease;

        &:hover:not(:disabled) {
          background: var(--bg-subtle, rgba(0, 0, 0, 0.05));
        }

        &:disabled {
          opacity: 0.45;
          cursor: not-allowed;
        }

        i {
          font-size: 1rem;
          flex-shrink: 0;
        }
      }

      .row-menu-popover ::ng-deep > button.menu-item-danger {
        color: #dc2626;
        &:hover:not(:disabled) {
          background: rgba(220, 38, 38, 0.08);
        }
      }

      .row-menu-popover ::ng-deep > button.menu-item-primary {
        color: var(--color-crimson, #b91c1c);
        font-weight: 600;
      }

      :host-context([data-theme='dark']),
      :host-context(.theme-dark) {
        .row-menu-trigger {
          background: rgba(255, 255, 255, 0.06);
          border-color: rgba(255, 255, 255, 0.12);
          color: #d1d5db;

          &:hover,
          &.is-open {
            background: rgba(255, 255, 255, 0.12);
            border-color: rgba(255, 255, 255, 0.22);
            color: #ffffff;
          }
        }

        .row-menu-popover {
          background: rgba(28, 28, 30, 0.96);
          border-color: rgba(255, 255, 255, 0.12);
          box-shadow:
            0 16px 36px -6px rgba(0, 0, 0, 0.55),
            0 4px 14px -2px rgba(0, 0, 0, 0.35);
        }

        .row-menu-popover ::ng-deep > button,
        .row-menu-popover ::ng-deep > a {
          color: #f3f4f6;

          &:hover:not(:disabled) {
            background: rgba(255, 255, 255, 0.09);
          }
        }

        .row-menu-popover ::ng-deep > button.menu-item-danger {
          color: #f87171;

          &:hover:not(:disabled) {
            background: rgba(248, 113, 113, 0.14);
          }
        }

        .row-menu-popover ::ng-deep > button.menu-item-primary {
          color: #fb7185;
        }
      }
    `,
  ],
})
export class TableRowMenuComponent {
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly menuId = ++nextMenuId;

  @ViewChild('triggerBtn') private triggerBtn?: ElementRef<HTMLButtonElement>;

  readonly isOpen = signal(false);
  readonly menuTop = signal(0);
  readonly menuRight = signal(0);

  toggle(event: MouseEvent): void {
    event.stopPropagation();
    const opening = !this.isOpen();
    if (!opening) {
      this.isOpen.set(false);
      return;
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('table-row-menu-open', { detail: this.menuId }));
      const rect = (
        this.triggerBtn?.nativeElement ?? (event.currentTarget as HTMLElement)
      ).getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const estimatedHeight = 180;
      const top =
        spaceBelow < estimatedHeight && rect.top > estimatedHeight
          ? Math.max(8, rect.top - estimatedHeight)
          : rect.bottom + 6;
      this.menuTop.set(top);
      this.menuRight.set(Math.max(8, window.innerWidth - rect.right));
    }

    this.isOpen.set(true);
  }

  onMenuClick(event: MouseEvent): void {
    event.stopPropagation();
    if ((event.target as HTMLElement)?.closest('button, a')) {
      this.isOpen.set(false);
    }
  }

  @HostListener('window:table-row-menu-open', ['$event'])
  onOtherMenuOpen(event: Event): void {
    const custom = event as CustomEvent<number>;
    if (custom.detail !== this.menuId && this.isOpen()) {
      this.isOpen.set(false);
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (this.isOpen() && !this.host.nativeElement.contains(event.target as Node)) {
      this.isOpen.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.isOpen()) {
      this.isOpen.set(false);
    }
  }
}
