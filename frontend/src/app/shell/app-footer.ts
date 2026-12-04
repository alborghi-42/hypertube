import { Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

@Component({
  selector: 'app-footer',
  imports: [TranslocoPipe],
  template: `
    <footer class="app-footer">
      <span class="brand">Hypertube</span>
      <span>{{ 'footer.note' | transloco }}</span>
      <span>{{ 'footer.project' | transloco: { year: year } }}</span>
    </footer>
  `,
  styles: `
    :host {
      display: block;
      border-top: 1px solid var(--ht-border);
      background: var(--ht-bg-0);
    }

    .app-footer {
      margin: 0 auto;
      width: min(1400px, 100%);
      padding: 1rem var(--ht-space-sm);
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0.3rem 1.5rem;
      color: var(--ht-text-2);
      font-size: var(--ht-step--1);
    }

    .brand {
      font-family: var(--ht-font-display);
      font-size: 1.05rem;
      color: var(--ht-text-1);
    }

    span:last-child {
      margin-inline-start: auto;
    }
  `,
})
export class AppFooter {
  protected readonly year = new Date().getFullYear();
}
