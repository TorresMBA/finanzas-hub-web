import { Route, Routes } from '@angular/router';
import { appGuard, collaborationGuard, onboardingGuard } from './core/auth/guards';
import { CIRCLE_PATH } from './core/circle/circle-access';
import { QUICK_OUTLET, QUICK_TRANSACTION_PATH } from './core/movements/movements-feed';
import { AUTH_ROUTES } from './features/auth/auth.routes';
import { NAV_ITEMS } from './layout/navigation';
import { Shell } from './layout/shell/shell';

/** The sections that already have their own pages. Every other section still shows the placeholder. */
const BUILT: Readonly<Record<string, Pick<Route, 'loadChildren'>>> = {
  home: { loadChildren: () => import('./features/dashboard/dashboard.routes').then((m) => m.DASHBOARD_ROUTES) },
  accounts: { loadChildren: () => import('./features/accounts/accounts.routes').then((m) => m.ACCOUNTS_ROUTES) },
  notifications: { loadChildren: () => import('./features/notifications/notifications.routes').then((m) => m.NOTIFICATIONS_ROUTES) },
  calendar: { loadChildren: () => import('./features/calendar/calendar.routes').then((m) => m.CALENDAR_ROUTES) },
  goals: { loadChildren: () => import('./features/goals/goals.routes').then((m) => m.GOALS_ROUTES) },
  shared: { loadChildren: () => import('./features/shared/shared.routes').then((m) => m.SHARED_ROUTES) },
  integrations: { loadChildren: () => import('./features/integrations/integrations.routes').then((m) => m.INTEGRATIONS_ROUTES) },
  budgets: { loadChildren: () => import('./features/budgets/budgets.routes').then((m) => m.BUDGETS_ROUTES) },
  categories: { loadChildren: () => import('./features/categories/categories.routes').then((m) => m.CATEGORIES_ROUTES) },
  transactions: { loadChildren: () => import('./features/transactions/transactions.routes').then((m) => m.TRANSACTIONS_ROUTES) },
  settings: { loadChildren: () => import('./features/settings/settings.routes').then((m) => m.SETTINGS_ROUTES) },
  reports: { loadChildren: () => import('./features/reports/reports.routes').then((m) => m.REPORTS_ROUTES) },
  investments: { loadChildren: () => import('./features/investments/investments.routes').then((m) => m.INVESTMENTS_ROUTES) },
};

/**
 * Every section is routed and lazy loaded from day one. Until a phase builds a section, its route shows
 * the placeholder; building it means adding its entry to BUILT.
 */
const sections: Routes = NAV_ITEMS.map((item): Route => {
  const path = item.path.slice(1);
  return BUILT[item.id]
    ? { path, ...(item.collaborative ? { canActivate: [collaborationGuard] } : {}), ...BUILT[item.id] }
    : {
        path,
        pathMatch: item.path === '/' ? 'full' : 'prefix',
        title: `${item.label} · FinanzasHub`,
        data: { heading: item.label, description: item.description, phase: item.phase },
        loadComponent: () => import('./features/placeholder/feature-placeholder').then((m) => m.FeaturePlaceholder),
      };
});

/** The quick button of the frame: a new movement over whatever page is open. */
export const QUICK_TRANSACTION_ROUTE: Route = {
  path: QUICK_TRANSACTION_PATH,
  outlet: QUICK_OUTLET,
  loadComponent: () => import('./features/transactions/quick-transaction').then((m) => m.QuickTransaction),
};

/** The people of the open workspace, over the page that asked for them. */
const CIRCLE_ROUTE: Route = {
  path: CIRCLE_PATH,
  outlet: QUICK_OUTLET,
  canActivate: [collaborationGuard],
  loadComponent: () => import('./features/circle/circle').then((m) => m.Circle),
};

export const routes: Routes = [
  ...AUTH_ROUTES,
  {
    path: 'onboarding',
    title: 'Configura tu espacio · FinanzasHub',
    canActivate: [onboardingGuard],
    loadComponent: () => import('./features/onboarding/onboarding').then((m) => m.Onboarding),
  },
  {
    path: '',
    component: Shell,
    canActivate: [appGuard],
    children: [
      ...sections,
      QUICK_TRANSACTION_ROUTE,
      CIRCLE_ROUTE,
      // Inside the frame, so a person who mistyped an address still has the navigation.
      {
        path: '**',
        title: 'Página no encontrada · FinanzasHub',
        loadComponent: () => import('./features/not-found/not-found').then((m) => m.NotFound),
      },
    ],
  },
];
